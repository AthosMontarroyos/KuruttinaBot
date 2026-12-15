/**
 * API de grupos de cargos (`/api/guilds/:guildId/role-groups`), consumida só pelo painel do site.
 * Autenticação e autorização por servidor vêm de `auth.ts` (`getAuthorizedGuild`). Cada cargo
 * enviado precisa existir no servidor e não ser gerenciado (bots e integrações) — conferido no
 * Discord com a mesma lista do seletor de cargos, não confiando no navegador.
 * As categorias dos grupos (`/api/guilds/:guildId/role-group-categories`) são pastas do painel e
 * moram aqui porque só existem para organizar os grupos.
 */
import { createDatabase } from '@kuruttina/database';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { isDiscordSnowflake, readJsonBody, rejectUnlessGuildAuthorized, requireSameOrigin, sendJson } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;

const MAX_ROLES_PER_GROUP = 25;
const MAX_NAME_LENGTH = 50;
const groupPath = /^\/api\/guilds\/([^/]+)\/role-groups(?:\/([^/]+))?$/u;
const categoryPath = /^\/api\/guilds\/([^/]+)\/role-group-categories(?:\/([^/]+))?$/u;
const MAX_CATEGORIES = 25;
const idPattern = /^[1-9][0-9]*$/u;

type ValidBody = { name: string; categoryId: number | null; roleIds: string[] };

/** Valida nome e cargos enviados. Devolve `null` quando o corpo é inválido. */
function parseBody(body: unknown): { ok: true; value: ValidBody } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'invalid_json' };
  const { name, roleIds, categoryId } = body as { name?: unknown; roleIds?: unknown; categoryId?: unknown };
  if (typeof name !== 'string') return { ok: false, error: 'invalid_group_name' };
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) return { ok: false, error: 'invalid_group_name' };
  // Ausente ou null = sem categoria. Qualquer outra coisa precisa ser um id inteiro positivo.
  if (categoryId !== undefined && categoryId !== null && !(typeof categoryId === 'number' && Number.isSafeInteger(categoryId) && categoryId > 0)) {
    return { ok: false, error: 'invalid_category' };
  }
  if (!Array.isArray(roleIds) || roleIds.length > MAX_ROLES_PER_GROUP || !roleIds.every(isDiscordSnowflake)) {
    return { ok: false, error: 'invalid_roles' };
  }
  if (new Set(roleIds).size !== roleIds.length) return { ok: false, error: 'duplicate_role' };
  return { ok: true, value: { name: trimmed, categoryId: categoryId ?? null, roleIds: roleIds as string[] } };
}

