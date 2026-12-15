import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTemplatesApi } from '../apps/site/server/templates.js';

const GUILD_ID = '1422623678205657160';
const CREATOR_ID = '777948364507545611';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('GET /templates/:name', () => {
  it('never sends the Discord ID of who created or edited the template', async () => {
    const record = {
      name: 'boas-vindas', content: { content: 'oi' }, buttonCount: 0, menuCount: 0, version: 2,
      createdBy: CREATOR_ID, updatedBy: CREATOR_ID,
      createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-02T00:00:00Z'),
      folderId: null, folderName: null,
    };
    const database = { templates: { get: vi.fn().mockResolvedValue(record) }, folders: {}, deliveries: {} };
    const auth = { getAuthorizedGuild: () => ({ status: 'ok', discordId: CREATOR_ID }) };
    const api = createTemplatesApi({ siteUrl: 'https://kuruttina.example' } as never, auth as never, database as never, {} as never);
    server = createServer((req, res) => {
      if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '', '')) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const response = await fetch(`http://127.0.0.1:${port}/api/guilds/${GUILD_ID}/templates/boas-vindas`);
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).not.toContain(CREATOR_ID);
    expect(JSON.parse(text)).toEqual(expect.objectContaining({ name: 'boas-vindas', version: 2, content: { content: 'oi' } }));
    expect(JSON.parse(text)).not.toHaveProperty('createdBy');
    expect(JSON.parse(text)).not.toHaveProperty('updatedBy');
  });
});
