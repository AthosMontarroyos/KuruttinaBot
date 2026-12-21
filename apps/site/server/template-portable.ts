/**
 * Exportar e importar modelos com seus Components (`/api/guilds/:guildId/template-bundles`), consumida só pelo painel.
 * - `GET  .../template-bundles/:name`: baixa o pacote (modelo, modelos citados, botões e menus) do servidor aberto.
 * - `POST .../template-bundles`: importa um arquivo no servidor aberto (`preview` só mostra o que aconteceria).
 * - `POST .../template-bundles/:name/transfer`: monta o pacote e importa direto em outro servidor da pessoa onde o bot está.
 * O pacote não leva nada do servidor de origem que não valha no destino (veja `@kuruttina/message-templates/portable`); a
 * gravação é uma transação só (`database.templateImport`). Autorização por servidor vem de `auth.ts`.
 */
import { createDatabase } from '@kuruttina/database';
import { countTemplateComponents, extractComponents, TEMPLATE_NAME_PATTERN, type MessageTemplate } from '@kuruttina/message-templates';
import {
  bindComponents,
  buildBundle,
  citedTemplateNames,
  componentIdsOf,
  MAX_BUNDLE_COMPONENTS,
  MAX_BUNDLE_TEMPLATES,
  parseBundle,
  planImport,
  validatePlan,
  type Bundle,
  type ImportPlan,
  type PortableFunction,
  type PortableOption,
} from '@kuruttina/message-templates/portable';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { isDiscordSnowflake, readJsonBodyOrRespond, rejectUnlessGuildAuthorized, requireSameOrigin, sendJson, sendUnavailable } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;

const route = /^\/api\/guilds\/([^/]+)\/template-bundles(?:\/([^/]+)(?:\/(transfer))?)?$/u;
const namePattern = TEMPLATE_NAME_PATTERN;
/** O arquivo vai como texto dentro do JSON do pedido: com as aspas escapadas, cabe com folga em 1,5 MB. */
const IMPORT_BODY_BYTES = 1_500_000;
const LIST_PAGE_SIZE = 25;
const MAX_LIST_PAGES = 40;

type SourceButton = { id: number; name: string; functions: PortableFunction[] };
type SourceSelect = { id: number; name: string; keepSelection: boolean; options: PortableOption[] };

/** Falhas da montagem do pacote: viram 404 (modelo some) ou 422 (passa dos limites do pacote). */
class BundleBuildError extends Error {
  constructor(readonly status: 404 | 422, readonly code: 'not_found' | 'too_large') {
    super(code);
    this.name = 'BundleBuildError';
  }
}

