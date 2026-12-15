/**
 * API da importação de cargos pré-prontos (`/api/guilds/:guildId/role-preset-imports`), consumida só pelo painel do
 * site. O catálogo de cores é dado do repositório (`@kuruttina/role-presets`) e o painel o lê direto; esta API só
 * pede a criação dos cargos escolhidos e acompanha o andamento. Quem cria os cargos no Discord é o bot, pela fila no
 * banco: o site não escreve no Discord (ver `docs/decisions/role-presets.md`). Autenticação e autorização por
 * servidor vêm de `auth.ts` (`getAuthorizedGuild`). O nome e a cor de cada cargo vêm do catálogo, nunca do navegador:
 * o corpo traz só os ids escolhidos.
 */
import { createDatabase } from '@kuruttina/database';
import { ROLE_PRESET_LIMITS, findPresetCategory, presetColorToInt } from '@kuruttina/role-presets';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { readJsonBody, rejectUnlessGuildAuthorized, requireSameOrigin, sendJson } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;

/** Cargos por pedido: o banco aceita até 100; o catálogo inteiro tem bem menos. */
const MAX_ROLES_PER_IMPORT = 100;
const importPath = /^\/api\/guilds\/([^/]+)\/role-preset-imports(?:\/([^/]+))?$/u;
const reusablePath = /^\/api\/guilds\/([^/]+)\/role-preset-imports\/reusable-roles$/u;
const idPattern = /^[1-9][0-9]*$/u;

type ValidBody = { categoryId: string; roleIds: string[] };

const roleKey = (name: string, hex: string) => `${name}\u0000${hex.toLowerCase()}`;
const hexOf = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

function parseBody(body: unknown): { ok: true; value: ValidBody } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'invalid_json' };
  const { categoryId, roleIds } = body as { categoryId?: unknown; roleIds?: unknown };
  if (typeof categoryId !== 'string' || !findPresetCategory(categoryId)) return { ok: false, error: 'invalid_category' };
  if (!Array.isArray(roleIds) || roleIds.length === 0 || roleIds.length > MAX_ROLES_PER_IMPORT || !roleIds.every((id) => typeof id === 'string')) {
    return { ok: false, error: 'invalid_roles' };
  }
  if (new Set(roleIds).size !== roleIds.length) return { ok: false, error: 'duplicate_role' };
  return { ok: true, value: { categoryId, roleIds: roleIds as string[] } };
}

