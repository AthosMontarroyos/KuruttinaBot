import { apiRequest, type ApiMethod } from '../../../../lib/api-request.js';
/**
 * Cliente da API dos logs (`/api/guilds/:guildId/logs`). Mesmo formato de erro de `member-events-api.ts`: o código
 * vem do servidor e desconhecido vira `unknown`.
 */
export type LogConfig = { eventKey: string; enabled: boolean; channelId: string | null; version: number; updatedAt: string };

export type LogChange = { eventKey: string; expectedVersion: number | null; enabled: boolean; channelId: string | null };

export type SavedLog = { eventKey: string; version: number };

export type LogsErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'too_large'
  | 'invalid_event'
  | 'channel_required'
  | 'invalid_channel'
  | 'conflict'
  | 'bot_not_in_guild'
  | 'unavailable'
  | 'unknown';

export type LogsResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: LogsErrorCode; saved?: SavedLog[]; conflicts?: string[] };

const knownErrors: LogsErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'too_large', 'invalid_event', 'channel_required',
  'invalid_channel', 'conflict', 'bot_not_in_guild', 'unavailable',
];

async function request<T>(method: ApiMethod, guildId: string, body?: unknown): Promise<LogsResult<T>> {
  const result = await apiRequest<T, LogsErrorCode>(knownErrors, method, `/api/guilds/${encodeURIComponent(guildId)}/logs`, body);
  if (result.ok) return result;
  const { saved, conflicts } = result.body;
  return {
    ok: false,
    error: result.error,
    ...(Array.isArray(saved) ? { saved: saved as SavedLog[] } : {}),
    ...(Array.isArray(conflicts) ? { conflicts: conflicts as string[] } : {}),
  };
}

export function listLogs(guildId: string) {
  return request<{ items: LogConfig[] }>('GET', guildId);
}

export function saveLogs(guildId: string, changes: LogChange[]) {
  return request<{ saved: SavedLog[] }>('PUT', guildId, { changes });
}
