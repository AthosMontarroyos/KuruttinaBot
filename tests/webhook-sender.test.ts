import { ChannelType, Collection } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { createWebhookSender, WebhookSendError } from '../apps/bot/src/infrastructure/discord/messages/webhookSender.js';
import { log } from '../apps/bot/src/infrastructure/logging/logger.js';

vi.mock('../apps/bot/src/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const BOT_ID = '123456789012345678';
const identity = { name: 'Lua', avatarUrl: 'https://exemplo.com/a.png' };

function makeWebhook(send = vi.fn().mockResolvedValue(undefined)) {
  return { owner: { id: BOT_ID }, token: 'segredo-do-webhook', send };
}

function makeHost(overrides: Record<string, unknown> = {}) {
  const created = makeWebhook();
  const host = {
    id: 'host-1',
    type: ChannelType.GuildText,
    isThread: () => false,
    guild: { id: 'guild-1', members: { me: {} } },
    permissionsFor: vi.fn().mockReturnValue({ has: () => true }),
    fetchWebhooks: vi.fn().mockResolvedValue(new Collection()),
    createWebhook: vi.fn().mockResolvedValue(created),
    ...overrides,
  };
  return { host, created };
}

const client = { user: { id: BOT_ID } } as never;
const payload = { content: 'Olá', allowedMentions: { parse: [] as const } };

describe('webhook sender', () => {
  it('creates the channel webhook once, then reuses it from memory', async () => {
    const { host, created } = makeHost();
    const sender = createWebhookSender(client);

    await sender.send(host as never, payload, identity);
    await sender.send(host as never, payload, identity);

    expect(host.createWebhook).toHaveBeenCalledOnce();
    expect(host.fetchWebhooks).toHaveBeenCalledOnce();
    expect(created.send).toHaveBeenCalledTimes(2);
    expect(created.send).toHaveBeenCalledWith({ ...payload, username: 'Lua', avatarURL: 'https://exemplo.com/a.png' });
  });

  it('reuses a webhook the bot already owns instead of creating another', async () => {
    const own = makeWebhook();
    const foreign = { owner: { id: '999999999999999999' }, token: 'x', send: vi.fn() };
    const { host } = makeHost({ fetchWebhooks: vi.fn().mockResolvedValue(new Collection([['1', foreign], ['2', own]])) });

    await createWebhookSender(client).send(host as never, payload, { name: 'Lua', avatarUrl: null });

    expect(host.createWebhook).not.toHaveBeenCalled();
    expect(own.send).toHaveBeenCalledWith({ ...payload, username: 'Lua' });
    expect(foreign.send).not.toHaveBeenCalled();
  });

  it('notes who asked for the send before creating the webhook, so the log credits them and not the bot', async () => {
    const { host } = makeHost();
    const note = vi.fn();
    const recorderFor = vi.fn().mockReturnValue({ note });
    const sender = createWebhookSender(client, { recorderFor });

    await sender.send(host as never, payload, identity, '555555555555555555');

    expect(recorderFor).toHaveBeenCalledExactlyOnceWith('guild-1', '555555555555555555');
    expect(note).toHaveBeenCalledExactlyOnceWith('webhook_create', 'host-1');
    expect(note.mock.invocationCallOrder[0]).toBeLessThan(host.createWebhook.mock.invocationCallOrder[0] ?? 0);
  });

  it('notes nothing when it reuses a webhook or nobody is named', async () => {
    const recorderFor = vi.fn().mockReturnValue({ note: vi.fn() });
    const { host: withOwn } = makeHost({ fetchWebhooks: vi.fn().mockResolvedValue(new Collection([['2', makeWebhook()]])) });
    await createWebhookSender(client, { recorderFor }).send(withOwn as never, payload, identity, '555555555555555555');
    const { host } = makeHost();
    await createWebhookSender(client, { recorderFor }).send(host as never, payload, identity);
    expect(recorderFor).not.toHaveBeenCalled();
  });

  it('fails with webhook_missing_permission before touching the API when the bot lacks Manage Webhooks', async () => {
    const { host } = makeHost({ permissionsFor: vi.fn().mockReturnValue({ has: () => false }) });
    await expect(createWebhookSender(client).send(host as never, payload, identity)).rejects.toMatchObject({ code: 'webhook_missing_permission' });
    expect(host.fetchWebhooks).not.toHaveBeenCalled();
    expect(host.createWebhook).not.toHaveBeenCalled();
  });

  it('refuses channels that cannot hold webhooks', async () => {
    const { host } = makeHost({ type: ChannelType.GuildForum });
    await expect(createWebhookSender(client).send(host as never, payload, identity)).rejects.toMatchObject({ code: 'webhook_unsupported_channel' });
  });

  it('sends to a thread through the parent channel webhook', async () => {
    const { host, created } = makeHost();
    const thread = { id: 'thread-9', isThread: () => true, parent: host };

    await createWebhookSender(client).send(thread as never, payload, identity);

    expect(created.send).toHaveBeenCalledWith(expect.objectContaining({ threadId: 'thread-9', username: 'Lua' }));
  });

  it('finds or creates a new webhook once when the cached one was deleted', async () => {
    const stale = makeWebhook(vi.fn().mockRejectedValue(Object.assign(new Error('Unknown Webhook'), { code: 10015 })));
    const fresh = makeWebhook();
    const { host } = makeHost({ createWebhook: vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh) });
    const sender = createWebhookSender(client);

    await sender.send(host as never, payload, identity);

    expect(host.createWebhook).toHaveBeenCalledTimes(2);
    expect(fresh.send).toHaveBeenCalledOnce();
  });

  it('maps API failures to stable codes without leaking the Discord message or the token', async () => {
    const denied = makeWebhook(vi.fn().mockRejectedValue(Object.assign(new Error('Missing Permissions segredo-do-webhook'), { code: 50013 })));
    const broken = makeWebhook(vi.fn().mockRejectedValue(new Error('boom segredo-do-webhook')));

    const first = makeHost({ createWebhook: vi.fn().mockResolvedValue(denied) });
    await expect(createWebhookSender(client).send(first.host as never, payload, identity)).rejects.toMatchObject({ code: 'webhook_missing_permission' });

    const second = makeHost({ createWebhook: vi.fn().mockResolvedValue(broken) });
    const error = await createWebhookSender(client).send(second.host as never, payload, identity).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebhookSendError);
    expect((error as WebhookSendError).code).toBe('webhook_failed');
    expect(String((error as Error).message)).not.toContain('segredo');
  });

  it('logs the numeric API code of a failure, never the Discord message or the token', async () => {
    vi.mocked(log).mockClear();
    const rateLimited = makeWebhook(vi.fn().mockRejectedValue(Object.assign(new Error('Too many segredo-do-webhook'), { code: 30007 })));
    const { host } = makeHost({ createWebhook: vi.fn().mockResolvedValue(rateLimited) });

    await expect(createWebhookSender(client).send(host as never, payload, identity)).rejects.toMatchObject({ code: 'webhook_failed' });

    expect(log).toHaveBeenCalledWith('warn', 'webhook_send_failed', {
      guildId: 'guild-1', channelId: 'host-1', failure: 'webhook_failed', apiCode: 30007, errorName: 'Error',
    });
    expect(JSON.stringify(vi.mocked(log).mock.calls)).not.toContain('segredo');
  });
});
