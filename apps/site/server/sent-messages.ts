/**
 * API da aba Enviadas (`/api/guilds/:guildId/sent-messages`): lista os envios de template salvo feitos pelo painel e
 * pede a edição de uma mensagem já enviada. O site não escreve no Discord (docs/decisions/site-holds-bot-token.md):
 * a edição entra numa fila e o bot a aplica; aqui o site só acompanha o andamento.
 */
import { createDatabase } from '@kuruttina/database';
import { readStoredTemplate } from '@kuruttina/message-templates';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { findUnknownComponents } from './templates.js';
import { isDiscordSnowflake, readJsonBodyOrRespond, rejectUnlessGuildAuthorized, requireSameOrigin, sendJson, sendUnavailable } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;

const PAGE_SIZE = 25;
const namePattern = /^[a-z0-9_-]{1,32}$/u;
const idPattern = /^[1-9][0-9]{0,15}$/u;
/** O conteúdo guardado passa de 96 KiB só com texto malicioso: o limite de corpo fica um pouco acima do de coluna. */
const EDIT_BODY_LIMIT = 200_000;
/** Conferências de existência no Discord ao mesmo tempo, ao abrir a lista (uma página tem até 25). */
const VERIFY_CONCURRENCY = 5;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** `customId` dos botões coloridos e menus sem `component` (formato antigo): o clique deles depende de ação ligada ao modelo. */
function legacyCustomIds(content: unknown): string[] {
  const rows = asRecord(content)?.components;
  if (!Array.isArray(rows)) return [];
  const ids: string[] = [];
  for (const row of rows as unknown[]) {
    const record = asRecord(row);
    if (record?.kind === 'buttons' && Array.isArray(record.buttons)) {
      for (const button of record.buttons as unknown[]) {
        const item = asRecord(button);
        if (item !== undefined && item.style !== 'link' && item.component === undefined && typeof item.customId === 'string') ids.push(item.customId);
      }
    }
    const menu = asRecord(record?.menu);
    if (record?.kind === 'select' && menu !== undefined && menu.component === undefined && typeof menu.customId === 'string') ids.push(menu.customId);
  }
  return ids;
}

