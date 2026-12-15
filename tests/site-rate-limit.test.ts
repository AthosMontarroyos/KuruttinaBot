import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createRateLimiter } from '../apps/site/server/rate-limit.js';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); });
  server = undefined;
});

async function serve(now: () => number): Promise<string> {
  const reject = createRateLimiter(now);
  server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (reject(req, res, path)) return;
    res.writeHead(200).end('passou');
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected local HTTP server.');
  return `http://127.0.0.1:${address.port}`;
}

describe('limite de tentativas por IP', () => {
  it('segura o login repetido do mesmo IP e solta quando a janela passa', async () => {
    let clock = 1_000_000;
    const origin = await serve(() => clock);
    const ip = { 'CF-Connecting-IP': '203.0.113.7' };
    for (let index = 0; index < 20; index += 1) expect((await fetch(`${origin}/auth/discord`, { headers: ip, redirect: 'manual' })).status).toBe(200);
    const blocked = await fetch(`${origin}/auth/discord`, { headers: ip, redirect: 'manual' });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('600');
    // Outro IP atrás do túnel não é afetado.
    expect((await fetch(`${origin}/auth/discord`, { headers: { 'CF-Connecting-IP': '203.0.113.8' } })).status).toBe(200);
    clock += 10 * 60_000;
    expect((await fetch(`${origin}/auth/discord`, { headers: ip })).status).toBe(200);
  });

  it('limita alterações da API, mas não leituras', async () => {
    const origin = await serve(() => 5_000_000);
    for (let index = 0; index < 120; index += 1) await fetch(`${origin}/api/guilds/1/logs`, { method: 'PUT' });
    const blocked = await fetch(`${origin}/api/guilds/1/logs`, { method: 'PUT' });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: 'rate_limited' });
    expect((await fetch(`${origin}/api/guilds/1/logs`)).status).toBe(200);
  });
});
