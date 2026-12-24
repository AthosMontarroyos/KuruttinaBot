import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { MessageTemplate } from '@kuruttina/message-templates';
import {
  createDeliveryPoller,
  type DeliveryDatabasePort,
} from '../apps/bot/src/infrastructure/discord/messages/deliveryPoller.js';
import { toCommandReply } from '../apps/bot/src/infrastructure/discord/messages/toCommandReply.js';
import { WebhookSendError } from '../apps/bot/src/infrastructure/discord/messages/webhookSender.js';

vi.mock('../apps/bot/src/infrastructure/discord/messages/toCommandReply.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/bot/src/infrastructure/discord/messages/toCommandReply.js')>();
  return { ...actual, toCommandReply: vi.fn(actual.toCommandReply) };
});

const simpleTemplate: MessageTemplate = { content: 'Olá!', embeds: [], components: [] };
const contentTemplate: MessageTemplate = { content: 'Oi {user.name}', embeds: [], components: [] };
const REQUESTER_ID = '222222222222222222';

function makeDatabase(overrides: Partial<DeliveryDatabasePort> = {}): DeliveryDatabasePort {
  return {
    deliveries: {
      claimPending: vi.fn().mockResolvedValue([]),
      markSent: vi.fn().mockResolvedValue(true),
      markFailed: vi.fn().mockResolvedValue(true),
      claimPendingEdits: vi.fn().mockResolvedValue([]),
      markEditApplied: vi.fn().mockResolvedValue(true),
      markEditFailed: vi.fn().mockResolvedValue(true),
    },
    templates: {
      getTemplate: vi.fn().mockResolvedValue({ content: simpleTemplate }),
    },
    ...overrides,
  } as DeliveryDatabasePort;
}

function makeClient(channel: unknown) {
  return {
    isReady: () => true,
    channels: { fetch: vi.fn().mockResolvedValue(channel) },
  } as never;
}

const requesterMember = {
  user: {
    id: REQUESTER_ID,
    displayName: 'Ana',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/2/a.png?size=256',
  },
};

/** Permissões efetivas de quem pediu no canal: por padrão, tudo liberado. */
function grants(...allowed: bigint[]) {
  return { has: (wanted: readonly bigint[]) => wanted.every((bit) => allowed.includes(bit)) };
}
const allowAll = { has: () => true };

function textChannel(
  guildId: string,
  send: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined),
  { permissions = allowAll as unknown, thread = false } = {},
) {
  return {
    isTextBased: () => true,
    isThread: () => thread,
    guildId,
    send,
    permissionsFor: vi.fn().mockReturnValue(permissions),
    guild: {
      id: guildId,
      name: 'Casa',
      memberCount: 6,
      iconURL: () => null,
      bannerURL: () => null,
      members: { fetch: vi.fn().mockResolvedValue(requesterMember) },
    },
  };
}

function contentChannel(send: ReturnType<typeof vi.fn>, membersFetch: ReturnType<typeof vi.fn>) {
  return {
    ...textChannel('guild-1', send),
    guild: {
      id: 'guild-1',
      name: 'Casa',
      memberCount: 6,
      iconURL: () => null,
      bannerURL: () => null,
      members: { fetch: membersFetch },
    },
  };
}

async function runOneTick(client: never, database: DeliveryDatabasePort, expectedSettled: number): Promise<void> {
  const poller = createDeliveryPoller(client, database, 1000000);
  // O primeiro ciclo roda imediatamente; espera a cadeia assíncrona inteira
  // (canal, template, envio e marcação) terminar antes de inspecionar os mocks.
  await vi.waitFor(() => {
    const settled = vi.mocked(database.deliveries.markSent).mock.calls.length
      + vi.mocked(database.deliveries.markFailed).mock.calls.length;
    expect(settled).toBeGreaterThanOrEqual(expectedSettled);
  });
  poller.stop();
}