export function createRoleGroupsApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  function authorize(req: IncomingMessage, res: ServerResponse, guildId: string): { discordId: string } | undefined {
    return rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
  }

  /**
   * Confere que todos os cargos existem no servidor e podem ser dados à mão, sem permissão de administração ou
   * moderação (mesma lista do auto role). Responde o erro e devolve `false` se não.
   */
  async function assertAssignableRoles(res: ServerResponse, guildId: string, roleIds: readonly string[]): Promise<boolean> {
    if (roleIds.length === 0) return true;
    const result = await discord.listRoles(guildId);
    if (!result.ok) { sendJson(res, result.reason === 'bot_not_in_guild' ? 409 : 503, { error: result.reason }); return false; }
    const byId = new Map(result.items.map((role) => [role.id, role]));
    const roles = roleIds.map((roleId) => byId.get(roleId));
    if (roles.some((role) => role === undefined || role.managed)) { sendJson(res, 422, { error: 'invalid_roles' }); return false; }
    if (roles.some((role) => role?.dangerous)) { sendJson(res, 422, { error: 'dangerous_role' }); return false; }
    return true;
  }

  async function readBody(req: IncomingMessage, res: ServerResponse): Promise<ValidBody | undefined> {
    let body: unknown;
    try { body = await readJsonBody(req, 4_000); } catch { sendJson(res, 413, { error: 'too_large' }); return undefined; }
    const parsed = parseBody(body);
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.error }); return undefined; }
    return parsed.value;
  }

  /** Códigos de conflito do banco e de regra, conforme `database.roleGroups`. */
  function writeError(res: ServerResponse, code: string): void {
    const map: Record<string, [number, string]> = {
      quota: [409, 'quota'],
      invalid_category: [422, 'invalid_category'],
      mismatch: [409, 'mismatch'],
      duplicate: [409, 'duplicate'],
      duplicate_role: [422, 'duplicate_role'],
      conflict: [409, 'conflict'],
      not_found: [404, 'not_found'],
    };
    const [status, error] = map[code] ?? [503, 'unavailable'];
    sendJson(res, status, { error });
  }

  async function handleList(res: ServerResponse, guildId: string): Promise<void> {
    const items = await database.roleGroups.list(guildId);
    sendJson(res, 200, {
      items: items.map((group) => ({ ...group, createdAt: group.createdAt.toISOString(), updatedAt: group.updatedAt.toISOString() })),
    });
  }

  async function handleCreate(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    const body = await readBody(req, res);
    if (body === undefined) return;
    if (!(await assertAssignableRoles(res, guildId, body.roleIds))) return;
    const result = await database.roleGroups.create({ guildId, name: body.name, categoryId: body.categoryId, roleIds: body.roleIds, actorId });
    if (!result.ok) { writeError(res, result.code); return; }
    sendJson(res, 201, { id: result.id, version: 1 });
  }

  async function handleUpdate(req: IncomingMessage, res: ServerResponse, guildId: string, id: number, actorId: string): Promise<void> {
    let body: unknown;
    try { body = await readJsonBody(req, 4_000); } catch { sendJson(res, 413, { error: 'too_large' }); return; }
    const expectedVersion = (body as { expectedVersion?: unknown } | null)?.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      sendJson(res, 422, { error: 'invalid_json' });
      return;
    }
    const parsed = parseBody(body);
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.error }); return; }
    if (!(await assertAssignableRoles(res, guildId, parsed.value.roleIds))) return;
    const result = await database.roleGroups.update({
      guildId, id, expectedVersion, name: parsed.value.name, categoryId: parsed.value.categoryId, roleIds: parsed.value.roleIds, actorId,
    });
    if (!result.ok) { writeError(res, result.code); return; }
    sendJson(res, 200, { id, version: result.version });
  }

  async function handleDelete(res: ServerResponse, guildId: string, id: number): Promise<void> {
    const removed = await database.roleGroups.remove(guildId, id);
    if (!removed) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, { ok: true });
  }

  async function readCategoryName(req: IncomingMessage, res: ServerResponse): Promise<string | undefined> {
    let body: unknown;
    try { body = await readJsonBody(req, 1_000); } catch { sendJson(res, 413, { error: 'too_large' }); return undefined; }
    const name = (body as { name?: unknown } | null)?.name;
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) { sendJson(res, 422, { error: 'invalid_category_name' }); return undefined; }
    return trimmed;
  }

  async function handleCategoryList(res: ServerResponse, guildId: string): Promise<void> {
    const items = await database.roleGroupCategories.list(guildId);
    sendJson(res, 200, { items: items.map((category) => ({ ...category, createdAt: category.createdAt.toISOString() })) });
  }

  async function handleCategoryCreate(req: IncomingMessage, res: ServerResponse, guildId: string): Promise<void> {
    const name = await readCategoryName(req, res);
    if (name === undefined) return;
    const result = await database.roleGroupCategories.create({ guildId, name });
    if (!result.ok) { writeError(res, result.code); return; }
    sendJson(res, 201, { id: result.id });
  }

  async function handleCategoryRename(req: IncomingMessage, res: ServerResponse, guildId: string, id: number): Promise<void> {
    const name = await readCategoryName(req, res);
    if (name === undefined) return;
    const result = await database.roleGroupCategories.rename({ guildId, id, name });
    if (!result.ok) { writeError(res, result.code); return; }
    sendJson(res, 200, { id });
  }

  /** PUT na coleção: corpo `{ ids }` com todas as categorias do servidor na nova ordem. */
  async function handleCategoryReorder(req: IncomingMessage, res: ServerResponse, guildId: string): Promise<void> {
    let body: unknown;
    try { body = await readJsonBody(req, 1_000); } catch { sendJson(res, 413, { error: 'too_large' }); return; }
    const ids = (body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length > MAX_CATEGORIES || !ids.every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0)) {
      sendJson(res, 422, { error: 'invalid_json' });
      return;
    }
    const result = await database.roleGroupCategories.reorder({ guildId, ids: ids as number[] });
    if (!result.ok) { writeError(res, result.code); return; }
    sendJson(res, 200, { ok: true });
  }

  async function handleCategoryDelete(res: ServerResponse, guildId: string, id: number): Promise<void> {
    const removed = await database.roleGroupCategories.remove(guildId, id);
    if (!removed) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, { ok: true });
  }

  // Rotas das categorias; mesma autorização e checagem de Origin dos grupos.
  function handleCategories(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const match = categoryPath.exec(path);
    if (!match) return false;
    const [, guildId = '', id] = match;
    const run = (work: () => Promise<void>) => {
      if (authorize(req, res, guildId) === undefined) return;
      void work().catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
    };
    const requireOrigin = (): boolean => requireSameOrigin(req, res, config.siteUrl);

    if (id === undefined) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleCategoryList(res, guildId)); return true; }
      if (req.method === 'POST') { if (requireOrigin()) run(() => handleCategoryCreate(req, res, guildId)); return true; }
      if (req.method === 'PUT') { if (requireOrigin()) run(() => handleCategoryReorder(req, res, guildId)); return true; }
      res.writeHead(405, { Allow: 'GET, HEAD, POST, PUT' }).end();
      return true;
    }
    if (!idPattern.test(id)) { sendJson(res, 404, { error: 'not_found' }); return true; }
    const numericId = Number(id);
    if (req.method === 'PATCH') { if (requireOrigin()) run(() => handleCategoryRename(req, res, guildId, numericId)); return true; }
    if (req.method === 'DELETE') { if (requireOrigin()) run(() => handleCategoryDelete(res, guildId, numericId)); return true; }
    res.writeHead(405, { Allow: 'PATCH, DELETE' }).end();
    return true;
  }

  // Devolve true quando a rota é de grupos de cargos e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    if (categoryPath.test(path)) return handleCategories(req, res, path);
    const match = groupPath.exec(path);
    if (!match) return false;
    const [, guildId = '', id] = match;
    const run = (work: (discordId: string) => Promise<void>) => {
      const authorization = authorize(req, res, guildId);
      if (authorization === undefined) return;
      void work(authorization.discordId).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
    };
    const requireOrigin = (): boolean => requireSameOrigin(req, res, config.siteUrl);

    if (id === undefined) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleList(res, guildId)); return true; }
      if (req.method === 'POST') {
        if (requireOrigin()) run((discordId) => handleCreate(req, res, guildId, discordId));
        return true;
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST' }).end();
      return true;
    }

    if (!idPattern.test(id)) { sendJson(res, 404, { error: 'not_found' }); return true; }
    const numericId = Number(id);
    if (req.method === 'PUT') {
      if (requireOrigin()) run((discordId) => handleUpdate(req, res, guildId, numericId, discordId));
      return true;
    }
    if (req.method === 'DELETE') {
      if (requireOrigin()) run(() => handleDelete(res, guildId, numericId));
      return true;
    }
    res.writeHead(405, { Allow: 'PUT, DELETE' }).end();
    return true;
  };

  return { handle };
}