export function createSentMessagesApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  /** Nome do canal e de quem pediu, lidos do Discord (guardados em cache lá). O ID de quem pediu não sai do servidor. */
  async function describe(guildId: string, rows: readonly Awaited<ReturnType<Database['deliveries']['listTracked']>>['items'][number][]) {
    const channels = await discord.listChannels(guildId);
    const channelNames = new Map<string, string>(channels.ok ? channels.items.map((channel) => [channel.id, channel.name]) : []);
    const requesters = [...new Set(rows.map((row) => row.requestedBy))];
    const names = new Map<string, string | null>(await Promise.all(requesters.map(async (id) => [id, await discord.memberName(guildId, id)] as const)));
    return rows.map((row) => ({
      id: row.id,
      channelId: row.channelId,
      channelName: channelNames.get(row.channelId) ?? null,
      templateName: row.templateName,
      status: row.status,
      error: row.error,
      webhook: row.webhook,
      requestedByName: names.get(row.requestedBy) ?? null,
      createdAt: row.createdAt,
      deliveredAt: row.deliveredAt,
      editedAt: row.editedAt,
      // Só mensagem enviada tem link; o ID da mensagem em si não vai para o navegador.
      link: row.status === 'sent' && row.messageId !== null ? `https://discord.com/channels/${guildId}/${row.channelId}/${row.messageId}` : null,
      editable: row.status === 'sent' && row.messageId !== null,
    }));
  }

  async function handleList(res: ServerResponse, guildId: string, search: string, actorId: string): Promise<void> {
    const params = new URLSearchParams(search);
    const before = params.get('before');
    const template = params.get('template');
    const channel = params.get('channel');
    const kind = params.get('kind');
    if (before !== null && !idPattern.test(before)) { sendJson(res, 422, { error: 'invalid_cursor' }); return; }
    if (template !== null && !namePattern.test(template)) { sendJson(res, 422, { error: 'invalid_template' }); return; }
    if (channel !== null && !isDiscordSnowflake(channel)) { sendJson(res, 422, { error: 'invalid_channel_id' }); return; }
    if (kind !== null && kind !== 'bot' && kind !== 'webhook') { sendJson(res, 422, { error: 'invalid_kind' }); return; }
    const page = await database.deliveries.listTracked(guildId, {
      limit: PAGE_SIZE,
      ...(before === null ? {} : { before: Number(before) }),
      ...(template === null ? {} : { templateName: template }),
      ...(channel === null ? {} : { channelId: channel }),
      ...(kind === null ? {} : { kind }),
    });
    const present = await dropVanished(guildId, actorId, page.items);
    sendJson(res, 200, { items: await describe(guildId, present), nextBefore: page.nextBefore });
  }

  /**
   * Confere no Discord, a cada abertura, se as mensagens da página ainda existem. As que sumiram saem da resposta e entram
   * na fila para o bot tirá-las do registro (o site não escreve; o bot confere de novo antes). Na dúvida (sem permissão de
   * leitura, limite de chamadas, Discord fora do ar) a mensagem fica.
   */
  async function dropVanished<T extends { id: number; channelId: string; status: string; messageId: string | null }>(guildId: string, actorId: string, rows: readonly T[]): Promise<T[]> {
    const gone = new Set<number>();
    const checkable = rows.filter((row) => row.status === 'sent' && row.messageId !== null);
    for (let index = 0; index < checkable.length; index += VERIFY_CONCURRENCY) {
      await Promise.all(checkable.slice(index, index + VERIFY_CONCURRENCY).map(async (row) => {
        if (row.messageId === null) return;
        if (await discord.messageState(row.channelId, row.messageId) !== 'gone') return;
        gone.add(row.id);
        await database.deliveries.requestRemoval({ guildId, deliveryId: row.id, action: 'forget', requestedBy: actorId }).catch(() => undefined);
      }));
    }
    return rows.filter((row) => !gone.has(row.id));
  }

  async function handleGet(res: ServerResponse, guildId: string, id: number): Promise<void> {
    const found = await database.deliveries.getTracked(guildId, id);
    if (found === null) { sendJson(res, 404, { error: 'not_found' }); return; }
    const [item] = await describe(guildId, [found]);
    sendJson(res, 200, { ...item, content: found.sentContent });
  }

  async function handleRequestEdit(req: IncomingMessage, res: ServerResponse, guildId: string, id: number, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, EDIT_BODY_LIMIT);
    if (!read) return;
    const body = asRecord(read.body);
    const content = asRecord(body?.content);
    if (body === undefined || content === undefined || Object.keys(body).some((key) => key !== 'content')) { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const original = await database.deliveries.getTracked(guildId, id);
    if (original === null) { sendJson(res, 404, { error: 'not_found' }); return; }
    // Botões e menus valem só para esta mensagem: o pedido traz as linhas de componentes e o modelo não é tocado. Cada botão
    // ou menu aponta para um Component do servidor (`component`), que precisa existir. Sem `component`, o clique depende de
    // uma ação ligada a um modelo (formato antigo `kt:b:`); um `customId` assim só passa se já estava na mensagem enviada
    // ou no modelo, nunca um novo (ficaria sem ação).
    const candidate = { ...content, components: Array.isArray(content.components) ? content.components : [] };
    const checked = readStoredTemplate(candidate);
    if (checked === null) { sendJson(res, 422, { error: 'invalid_content' }); return; }
    const template = await database.templates.get(guildId, original.templateName);
    const known = new Set([...legacyCustomIds(original.sentContent), ...legacyCustomIds(template?.content)]);
    const unlinked = legacyCustomIds(checked).filter((customId) => !known.has(customId));
    if (unlinked.length > 0 || (await findUnknownComponents(database, guildId, JSON.stringify(checked))).length > 0) {
      sendJson(res, 422, { error: 'invalid_component' });
      return;
    }
    const result = await database.deliveries.requestEdit({ guildId, deliveryId: id, content: checked, requestedBy: actorId });
    if (!result.ok) {
      if (result.code === 'not_found') { sendJson(res, 404, { error: 'not_found' }); return; }
      sendJson(res, 409, { error: result.code });
      return;
    }
    sendJson(res, 202, { id: result.id });
  }

  async function handleRequestDelete(res: ServerResponse, guildId: string, id: number, actorId: string): Promise<void> {
    const result = await database.deliveries.requestRemoval({ guildId, deliveryId: id, action: 'delete', requestedBy: actorId });
    if (!result.ok) {
      if (result.code === 'not_found') { sendJson(res, 404, { error: 'not_found' }); return; }
      sendJson(res, 409, { error: result.code });
      return;
    }
    sendJson(res, 202, { id: result.id });
  }

  async function handleEditStatus(res: ServerResponse, guildId: string, editId: number): Promise<void> {
    const edit = await database.deliveries.getEdit(guildId, editId);
    if (edit === null) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, edit);
  }

  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string, search: string): boolean {
    const match = /^\/api\/guilds\/([^/]+)\/sent-messages(?:\/([^/]+)(?:\/(edits|delete)(?:\/([^/]+))?)?)?$/u.exec(path);
    if (!match) return false;
    const [, guildId = '', rawId, subresource, rawEditId] = match;

    void (async () => {
      const authorized = rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
      if (!authorized) return;
      try {
        if (rawId === undefined) {
          if (req.method === 'GET' || req.method === 'HEAD') { await handleList(res, guildId, search, authorized.discordId); return; }
          res.writeHead(405, { Allow: 'GET, HEAD' }).end();
          return;
        }
        if (!idPattern.test(rawId)) { sendJson(res, 404, { error: 'not_found' }); return; }
        const id = Number(rawId);
        if (subresource === undefined) {
          if (req.method === 'GET' || req.method === 'HEAD') { await handleGet(res, guildId, id); return; }
          res.writeHead(405, { Allow: 'GET, HEAD' }).end();
          return;
        }
        if (subresource === 'delete') {
          if (rawEditId !== undefined) { sendJson(res, 404, { error: 'not_found' }); return; }
          if (req.method === 'POST') {
            if (!requireSameOrigin(req, res, config.siteUrl)) return;
            await handleRequestDelete(res, guildId, id, authorized.discordId);
            return;
          }
          res.writeHead(405, { Allow: 'POST' }).end();
          return;
        }
        if (rawEditId === undefined) {
          if (req.method === 'POST') {
            if (!requireSameOrigin(req, res, config.siteUrl)) return;
            await handleRequestEdit(req, res, guildId, id, authorized.discordId);
            return;
          }
          res.writeHead(405, { Allow: 'POST' }).end();
          return;
        }
        if (!idPattern.test(rawEditId)) { sendJson(res, 404, { error: 'not_found' }); return; }
        if (req.method === 'GET' || req.method === 'HEAD') { await handleEditStatus(res, guildId, Number(rawEditId)); return; }
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      } catch (error: unknown) {
        sendUnavailable(res, error);
      }
    })();
    return true;
  };

  return { handle };
}