describe('delivery poller', () => {
  it('fills user and guild variables, using the bot as the user, including the image fields', async () => {
    const template: MessageTemplate = {
      content: 'Oi {user.name} em {guild.name} ({guild.membercount})',
      embeds: [{
        title: '{user.mention}',
        thumbnail: { url: '{user.avatar}' },
        image: { url: '{guild.banner}' },
        author: { name: 'a', iconUrl: '{guild.avatar}' },
        footer: { text: 'f', iconUrl: '{user.avatar}' },
      }],
      components: [],
    };
    const send = vi.fn().mockResolvedValue(undefined);
    const channel = {
      ...textChannel('guild-1', send),
      guild: {
        id: '987654321098765432',
        name: 'Casa',
        memberCount: 6,
        iconURL: () => 'https://cdn.discordapp.com/icons/9/i.png?size=256',
        bannerURL: () => null,
        members: { fetch: vi.fn().mockResolvedValue(requesterMember) },
      },
    };
    const botUser = {
      id: '123456789012345678',
      displayName: 'Kuruttina Dev',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/b.png?size=256',
    };
    const client = { isReady: () => true, channels: { fetch: vi.fn().mockResolvedValue(channel) }, user: botUser } as never;
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 1, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
      templates: { getTemplate: vi.fn().mockResolvedValue({ content: template }) },
    });

    await runOneTick(client, database, 1);

    const sent = send.mock.calls[0]?.[0];
    expect(sent.content).toBe('Oi Kuruttina Dev em Casa (6)');
    expect(sent.embeds[0]).toMatchObject({
      title: '<@123456789012345678>',
      thumbnail: { url: 'https://cdn.discordapp.com/avatars/1/b.png?size=256' },
      author: { name: 'a', icon_url: 'https://cdn.discordapp.com/icons/9/i.png?size=256' },
      footer: { text: 'f', icon_url: 'https://cdn.discordapp.com/avatars/1/b.png?size=256' },
    });
    expect(sent.embeds[0]).not.toHaveProperty('image');
  });

  it('sends the rendered template and marks the delivery as sent', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const channel = textChannel('guild-1', send);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 1, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: 'Olá!', allowedMentions: { parse: [] } }));
    expect(database.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(1);
    expect(database.deliveries.markFailed).not.toHaveBeenCalled();
  });

  it('a failed markSent is logged and the delivery is not sent again or marked failed', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const channel = textChannel('guild-1', send);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 3, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockRejectedValue(new Error('connection lost')),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });

    await runOneTick(makeClient(channel), database, 1);

    expect(send).toHaveBeenCalledOnce();
    expect(database.deliveries.markFailed).not.toHaveBeenCalled();
  });

  it('renders a delivery with content using the member who requested it', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const membersFetch = vi.fn().mockResolvedValue({
      user: {
        id: REQUESTER_ID,
        displayName: 'Ana',
        displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/2/a.png?size=256',
      },
    });
    const channel = contentChannel(send, membersFetch);
    const botUser = {
      id: '123456789012345678',
      displayName: 'Kuruttina Dev',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/b.png?size=256',
    };
    const client = { isReady: () => true, channels: { fetch: vi.fn().mockResolvedValue(channel) }, user: botUser } as never;
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 9, guildId: 'guild-1', channelId: 'channel-1', templateName: null, content: contentTemplate, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });

    await runOneTick(client, database, 1);

    expect(membersFetch).toHaveBeenCalledExactlyOnceWith(REQUESTER_ID);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      content: 'Oi Ana',
      allowedMentions: { parse: [], users: [REQUESTER_ID] },
    }));
    expect(database.templates.getTemplate).not.toHaveBeenCalled();
    expect(database.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(9);
    expect(database.deliveries.markFailed).not.toHaveBeenCalled();
  });

  it('fails with invalid_template when the queued content does not pass the template engine', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const membersFetch = vi.fn().mockResolvedValue({ user: { id: REQUESTER_ID } });
    const channel = contentChannel(send, membersFetch);
    const client = { isReady: () => true, channels: { fetch: vi.fn().mockResolvedValue(channel) }, user: null } as never;
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 11, guildId: 'guild-1', channelId: 'channel-1', templateName: null, content: { content: 'sem embeds' }, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });

    await runOneTick(client, database, 1);

    expect(send).not.toHaveBeenCalled();
    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(11, 'invalid_template');
  });

  it('fails with requester_not_found when the requester is no longer in the server', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const membersFetch = vi.fn().mockRejectedValue(new Error('Unknown Member'));
    const channel = contentChannel(send, membersFetch);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 10, guildId: 'guild-1', channelId: 'channel-1', templateName: null, content: contentTemplate, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(send).not.toHaveBeenCalled();
    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(10, 'requester_not_found');
    expect(database.deliveries.markSent).not.toHaveBeenCalled();
  });

  describe('requester permission in the channel', () => {
    const savedDelivery = { id: 30, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID };
    const databaseWith = (delivery: unknown) => makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([delivery]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    } as never);

    it('fails with requester_missing_permission when the requester cannot see the channel', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const webhookSend = vi.fn().mockResolvedValue(undefined);
      const channel = textChannel('guild-1', send, { permissions: grants(PermissionFlagsBits.SendMessages) });
      const database = databaseWith({ ...savedDelivery, webhook: { name: 'Lua', avatarUrl: null } });
      const poller = createDeliveryPoller(makeClient(channel), database, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(database.deliveries.markFailed).toHaveBeenCalled());
      poller.stop();

      expect(channel.permissionsFor).toHaveBeenCalledExactlyOnceWith(requesterMember);
      expect(send).not.toHaveBeenCalled();
      expect(webhookSend).not.toHaveBeenCalled();
      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(30, 'requester_missing_permission');
      expect(database.deliveries.markSent).not.toHaveBeenCalled();
    });

    it('fails with requester_missing_permission when the requester cannot send messages there', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const channel = textChannel('guild-1', send, { permissions: grants(PermissionFlagsBits.ViewChannel) });
      const database = databaseWith(savedDelivery);

      await runOneTick(makeClient(channel), database, 1);

      expect(send).not.toHaveBeenCalled();
      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(30, 'requester_missing_permission');
    });

    it('requires Send Messages in Threads, not Send Messages, inside a thread', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const noThreadSend = textChannel('guild-1', send, {
        thread: true,
        permissions: grants(PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages),
      });
      const blocked = databaseWith(savedDelivery);
      await runOneTick(makeClient(noThreadSend), blocked, 1);
      expect(send).not.toHaveBeenCalled();
      expect(blocked.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(30, 'requester_missing_permission');

      const threadSend = textChannel('guild-1', send, {
        thread: true,
        permissions: grants(PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads),
      });
      const allowed = databaseWith(savedDelivery);
      await runOneTick(makeClient(threadSend), allowed, 1);
      expect(send).toHaveBeenCalledOnce();
      expect(allowed.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(30);
    });

    it('fails with requester_missing_permission when Discord cannot compute the permissions', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const channel = textChannel('guild-1', send, { permissions: null });
      const database = databaseWith(savedDelivery);

      await runOneTick(makeClient(channel), database, 1);

      expect(send).not.toHaveBeenCalled();
      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(30, 'requester_missing_permission');
    });

    it('fails a saved template with requester_not_found when the requester left the server', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const channel = textChannel('guild-1', send);
      channel.guild.members.fetch.mockRejectedValue(new Error('Unknown Member'));
      const database = databaseWith(savedDelivery);

      await runOneTick(makeClient(channel), database, 1);

      expect(send).not.toHaveBeenCalled();
      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(30, 'requester_not_found');
    });
  });

  it('fails with channel_not_found when the channel fetch returns null', async () => {
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 2, guildId: 'guild-1', channelId: 'channel-missing', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(null);

    await runOneTick(client, database, 1);

    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(2, 'channel_not_found');
  });

  it('fails with wrong_guild when the channel belongs to another server', async () => {
    const channel = textChannel('guild-other');
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 3, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(3, 'wrong_guild');
  });

  it('fails with template_not_found when the template no longer exists', async () => {
    const channel = textChannel('guild-1');
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 4, guildId: 'guild-1', channelId: 'channel-1', templateName: 'gone', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
      templates: { getTemplate: vi.fn().mockResolvedValue(null) },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(4, 'template_not_found');
  });

  it('fails with send_failed when sending raises an unknown error', async () => {
    const send = vi.fn().mockRejectedValue(new Error('network error'));
    const channel = textChannel('guild-1', send);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 5, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(5, 'send_failed');
  });

  it('keeps processing the remaining items of the cycle when one item fails', async () => {
    const sendOk = vi.fn().mockResolvedValue(undefined);
    const channelOk = textChannel('guild-1', sendOk);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 6, guildId: 'guild-1', channelId: 'channel-missing', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
          { id: 7, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = {
      isReady: () => true,
      channels: {
        fetch: vi.fn((channelId: string) => Promise.resolve(channelId === 'channel-1' ? channelOk : null)),
      },
    } as never;

    await runOneTick(client, database, 2);

    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(6, 'channel_not_found');
    expect(database.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('fails with render_failed when the template cannot be converted', async () => {
    vi.mocked(toCommandReply).mockImplementationOnce(() => {
      throw new Error('componente desconhecido');
    });
    const send = vi.fn().mockResolvedValue(undefined);
    const channel = textChannel('guild-1', send);
    const database = makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([
          { id: 8, guildId: 'guild-1', channelId: 'channel-1', templateName: 'broken', content: null, requestedBy: REQUESTER_ID },
        ]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    });
    const client = makeClient(channel);

    await runOneTick(client, database, 1);

    expect(send).not.toHaveBeenCalled();
    expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(8, 'render_failed');
    expect(database.deliveries.markSent).not.toHaveBeenCalled();
  });

  describe('webhook delivery', () => {
    const webhookDelivery = (webhook: unknown) => ({
      id: 20, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID, webhook,
    });
    const databaseWith = (delivery: unknown) => makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValueOnce([delivery]).mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
      },
    } as never);

    it('sends through the webhook sender with the validated name and photo, without notifying anyone', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const webhookSend = vi.fn().mockResolvedValue(undefined);
      const channel = textChannel('guild-1', send);
      const database = databaseWith(webhookDelivery({ name: ' Lua ', avatarUrl: 'https://exemplo.com/a.png' }));
      const poller = createDeliveryPoller(makeClient(channel), database, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(database.deliveries.markSent).toHaveBeenCalled());
      poller.stop();

      expect(send).not.toHaveBeenCalled();
      expect(webhookSend).toHaveBeenCalledExactlyOnceWith(
        channel,
        expect.objectContaining({ content: 'Olá!', allowedMentions: { parse: [] } }),
        { name: 'Lua', avatarUrl: 'https://exemplo.com/a.png' },
        REQUESTER_ID,
      );
      expect(database.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(20);
    });

    it('revalidates the identity coming from the queue and fails with invalid_webhook', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const webhookSend = vi.fn().mockResolvedValue(undefined);
      const database = databaseWith(webhookDelivery({ name: 'Discord Oficial', avatarUrl: null }));
      const poller = createDeliveryPoller(makeClient(textChannel('guild-1', send)), database, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(database.deliveries.markFailed).toHaveBeenCalled());
      poller.stop();

      expect(send).not.toHaveBeenCalled();
      expect(webhookSend).not.toHaveBeenCalled();
      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(20, 'invalid_webhook');
    });

    it('records the stable code when the webhook cannot be used', async () => {
      const webhookSend = vi.fn().mockRejectedValue(new WebhookSendError('webhook_missing_permission'));
      const database = databaseWith(webhookDelivery({ name: 'Lua', avatarUrl: null }));
      const poller = createDeliveryPoller(makeClient(textChannel('guild-1')), database, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(database.deliveries.markFailed).toHaveBeenCalled());
      poller.stop();

      expect(database.deliveries.markFailed).toHaveBeenCalledExactlyOnceWith(20, 'webhook_missing_permission');
      expect(database.deliveries.markSent).not.toHaveBeenCalled();
    });

    it('keeps sending as the bot when the delivery has no webhook', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const webhookSend = vi.fn();
      const database = databaseWith(webhookDelivery(null));
      const poller = createDeliveryPoller(makeClient(textChannel('guild-1', send)), database, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(database.deliveries.markSent).toHaveBeenCalled());
      poller.stop();

      expect(send).toHaveBeenCalledOnce();
      expect(webhookSend).not.toHaveBeenCalled();
    });
  });
});

