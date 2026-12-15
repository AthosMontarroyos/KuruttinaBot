import { apiRequest, type ApiMethod } from '../../../../lib/api-request.js';
/**
 * Cliente da API de entrada e saída (`/api/guilds/:guildId/member-events`). Mesmo formato de erro
 * de `role-groups-api.ts`: o código vem do servidor e desconhecido vira `unknown`.
 */
export type MemberEventKind = 'join' | 'leave';

export type MemberEvent = {
  event: MemberEventKind;
  enabled: boolean;
  channelId: string | null;
  ignoreBots: boolean;
  contentJson: string;
  version: number;
  updatedAt: string;
};

export type MemberEventInput = {
  expectedVersion: number | null;
  enabled: boolean;
  channelId: string | null;
  ignoreBots: boolean;
  contentJson: string;
};

export type ValidationDetail = { code: string; path: string; message: string };

export type MemberEventErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'too_large'
  | 'validation'
  | 'channel_required'
  | 'invalid_channel'
  | 'conflict'
  | 'bot_not_in_guild'
  | 'quota'
  | 'unavailable'
  | 'unknown';

export type MemberEventResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: MemberEventErrorCode; details?: ValidationDetail[] };

export type MemberEventTestInput = {
  channelId: string;
  contentJson: string;
};

const knownErrors: MemberEventErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'too_large', 'validation', 'channel_required',
  'invalid_channel', 'conflict', 'bot_not_in_guild', 'quota', 'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<MemberEventResult<T>> {
  const result = await apiRequest<T, MemberEventErrorCode>(knownErrors, method, path, body);
  if (result.ok) return result;
  const { details } = result.body;
  return Array.isArray(details) ? { ok: false, error: result.error, details: details as ValidationDetail[] } : { ok: false, error: result.error };
}

const base = (guildId: string) => `/api/guilds/${encodeURIComponent(guildId)}/member-events`;

export function listMemberEvents(guildId: string) {
  return request<{ items: MemberEvent[] }>('GET', base(guildId));
}

export function saveMemberEvent(guildId: string, event: MemberEventKind, input: MemberEventInput) {
  return request<{ event: MemberEventKind; version: number }>('PUT', `${base(guildId)}/${event}`, input);
}

/** Envia a mensagem de teste ao canal escolhido, sem salvar a configuração. */
export function testMemberEvent(guildId: string, event: MemberEventKind, input: MemberEventTestInput) {
  return request<{ ok: true }>('POST', `${base(guildId)}/${event}/test`, input);
}
