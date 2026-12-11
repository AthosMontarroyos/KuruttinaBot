import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { isLogEventKey } from '../apps/site/server/log-events.js';
import { createLogsApi } from '../apps/site/server/logs.js';
import { LOG_EVENTS as BOT_EVENTS } from '#bot/application/logs/events.js';
import { LOG_CATEGORIES, LOG_EVENTS as SITE_EVENTS } from '../apps/site/src/app/dashboard/[serverId]/logs/log-catalog.js';
import { draftFromSaved, effectiveChannel, eventsMissingChannel, pendingChanges, savedFromConfigs } from '../apps/site/src/app/dashboard/[serverId]/logs/logs-state.js';

const environment = {
  SESSION_FILE: '',
  APP_ENV: 'production',
  SITE_URL: 'https://kuruttina.athosmontarroyos.com',
  ASSETS_BASE_URL: 'https://assets.example.com/',
  DATABASE_URL: 'postgres://kuruttina_site:test-pw@db.internal:5432/kuruttina',
  DISCORD_BOT_TOKEN: 'secret-bot-token',
};
const siteUrl = environment.SITE_URL;
const guildId = '123456789012345678';
const channelId = '200000000000000002';
const otherChannelId = '200000000000000003';
const actorId = '111111111111111111';

describe('logs catalog', () => {
  it('mirrors the bot events: keys, category, level, title, phrase and fields', () => {
    expect(SITE_EVENTS.map((event) => event.key)).toEqual(Object.keys(BOT_EVENTS));
    for (const event of SITE_EVENTS) {
      const bot = (BOT_EVENTS as Record<string, { category: string; level: string; title: string; phrase: string; fields: readonly { name: string; value: string; inline?: boolean }[] }>)[event.key];
      expect(bot, event.key).toBeDefined();
      expect({ category: event.category, level: event.level, title: event.title, phrase: event.phrase }).toEqual({ category: bot?.category, level: bot?.level, title: bot?.title, phrase: bot?.phrase });
      expect(event.fields.map((field) => [field.name, field.value, field.inline === true])).toEqual((bot?.fields ?? []).map((field) => [field.name, field.value, field.inline === true]));
      expect(event.description.length, event.key).toBeGreaterThan(10);
    }
  });

  it('has every category with events, and the server accepts exactly the bot keys', () => {
    for (const category of LOG_CATEGORIES) expect(SITE_EVENTS.some((event) => event.category === category.id), category.id).toBe(true);
    for (const key of Object.keys(BOT_EVENTS)) expect(isLogEventKey(key), key).toBe(true);
    expect(isLogEventKey('member.unknown')).toBe(false);
  });
});

describe('logs state', () => {
  const first = SITE_EVENTS.find((event) => event.category === 'members')!;
  const second = SITE_EVENTS.filter((event) => event.category === 'members')[1]!;

  it('makes the most used channel the category channel and lets matching events follow it', () => {
    const saved = savedFromConfigs([
      { eventKey: first.key, enabled: true, channelId, version: 1, updatedAt: '' },
      { eventKey: second.key, enabled: true, channelId: otherChannelId, version: 3, updatedAt: '' },
      { eventKey: 'unknown.event', enabled: true, channelId, version: 1, updatedAt: '' },
    ]);
    expect(saved['unknown.event']).toBeUndefined();
    const draft = draftFromSaved(saved);
    expect(draft.categories.members).toBe(channelId);
    expect(draft.events[first.key]).toEqual({ enabled: true, channelId: '' });
    expect(draft.events[second.key]).toEqual({ enabled: true, channelId: otherChannelId });
    expect(pendingChanges(draft, saved)).toEqual([]);
  });

  it('writes only what changed, resolving the category channel into each event', () => {
    const saved = savedFromConfigs([{ eventKey: first.key, enabled: true, channelId, version: 4, updatedAt: '' }]);
    const draft = draftFromSaved(saved);
    draft.categories.members = otherChannelId;
    draft.events[second.key] = { enabled: true, channelId: '' };
    expect(effectiveChannel(draft, second.key, 'members')).toBe(otherChannelId);
    expect(pendingChanges(draft, saved)).toEqual([
      { eventKey: first.key, expectedVersion: 4, enabled: true, channelId: otherChannelId },
      { eventKey: second.key, expectedVersion: null, enabled: true, channelId: otherChannelId },
    ]);
  });

  it('does not create rows for events that stay off and flags enabled events without a channel', () => {
    const saved = savedFromConfigs([]);
    const draft = draftFromSaved(saved);
    draft.categories.voice = channelId;
    expect(pendingChanges(draft, saved)).toEqual([]);
    draft.events[first.key] = { enabled: true, channelId: '' };
    expect(eventsMissingChannel(draft)).toEqual([first.key]);
  });
});

