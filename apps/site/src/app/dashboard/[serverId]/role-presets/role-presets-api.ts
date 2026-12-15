import { apiRequest, type ApiMethod } from '../../../../lib/api-request.js';
/**
 * Cliente da API de importação de cargos pré-prontos (`/api/guilds/:guildId/role-preset-imports`). Mesmo formato de
 * erro de `role-groups-api.ts`: o código vem do servidor e desconhecido vira `unknown`. O corpo do pedido leva só os
 * ids do catálogo; nome e cor são do catálogo e o servidor os põe sozinho.
 */
export type ImportStatus = 'pending' | 'processing' | 'done' | 'partial' | 'failed';
export type ImportItemStatus = 'pending' | 'created' | 'failed';

export type ImportItem = {
  key: string;
  familyKey: string;
  familyName: string;
  name: string;
  color: number;
  status: ImportItemStatus;
  roleId: string | null;
  grouped: boolean;
  error: string | null;
};

export type RolePresetImport = {
  id: number;
  categoryKey: string;
  categoryName: string;
  status: ImportStatus;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  items: ImportItem[];
};

export type RolePresetErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'invalid_category'
  | 'invalid_roles'
  | 'duplicate_role'
  | 'repeated_role'
  | 'role_limit'
  | 'quota'
  | 'too_large'
  | 'bot_not_in_guild'
  | 'missing_manage_roles'
  | 'unavailable'
  | 'unknown';

export type RolePresetResult<T> = { ok: true; data: T } | { ok: false; error: RolePresetErrorCode; free?: number };

const knownErrors: RolePresetErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'invalid_category', 'invalid_roles', 'duplicate_role', 'repeated_role',
  'role_limit', 'quota', 'too_large', 'bot_not_in_guild', 'missing_manage_roles', 'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<RolePresetResult<T>> {
  const result = await apiRequest<T, RolePresetErrorCode>(knownErrors, method, path, body);
  if (result.ok) return result;
  const { free } = result.body;
  return typeof free === 'number' ? { ok: false, error: result.error, free } : { ok: false, error: result.error };
}

const base = (guildId: string) => `/api/guilds/${encodeURIComponent(guildId)}/role-preset-imports`;

export function listRolePresetImports(guildId: string) {
  return request<{ items: RolePresetImport[] }>('GET', base(guildId));
}

/** Cargos do servidor que a importação reaproveita em vez de criar outro (nome e cor `#rrggbb`). */
export function listReusableRoles(guildId: string) {
  return request<{ items: { name: string; color: string }[] }>('GET', `${base(guildId)}/reusable-roles`);
}

export function getRolePresetImport(guildId: string, id: number) {
  return request<RolePresetImport>('GET', `${base(guildId)}/${id}`);
}

export function createRolePresetImport(guildId: string, categoryId: string, roleIds: string[]) {
  return request<{ id: number }>('POST', base(guildId), { categoryId, roleIds });
}
