/**
 * API de tickets, consumida só pelo painel do site, em três partes: tipos (`/api/guilds/:guildId/ticket-types`),
 * painéis (`/ticket-panels`, mensagens normais de Mensagens marcadas para a aba Painel) e monitoramento
 * (`/tickets`, só leitura). Autenticação e autorização por servidor vêm de `auth.ts` (`getAuthorizedGuild`); a
 * validação do tipo vem do motor compartilhado `@kuruttina/message-templates/ticket-config`. Cada referência (categoria,
 * canal de tópico, cargos da equipe e modelos de mensagem) é conferida no Discord ou no banco antes de gravar.
 */
import { randomBytes } from 'node:crypto';
import { createDatabase } from '@kuruttina/database';
import { createTemplateAdminService, TEMPLATE_NAME_PATTERN, TemplateAdminError, unlinkComponent } from '@kuruttina/message-templates';
import { TICKET_MESSAGE_KINDS, validateTicketMessages, validateTicketType, type TicketMessages, type TicketTypeInput } from '@kuruttina/message-templates/ticket-config';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { adminErrorResponse, createTemplateRepository } from './templates.js';
import { readJsonBodyOrRespond, requireSameOrigin, runForGuild, sendDiscordFailure, sendJson } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;
type TicketTypeRow = Awaited<ReturnType<Database['ticketTypes']['list']>>[number];
type TicketRow = Awaited<ReturnType<Database['tickets']['list']>>['items'][number];

const TYPE_BODY_MAX_BYTES = 100_000;
const PANEL_BODY_MAX_BYTES = 2_000;
const MONITOR_LIMIT_MAX = 100;
const PANEL_SELECT_NAME_ATTEMPTS = 5;
const PANEL_TITLE = '🎫 Central de atendimento';
const PANEL_DESCRIPTION = 'Escolha abaixo o tipo de atendimento. Eu abro um canal só seu com a equipe.';
const PANEL_COLOR = 0x010101;
const PANEL_PLACEHOLDER = 'Escolha o tipo de ticket';
const KEY_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const typesPath = /^\/api\/guilds\/([^/]+)\/ticket-types(?:\/([^/]+))?$/u;
const panelsPath = /^\/api\/guilds\/([^/]+)\/ticket-panels$/u;
const ticketsPath = /^\/api\/guilds\/([^/]+)\/tickets$/u;
const positiveIntPattern = /^[1-9][0-9]{0,15}$/u;