describe('logs API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = { guildLogs: { list: vi.fn(), save: vi.fn() } };
  const discord = { listChannels: vi.fn() };
  const path = `/api/guilds/${guildId}/logs`;

  function put(body: unknown, headers: Record<string, string> = { Origin: siteUrl }) {
    return fetch(`${origin}${path}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  }
  const change = (overrides: Record<string, unknown> = {}) => ({ eventKey: 'member.join', expectedVersion: null, enabled: true, channelId, ...overrides });

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    database.guildLogs.list.mockReset();
    database.guildLogs.save.mockReset();
    database.guildLogs.save.mockResolvedValue({ ok: true, version: 1 });
    discord.listChannels.mockReset();
    discord.listChannels.mockResolvedValue({ ok: true, items: [{ id: channelId, name: 'geral', type: 'text', category: null }] });
    const api = createLogsApi(
      readSiteConfig(environment),
      { getAuthorizedGuild: (_req: IncomingMessage, _id: string) => authorization } as never,
      database as never,
      discord as never,
    );
    server = createServer((req, res) => {
      if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '')) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected local HTTP server.');
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('answers 401 without a session and never touches the database', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await fetch(`${origin}${path}`)).status).toBe(401);
    expect((await put({ changes: [change()] })).status).toBe(401);
    expect(database.guildLogs.list).not.toHaveBeenCalled();
    expect(database.guildLogs.save).not.toHaveBeenCalled();
  });

  it('lists the saved events and hides keys the catalog does not know', async () => {
    database.guildLogs.list.mockResolvedValueOnce([
      { eventKey: 'member.join', enabled: true, channelId, version: 2, updatedAt: new Date('2026-01-01T00:00:00Z') },
      { eventKey: 'old.event', enabled: true, channelId, version: 1, updatedAt: new Date('2026-01-01T00:00:00Z') },
    ]);
    const response = await fetch(`${origin}${path}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ eventKey: 'member.join', enabled: true, channelId, version: 2, updatedAt: '2026-01-01T00:00:00.000Z' }] });
  });

  it('saves every change with the actor and answers the new versions', async () => {
    database.guildLogs.save.mockResolvedValueOnce({ ok: true, version: 1 }).mockResolvedValueOnce({ ok: true, version: 5 });
    const response = await put({ changes: [change(), change({ eventKey: 'member.leave', expectedVersion: 4, enabled: false, channelId: null })] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved: [{ eventKey: 'member.join', version: 1 }, { eventKey: 'member.leave', version: 5 }] });
    expect(database.guildLogs.save).toHaveBeenNthCalledWith(1, { guildId, eventKey: 'member.join', expectedVersion: null, enabled: true, channelId, actorId });
    expect(database.guildLogs.save).toHaveBeenNthCalledWith(2, { guildId, eventKey: 'member.leave', expectedVersion: 4, enabled: false, channelId: null, actorId });
  });

  it('rejects foreign origin, bad bodies, unknown or repeated events, missing and unknown channels', async () => {
    expect((await put({ changes: [change()] }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await put('{')).status).toBe(422);
    expect((await put({ changes: [] })).status).toBe(422);
    expect((await put({ changes: [change({ enabled: 'sim' })] })).status).toBe(422);
    expect(await (await put({ changes: [change({ eventKey: 'nada.disso' })] })).json()).toEqual({ error: 'invalid_event' });
    expect(await (await put({ changes: [change(), change()] })).json()).toEqual({ error: 'invalid_event' });
    expect(await (await put({ changes: [change({ channelId: null })] })).json()).toEqual({ error: 'channel_required' });
    expect(await (await put({ changes: [change({ channelId: 'abc' })] })).json()).toEqual({ error: 'invalid_channel' });
    expect(await (await put({ changes: [change({ channelId: otherChannelId })] })).json()).toEqual({ error: 'invalid_channel' });
    expect(database.guildLogs.save).not.toHaveBeenCalled();
  });

  it('keeps saving the rest and answers 409 with the conflicting events', async () => {
    database.guildLogs.save.mockResolvedValueOnce({ ok: false, code: 'conflict' }).mockResolvedValueOnce({ ok: true, version: 2 });
    const response = await put({ changes: [change({ expectedVersion: 1 }), change({ eventKey: 'member.leave' })] });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'conflict', saved: [{ eventKey: 'member.leave', version: 2 }], conflicts: ['member.join'] });
  });

  it('answers 409 when the bot is not in the guild and 503 when Discord fails', async () => {
    discord.listChannels.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    expect((await put({ changes: [change()] })).status).toBe(409);
    discord.listChannels.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    expect((await put({ changes: [change()] })).status).toBe(503);
  });
});
