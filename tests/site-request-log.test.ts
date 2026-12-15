import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginRequest, routeOf, sendUnavailable } from '../apps/site/server/http-utils.js';

let server: Server | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('site request log', () => {
  it('keeps only fixed words of the route', () => {
    expect(routeOf('PUT', '/api/guilds/1422623678205657160/templates/Boas%20Vindas')).toBe('PUT /api/guilds/:param/templates/:param');
    expect(routeOf(undefined, '/api/session')).toBe('GET /api/session');
  });

  it('logs requestId, route and error name, and returns the same ID in the 503 body and header', async () => {
    const writes: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string) => { writes.push(String(chunk)); return true; }) as never);
    server = createServer((req, res) => {
      beginRequest(res, req.method, (req.url ?? '').split('?')[0] ?? '');
      sendUnavailable(res, new TypeError('password=segredo do banco'));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/guilds/1422623678205657160/logs`);
    const body = (await response.json()) as { error: string; requestId: string };

    expect(response.status).toBe(503);
    expect(body.error).toBe('unavailable');
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(response.headers.get('x-request-id')).toBe(body.requestId);
    const line = writes.find((chunk) => chunk.includes('site_request_failed'));
    expect(line).toBeDefined();
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      level: 'error',
      event: 'site_request_failed',
      requestId: body.requestId,
      route: 'GET /api/guilds/:param/logs',
      errorName: 'TypeError',
    });
    expect(writes.join('')).not.toContain('segredo');
  });
});
