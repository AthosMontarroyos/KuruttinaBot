import { apiRequest, type ApiMethod } from '../../../../lib/api-request.js';
import type { TicketMessageKind, TicketMode, TicketTypeInput, TicketTypeIssue } from '@kuruttina/message-templates/ticket-config';
/**
 * Cliente da API de tickets (`/api/guilds/:guildId/ticket-types`, `/ticket-panels` e `/tickets`). Mesmo formato de
 * erro de `member-events-api.ts`: o código vem do servidor e desconhecido vira `unknown`. Além do código, guarda o que
 * a tela mostra por campo: `issues` (validação do tipo), `components` (tipo em uso) e `details` (mensagem inválida).
 */
export type { TicketMessageKind, TicketMode, TicketTypeInput, TicketTypeIssue };

export type TicketTypeRecord = TicketTypeInput & { id: number; version: number; updatedAt: string };

export type TicketPanelRecord = { name: string; createdAt: string };

export type TicketStatus = 'open' | 'closed';

export type TicketRecord = {
  id: number;
  typeName: string;
  number: number;
  channelId: string | null;
  channelName: string | null;
  openerId: string;
  claimedBy: string | null;
  status: 'opening' | 'open' | 'closed';
  createdAt: string;
  closedAt: string | null;
};

export type TicketCounts = { open: number; closed: number; unclaimed: number };

export type TicketListPage = { items: TicketRecord[]; next: string | null; counts: TicketCounts };

export type TicketValidationDetail = { code: string; path: string; message: string };

export type TicketErrorCode =
  | 'unauthenticated'
  | 'not_found'
  | 'invalid_json'
  | 'too_large'
  | 'validation'
  | 'invalid_reference'
  | 'invalid_roles'
  | 'conflict'
  | 'duplicate'
  | 'quota'
  | 'in_use'
  | 'invalid_name'
  | 'invalid_query'
  | 'bot_not_in_guild'
  | 'unavailable'
  | 'unknown';

export type TicketFailure = {
  ok: false;
  error: TicketErrorCode;
  /** Problemas do tipo, por campo (`error: 'validation'`). */
  issues?: TicketTypeIssue[];
  /** Componentes que usam o tipo (`error: 'in_use'`), pelo nome. */
  components?: string[];
  /** Erros de uma mensagem personalizada (validação do modelo). */
  details?: TicketValidationDetail[];
};

export type TicketResult<T> = { ok: true; data: T } | TicketFailure;

const knownErrors: TicketErrorCode[] = [
  'unauthenticated', 'not_found', 'invalid_json', 'too_large', 'validation', 'invalid_reference', 'invalid_roles', 'conflict',
  'duplicate', 'quota', 'in_use', 'invalid_name', 'invalid_query', 'bot_not_in_guild', 'unavailable',
];

async function request<T>(method: ApiMethod, path: string, body?: unknown): Promise<TicketResult<T>> {
  const result = await apiRequest<T, TicketErrorCode>(knownErrors, method, path, body);
  if (result.ok) return result;
  const failure: TicketFailure = { ok: false, error: result.error };
  const { issues, components, details } = result.body;
  if (Array.isArray(issues)) failure.issues = issues as TicketTypeIssue[];
  if (Array.isArray(components)) failure.components = components.filter((item): item is string => typeof item === 'string');
  if (Array.isArray(details)) failure.details = details as TicketValidationDetail[];
  return failure;
}

const base = (guildId: string) => `/api/guilds/${encodeURIComponent(guildId)}`;

export function listTicketTypes(guildId: string) {
  return request<{ items: TicketTypeRecord[] }>('GET', `${base(guildId)}/ticket-types`);
}

export function createTicketType(guildId: string, input: TicketTypeInput) {
  return request<{ id: number; version: number }>('POST', `${base(guildId)}/ticket-types`, input);
}

export function updateTicketType(guildId: string, id: number, expectedVersion: number, input: TicketTypeInput) {
  return request<{ id: number; version: number }>('PUT', `${base(guildId)}/ticket-types/${id}`, { ...input, expectedVersion });
}

export function deleteTicketType(guildId: string, id: number) {
  return request<{ ok: true }>('DELETE', `${base(guildId)}/ticket-types/${id}`);
}

export function listTicketPanels(guildId: string) {
  return request<{ items: TicketPanelRecord[] }>('GET', `${base(guildId)}/ticket-panels`);
}

/** Painel novo: começa do modelo pronto ou é cópia de uma mensagem de Mensagens (`source`). */
export function createTicketPanel(guildId: string, input: { name: string; from: 'default' } | { name: string; from: 'copy'; source: string }) {
  return request<{ name: string }>('POST', `${base(guildId)}/ticket-panels`, input);
}

export type TicketListQuery = { status?: TicketStatus; type?: number; before?: string; limit?: number };

export function listTickets(guildId: string, query: TicketListQuery = {}) {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.type !== undefined) params.set('type', String(query.type));
  if (query.before) params.set('before', query.before);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const search = params.toString();
  return request<TicketListPage>('GET', `${base(guildId)}/tickets${search ? `?${search}` : ''}`);
}
