/**
 * API dos logs do servidor (`/api/guilds/:guildId/logs`), consumida só pelo painel do site. Autenticação e
 * autorização por servidor vêm de `auth.ts` (`getAuthorizedGuild`). Cada evento tem seu interruptor e seu canal em
 * `bot_private.guild_log_events`; o painel agrupa por categoria, mas grava o canal de cada evento. O canal é
 * conferido no Discord com a mesma lista do seletor de canais. O PUT grava várias alterações de uma vez, cada
 * uma com a versão esperada; as que perderam a corrida voltam em `conflicts` e as demais são gravadas.
 */
import { createDatabase } from '@kuruttina/database';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { readSiteConfig } from './config.js';
import type { DiscordBot } from './discord.js';
import { isDiscordSnowflake, readJsonBody, rejectUnlessGuildAuthorized, requireSameOrigin, sendJson } from './http-utils.js';
import { isLogEventKey } from './log-events.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
type Auth = Awaited<ReturnType<typeof createAuth>>;
type Database = ReturnType<typeof createDatabase>;

const MAX_BODY_BYTES = 40_000;
const MAX_CHANGES = 100;
const logsPath = /^\/api\/guilds\/([^/]+)\/logs$/u;

type Change = { eventKey: string; expectedVersion: number | null; enabled: boolean; channelId: string | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Confere os tipos de cada alteração. Devolve `undefined` quando algo está fora do formato. */
function parseChanges(body: unknown): Change[] | undefined {
  if (!isRecord(body) || !Array.isArray(body.changes) || body.changes.length === 0 || body.changes.length > MAX_CHANGES) return undefined;
  const changes: Change[] = [];
  for (const item of body.changes as unknown[]) {
    if (!isRecord(item)) return undefined;
    const { eventKey, expectedVersion, enabled, channelId } = item;
    const versionOk = expectedVersion === null || (typeof expectedVersion === 'number' && Number.isInteger(expectedVersion) && expectedVersion >= 1);
    if (typeof eventKey !== 'string' || !versionOk || typeof enabled !== 'boolean' || !(channelId === null || typeof channelId === 'string')) return undefined;
    changes.push({ eventKey, expectedVersion: expectedVersion as number | null, enabled, channelId: channelId as string | null });
  }
  return changes;
}

export function createLogsApi(config: SiteConfig, auth: Auth, database: Database, discord: DiscordBot) {
  async function handleList(res: ServerResponse, guildId: string): Promise<void> {
    const rows = await database.guildLogs.list(guildId);
    sendJson(res, 200, {
      items: rows.filter((row) => isLogEventKey(row.eventKey)).map((row) => ({
        eventKey: row.eventKey,
        enabled: row.enabled,
        channelId: row.channelId,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  }

  async function handleUpdate(req: IncomingMessage, res: ServerResponse, guildId: string, actorId: string): Promise<void> {
    let body: unknown;
    try { body = await readJsonBody(req, MAX_BODY_BYTES); } catch (error: unknown) {
      if (error instanceof Error && error.message === 'body_too_large') sendJson(res, 413, { error: 'too_large' });
      else sendJson(res, 422, { error: 'invalid_json' });
      return;
    }
    const changes = parseChanges(body);
    if (changes === undefined) { sendJson(res, 422, { error: 'invalid_json' }); return; }

    const seen = new Set<string>();
    for (const change of changes) {
      if (!isLogEventKey(change.eventKey) || seen.has(change.eventKey)) { sendJson(res, 422, { error: 'invalid_event' }); return; }
      seen.add(change.eventKey);
      if (change.enabled && change.channelId === null) { sendJson(res, 422, { error: 'channel_required' }); return; }
      if (change.channelId !== null && !isDiscordSnowflake(change.channelId)) { sendJson(res, 422, { error: 'invalid_channel' }); return; }
    }

    const channelIds = new Set(changes.flatMap((change) => (change.channelId === null ? [] : [change.channelId])));
    if (channelIds.size > 0) {
      const result = await discord.listChannels(guildId);
      if (!result.ok) { sendJson(res, result.reason === 'bot_not_in_guild' ? 409 : 503, { error: result.reason }); return; }
      const known = new Set(result.items.map((channel) => channel.id));
      if ([...channelIds].some((id) => !known.has(id))) { sendJson(res, 422, { error: 'invalid_channel' }); return; }
    }

    const saved: { eventKey: string; version: number }[] = [];
    const conflicts: string[] = [];
    for (const change of changes) {
      const result = await database.guildLogs.save({ guildId, ...change, actorId });
      // Versão diferente da esperada: outra edição gravou antes. O painel recarrega e tenta de novo.
      if (result.ok) saved.push({ eventKey: change.eventKey, version: result.version });
      else conflicts.push(change.eventKey);
    }
    if (conflicts.length > 0) { sendJson(res, 409, { error: 'conflict', saved, conflicts }); return; }
    sendJson(res, 200, { saved });
  }

  // Devolve true quando a rota é a dos logs e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const match = logsPath.exec(path);
    if (!match) return false;
    const guildId = match[1] ?? '';
    const run = (work: (discordId: string) => Promise<void>) => {
      const authorization = rejectUnlessGuildAuthorized(res, guildId, () => auth.getAuthorizedGuild(req, guildId));
      if (authorization === undefined) return;
      void work(authorization.discordId).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: 'unavailable' }); });
    };
    if (req.method === 'GET' || req.method === 'HEAD') { run(() => handleList(res, guildId)); return true; }
    if (req.method === 'PUT') {
      if (requireSameOrigin(req, res, config.siteUrl)) run((discordId) => handleUpdate(req, res, guildId, discordId));
      return true;
    }
    res.writeHead(405, { Allow: 'GET, HEAD, PUT' }).end();
    return true;
  };

  return { handle };
}