describe('delivery poller shutdown', () => {
  it('does not claim deliveries before the client is ready', async () => {
    vi.useFakeTimers();
    try {
      let ready = false;
      const send = vi.fn().mockResolvedValue(undefined);
      const client = { isReady: () => ready, channels: { fetch: vi.fn().mockResolvedValue(textChannel('guild-1', send)) } } as never;
      const database = makeDatabase({
        deliveries: {
          claimPending: vi.fn().mockResolvedValueOnce([
            { id: 8, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID },
          ]).mockResolvedValue([]),
          markSent: vi.fn().mockResolvedValue(true),
          markFailed: vi.fn().mockResolvedValue(true),
          claimPendingEdits: vi.fn().mockResolvedValue([]),
          markEditApplied: vi.fn().mockResolvedValue(true),
          markEditFailed: vi.fn().mockResolvedValue(true),
        },
      });
      const poller = createDeliveryPoller(client, database, 1000);
      await vi.advanceTimersByTimeAsync(2500);
      expect(database.deliveries.claimPending).not.toHaveBeenCalled();

      ready = true;
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(database.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(8));
      expect(database.deliveries.markFailed).not.toHaveBeenCalled();
      await poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stop waits for the cycle in progress before resolving', async () => {
    let release: (value: never[]) => void = () => undefined;
    const claimPending = vi.fn(() => new Promise<never[]>((resolve) => { release = resolve; }));
    const database = makeDatabase({ deliveries: { claimPending, markSent: vi.fn(), markFailed: vi.fn(), claimPendingEdits: vi.fn().mockResolvedValue([]), markEditApplied: vi.fn(), markEditFailed: vi.fn() } } as Partial<DeliveryDatabasePort>);
    const poller = createDeliveryPoller(makeClient(textChannel('guild-1')), database, 1000000);
    await vi.waitFor(() => expect(claimPending).toHaveBeenCalledTimes(1));
    let stopped = false;
    const stopping = poller.stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release([]);
    await stopping;
    expect(stopped).toBe(true);
    expect(claimPending).toHaveBeenCalledTimes(1);
  });

  describe('sent messages (aba Enviadas)', () => {
    const BOT_ID = '123456789012345678';
    const MESSAGE_ID = '333333333333333333';
    const WEBHOOK_ID = '444444444444444444';
    const trackedDelivery = { id: 40, guildId: 'guild-1', channelId: 'channel-1', templateName: 'welcome', content: null, requestedBy: REQUESTER_ID, tracked: true };
    const database = (overrides: Record<string, unknown>) => makeDatabase({
      deliveries: {
        claimPending: vi.fn().mockResolvedValue([]),
        markSent: vi.fn().mockResolvedValue(true),
        markFailed: vi.fn().mockResolvedValue(true),
        claimPendingEdits: vi.fn().mockResolvedValue([]),
        markEditApplied: vi.fn().mockResolvedValue(true),
        markEditFailed: vi.fn().mockResolvedValue(true),
        ...overrides,
      },
    } as never);
    const clientWith = (channel: unknown) => ({ isReady: () => true, channels: { fetch: vi.fn().mockResolvedValue(channel) }, user: { id: BOT_ID, displayName: 'Kuruttina', displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/b.png?size=256' } }) as never;
    const edit = { id: 7, guildId: 'guild-1', channelId: 'channel-1', messageId: MESSAGE_ID, webhookId: null, content: { content: 'Novo {guild.name}', embeds: [], components: [] }, requestedBy: REQUESTER_ID };

    it('records the message id and the template as sent for a tracked delivery sent as the bot', async () => {
      const send = vi.fn().mockResolvedValue({ id: MESSAGE_ID });
      const db = database({ claimPending: vi.fn().mockResolvedValueOnce([trackedDelivery]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(textChannel('guild-1', send)), db, 1000000);
      await vi.waitFor(() => expect(db.deliveries.markSent).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(40, { messageId: MESSAGE_ID, webhookId: null, sentContent: simpleTemplate });
    });

    it('records the webhook id too when a tracked delivery goes out by webhook', async () => {
      const webhookSend = vi.fn().mockResolvedValue({ messageId: MESSAGE_ID, webhookId: WEBHOOK_ID });
      const db = database({ claimPending: vi.fn().mockResolvedValueOnce([{ ...trackedDelivery, webhook: { name: 'Lua', avatarUrl: null } }]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(textChannel('guild-1')), db, 1000000, { send: webhookSend, edit: vi.fn(), remove: vi.fn() });
      await vi.waitFor(() => expect(db.deliveries.markSent).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markSent).toHaveBeenCalledExactlyOnceWith(40, { messageId: MESSAGE_ID, webhookId: WEBHOOK_ID, sentContent: simpleTemplate });
    });

    it('edits the bot message, clearing what the new content no longer has', async () => {
      const messageEdit = vi.fn().mockResolvedValue(undefined);
      const channel = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockResolvedValue({ author: { id: BOT_ID }, edit: messageEdit }) } };
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([edit]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(channel), db, 1000000);
      await vi.waitFor(() => expect(db.deliveries.markEditApplied).toHaveBeenCalled());
      await poller.stop();
      expect(channel.messages.fetch).toHaveBeenCalledWith(MESSAGE_ID);
      expect(messageEdit).toHaveBeenCalledExactlyOnceWith({ content: 'Novo Casa', embeds: [], components: [], allowedMentions: { parse: [] } });
      expect(db.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
      expect(db.deliveries.markEditFailed).not.toHaveBeenCalled();
    });

    it('edits a webhook message only through the webhook that sent it', async () => {
      const webhookEdit = vi.fn().mockResolvedValue(undefined);
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([{ ...edit, webhookId: WEBHOOK_ID }]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(textChannel('guild-1')), db, 1000000, { send: vi.fn(), edit: webhookEdit, remove: vi.fn() });
      await vi.waitFor(() => expect(db.deliveries.markEditApplied).toHaveBeenCalled());
      await poller.stop();
      expect(webhookEdit).toHaveBeenCalledExactlyOnceWith(expect.anything(), { webhookId: WEBHOOK_ID, messageId: MESSAGE_ID }, expect.objectContaining({ content: 'Novo Casa' }));
    });

    it('fails with webhook_gone when the sending webhook no longer exists', async () => {
      const webhookEdit = vi.fn().mockRejectedValue(new WebhookSendError('webhook_gone'));
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([{ ...edit, webhookId: WEBHOOK_ID }]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(textChannel('guild-1')), db, 1000000, { send: vi.fn(), edit: webhookEdit, remove: vi.fn() });
      await vi.waitFor(() => expect(db.deliveries.markEditFailed).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'webhook_gone');
      expect(db.deliveries.markEditApplied).not.toHaveBeenCalled();
    });

    describe('delete and forget', () => {
      const remove = { ...edit, action: 'delete', content: null };
      const forget = { ...edit, action: 'forget', content: null };
      const unknownMessage = Object.assign(new Error('Unknown Message'), { code: 10008 });
      const run = async (db: ReturnType<typeof database>, channel: unknown, webhooks?: Parameters<typeof createDeliveryPoller>[3], done: 'markEditApplied' | 'markEditFailed' = 'markEditApplied') => {
        const poller = createDeliveryPoller(clientWith(channel), db, 1000000, webhooks);
        await vi.waitFor(() => expect(db.deliveries[done]).toHaveBeenCalled());
        await poller.stop();
      };

      it('deletes the bot message and finishes the request', async () => {
        const del = vi.fn().mockResolvedValue(undefined);
        const channel = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockResolvedValue({ author: { id: BOT_ID }, delete: del }) } };
        const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([remove]).mockResolvedValue([]) });
        await run(db, channel);
        expect(del).toHaveBeenCalledOnce();
        expect(db.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
      });

      it('deletes a webhook message through the webhook that sent it', async () => {
        const webhookRemove = vi.fn().mockResolvedValue(undefined);
        const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([{ ...remove, webhookId: WEBHOOK_ID }]).mockResolvedValue([]) });
        await run(db, textChannel('guild-1'), { send: vi.fn(), edit: vi.fn(), remove: webhookRemove });
        expect(webhookRemove).toHaveBeenCalledExactlyOnceWith(expect.anything(), { webhookId: WEBHOOK_ID, messageId: MESSAGE_ID });
        expect(db.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
      });

      it('counts a message already gone as done', async () => {
        const channel = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockRejectedValue(unknownMessage) } };
        const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([remove]).mockResolvedValue([]) });
        await run(db, channel);
        expect(db.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
        expect(db.deliveries.markEditFailed).not.toHaveBeenCalled();
      });

      it('does not delete when the requester cannot send in the channel', async () => {
        const del = vi.fn();
        const channel = { ...textChannel('guild-1', vi.fn(), { permissions: grants(PermissionFlagsBits.ViewChannel) }), messages: { fetch: vi.fn().mockResolvedValue({ author: { id: BOT_ID }, delete: del }) } };
        const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([remove]).mockResolvedValue([]) });
        await run(db, channel, undefined, 'markEditFailed');
        expect(db.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'requester_missing_permission');
        expect(del).not.toHaveBeenCalled();
      });

      it('finishes delete and forget as done when the delivery already left the list (no message id)', async () => {
        const dbDelete = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([{ ...remove, messageId: null }]).mockResolvedValue([]) });
        await run(dbDelete, textChannel('guild-1'));
        expect(dbDelete.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
        const dbForget = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([{ ...forget, messageId: null }]).mockResolvedValue([]) });
        await run(dbForget, textChannel('guild-1'));
        expect(dbForget.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);
      });

      it('forgets only when the bot confirms the message is gone', async () => {
        const gone = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockRejectedValue(unknownMessage) } };
        const dbGone = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([forget]).mockResolvedValue([]) });
        await run(dbGone, gone);
        expect(dbGone.deliveries.markEditApplied).toHaveBeenCalledExactlyOnceWith(7);

        const there = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockResolvedValue({ id: MESSAGE_ID }) } };
        const dbThere = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([forget]).mockResolvedValue([]) });
        await run(dbThere, there, undefined, 'markEditFailed');
        expect(dbThere.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'still_exists');
        expect(dbThere.deliveries.markEditApplied).not.toHaveBeenCalled();
      });

      it('keeps the delivery on a doubtful answer (permission error) when forgetting', async () => {
        const denied = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockRejectedValue(Object.assign(new Error('Missing Access'), { code: 50001 })) } };
        const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([forget]).mockResolvedValue([]) });
        await run(db, denied, undefined, 'markEditFailed');
        expect(db.deliveries.markEditApplied).not.toHaveBeenCalled();
      });
    });

    it('does not edit when the requester cannot send in the channel', async () => {
      const messageEdit = vi.fn();
      const channel = { ...textChannel('guild-1', vi.fn(), { permissions: grants(PermissionFlagsBits.ViewChannel) }), messages: { fetch: vi.fn().mockResolvedValue({ author: { id: BOT_ID }, edit: messageEdit }) } };
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([edit]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(channel), db, 1000000);
      await vi.waitFor(() => expect(db.deliveries.markEditFailed).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'requester_missing_permission');
      expect(messageEdit).not.toHaveBeenCalled();
    });

    it('refuses to edit a message that the bot did not send', async () => {
      const messageEdit = vi.fn();
      const channel = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockResolvedValue({ author: { id: '999999999999999999' }, edit: messageEdit }) } };
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([edit]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(channel), db, 1000000);
      await vi.waitFor(() => expect(db.deliveries.markEditFailed).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'not_editable');
      expect(messageEdit).not.toHaveBeenCalled();
    });

    it('reports message_not_found when the message was deleted on Discord', async () => {
      const channel = { ...textChannel('guild-1'), messages: { fetch: vi.fn().mockRejectedValue(Object.assign(new Error('Unknown Message'), { code: 10008 })) } };
      const db = database({ claimPendingEdits: vi.fn().mockResolvedValueOnce([edit]).mockResolvedValue([]) });
      const poller = createDeliveryPoller(clientWith(channel), db, 1000000);
      await vi.waitFor(() => expect(db.deliveries.markEditFailed).toHaveBeenCalled());
      await poller.stop();
      expect(db.deliveries.markEditFailed).toHaveBeenCalledExactlyOnceWith(7, 'message_not_found');
    });
  });
});
