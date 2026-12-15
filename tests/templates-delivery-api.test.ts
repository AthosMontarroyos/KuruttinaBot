import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTemplatesApi } from '../apps/site/server/templates.js';

const GUILD_ID = '1422623678205657160';
const CHANNEL_ID = '666948364507545600';
const ACTOR_ID = '777948364507545611';
const SITE_URL = 'https://kuruttina.example';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

type ChannelsResult =
  | { ok: true; items: { id: string; name: string; type: 'text'; category: null }[] }
  | { ok: false; reason: 'unavailable' | 'bot_not_in_guild' };

async function start(
  deliveryResult: { ok: true } | { ok: false; code: 'quota' } = { ok: true },
  channels: ChannelsResult = { ok: true, items: [{ id: CHANNEL_ID, name: 'geral', type: 'text', category: null }] },
) {
  const create = vi.fn().mockResolvedValue(deliveryResult);
  const listChannels = vi.fn().mockResolvedValue(channels);
  const database = {
    templates: { get: vi.fn().mockResolvedValue({ name: 'boas-vindas', content: { embeds: [], components: [] }, createdAt: new Date(), updatedAt: new Date() }) },
    folders: {},
    deliveries: { create },
  };
  const auth = { getAuthorizedGuild: () => ({ status: 'ok', discordId: ACTOR_ID }) };
  const api = createTemplatesApi({ siteUrl: SITE_URL } as never, auth as never, database as never, { listChannels } as never);
  server = createServer((req, res) => {
    if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '', '')) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const post = async (body: unknown, origin: string | undefined = SITE_URL) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/guilds/${GUILD_ID}/templates/boas-vindas/deliveries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
  };
  return { create, listChannels, post };
}

describe('POST /templates/:name/deliveries with a webhook identity', () => {
  it('keeps the plain delivery without webhook working', async () => {
    const { create, post } = await start();
    expect(await post({ channelId: CHANNEL_ID })).toEqual({ status: 202, body: { ok: true } });
    expect(create).toHaveBeenCalledExactlyOnceWith({ guildId: GUILD_ID, channelId: CHANNEL_ID, templateName: 'boas-vindas', requestedBy: ACTOR_ID });
  });

  it('queues the delivery with the validated, normalized name and photo', async () => {
    const { create, post } = await start();
    const result = await post({ channelId: CHANNEL_ID, webhook: { name: ' Ateliê da Lua ', avatarUrl: 'HTTPS://Exemplo.com/foto.PNG' } });
    expect(result.status).toBe(202);
    expect(create).toHaveBeenCalledExactlyOnceWith({
      guildId: GUILD_ID,
      channelId: CHANNEL_ID,
      templateName: 'boas-vindas',
      requestedBy: ACTOR_ID,
      webhook: { name: 'Ateliê da Lua', avatarUrl: 'https://exemplo.com/foto.PNG' },
    });
  });

  it('accepts a name without photo', async () => {
    const { create, post } = await start();
    expect((await post({ channelId: CHANNEL_ID, webhook: { name: 'Lua', avatarUrl: null } })).status).toBe(202);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ webhook: { name: 'Lua', avatarUrl: null } }));
  });

  it.each([
    ['empty name', { name: '' }, 'invalid_webhook_name'],
    ['forbidden word in the name', { name: 'discord' }, 'invalid_webhook_name'],
    ['name that is not text', { name: 7 }, 'invalid_webhook_name'],
    ['http photo', { name: 'Lua', avatarUrl: 'http://exemplo.com/a.png' }, 'invalid_webhook_avatar'],
    ['photo with credentials', { name: 'Lua', avatarUrl: 'https://u:p@exemplo.com/a.png' }, 'invalid_webhook_avatar'],
    ['photo that is not an image', { name: 'Lua', avatarUrl: 'https://exemplo.com/a.exe' }, 'invalid_webhook_avatar'],
    ['photo with a variable', { name: 'Lua', avatarUrl: 'https://exemplo.com/{user.avatar}.png' }, 'invalid_webhook_avatar'],
    ['extra field', { name: 'Lua', token: 'x' }, 'invalid_json'],
  ])('rejects %s with 422 and queues nothing', async (_label, webhook, code) => {
    const { create, post } = await start();
    expect(await post({ channelId: CHANNEL_ID, webhook })).toEqual({ status: 422, body: { error: code } });
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a webhook that is not an object', async () => {
    const { create, post } = await start();
    expect(await post({ channelId: CHANNEL_ID, webhook: 'Lua' })).toEqual({ status: 422, body: { error: 'invalid_json' } });
    expect(await post({ channelId: CHANNEL_ID, webhook: ['Lua'] })).toEqual({ status: 422, body: { error: 'invalid_json' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('still requires the same origin and a valid channel', async () => {
    const { create, post } = await start();
    expect((await post({ channelId: CHANNEL_ID, webhook: { name: 'Lua' } }, 'https://outro.example')).status).toBe(403);
    expect(await post({ channelId: 'abc', webhook: { name: 'Lua' } })).toEqual({ status: 422, body: { error: 'invalid_channel_id' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a channel from another server before queueing', async () => {
    const { create, listChannels, post } = await start();
    expect(await post({ channelId: '888948364507545622' })).toEqual({ status: 422, body: { error: 'invalid_channel' } });
    expect(listChannels).toHaveBeenCalledExactlyOnceWith(GUILD_ID);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['bot_not_in_guild', 409],
    ['unavailable', 503],
  ] as const)('answers %s from the channel list with %i and queues nothing', async (reason, status) => {
    const { create, post } = await start({ ok: true }, { ok: false, reason });
    expect(await post({ channelId: CHANNEL_ID })).toEqual({ status, body: { error: reason } });
    expect(create).not.toHaveBeenCalled();
  });

  it('reports the queue quota as 409', async () => {
    const { post } = await start({ ok: false, code: 'quota' });
    expect(await post({ channelId: CHANNEL_ID, webhook: { name: 'Lua' } })).toEqual({ status: 409, body: { error: 'quota' } });
  });
});