type PanelSelectOption = { key: string; value: string; label: string; ticketTypeId: number };
type PanelSelectResult = { ok: true; id: number } | { ok: false; code: 'quota' | 'duplicate' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Id numérico de uma rota (inteiro seguro positivo). Devolve `undefined` quando não serve. */
function parseId(value: string): number | undefined {
  if (!positiveIntPattern.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

/** Aleatório `[a-z0-9]` do tamanho pedido: chaves de opção e de custom_id do menu do painel. */
function randomKey(length: number): string {
  const bytes = randomBytes(length);
  return Array.from(bytes, (byte) => KEY_ALPHABET.charAt(byte % KEY_ALPHABET.length)).join('');
}

/** Mensagens com o modelo pronto (`source: 'default'`) em todas as cinco. Usado quando o dado gravado não passa na validação. */
function defaultMessages(): TicketMessages {
  return Object.fromEntries(TICKET_MESSAGE_KINDS.map((kind) => [kind, { source: 'default' }])) as TicketMessages;
}

/** Tipo como o painel recebe: sem `createdBy`/`updatedBy`. Mensagens inválidas no banco voltam como padrão. */
function toTypeItem(row: TicketTypeRow) {
  const checked = validateTicketMessages(row.messages);
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    mode: row.mode,
    parentId: row.parentId,
    staffRoleIds: row.staffRoleIds,
    namePattern: row.namePattern,
    maxOpenPerUser: row.maxOpenPerUser,
    messages: checked.ok ? checked.value : defaultMessages(),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toTicketItem(row: TicketRow) {
  return {
    id: row.id,
    typeName: row.typeName,
    number: row.number,
    channelId: row.channelId,
    channelName: row.channelName,
    openerId: row.openerId,
    claimedBy: row.claimedBy,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
  };
}

export function createTicketsApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  const templates = createTemplateAdminService(createTemplateRepository(database.templates, database.folders));

  /**
   * Confere categoria (modo canal), canal de texto (modo tópico), cargos da equipe (existem e não são gerenciados)
   * e modelos de Mensagens citados. Responde o erro e devolve `false` se algum não serve.
   */
  async function assertTypeReferences(res: ServerResponse, guildId: string, input: TicketTypeInput): Promise<boolean> {
    if (input.mode === 'channel') {
      const categories = await discord.listCategories(guildId);
      if (!categories.ok) { sendDiscordFailure(res, categories.reason); return false; }
      if (!categories.items.some((category) => category.id === input.parentId)) { sendJson(res, 422, { error: 'invalid_reference' }); return false; }
    } else {
      // Tópico só nasce em canal de texto comum: canal de anúncio fica de fora.
      const channels = await discord.listChannels(guildId);
      if (!channels.ok) { sendDiscordFailure(res, channels.reason); return false; }
      if (!channels.items.some((channel) => channel.id === input.parentId && channel.type === 'text')) { sendJson(res, 422, { error: 'invalid_reference' }); return false; }
    }

    const roles = await discord.listRoles(guildId);
    if (!roles.ok) { sendDiscordFailure(res, roles.reason); return false; }
    const byId = new Map(roles.items.map((role) => [role.id, role]));
    const found = input.staffRoleIds.map((id) => byId.get(id));
    if (found.some((role) => role === undefined || role.managed)) { sendJson(res, 422, { error: 'invalid_roles' }); return false; }

    for (const kind of TICKET_MESSAGE_KINDS) {
      const message = input.messages[kind];
      if (message.source !== 'template') continue;
      if ((await database.templates.get(guildId, message.template)) === null) { sendJson(res, 422, { error: 'invalid_reference' }); return false; }
    }
    return true;
  }

  async function handleListTypes(res: ServerResponse, guildId: string): Promise<void> {
    const rows = await database.ticketTypes.list(guildId);
    sendJson(res, 200, { items: rows.map(toTypeItem) });
  }

  async function handleCreateType(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, TYPE_BODY_MAX_BYTES);
    if (!read) return;
    const checked = validateTicketType(read.body);
    if (!checked.ok) { sendJson(res, 422, { error: 'validation', issues: checked.issues }); return; }
    if (!(await assertTypeReferences(res, guildId, checked.value))) return;
    const result = await database.ticketTypes.create({ guildId, input: checked.value, actorId });
    if (!result.ok) { sendJson(res, 409, { error: result.code }); return; }
    sendJson(res, 201, { id: result.id, version: result.version });
  }

  async function handleUpdateType(req: IncomingMessage, res: ServerResponse, guildId: string, id: number, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, TYPE_BODY_MAX_BYTES);
    if (!read) return;
    if (!isRecord(read.body)) { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const { expectedVersion, ...fields } = read.body;
    if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const checked = validateTicketType(fields);
    if (!checked.ok) { sendJson(res, 422, { error: 'validation', issues: checked.issues }); return; }
    if (!(await assertTypeReferences(res, guildId, checked.value))) return;
    const result = await database.ticketTypes.update({ guildId, id, expectedVersion, input: checked.value, actorId });
    if (!result.ok) { sendJson(res, 409, { error: result.code }); return; }
    sendJson(res, 200, { id, version: result.version });
  }

  /** Apaga o tipo só quando nenhum botão ou opção de menu abre ticket dele: senão as funções quebrariam. */
  async function handleDeleteType(res: ServerResponse, guildId: string, id: number): Promise<void> {
    const components = await database.ticketTypes.usage(guildId, id);
    if (components.length > 0) { sendJson(res, 409, { error: 'in_use', components }); return; }
    const removed = await database.ticketTypes.remove(guildId, id);
    if (!removed) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, { ok: true });
  }

  async function handleListPanels(res: ServerResponse, guildId: string): Promise<void> {
    const rows = await database.ticketPanels.list(guildId);
    sendJson(res, 200, { items: rows.map((row) => ({ name: row.name, createdAt: row.createdAt.toISOString() })) });
  }

  /** Cria o menu do painel: um Component de menu com uma opção por tipo habilitado, cada uma abrindo o ticket dele. */
  async function createPanelSelect(guildId: string, panelName: string, options: PanelSelectOption[], actorId: string): Promise<PanelSelectResult> {
    let created: { id: number; version: number } | undefined;
    for (let attempt = 1; attempt <= PANEL_SELECT_NAME_ATTEMPTS && created === undefined; attempt += 1) {
      const name = attempt === 1 ? panelName : `${panelName}-${attempt}`;
      const result = await database.customActions.create({ kind: 'selects', guildId, name, actorId });
      if (result.ok) created = { id: result.id, version: result.version };
      else if (result.code === 'quota') return { ok: false, code: 'quota' };
    }
    if (created === undefined) return { ok: false, code: 'duplicate' };
    const saved = await database.customActionsConfig.saveSelect({
      guildId,
      id: created.id,
      expectedVersion: created.version,
      keepSelection: false,
      options: options.map((option) => ({ key: option.key, label: option.label, functions: [{ type: 'open_ticket', config: { ticketTypeId: option.ticketTypeId } }] })),
      actorId,
    });
    if (!saved.ok) {
      await removeSelect(guildId, created.id, actorId);
      throw new Error('ticket_panel_select_save_failed');
    }
    return { ok: true, id: created.id };
  }

  async function removeSelect(guildId: string, id: number, actorId: string): Promise<void> {
    await database.customActions.remove('selects', guildId, id, unlinkComponent, actorId);
  }

  /** Opções do menu: uma por tipo habilitado, com chave estável (`componentOption`) e valor único no menu. */
  function buildPanelOptions(types: TicketTypeRow[]): PanelSelectOption[] {
    const keys = new Set<string>();
    const values = new Set<string>();
    return types.map((type) => {
      let key = randomKey(8);
      while (keys.has(key)) key = randomKey(8);
      let value = `o${randomKey(7)}`;
      while (values.has(value)) value = `o${randomKey(7)}`;
      keys.add(key);
      values.add(value);
      return { key, value, label: type.name, ticketTypeId: type.id };
    });
  }

  async function handleCreatePanel(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, PANEL_BODY_MAX_BYTES);
    if (!read) return;
    if (!isRecord(read.body)) { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const { name, from, source } = read.body;
    if (typeof name !== 'string' || !TEMPLATE_NAME_PATTERN.test(name)) { sendJson(res, 422, { error: 'invalid_name' }); return; }

    let content: Record<string, unknown>;
    if (from === 'copy') {
      if (typeof source !== 'string') { sendJson(res, 422, { error: 'invalid_json' }); return; }
      const original = await templates.getTemplate(guildId, source);
      if (original === null) { sendJson(res, 404, { error: 'not_found' }); return; }
      content = original.content as Record<string, unknown>;
    } else if (from === 'default') {
      content = { embeds: [{ title: PANEL_TITLE, description: PANEL_DESCRIPTION, color: PANEL_COLOR }], components: [] };
      const enabled = (await database.ticketTypes.list(guildId)).filter((type) => type.enabled);
      if (enabled.length > 0) {
        // Os menus são criados antes do modelo: se o modelo falhar, o menu é apagado de volta (ver abaixo).
        const options = buildPanelOptions(enabled);
        const select = await createPanelSelect(guildId, name, options, actorId);
        if (!select.ok) { sendJson(res, 409, { error: select.code }); return; }
        content = {
          embeds: content.embeds,
          components: [{
            kind: 'select',
            menu: {
              customId: `kt:s:${randomKey(8)}`,
              placeholder: PANEL_PLACEHOLDER,
              component: select.id,
              options: options.map((option) => ({ label: option.label, value: option.value, componentOption: option.key })),
            },
          }],
        };
        await createTemplateOrRollback(res, guildId, name, content, actorId, select.id);
        return;
      }
    } else {
      sendJson(res, 422, { error: 'invalid_json' });
      return;
    }
    await createTemplateOrRollback(res, guildId, name, content, actorId, undefined);
  }

  /** Cria o modelo e marca como painel. Se o modelo falhar, apaga o menu criado para ele (`selectId`). */
  async function createTemplateOrRollback(res: ServerResponse, guildId: string, name: string, content: Record<string, unknown>, actorId: string, selectId: number | undefined): Promise<void> {
    try {
      await templates.createTemplate({ guildId, name, contentJson: JSON.stringify(content), actorId, folderId: null });
    } catch (error: unknown) {
      if (selectId !== undefined) await removeSelect(guildId, selectId, actorId);
      if (error instanceof TemplateAdminError) { const mapped = adminErrorResponse(error); sendJson(res, mapped.status, mapped.body); return; }
      throw error;
    }
    const marked = await database.ticketPanels.add({ guildId, templateName: name, actorId });
    if (!marked.ok) throw new Error('ticket_panel_mark_failed');
    sendJson(res, 201, { name });
  }

  /**
   * Monitoramento: lista paginada por (criação, id) decrescente. `before` é `<createdAt>|<id>` (o `next` da
   * resposta anterior); `status` e `type` filtram. Tickets em abertura (`opening`) ficam de fora.
   */
  async function handleListTickets(res: ServerResponse, guildId: string, search: string): Promise<void> {
    const params = new URLSearchParams(search);
    const invalid = (): void => sendJson(res, 422, { error: 'invalid_query' });

    const statusParam = params.get('status');
    if (statusParam !== null && statusParam !== 'open' && statusParam !== 'closed') { invalid(); return; }
    const typeParam = params.get('type');
    const typeId = typeParam === null ? undefined : parseId(typeParam);
    if (typeParam !== null && typeId === undefined) { invalid(); return; }
    const limitParam = params.get('limit');
    const limit = limitParam === null ? undefined : Number(limitParam);
    if (limitParam !== null && (!positiveIntPattern.test(limitParam) || (limit ?? 0) > MONITOR_LIMIT_MAX)) { invalid(); return; }

    let before: { createdAt: string; id: number } | undefined;
    const beforeParam = params.get('before');
    if (beforeParam !== null) {
      const [createdAt = '', rawId = ''] = beforeParam.split('|');
      const id = parseId(rawId);
      if (beforeParam.split('|').length !== 2 || Number.isNaN(Date.parse(createdAt)) || id === undefined) { invalid(); return; }
      // Vai ao banco como veio: o cursor precisa da precisão exata do `created_at`.
      before = { createdAt, id };
    }

    const page = await database.tickets.list(guildId, {
      ...(statusParam !== null ? { status: statusParam } : {}),
      ...(typeId !== undefined ? { typeId } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(before !== undefined ? { before } : {}),
    });
    const counts = await database.tickets.counts(guildId);
    sendJson(res, 200, {
      items: page.items.filter((ticket) => ticket.status !== 'opening').map(toTicketItem),
      next: page.next ? `${page.next.createdAt}|${page.next.id}` : null,
      counts,
    });
  }

  // Devolve true quando a rota é de tipos, painéis ou tickets e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string, search: string): boolean {
    const typeMatch = typesPath.exec(path);
    const panelMatch = panelsPath.exec(path);
    const ticketMatch = ticketsPath.exec(path);
    if (!typeMatch && !panelMatch && !ticketMatch) return false;
    const guildId = (typeMatch ?? panelMatch ?? ticketMatch)?.[1] ?? '';
    const run = (work: (discordId: string) => Promise<void>) => runForGuild(res, guildId, () => auth.getAuthorizedGuild(req, guildId), work);
    const requireOrigin = (): boolean => requireSameOrigin(req, res, config.siteUrl);

    if (ticketMatch) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleListTickets(res, guildId, search)); return true; }
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return true;
    }

    if (panelMatch) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleListPanels(res, guildId)); return true; }
      if (req.method === 'POST') {
        if (requireOrigin()) run((discordId) => handleCreatePanel(req, res, guildId, discordId));
        return true;
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST' }).end();
      return true;
    }

    const rawId = typeMatch?.[2];
    if (rawId === undefined) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleListTypes(res, guildId)); return true; }
      if (req.method === 'POST') {
        if (requireOrigin()) run((discordId) => handleCreateType(req, res, guildId, discordId));
        return true;
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST' }).end();
      return true;
    }

    const id = parseId(rawId);
    if (id === undefined) { sendJson(res, 404, { error: 'not_found' }); return true; }
    if (req.method === 'PUT') {
      if (requireOrigin()) run((discordId) => handleUpdateType(req, res, guildId, id, discordId));
      return true;
    }
    if (req.method === 'DELETE') {
      if (requireOrigin()) run(() => handleDeleteType(res, guildId, id));
      return true;
    }
    res.writeHead(405, { Allow: 'PUT, DELETE' }).end();
    return true;
  };

  return { handle };
}
