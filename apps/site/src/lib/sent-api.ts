import { apiRequest, type ApiMethod } from './api-request.js';

/** Um envio de template salvo, como a aba Enviadas lista. Nenhum ID de pessoa ou de mensagem chega aqui. */
type SentMessage = {
  id: number;
  channelId: string;
  channelName: string | null;
  templateName: string;
  status: 'pending' | 'sending' | 'sent' | 'failed';
  error: string | null;
  webhook: { name: string; avatarUrl: string | null } | null;
  requestedByName: string | null;
  createdAt: string;
  deliveredAt: string | null;
  editedAt: string | null;
  link: string | null;
  editable: boolean;
};
type SentDetail = SentMessage & { content: unknown };
type SentFilters = { template?: string; channel?: string; kind?: 'bot' | 'webhook' };
type EditStatus = { status: 'pending' | 'sending' | 'applied' | 'failed'; error: string | null };

type SentErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'invalid_content'
  | 'invalid_component'
  | 'invalid_cursor'
  | 'invalid_template'
  | 'invalid_channel_id'
  | 'invalid_kind'
  | 'not_editable'
  | 'quota'
  | 'bot_not_in_guild'
  | 'unavailable';

type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: SentErrorCode | 'unknown' };

const knownErrors: SentErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'invalid_content', 'invalid_component', 'invalid_cursor', 'invalid_template',
  'invalid_channel_id', 'invalid_kind', 'not_editable', 'quota', 'bot_not_in_guild', 'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<ApiResult<T>> {
  const result = await apiRequest<T, SentErrorCode>(knownErrors, method, path, body);
  return result.ok ? result : { ok: false, status: result.status, error: result.error };
}

function basePath(guildId: string): string {
  return `/api/guilds/${encodeURIComponent(guildId)}/sent-messages`;
}

/** Uma página, do mais novo ao mais antigo. `before` é o `nextBefore` da página anterior. */
async function listSent(guildId: string, filters: SentFilters = {}, before?: number): Promise<ApiResult<{ items: SentMessage[]; nextBefore: number | null }>> {
  const query = new URLSearchParams();
  if (before !== undefined) query.set('before', String(before));
  if (filters.template) query.set('template', filters.template);
  if (filters.channel) query.set('channel', filters.channel);
  if (filters.kind) query.set('kind', filters.kind);
  const text = query.toString();
  return request('GET', `${basePath(guildId)}${text ? `?${text}` : ''}`);
}

async function getSent(guildId: string, id: number): Promise<ApiResult<SentDetail>> {
  return request('GET', `${basePath(guildId)}/${id}`);
}

/** Pede a edição; o bot aplica no Discord. Acompanhe com `getSentEdit`. */
async function requestSentEdit(guildId: string, id: number, contentJson: string): Promise<ApiResult<{ id: number }>> {
  let content: unknown;
  try {
    content = JSON.parse(contentJson);
  } catch {
    return { ok: false, status: 422, error: 'invalid_json' };
  }
  return request('POST', `${basePath(guildId)}/${id}/edits`, { content });
}

/** Pede para apagar a mensagem no Discord; o bot apaga e a tira da lista. Acompanhe com `getSentEdit` (mesmo `id`). */
async function requestSentDelete(guildId: string, id: number): Promise<ApiResult<{ id: number }>> {
  return request('POST', `${basePath(guildId)}/${id}/delete`, {});
}

async function getSentEdit(guildId: string, id: number, editId: number): Promise<ApiResult<EditStatus>> {
  return request('GET', `${basePath(guildId)}/${id}/edits/${editId}`);
}

export { getSent, getSentEdit, listSent, requestSentDelete, requestSentEdit };
export type { ApiResult, EditStatus, SentDetail, SentErrorCode, SentFilters, SentMessage };
