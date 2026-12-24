import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSentMessagesApi } from '../apps/site/server/sent-messages.js';

const GUILD_ID = '1422623678205657160';
const CHANNEL_ID = '666948364507545600';
const ACTOR_ID = '777948364507545611';
const MESSAGE_ID = '555948364507545622';
const SITE_URL = 'https://kuruttina.example';

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 12, channelId: CHANNEL_ID, templateName: 'painel', requestedBy: ACTOR_ID, status: 'sent', error: null, messageId: MESSAGE_ID,
  webhook: { name: 'Equipe', avatarUrl: null }, createdAt: new Date('2026-12-22T20:14:00Z'), deliveredAt: new Date('2026-12-22T20:14:05Z'), editedAt: null,
  ...overrides,
});
const buttons = [{ kind: 'buttons', buttons: [{ style: 'primary', label: 'Abrir', customId: 'kt:btn:abrir' }] }];

async function start(overrides: { messageState?: string; removal?: unknown; getTracked?: unknown; requestEdit?: unknown; template?: unknown; buttonComponents?: number[] } = {}) {
  const listTracked = vi.fn().mockResolvedValue({ items: [row(), row({ id: 11, status: 'failed', error: 'missing_permission', messageId: null, webhook: null })], nextBefore: 11 });
  const getTracked = vi.fn().mockResolvedValue('getTracked' in overrides ? overrides.getTracked : { ...row(), sentContent: { content: 'Oi', embeds: [], components: buttons } });
  const requestEdit = vi.fn().mockResolvedValue('requestEdit' in overrides ? overrides.requestEdit : { ok: true, id: 3 });
  const requestRemoval = vi.fn().mockResolvedValue('removal' in overrides ? overrides.removal : { ok: true, id: 9 });
  const messageState = vi.fn().mockResolvedValue(overrides.messageState ?? 'exists');
  const getEdit = vi.fn().mockResolvedValue({ status: 'applied', error: null });
  const templatesGet = vi.fn().mockResolvedValue('template' in overrides ? overrides.template : { content: { content: 'Oi', embeds: [], components: buttons } });
  const customActionsList = vi.fn().mockResolvedValue((overrides.buttonComponents ?? [7]).map((id) => ({ id })));
  const database = { deliveries: { listTracked, getTracked, requestEdit, requestRemoval, getEdit }, templates: { get: templatesGet }, customActions: { list: customActionsList }, customActionsConfig: { getSelect: vi.fn() } };
  const listChannels = vi.fn().mockResolvedValue({ ok: true, items: [{ id: CHANNEL_ID, name: 'anuncios', type: 'text', category: null }] });
  const memberName = vi.fn().mockResolvedValue('Kurutta');
  const auth = { getAuthorizedGuild: () => ({ status: 'ok', discordId: ACTOR_ID }) };
  const api = createSentMessagesApi({ siteUrl: SITE_URL } as never, auth as never, database as never, { listChannels, memberName, messageState } as never);
  server = createServer((req, res) => {
    const [path = '', search = ''] = (req.url ?? '').split('?');
    if (!api.handle(req, res, path, search)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, path: string, body?: unknown, origin: string | undefined = SITE_URL) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/guilds/${GUILD_ID}/sent-messages${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, any> | null };
  };
  return { call, listTracked, getTracked, requestEdit, requestRemoval, messageState, getEdit, memberName };
}

describe('GET /sent-messages', () => {
  it('lists with channel and requester names, a link, and never the raw requester id or message id fields', async () => {
    const { call, listTracked } = await start();
    const result = await call('GET', '');
    expect(result.status).toBe(200);
    expect(listTracked).toHaveBeenCalledExactlyOnceWith(GUILD_ID, { limit: 25 });
    expect(result.body?.nextBefore).toBe(11);
    expect(result.body?.items[0]).toMatchObject({
      id: 12, channelName: 'anuncios', templateName: 'painel', requestedByName: 'Kurutta', editable: true,
      link: `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`, webhook: { name: 'Equipe', avatarUrl: null },
    });
    expect(result.body?.items[1]).toMatchObject({ id: 11, status: 'failed', error: 'missing_permission', link: null, editable: false });
    expect(JSON.stringify(result.body)).not.toContain(ACTOR_ID);
    expect(Object.keys(result.body?.items[0])).not.toContain('messageId');
    expect(Object.keys(result.body?.items[0])).not.toContain('requestedBy');
  });

  it('passes the valid filters to the database', async () => {
    const { call, listTracked } = await start();
    await call('GET', `?before=40&template=painel&channel=${CHANNEL_ID}&kind=webhook`);
    expect(listTracked).toHaveBeenCalledExactlyOnceWith(GUILD_ID, { limit: 25, before: 40, templateName: 'painel', channelId: CHANNEL_ID, kind: 'webhook' });
  });

  it.each([
    ['?before=abc', 'invalid_cursor'],
    ['?template=Nome Ruim', 'invalid_template'],
    ['?channel=1', 'invalid_channel_id'],
    ['?kind=outro', 'invalid_kind'],
  ])('rejects %s', async (query, error) => {
    const { call, listTracked } = await start();
    expect(await call('GET', query)).toEqual({ status: 422, body: { error } });
    expect(listTracked).not.toHaveBeenCalled();
  });
});

describe('GET /sent-messages/:id', () => {
  it('returns the content as it was sent', async () => {
    const { call } = await start();
    const result = await call('GET', '/12');
    expect(result.status).toBe(200);
    expect(result.body?.content).toEqual({ content: 'Oi', embeds: [], components: buttons });
  });

  it('answers 404 for a message that is not tracked', async () => {
    const { call } = await start({ getTracked: null });
    expect((await call('GET', '/99')).status).toBe(404);
  });
});

describe('POST /sent-messages/:id/edits', () => {
  it('queues the edit with the components of the request, for this message only', async () => {
    const { call, requestEdit } = await start();
    const components = [{ kind: 'buttons', buttons: [{ style: 'primary', label: 'Abrir', customId: 'kt:btn:abrir' }, { style: 'success', label: 'Novo', customId: 'kt:btn:novo', component: 7 }] }];
    const result = await call('POST', '/12/edits', { content: { content: 'Novo', embeds: [], components } });
    expect(result).toEqual({ status: 202, body: { id: 3 } });
    expect(requestEdit).toHaveBeenCalledExactlyOnceWith({
      guildId: GUILD_ID, deliveryId: 12, requestedBy: ACTOR_ID, content: { content: 'Novo', embeds: [], components },
    });
  });

  it('allows removing every component', async () => {
    const { call, requestEdit } = await start();
    expect((await call('POST', '/12/edits', { content: { content: 'Novo', embeds: [], components: [] } })).status).toBe(202);
    expect(requestEdit).toHaveBeenCalledOnce();
  });

  it('refuses a button that points to a Component the server does not have', async () => {
    const { call, requestEdit } = await start({ buttonComponents: [] });
    const components = [{ kind: 'buttons', buttons: [{ style: 'success', label: 'Novo', customId: 'kt:btn:novo', component: 7 }] }];
    expect(await call('POST', '/12/edits', { content: { content: 'x', embeds: [], components } })).toEqual({ status: 422, body: { error: 'invalid_component' } });
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it('refuses a new button without Component, which would have no action', async () => {
    const { call, requestEdit } = await start();
    const components = [{ kind: 'buttons', buttons: [{ style: 'success', label: 'Novo', customId: 'kt:btn:novo' }] }];
    expect(await call('POST', '/12/edits', { content: { content: 'x', embeds: [], components } })).toEqual({ status: 422, body: { error: 'invalid_component' } });
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it('accepts a button without Component that the saved template already has (Sincronizar)', async () => {
    const { call } = await start({ getTracked: { ...row(), sentContent: { content: 'Oi', embeds: [], components: [] } } });
    expect((await call('POST', '/12/edits', { content: { content: 'x', embeds: [], components: buttons } })).status).toBe(202);
  });

  it('refuses content that the template engine rejects', async () => {
    const { call, requestEdit } = await start();
    expect(await call('POST', '/12/edits', { content: { content: 'x'.repeat(5000), embeds: [] } })).toEqual({ status: 422, body: { error: 'invalid_content' } });
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it.each([
    ['without content', {}],
    ['with another field', { content: { embeds: [] }, extra: 1 }],
    ['with content that is not an object', { content: 'texto' }],
  ])('rejects a body %s', async (_label, body) => {
    const { call, requestEdit } = await start();
    expect(await call('POST', '/12/edits', body)).toEqual({ status: 422, body: { error: 'invalid_json' } });
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it('requires the same origin', async () => {
    const { call, requestEdit } = await start();
    expect((await call('POST', '/12/edits', { content: { embeds: [] } }, 'https://outro.example')).status).toBe(403);
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it('answers 404 when the message is not tracked', async () => {
    const { call, requestEdit } = await start({ getTracked: null });
    expect((await call('POST', '/99/edits', { content: { content: 'a', embeds: [] } })).status).toBe(404);
    expect(requestEdit).not.toHaveBeenCalled();
  });

  it.each([['not_editable'], ['quota']])('reports %s as 409', async (code) => {
    const { call } = await start({ requestEdit: { ok: false, code } });
    expect(await call('POST', '/12/edits', { content: { content: 'a', embeds: [] } })).toEqual({ status: 409, body: { error: code } });
  });
});

describe('GET /sent-messages/:id/edits/:editId', () => {
  it('reports how the edit is going', async () => {
    const { call, getEdit } = await start();
    expect(await call('GET', '/12/edits/3')).toEqual({ status: 200, body: { status: 'applied', error: null } });
    expect(getEdit).toHaveBeenCalledExactlyOnceWith(GUILD_ID, 3);
  });
});

describe('verification when the list opens', () => {
  it('checks sent messages only, and keeps everything when Discord says they exist', async () => {
    const { call, messageState, requestRemoval } = await start();
    const result = await call('GET', '');
    expect(result.body?.items).toHaveLength(2);
    expect(messageState).toHaveBeenCalledExactlyOnceWith(CHANNEL_ID, MESSAGE_ID);
    expect(requestRemoval).not.toHaveBeenCalled();
  });

  it('hides a message Discord reports gone and queues a forget for the bot', async () => {
    const { call, requestRemoval } = await start({ messageState: 'gone' });
    const result = await call('GET', '');
    expect(result.body?.items.map((item: { id: number }) => item.id)).toEqual([11]);
    expect(requestRemoval).toHaveBeenCalledExactlyOnceWith({ guildId: GUILD_ID, deliveryId: 12, action: 'forget', requestedBy: ACTOR_ID });
  });

  it('keeps the message when Discord cannot say (unknown)', async () => {
    const { call, requestRemoval } = await start({ messageState: 'unknown' });
    expect((await call('GET', '')).body?.items).toHaveLength(2);
    expect(requestRemoval).not.toHaveBeenCalled();
  });
});

describe('POST /sent-messages/:id/delete', () => {
  it('queues the delete and answers 202 with the queue id', async () => {
    const { call, requestRemoval } = await start();
    const result = await call('POST', '/12/delete', {});
    expect(result).toMatchObject({ status: 202, body: { id: 9 } });
    expect(requestRemoval).toHaveBeenCalledExactlyOnceWith({ guildId: GUILD_ID, deliveryId: 12, action: 'delete', requestedBy: ACTOR_ID });
  });

  it('rejects a foreign origin and maps not_found, not_editable and quota', async () => {
    expect((await (await start()).call('POST', '/12/delete', {}, 'https://evil.example')).status).toBe(403);
    expect((await (await start({ removal: { ok: false, code: 'not_found' } })).call('POST', '/12/delete', {})).status).toBe(404);
    expect((await (await start({ removal: { ok: false, code: 'not_editable' } })).call('POST', '/12/delete', {})).body).toEqual({ error: 'not_editable' });
    expect((await (await start({ removal: { ok: false, code: 'quota' } })).call('POST', '/12/delete', {})).status).toBe(409);
  });

  it('only accepts POST', async () => {
    expect((await (await start()).call('GET', '/12/delete')).status).toBe(405);
  });
});
