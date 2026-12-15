import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTemplatesApi } from '../apps/site/server/templates.js';

const GUILD_ID = '1422623678205657160';
const SITE_URL = 'https://kuruttina.example';
const ACTOR_ID = '777948364507545611';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

async function start() {
  const database = { templates: { create: vi.fn() }, folders: {}, deliveries: {} };
  const auth = { getAuthorizedGuild: () => ({ status: 'ok', discordId: ACTOR_ID }) };
  const api = createTemplatesApi({ siteUrl: SITE_URL } as never, auth as never, database as never, {} as never);
  server = createServer((req, res) => {
    if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '', '')) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const post = async (body: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/guilds/${GUILD_ID}/templates`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE_URL }, body,
    });
    return { status: response.status, body: await response.json() as unknown };
  };
  return { database, post };
}

describe('site JSON body errors', () => {
  it('answers 422 invalid_json for malformed JSON, not 413', async () => {
    const { database, post } = await start();
    expect(await post('{"name": "oi",')).toEqual({ status: 422, body: { error: 'invalid_json' } });
    expect(database.templates.create).not.toHaveBeenCalled();
  });

  it('keeps 413 too_large for a body over the limit', async () => {
    const { post } = await start();
    expect(await post(JSON.stringify({ name: 'grande', contentJson: 'x'.repeat(50_000) }))).toEqual({ status: 413, body: { error: 'too_large' } });
  });
});
