import { EventEmitter } from 'node:events';
import { Events } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { watchSentDeletions } from '../apps/bot/src/infrastructure/discord/messages/sentDeletions.js';

function setup() {
  const client = new EventEmitter();
  const deliveries = { forgetMessage: vi.fn().mockResolvedValue(true), forgetChannel: vi.fn().mockResolvedValue(1) };
  const stop = watchSentDeletions(client as never, { deliveries });
  return { client, deliveries, stop };
}

describe('watchSentDeletions', () => {
  it('forgets a deleted guild message, partial or not, and ignores DMs', () => {
    const { client, deliveries } = setup();
    client.emit(Events.MessageDelete, { id: 'm1', guildId: 'g1' });
    client.emit(Events.MessageDelete, { id: 'm2', guildId: null });
    expect(deliveries.forgetMessage).toHaveBeenCalledExactlyOnceWith('g1', 'm1');
  });

  it('forgets every message of a bulk delete', () => {
    const { client, deliveries } = setup();
    client.emit(Events.MessageBulkDelete, new Map([['a', { id: 'a', guildId: 'g1' }], ['b', { id: 'b', guildId: 'g1' }]]));
    expect(deliveries.forgetMessage.mock.calls).toEqual([['g1', 'a'], ['g1', 'b']]);
  });

  it('forgets a deleted channel or thread', () => {
    const { client, deliveries } = setup();
    client.emit(Events.ChannelDelete, { id: 'c1', guildId: 'g1' });
    client.emit(Events.ThreadDelete, { id: 't1', guildId: 'g1' });
    client.emit(Events.ChannelDelete, { id: 'dm' });
    expect(deliveries.forgetChannel.mock.calls).toEqual([['g1', 'c1'], ['g1', 't1']]);
  });

  it('survives a database failure and stops listening when asked', async () => {
    const { client, deliveries, stop } = setup();
    deliveries.forgetMessage.mockRejectedValueOnce(new Error('db down'));
    client.emit(Events.MessageDelete, { id: 'm1', guildId: 'g1' });
    await Promise.resolve();
    stop();
    client.emit(Events.MessageDelete, { id: 'm2', guildId: 'g1' });
    expect(deliveries.forgetMessage).toHaveBeenCalledTimes(1);
  });
});
