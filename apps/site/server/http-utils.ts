import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isDiscordId } from '@kuruttina/database';
import { errorNameOf, siteLog } from './log.js';

const dashboardServerPath = /^\/dashboard\/([1-9][0-9]{16,19})$/u;

/** ID do Discord no formato aceito pelo banco: snowflake ASCII dentro de uint64. */
export function isDiscordSnowflake(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return isDiscordId(value);
  } catch {
    return false;
  }
}

export function isDashboardServerPath(path: string): boolean {
  const id = dashboardServerPath.exec(path)?.[1];
  return id !== undefined && isDiscordSnowflake(id);
}

/** Resultado de `auth.getAuthorizedGuild`: sem sessão, sessão sem acesso ao servidor, ou o Discord ID de quem pediu. */
export type GuildAuthorization =
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'ok'; readonly discordId: string };

/** 404 se o id não é snowflake (sem consultar a sessão), 401 sem sessão, 404 sem acesso ao servidor. */
export function rejectUnlessGuildAuthorized(
  res: ServerResponse,
  guildId: string,
  authorize: () => GuildAuthorization,
): { discordId: string } | undefined {
  if (!isDiscordSnowflake(guildId)) { sendJson(res, 404, { error: 'not_found' }); return undefined; }
  const authorization = authorize();
  if (authorization.status === 'unauthenticated') { sendJson(res, 401, { error: 'unauthenticated' }); return undefined; }
  if (authorization.status === 'forbidden') { sendJson(res, 404, { error: 'not_found' }); return undefined; }
  return { discordId: authorization.discordId };
}

/**
 * Confere o acesso ao servidor como `rejectUnlessGuildAuthorized` e roda `work` com o Discord ID de quem pediu.
 * Falha inesperada em `work` responde 503 com o requestId.
 */
export function runForGuild(
  res: ServerResponse,
  guildId: string,
  authorize: () => GuildAuthorization,
  work: (discordId: string) => Promise<void>,
): void {
  const authorization = rejectUnlessGuildAuthorized(res, guildId, authorize);
  if (authorization === undefined) return;
  void work(authorization.discordId).catch((error: unknown) => { sendUnavailable(res, error); });
}

/** Leitura do Discord que falhou: 409 se o bot saiu do servidor, 503 se o Discord não respondeu. */
export function sendDiscordFailure(res: ServerResponse, reason: 'unavailable' | 'bot_not_in_guild'): void {
  sendJson(res, reason === 'bot_not_in_guild' ? 409 : 503, { error: reason });
}

/** Mutation só segue quando o `Origin` é o da Home. Responde 403 e devolve false caso contrário. */
export function requireSameOrigin(req: IncomingMessage, res: ServerResponse, siteUrl: string): boolean {
  if (req.headers.origin === siteUrl) return true;
  sendJson(res, 403, { error: 'forbidden' });
  return false;
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {},
): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }).end(JSON.stringify(body));
}

/** Lê o corpo JSON com teto de bytes. Corpo vazio vira `undefined`; JSON inválido ou excesso lança. */
export async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text.trim() === '' ? undefined : JSON.parse(text);
}

/**
 * Lê o corpo JSON e responde sozinho quando não dá para seguir: 413 `too_large` acima do limite e 422 `invalid_json`
 * para JSON malformado. Devolve `undefined` nesses casos; outra falha (conexão) propaga.
 */
export async function readJsonBodyOrRespond(req: IncomingMessage, res: ServerResponse, maxBytes: number): Promise<{ body: unknown } | undefined> {
  try {
    return { body: await readJsonBody(req, maxBytes) };
  } catch (error) {
    if (error instanceof Error && error.message === 'body_too_large') { sendJson(res, 413, { error: 'too_large' }); return undefined; }
    if (error instanceof SyntaxError) { sendJson(res, 422, { error: 'invalid_json' }); return undefined; }
    throw error;
  }
}

/** ID e rota de cada pedido, para ligar o log ao erro que o usuário vê. */
const requestContexts = new WeakMap<ServerResponse, { readonly requestId: string; readonly route: string }>();

/** Trecho fixo da rota: segmentos que não são palavras curtas (IDs, nomes de template) viram `:param`. */
export function routeOf(method: string | undefined, path: string): string {
  const segments = path.split('/').map((segment) => (segment === '' || /^[a-z][a-z-]{0,30}$/u.test(segment) ? segment : ':param'));
  return `${method ?? 'GET'} ${segments.join('/')}`;
}

/** Marca o pedido com um ID (também no cabeçalho `X-Request-Id`) e devolve esse ID. */
export function beginRequest(res: ServerResponse, method: string | undefined, path: string): string {
  const requestId = randomUUID();
  requestContexts.set(res, { requestId, route: routeOf(method, path) });
  res.setHeader('X-Request-Id', requestId);
  return requestId;
}

export function requestIdOf(res: ServerResponse): string | undefined {
  return requestContexts.get(res)?.requestId;
}

/** Falha inesperada: registra requestId, rota e nome do erro e responde 503 com o requestId. */
export function sendUnavailable(res: ServerResponse, error: unknown): void {
  const context = requestContexts.get(res);
  siteLog('error', 'site_request_failed', { requestId: context?.requestId ?? null, route: context?.route ?? null, errorName: errorNameOf(error) });
  if (res.headersSent) return;
  sendJson(res, 503, context ? { error: 'unavailable', requestId: context.requestId } : { error: 'unavailable' });
}