export function createRolePresetsApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  function authorize(req: IncomingMessage, res: ServerResponse, guildId: string): { discordId: string } | undefined {
    return rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
  }

  const serialize = (entry: Awaited<ReturnType<Database['rolePresetImports']['get']>> & object) => ({
    ...entry,
    createdAt: entry.createdAt.toISOString(),
    finishedAt: entry.finishedAt ? entry.finishedAt.toISOString() : null,
  });

  async function handleList(res: ServerResponse, guildId: string): Promise<void> {
    const items = await database.rolePresetImports.listRecent(guildId, 10);
    sendJson(res, 200, { items: items.map(serialize) });
  }

  /** Cargos do servidor que a importação reaproveita (o painel marca essas cores como “Já existe”). */
  async function handleReusable(res: ServerResponse, guildId: string): Promise<void> {
    const result = await discord.listReusableRoles(guildId);
    if (!result.ok) { sendJson(res, result.reason === 'bot_not_in_guild' ? 409 : 503, { error: result.reason }); return; }
    sendJson(res, 200, { items: result.items });
  }

  async function handleGet(res: ServerResponse, guildId: string, id: number): Promise<void> {
    const found = await database.rolePresetImports.get(guildId, id);
    if (!found) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, serialize(found));
  }

  async function handleCreate(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    let body: unknown;
    try { body = await readJsonBody(req, 8_000); } catch { sendJson(res, 413, { error: 'too_large' }); return; }
    const parsed = parseBody(body);
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.error }); return; }
    const category = findPresetCategory(parsed.value.categoryId);
    if (!category) { sendJson(res, 422, { error: 'invalid_category' }); return; }

    // Só ids do catálogo valem; a ordem é a do catálogo (família por família), não a do navegador.
    const chosen = new Set(parsed.value.roleIds);
    const items = category.families.flatMap((family) => family.roles
      .filter((role) => chosen.has(role.id))
      .map((role) => ({ key: role.id, familyKey: family.id, familyName: family.name, name: role.name, color: presetColorToInt(role.color), hex: role.color })));
    if (items.length !== chosen.size) { sendJson(res, 422, { error: 'invalid_roles' }); return; }

    // Gerenciar servidor dá acesso ao painel, mas criar cargos é de quem pode gerenciar cargos (item N11 da revisão).
    const permission = await discord.canManageRoles(guildId, actorId);
    if (!permission.ok) { sendJson(res, permission.reason === 'bot_not_in_guild' ? 409 : 503, { error: permission.reason }); return; }
    if (!permission.allowed) { sendJson(res, 403, { error: 'missing_manage_roles' }); return; }

    // O Discord aceita 250 cargos por servidor. Cargo que o bot reaproveita (mesma regra dele) não ocupa vaga; os
    // cargos que pedidos ainda abertos vão criar já estão reservados.
    const [listed, reusable, recent] = await Promise.all([discord.listRoles(guildId), discord.listReusableRoles(guildId), database.rolePresetImports.listRecent(guildId, 10)]);
    for (const result of [listed, reusable]) {
      if (!result.ok) { sendJson(res, result.reason === 'bot_not_in_guild' ? 409 : 503, { error: result.reason }); return; }
    }
    if (!listed.ok || !reusable.ok) return;
    const existing = new Set(reusable.items.map((role) => roleKey(role.name, role.color)));
    // Dois ou mais cargos iguais: o bot não escolhe um às cegas, então a cor não pode ser pedida.
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const role of reusable.items) {
      const key = roleKey(role.name, role.color);
      if (seen.has(key)) repeated.add(key); else seen.add(key);
    }
    if (items.some((item) => repeated.has(roleKey(item.name, item.hex)))) { sendJson(res, 409, { error: 'repeated_role' }); return; }
    const missing = items.filter((item) => !existing.has(roleKey(item.name, item.hex))).length;
    const reserved = recent
      .filter((entry) => entry.status === 'pending' || entry.status === 'processing')
      .flatMap((entry) => entry.items)
      .filter((item) => item.status === 'pending' && !existing.has(roleKey(item.name, hexOf(item.color)))).length;
    const free = ROLE_PRESET_LIMITS.rolesPerGuild - (listed.items.length + 1) - reserved;
    if (missing > free) { sendJson(res, 409, { error: 'role_limit', free: Math.max(free, 0) }); return; }

    const result = await database.rolePresetImports.create({
      guildId, categoryKey: category.id, categoryName: category.name, requestedBy: actorId,
      items: items.map(({ hex: _hex, ...item }) => item),
    });
    if (!result.ok) {
      sendJson(res, result.code === 'quota' ? 409 : 422, { error: result.code === 'quota' ? 'quota' : 'invalid_roles' });
      return;
    }
    sendJson(res, 202, { id: result.id });
  }

  // Devolve true quando a rota é da importação de cargos pré-prontos e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const reusableMatch = reusablePath.exec(path);
    if (reusableMatch) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true; }
      const reusableGuild = reusableMatch[1] ?? '';
      if (authorize(req, res, reusableGuild) === undefined) return true;
      void handleReusable(res, reusableGuild).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
      return true;
    }
    const match = importPath.exec(path);
    if (!match) return false;
    const [, guildId = '', id] = match;
    const run = (work: (discordId: string) => Promise<void>) => {
      const authorization = authorize(req, res, guildId);
      if (authorization === undefined) return;
      void work(authorization.discordId).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
    };

    if (id === undefined) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleList(res, guildId)); return true; }
      if (req.method === 'POST') {
        if (requireSameOrigin(req, res, config.siteUrl)) run((discordId) => handleCreate(req, res, guildId, discordId));
        return true;
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST' }).end();
      return true;
    }
    if (!idPattern.test(id)) { sendJson(res, 404, { error: 'not_found' }); return true; }
    if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleGet(res, guildId, Number(id))); return true; }
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return true;
  };

  return { handle };
}
