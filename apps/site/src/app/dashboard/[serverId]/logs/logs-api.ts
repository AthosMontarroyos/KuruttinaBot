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

async function request<T>(method: 'GET' | 'PUT', guildId: string, body?: unknown): Promise<LogsResult<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/guilds/${encodeURIComponent(guildId)}/logs`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, error: 'unavailable' };
  }
  try {
    const json = (await response.json()) as T & { error?: string; saved?: SavedLog[]; conflicts?: string[] };
    if (response.ok) return { ok: true, data: json };
    const error = knownErrors.find((known) => known === json.error) ?? 'unknown';
    return {
      ok: false,
      error,
      ...(Array.isArray(json.saved) ? { saved: json.saved } : {}),
      ...(Array.isArray(json.conflicts) ? { conflicts: json.conflicts } : {}),
    };
  } catch {
    return { ok: false, error: 'unavailable' };
  }
}

export function listLogs(guildId: string) {
  return request<{ items: LogConfig[] }>('GET', guildId);
}

export function saveLogs(guildId: string, changes: LogChange[]) {
  return request<{ saved: SavedLog[] }>('PUT', guildId, { changes });
}
