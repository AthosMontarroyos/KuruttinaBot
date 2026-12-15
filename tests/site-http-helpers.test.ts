import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runForGuild, sendDiscordFailure } from '../apps/site/server/http-utils.js';

const GUILD_ID = '1422623678205657160';
const ACTOR_ID = '777948364507545611';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/** Sobe um servidor que responde cada pedido com `handle` e devolve o status e o corpo de um GET. */
async function call(handle: Parameters<typeof createServer>[1]) {
  server = createServer(handle);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/`);
  return { status: response.status, body: await response.json() as unknown };
}

describe('site server helpers', () => {
  it('sendDiscordFailure answers 409 when the bot left the server and 503 when Discord failed', async () => {
    expect(await call((_req, res) => { sendDiscordFailure(res, 'bot_not_in_guild'); })).toEqual({ status: 409, body: { error: 'bot_not_in_guild' } });
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    expect(await call((_req, res) => { sendDiscordFailure(res, 'unavailable'); })).toEqual({ status: 503, body: { error: 'unavailable' } });
  });

  it('runForGuild runs the work with the Discord ID only when the guild is authorized', async () => {
    const work = vi.fn(async (_discordId: string) => {});
    const ok = await call((_req, res) => {
      runForGuild(res, GUILD_ID, () => ({ status: 'ok', discordId: ACTOR_ID }), async (discordId) => {
        await work(discordId);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      });
    });
    expect(ok).toEqual({ status: 200, body: { ok: true } });
    expect(work).toHaveBeenCalledWith(ACTOR_ID);
  });

  it('runForGuild answers 401 or 404 and skips the work without access', async () => {
    const work = vi.fn(async (_discordId: string) => {});
    expect(await call((_req, res) => { runForGuild(res, GUILD_ID, () => ({ status: 'unauthenticated' }), work); }))
      .toEqual({ status: 401, body: { error: 'unauthenticated' } });
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    expect(await call((_req, res) => { runForGuild(res, GUILD_ID, () => ({ status: 'forbidden' }), work); }))
      .toEqual({ status: 404, body: { error: 'not_found' } });
    expect(work).not.toHaveBeenCalled();
  });

  it('runForGuild turns an unexpected failure into 503 unavailable', async () => {
    const result = await call((_req, res) => {
      runForGuild(res, GUILD_ID, () => ({ status: 'ok', discordId: ACTOR_ID }), async () => { throw new Error('boom'); });
    });
    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({ error: 'unavailable' });
  });
});
