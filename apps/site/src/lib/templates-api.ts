import { apiRequest, type ApiMethod } from './api-request.js';

type TemplateSummary = { name: string; buttonCount: number; menuCount: number; version: number; updatedAt: string; folderId: number | null; folderName: string | null };
type TemplateDetail = {
  name: string;
  content: unknown;
  buttonCount: number;
  menuCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  folderId: number | null;
  folderName: string | null;
};
type FolderSummary = { id: number; name: string; createdAt: string };
type ValidationDetail = { code: string; path: string; message: string };

type TemplateErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_name'
  | 'invalid_channel_id'
  | 'invalid_channel'
  | 'bot_not_in_guild'
  | 'invalid_webhook_name'
  | 'invalid_webhook_avatar'
  | 'too_large'
  | 'invalid_json'
  | 'validation'
  | 'duplicate'
  | 'conflict'
  | 'quota'
  | 'invalid_folder'
  | 'invalid_folder_name'
  | 'folder_not_found'
  | 'duplicate_folder'
  | 'unavailable'
  | 'unknown';

type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: TemplateErrorCode; details?: ValidationDetail[] };

const knownErrors: TemplateErrorCode[] = [
  'unauthenticated',
  'not_found',
  'invalid_name',
  'invalid_channel_id',
  'invalid_channel',
  'bot_not_in_guild',
  'invalid_webhook_name',
  'invalid_webhook_avatar',
  'too_large',
  'invalid_json',
  'validation',
  'duplicate',
  'conflict',
  'quota',
  'invalid_folder',
  'invalid_folder_name',
  'folder_not_found',
  'duplicate_folder',
  'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<ApiResult<T>> {
  const result = await apiRequest<T, TemplateErrorCode>(knownErrors, method, path, body);
  if (result.ok) return result;
  const { details } = result.body;
  return Array.isArray(details)
    ? { ok: false, status: result.status, error: result.error, details: details as ValidationDetail[] }
    : { ok: false, status: result.status, error: result.error };
}

function basePath(guildId: string): string {
  return `/api/guilds/${encodeURIComponent(guildId)}/templates`;
}

function foldersPath(guildId: string): string {
  return `/api/guilds/${encodeURIComponent(guildId)}/folders`;
}

async function listTemplates(guildId: string, after?: string): Promise<ApiResult<{ items: TemplateSummary[]; nextCursor: string | null }>> {
  const query = after ? `?after=${encodeURIComponent(after)}` : '';
  return request('GET', `${basePath(guildId)}${query}`);
}

/** Limite de páginas lidas por `listAllTemplates` (25 templates por página). */
const MAX_TEMPLATE_PAGES = 20;

/** Lê todas as páginas de templates até o cursor acabar (ou até `MAX_TEMPLATE_PAGES`). */
async function listAllTemplates(guildId: string): Promise<ApiResult<TemplateSummary[]>> {
  const items: TemplateSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_TEMPLATE_PAGES; page += 1) {
    const result = await listTemplates(guildId, cursor);
    if (!result.ok) return result;
    items.push(...result.data.items);
    const next = result.data.nextCursor;
    if (next === null || next === cursor) break;
    cursor = next;
  }
  return { ok: true, data: items };
}

async function getTemplate(guildId: string, name: string): Promise<ApiResult<TemplateDetail>> {
  return request('GET', `${basePath(guildId)}/${encodeURIComponent(name)}`);
}

async function createTemplate(guildId: string, name: string, contentJson: string, folderId?: number | null): Promise<ApiResult<{ name: string; version: number }>> {
  return request('POST', basePath(guildId), { name, contentJson, folderId: folderId ?? null });
}

async function updateTemplate(guildId: string, name: string, expectedVersion: number, contentJson: string, folderId?: number | null): Promise<ApiResult<{ name: string; version: number }>> {
  return request('PUT', `${basePath(guildId)}/${encodeURIComponent(name)}`, { expectedVersion, contentJson, folderId: folderId ?? null });
}

async function deleteTemplate(guildId: string, name: string): Promise<ApiResult<{ ok: true }>> {
  return request('DELETE', `${basePath(guildId)}/${encodeURIComponent(name)}`);
}

async function moveTemplate(guildId: string, name: string, folderId: number | null): Promise<ApiResult<{ ok: true }>> {
  return request('PATCH', `${basePath(guildId)}/${encodeURIComponent(name)}/folder`, { folderId });
}

/** `webhook` (opcional): envia por webhook com esse nome e foto, só neste pedido. */
async function requestDelivery(
  guildId: string,
  name: string,
  channelId: string,
  webhook?: { name: string; avatarUrl: string | null },
): Promise<ApiResult<{ ok: true }>> {
  return request('POST', `${basePath(guildId)}/${encodeURIComponent(name)}/deliveries`, webhook ? { channelId, webhook } : { channelId });
}

async function listFolders(guildId: string): Promise<ApiResult<{ items: FolderSummary[] }>> {
  return request('GET', `${foldersPath(guildId)}`);
}

async function createFolder(guildId: string, name: string): Promise<ApiResult<{ id: number; name: string }>> {
  return request('POST', foldersPath(guildId), { name });
}

async function renameFolder(guildId: string, id: number, name: string): Promise<ApiResult<{ id: number; name: string }>> {
  return request('PUT', `${foldersPath(guildId)}/${encodeURIComponent(String(id))}`, { name });
}

async function removeFolder(guildId: string, id: number): Promise<ApiResult<{ ok: true }>> {
  return request('DELETE', `${foldersPath(guildId)}/${encodeURIComponent(String(id))}`);
}

export {
  listTemplates,
  listAllTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  moveTemplate,
  requestDelivery,
  listFolders,
  createFolder,
  renameFolder,
  removeFolder,
};
export type { TemplateSummary, TemplateDetail, FolderSummary, ValidationDetail, TemplateErrorCode, ApiResult };
