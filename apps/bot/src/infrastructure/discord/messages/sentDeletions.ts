import { Events, type Client } from 'discord.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** Porta mínima: tirar da aba Enviadas o que o Discord apagou. */
export interface SentDeletionsPort {
  readonly deliveries: {
    forgetMessage(guildId: string, messageId: string): Promise<boolean>;
    forgetChannel(guildId: string, channelId: string): Promise<number>;
  };
}

/**
 * Mensagem ou canal apagados no Discord (por qualquer pessoa, ou pelo botão Apagar da aba Enviadas) saem da aba
 * Enviadas na hora. Quem for apagado com o bot fora do ar é limpo na próxima vez que a aba for aberta.
 * Devolve a função que remove os ouvintes.
 */
export function watchSentDeletions(client: Client, database: SentDeletionsPort): () => void {
  const failed = (error: unknown): void => {
    log('error', 'sent_forget_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
  };
  const onMessage = (message: { id: string; guildId: string | null }): void => {
    if (message.guildId === null) return;
    database.deliveries.forgetMessage(message.guildId, message.id).catch(failed);
  };
  const onBulk = (messages: ReadonlyMap<string, { id: string; guildId: string | null }>): void => {
    for (const message of messages.values()) onMessage(message);
  };
  const onChannel = (channel: { id: string; guildId?: string }): void => {
    if (!channel.guildId) return;
    database.deliveries.forgetChannel(channel.guildId, channel.id).catch(failed);
  };
  client.on(Events.MessageDelete, onMessage);
  client.on(Events.MessageBulkDelete, onBulk);
  client.on(Events.ChannelDelete, onChannel);
  client.on(Events.ThreadDelete, onChannel);
  return () => {
    client.off(Events.MessageDelete, onMessage);
    client.off(Events.MessageBulkDelete, onBulk);
    client.off(Events.ChannelDelete, onChannel);
    client.off(Events.ThreadDelete, onChannel);
  };
}
