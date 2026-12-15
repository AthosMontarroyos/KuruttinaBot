import { apiRequest, type ApiMethod } from '../../../../lib/api-request.js';
/**
 * Cliente da API de auto role (`/api/guilds/:guildId/auto-role`). Mesmo formato de erro de
 * `member-events-api.ts`: o código vem do servidor e desconhecido vira `unknown`.
 */
export type AutoRoleTarget = 'member' | 'bot';

export type AutoRole = {
  target: AutoRoleTarget;
  enabled: boolean;
  roleIds: string[];
  waitForRules: boolean;
  version: number;
  updatedAt: string;
};

export type AutoRoleInput = {
  expectedVersion: number | null;
  enabled: boolean;
  roleIds: string[];
  waitForRules: boolean;
};

export type AutoRoleErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'too_large'
  | 'invalid_roles'
  | 'duplicate_role'
  | 'roles_required'
  | 'dangerous_role'
  | 'conflict'
  | 'bot_not_in_guild'
  | 'unavailable'
  | 'unknown';

export type AutoRoleResult<T> = { ok: true; data: T } | { ok: false; error: AutoRoleErrorCode };

const knownErrors: AutoRoleErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'too_large', 'invalid_roles', 'duplicate_role',
  'roles_required', 'dangerous_role', 'conflict', 'bot_not_in_guild', 'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<AutoRoleResult<T>> {
  const result = await apiRequest<T, AutoRoleErrorCode>(knownErrors, method, path, body);
  return result.ok ? result : { ok: false, error: result.error };
}

const base = (guildId: string) => `/api/guilds/${encodeURIComponent(guildId)}/auto-role`;

export function listAutoRoles(guildId: string) {
  return request<{ items: AutoRole[] }>('GET', base(guildId));
}

export function saveAutoRole(guildId: string, target: AutoRoleTarget, input: AutoRoleInput) {
  return request<{ target: AutoRoleTarget; version: number }>('PUT', `${base(guildId)}/${target}`, input);
}