export function createPortableApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  /** Lê o modelo pedido, os que ele cita (as ações antigas e as funções dos Components) e os Components, e monta o pacote. */
  async function buildFor(guildId: string, name: string): Promise<Bundle> {
    const templates: Array<{ name: string; content: unknown }> = [];
    const buttons = new Map<number, SourceButton>();
    const selects = new Map<number, SourceSelect>();
    const queue = [name];
    const seen = new Set(queue);
    while (queue.length > 0) {
      const current = queue.shift() as string;
      const record = await database.templates.get(guildId, current);
      if (record === null) {
        if (templates.length === 0) throw new BundleBuildError(404, 'not_found');
        continue;
      }
      if (templates.length >= MAX_BUNDLE_TEMPLATES) throw new BundleBuildError(422, 'too_large');
      templates.push({ name: current, content: record.content });
      const ids = componentIdsOf(record.content);
      const functions: PortableFunction[] = [];
      for (const id of ids.buttons) {
        if (!buttons.has(id)) {
          const found = await database.customActionsConfig.getButton(guildId, id);
          if (found !== null) buttons.set(id, { id, name: found.name, functions: found.functions });
        }
        functions.push(...(buttons.get(id)?.functions ?? []));
      }
      for (const id of ids.selects) {
        if (!selects.has(id)) {
          const found = await database.customActionsConfig.getSelect(guildId, id);
          if (found !== null) selects.set(id, { id, name: found.name, keepSelection: found.keepSelection, options: found.options });
        }
        for (const option of selects.get(id)?.options ?? []) functions.push(...option.functions);
      }
      for (const cited of citedTemplateNames(record.content, functions)) {
        if (!seen.has(cited)) { seen.add(cited); queue.push(cited); }
      }
    }
    if (buttons.size > MAX_BUNDLE_COMPONENTS || selects.size > MAX_BUNDLE_COMPONENTS) throw new BundleBuildError(422, 'too_large');
    return buildBundle({ templates, buttons, selects });
  }

  /** Nomes de todos os modelos do servidor, página a página. */
  async function templateNames(guildId: string): Promise<Set<string>> {
    const names = new Set<string>();
    let after: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const items = await database.templates.list(guildId, after === undefined ? { limit: LIST_PAGE_SIZE } : { limit: LIST_PAGE_SIZE, after });
      for (const item of items) names.add(item.name);
      if (items.length < LIST_PAGE_SIZE) break;
      after = items[items.length - 1]?.name;
    }
    return names;
  }

  /** Emojis personalizados que o destino pode usar: os dele e os dos servidores em comum da pessoa. */
  async function usableEmojiIds(req: IncomingMessage, targetGuildId: string): Promise<Set<string>> {
    const ids = new Set<string>();
    const guilds = new Set([targetGuildId, ...(await auth.getCommonGuilds(req)).map((guild) => guild.id)]);
    const lists = await Promise.all([...guilds].map((id) => discord.listEmojis(id)));
    for (const list of lists) if (list.ok) for (const emoji of list.items) ids.add(emoji.id);
    return ids;
  }

  /** Planeja, valida e (sem `preview`) grava o pacote no servidor de destino. Responde ao pedido. */
  async function importInto(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string, bundle: Bundle, name: string, preview: boolean): Promise<void> {
    const [takenTemplates, buttons, selects, allowedEmojiIds] = await Promise.all([
      templateNames(guildId),
      database.customActions.list('buttons', guildId),
      database.customActions.list('selects', guildId),
      usableEmojiIds(req, guildId),
    ]);
    const planned = planImport(bundle, {
      name,
      takenTemplates,
      takenButtons: new Set(buttons.map((item) => item.name)),
      takenSelects: new Set(selects.map((item) => item.name)),
      allowedEmojiIds,
    });
    if (!planned.ok) { sendJson(res, planned.code === 'duplicate' ? 409 : 422, { error: planned.code }); return; }
    const plan: ImportPlan = planned.plan;
    const problems = validatePlan(plan);
    if (problems.length > 0) { sendJson(res, 422, { error: 'validation', details: problems.slice(0, 5) }); return; }
    const summary = { templates: plan.templates.map((template) => template.name), buttons: plan.buttons.length, selects: plan.selects.length };
    if (preview) { sendJson(res, 200, { preview: true, name, summary, report: plan.report }); return; }

    const result = await database.templateImport.importBundle({
      guildId,
      actorId,
      buttons: plan.buttons,
      selects: plan.selects,
      templates: plan.templates.map((template) => ({ name: template.name, content: template.content })),
      prepare: (content, ids) => {
        const bound = bindComponents(content as Record<string, unknown>, ids) as unknown as MessageTemplate;
        const usage = countTemplateComponents(bound);
        return { content: bound, buttonCount: usage.buttons, menuCount: usage.menus, components: extractComponents(bound) };
      },
    });
    if (!result.ok) {
      sendJson(res, 409, { error: result.code === 'quota' ? 'quota' : result.code === 'duplicate' ? 'duplicate' : 'conflict' });
      return;
    }
    sendJson(res, 201, { name, summary, report: plan.report });
  }

  async function handleExport(res: ServerResponse, guildId: string, name: string): Promise<void> {
    try {
      const bundle = await buildFor(guildId, name);
      sendJson(res, 200, bundle, {
        'Content-Disposition': `attachment; filename="${name}.kuruttina.json"`,
        'X-Content-Type-Options': 'nosniff',
      });
    } catch (error: unknown) {
      if (error instanceof BundleBuildError) { sendJson(res, error.status, { error: error.code }); return; }
      throw error;
    }
  }

  async function handleImport(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, IMPORT_BODY_BYTES);
    if (!read) return;
    const body = read.body as { fileJson?: unknown; name?: unknown; preview?: unknown } | null | undefined;
    if (typeof body !== 'object' || body === null || typeof body.fileJson !== 'string' || typeof body.name !== 'string') { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const parsed = parseBundle(body.fileJson);
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.code === 'invalid_template' ? 'invalid_template' : parsed.code }); return; }
    await importInto(req, res, guildId, actorId, parsed.bundle, body.name, body.preview === true);
  }

  async function handleTransfer(req: IncomingMessage, res: ServerResponse, guildId: string, name: string, actorId: string): Promise<void> {
    const read = await readJsonBodyOrRespond(req, res, 4_000);
    if (!read) return;
    const body = read.body as { targetGuildId?: unknown; name?: unknown; preview?: unknown } | null | undefined;
    if (typeof body !== 'object' || body === null || !isDiscordSnowflake(body.targetGuildId)) { sendJson(res, 422, { error: 'invalid_json' }); return; }
    const targetGuildId = body.targetGuildId;
    const targetName = body.name === undefined ? name : body.name;
    if (typeof targetName !== 'string') { sendJson(res, 422, { error: 'invalid_json' }); return; }
    // O destino precisa ser outro servidor que a pessoa administra e onde o bot está.
    const common = await auth.getCommonGuilds(req);
    if (targetGuildId === guildId || !common.some((guild) => guild.id === targetGuildId)) { sendJson(res, 404, { error: 'not_found' }); return; }
    let bundle: Bundle;
    try {
      bundle = await buildFor(guildId, name);
    } catch (error: unknown) {
      if (error instanceof BundleBuildError) { sendJson(res, error.status, { error: error.code }); return; }
      throw error;
    }
    // Ida e volta pelo leitor do arquivo: o destino recebe só o que o formato aceita, como numa importação de arquivo.
    const parsed = parseBundle(JSON.stringify(bundle));
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.code }); return; }
    await importInto(req, res, targetGuildId, actorId, parsed.bundle, targetName, body.preview === true);
  }

  // Devolve true quando a rota é de pacotes e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const match = route.exec(path);
    if (!match) return false;
    const [, guildId = '', name, action] = match;
    void (async () => {
      const authorized = rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
      if (!authorized) return;
      try {
        if (name !== undefined && !namePattern.test(name)) { sendJson(res, 404, { error: 'not_found' }); return; }
        if (name !== undefined && action === undefined) {
          if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
          await handleExport(res, guildId, name);
          return;
        }
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
        if (!requireSameOrigin(req, res, config.siteUrl)) return;
        if (name === undefined) await handleImport(req, res, guildId, authorized.discordId);
        else await handleTransfer(req, res, guildId, name, authorized.discordId);
      } catch (error: unknown) {
        sendUnavailable(res, error);
      }
    })();
    return true;
  };

  return { handle };
}
