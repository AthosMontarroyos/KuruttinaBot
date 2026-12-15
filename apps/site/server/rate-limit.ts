/**
 * Limite de tentativas por IP no login (`/auth/*`) e nas alterações da API (A6 da revisão v0.2.0). Janela fixa por
 * minuto, contada em memória; o mapa tem teto e esquece primeiro quem entrou há mais tempo.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { requestIdOf, sendJson } from './http-utils.js';
import { siteLog } from './log.js';

type Bucket = { windowStart: number; count: number };
type Rule = { readonly name: string; readonly limit: number; readonly windowMs: number };

const loginRule: Rule = { name: 'login', limit: 20, windowMs: 10 * 60_000 };
const mutationRule: Rule = { name: 'mutation', limit: 120, windowMs: 60_000 };
const maxTrackedKeys = 10_000;
const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * IP de quem fez o pedido. Atrás do túnel da Cloudflare a conexão vem sempre do próprio servidor (loopback); só
 * nesse caso o cabeçalho `CF-Connecting-IP` vale, porque fora do túnel qualquer um poderia escrevê-lo.
 */
export function clientAddress(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const forwarded = req.headers['cf-connecting-ip'];
  if (loopback && typeof forwarded === 'string' && isIP(forwarded.trim()) !== 0) return forwarded.trim();
  return remote;
}

export function createRateLimiter(now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();

  /** Conta uma tentativa; devolve em quantos segundos a janela reabre, ou 0 se ainda cabe. */
  function hit(rule: Rule, address: string): number {
    const key = `${rule.name}:${address}`;
    const at = now();
    let bucket = buckets.get(key);
    if (bucket === undefined || at - bucket.windowStart >= rule.windowMs) {
      buckets.delete(key);
      if (buckets.size >= maxTrackedKeys) buckets.delete(buckets.keys().next().value as string);
      bucket = { windowStart: at, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count <= rule.limit) return 0;
    return Math.max(1, Math.ceil((bucket.windowStart + rule.windowMs - at) / 1000));
  }

  /** Devolve true quando o pedido passou do limite e já foi respondido com 429. */
  return function rejectOverLimit(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const rule = path.startsWith('/auth/') ? loginRule
      : path.startsWith('/api/') && !readMethods.has(req.method ?? 'GET') ? mutationRule
      : undefined;
    if (rule === undefined) return false;
    const retryAfter = hit(rule, clientAddress(req));
    if (retryAfter === 0) return false;
    req.resume();
    siteLog('warn', 'site_rate_limited', { requestId: requestIdOf(res) ?? null, rule: rule.name });
    if (rule === loginRule) {
      res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' })
        .end(req.method === 'HEAD' ? undefined : 'Muitas tentativas de login. Tente de novo em alguns minutos.');
    } else {
      sendJson(res, 429, { error: 'rate_limited' }, { 'Retry-After': String(retryAfter) });
    }
    return true;
  };
}
