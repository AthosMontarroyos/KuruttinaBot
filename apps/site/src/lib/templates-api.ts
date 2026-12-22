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
  | 'duplicate_custom_id'
  | 'invalid_format'
  | 'unsupported_version'
  | 'invalid_template'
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
  'duplicate_custom_id',
  'invalid_format',
  'unsupported_version',
  'invalid_template',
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

/** Pede o envio do modelo salvo a um canal. O nome e a foto do webhook, se houver, são os salvos no próprio modelo. */
async function requestDelivery(guildId: string, name: string, channelId: string): Promise<ApiResult<{ ok: true }>> {
  return request('POST', `${basePath(guildId)}/${encodeURIComponent(name)}/deliveries`, { channelId });
}

type WebhookIdentity = { name: string; avatarUrl: string | null };

/** Webhook (nome e foto) salvo no modelo; `webhook: null` envia como o próprio bot. */
async function getTemplateWebhook(guildId: string, name: string): Promise<ApiResult<{ webhook: WebhookIdentity | null }>> {
  return request('GET', `${basePath(guildId)}/${encodeURIComponent(name)}/webhook`);
}

/** Salva (ou, com `null`, tira) o webhook do modelo. */
async function saveTemplateWebhook(guildId: string, name: string, webhook: WebhookIdentity | null): Promise<ApiResult<{ webhook: WebhookIdentity | null }>> {
  return request('PUT', `${basePath(guildId)}/${encodeURIComponent(name)}/webhook`, { webhook });
}

/** O que a importação criou ou criaria, e o que ficou de fora ou mudou de nome. */
type BundleSummary = { templates: string[]; buttons: number; selects: number };
type BundleReport = {
  pending: Array<{ kind: 'button' | 'select'; component: string; option?: string; type: string }>;
  renamed: Array<{ kind: 'template' | 'button' | 'select'; from: string; to: string }>;
  emojisRemoved: number;
  mentionsRemoved: number;
};
type BundleOutcome = { name: string; summary: BundleSummary; report: BundleReport; preview?: boolean };

function bundlesPath(guildId: string): string {
  return `/api/guilds/${encodeURIComponent(guildId)}/template-bundles`;
}

/** Baixa o pacote de um modelo (texto do arquivo .json) do servidor aberto. */
async function fetchBundle(guildId: string, name: string): Promise<ApiResult<string>> {
  let response: Response;
  try {
    response = await fetch(`${bundlesPath(guildId)}/${encodeURIComponent(name)}`, { credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, error: 'unavailable' };
  }
  const text = await response.text();
  if (response.ok) return { ok: true, data: text };
  try {
    const code = (JSON.parse(text) as { error?: unknown }).error;
    return { ok: false, status: response.status, error: knownErrors.find((known) => known === code) ?? 'unknown' };
  } catch {
    return { ok: false, status: response.status, error: 'unavailable' };
  }
}

/** Importa o arquivo no servidor aberto; com `preview`, só mostra o que aconteceria. */
async function importBundle(guildId: string, fileJson: string, name: string, preview: boolean): Promise<ApiResult<BundleOutcome>> {
  return request('POST', bundlesPath(guildId), { fileJson, name, preview });
}

/** Exporta o modelo direto para outro servidor da pessoa; com `preview`, só mostra o que aconteceria. */
async function transferBundle(guildId: string, name: string, targetGuildId: string, targetName: string, preview: boolean): Promise<ApiResult<BundleOutcome>> {
  return request('POST', `${bundlesPath(guildId)}/${encodeURIComponent(name)}/transfer`, { targetGuildId, name: targetName, preview });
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
  getTemplateWebhook,
  saveTemplateWebhook,
  fetchBundle,
  importBundle,
  transferBundle,
  listFolders,
  createFolder,
  renameFolder,
  removeFolder,
};
export type { WebhookIdentity, BundleOutcome, BundleReport, BundleSummary, TemplateSummary, TemplateDetail, FolderSummary, ValidationDetail, TemplateErrorCode, ApiResult };
