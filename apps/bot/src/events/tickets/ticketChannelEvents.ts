import type { AnyThreadChannel, Channel } from 'discord.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import type { TicketDatabasePort } from '#bot/infrastructure/discord/tickets/ticketPorts.js';

/**
 * Canal ou tópico apagado no servidor: tira o ticket correspondente do banco, para não ficar um registro de canal que
 * não existe mais. Canal fora de servidor (DM) não tem ticket. Erro vai para o log e nunca é lançado.
 */
export async function handleTicketChannelDelete(
  channel: Channel | AnyThreadChannel,
  tickets: TicketDatabasePort['tickets'],
): Promise<void> {
  if (!('guildId' in channel) || typeof channel.guildId !== 'string') return;
  try {
    await tickets.removeByChannel(channel.guildId, channel.id);
  } catch (error) {
    log('error', 'ticket_channel_cleanup_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
  }
}
