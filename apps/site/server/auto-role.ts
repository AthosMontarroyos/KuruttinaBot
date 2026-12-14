/**
 * API dos cargos entregues a quem entra no servidor (`/api/guilds/:guildId/auto-role`), consumida só pelo painel do
 * site. Há uma configuração por alvo: `member` (pessoas) e `bot`. Autenticação e autorização por servidor vêm de
 * `auth.ts` (`getAuthorizedGuild`). Cada cargo enviado é conferido no Discord com a mesma lista do seletor de
 * cargos: precisa existir, não ser gerenciado (bots e integrações) nem ter permissão de administração. O bot repete
 * essas conferências e a da hierarquia na hora de entregar (o site não sabe qual é o cargo mais alto do bot).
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

const TARGETS = ['member', 'bot'] as const;
type Target = (typeof TARGETS)[number];

const MAX_ROLES = 25;
const autoRolePath = /^\/api\/guilds\/([^/]+)\/auto-role(?:\/([^/]+))?$/u;

type Envelope = { expectedVersion: number | null; enabled: boolean; roleIds: string[]; waitForRules: boolean };

function isTarget(value: string): value is Target {
  return (TARGETS as readonly string[]).includes(value);
}

/** Confere os tipos do corpo do PUT. Devolve o código do erro quando algum campo não serve. */
function parseEnvelope(body: unknown): { ok: true; value: Envelope } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'invalid_json' };
  const { expectedVersion, enabled, roleIds, waitForRules } = body as Record<string, unknown>;
  const versionOk = expectedVersion === null || (typeof expectedVersion === 'number' && Number.isInteger(expectedVersion) && expectedVersion >= 1);
  if (!versionOk || typeof enabled !== 'boolean' || typeof waitForRules !== 'boolean') return { ok: false, error: 'invalid_json' };
  if (!Array.isArray(roleIds) || roleIds.length > MAX_ROLES || !roleIds.every(isDiscordSnowflake)) return { ok: false, error: 'invalid_roles' };
  if (new Set(roleIds).size !== roleIds.length) return { ok: false, error: 'duplicate_role' };
  return { ok: true, value: { expectedVersion: expectedVersion as number | null, enabled, roleIds: roleIds as string[], waitForRules } };
}

export function createAutoRoleApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  function authorize(req: IncomingMessage, res: ServerResponse, guildId: string): { discordId: string } | undefined {
    return rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
  }

  /** Confere cada cargo na lista do Discord. Responde o erro e devolve `false` se algum não serve. */
  async function assertDeliverableRoles(res: ServerResponse, guildId: string, roleIds: readonly string[]): Promise<boolean> {
    if (roleIds.length === 0) return true;
    const result = await discord.listRoles(guildId);
    if (!result.ok) { sendJson(res, result.reason === 'bot_not_in_guild' ? 409 : 503, { error: result.reason }); return false; }
    const byId = new Map(result.items.map((role) => [role.id, role]));
    const roles = roleIds.map((roleId) => byId.get(roleId));
    if (roles.some((role) => role === undefined || role.managed)) { sendJson(res, 422, { error: 'invalid_roles' }); return false; }
    if (roles.some((role) => role?.dangerous)) { sendJson(res, 422, { error: 'dangerous_role' }); return false; }
    return true;
  }

  async function handleList(res: ServerResponse, guildId: string): Promise<void> {
    const rows = await database.autoRoles.list(guildId);
    sendJson(res, 200, {
      items: rows.map((row) => ({
        target: row.target,
        enabled: row.enabled,
        roleIds: row.roleIds,
        waitForRules: row.waitForRules,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  }

  async function handleUpdate(req: IncomingMessage, res: ServerResponse, guildId: string, target: Target, actorId: string): Promise<void> {
    let body: unknown;
    try { body = await readJsonBody(req, 4_000); } catch (error: unknown) {
      if (error instanceof Error && error.message === 'body_too_large') sendJson(res, 413, { error: 'too_large' });
      else sendJson(res, 422, { error: 'invalid_json' });
      return;
    }
    const parsed = parseEnvelope(body);
    if (!parsed.ok) { sendJson(res, 422, { error: parsed.error }); return; }
    const { expectedVersion, enabled, roleIds, waitForRules } = parsed.value;
    // Ligado sem cargo não tem o que entregar.
    if (enabled && roleIds.length === 0) { sendJson(res, 422, { error: 'roles_required' }); return; }
    if (!(await assertDeliverableRoles(res, guildId, roleIds))) return;

    const result = await database.autoRoles.save({
      guildId, target, expectedVersion, enabled, roleIds,
      // Bots não passam pela triagem de regras: o valor guardado é sempre o padrão.
      waitForRules: target === 'member' ? waitForRules : true,
      actorId,
    });
    // Versão diferente da esperada: outra edição gravou antes. O painel recarrega e tenta de novo.
    if (!result.ok) { sendJson(res, 409, { error: 'conflict' }); return; }
    sendJson(res, 200, { target, version: result.version });
  }

  // Devolve true quando a rota é de auto role e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const match = autoRolePath.exec(path);
    if (!match) return false;
    const [, guildId = '', target] = match;
    const run = (work: (discordId: string) => Promise<void>) => {
      const authorization = authorize(req, res, guildId);
      if (authorization === undefined) return;
      void work(authorization.discordId).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
    };

    if (target === undefined) {
      if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleList(res, guildId)); return true; }
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return true;
    }
    if (!isTarget(target)) { sendJson(res, 404, { error: 'not_found' }); return true; }
    if (req.method === 'PUT') {
      if (requireSameOrigin(req, res, config.siteUrl)) run((discordId) => handleUpdate(req, res, guildId, target, discordId));
      return true;
    }
    res.writeHead(405, { Allow: 'PUT' }).end();
    return true;
  };

  return { handle };
}
