/**
 * Reconfere, antes de qualquer alteração em `/api/guilds/:guildId/...`, se quem está logado ainda administra o
 * servidor. A lista de servidores da sessão é tirada no login e pode ter dias; quem perdeu a permissão, foi expulso
 * ou banido não pode mais salvar nada. A leitura é pelo token do bot, com o cache curto de `discord.ts`.
 * Leituras (GET/HEAD) seguem só pela sessão.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DiscordBot } from './discord.js';
import { isDiscordSnowflake, requestIdOf, sendDiscordFailure, sendJson, type GuildAuthorization } from './http-utils.js';
import { siteLog } from './log.js';

const guildApiPath = /^\/api\/guilds\/([^/]+)\//u;
const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createManagerCheck(
  config: { readonly botToken: string | undefined; readonly devMock: unknown },
  auth: { getAuthorizedGuild(req: IncomingMessage, guildId: string): GuildAuthorization },
  discord: Pick<DiscordBot, 'canManageGuild'>,
) {
  /** Devolve true quando a alteração foi recusada e já respondida. */
  return async function rejectRevokedManager(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    if (readMethods.has(req.method ?? 'GET')) return false;
    const guildId = guildApiPath.exec(path)?.[1];
    if (guildId === undefined || !isDiscordSnowflake(guildId)) return false;
    const authorization = auth.getAuthorizedGuild(req, guildId);
    // Sem sessão ou sem o servidor na sessão: o módulo da rota responde 401/404 como sempre.
    if (authorization.status !== 'ok') return false;
    // Só o login de teste local roda sem token do bot; em produção, sem como conferir, a alteração não passa.
    if (!config.botToken && config.devMock) return false;
    const permission = await discord.canManageGuild(guildId, authorization.discordId);
    if (permission.ok && permission.allowed) return false;
    req.resume();
    if (!permission.ok) { sendDiscordFailure(res, permission.reason); return true; }
    siteLog('warn', 'site_manager_revoked', { requestId: requestIdOf(res) ?? null });
    sendJson(res, 404, { error: 'not_found' });
    return true;
  };
}
