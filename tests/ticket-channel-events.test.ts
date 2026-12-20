import { describe, expect, it, vi } from 'vitest';
import { log } from '#bot/infrastructure/logging/logger.js';
import { handleTicketChannelDelete } from '../apps/bot/src/events/tickets/ticketChannelEvents.js';

vi.mock('#bot/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD_ID = '666948364507545600';
const CHANNEL_ID = '200000000000000010';

describe('limpeza de ticket apagado no Discord', () => {
  it('canal de servidor apagado tira o ticket do banco', async () => {
    const tickets = { removeByChannel: vi.fn(async (_guildId: string, _channelId: string) => true) };

    await handleTicketChannelDelete({ id: CHANNEL_ID, guildId: GUILD_ID } as never, tickets as never);

    expect(tickets.removeByChannel).toHaveBeenCalledWith(GUILD_ID, CHANNEL_ID);
  });

  it('DM não tem ticket e não toca no banco', async () => {
    const tickets = { removeByChannel: vi.fn(async (_guildId: string, _channelId: string) => true) };

    await handleTicketChannelDelete({ id: CHANNEL_ID, type: 1 } as never, tickets as never);

    expect(tickets.removeByChannel).not.toHaveBeenCalled();
  });

  it('falha do banco vai para o log e não sai do handler', async () => {
    const tickets = { removeByChannel: vi.fn(async () => { throw new Error('connection lost'); }) };

    await expect(handleTicketChannelDelete({ id: CHANNEL_ID, guildId: GUILD_ID } as never, tickets as never)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('error', 'ticket_channel_cleanup_failed', { errorName: 'Error' });
  });
});
