import type { Message } from 'discord.js';
import type { EmojiAttachment } from '#bot/application/emojis/types.js';
import type { CommandsHandler } from '#bot/command-system/CommandsHandler.js';
import { commandFailureMessage, withEmojis } from '#bot/command-system/responses.js';
import { createChannelContext, createEmojiResolver, createRenderer, type CommandClientPort } from '#bot/infrastructure/discord/commands/commandContext.js';
import { log } from '#bot/infrastructure/logging/logger.js';

type MessageCommandPort = Pick<Message, 'content' | 'createdTimestamp' | 'id' | 'reply' | 'system' | 'webhookId'> & {
  readonly author: Pick<Message['author'], 'bot' | 'id'>;
  readonly client: CommandClientPort;
  readonly member?: Message['member'];
  readonly channel?: Message['channel'];
  /** Files attached to the triggering message; a real `Message` exposes its Collection. */
  readonly attachments: ReadonlyMap<string, EmojiAttachment>;
};

function attachmentsOf(message: MessageCommandPort): EmojiAttachment[] {
  return [...message.attachments.values()].map(({ url, name, size, contentType }) => ({
    url,
    name,
    size,
    contentType,
  }));
}

export async function handleMessageCreate(message: MessageCommandPort, commandsHandler: CommandsHandler): Promise<void> {
  if (message.author.bot || message.webhookId || message.system) return;
  const match = /^[kK]!([^\s]+)(?:\s|$)/u.exec(message.content);
  const commandName = match?.[1];
  if (!commandName || !commandsHandler.has(commandName)) return;
  const rawArgs = message.content.slice(message.content.indexOf(commandName) + commandName.length).trim();

  const emoji = createEmojiResolver(message.client.application);
  try {
    const memberPermissions = message.channel && !message.channel.isDMBased()
      ? message.member?.permissionsIn(message.channel)
      : undefined;
    await commandsHandler.execute(commandName, {
      userId: message.author.id,
      ...createChannelContext(message.channel, memberPermissions, undefined, message.author.id),
      attachments: attachmentsOf(message),
      apiPing: Math.max(0, Date.now() - message.createdTimestamp),
      gatewayPing: Math.max(0, Math.round(message.client.ws.ping)),
      acknowledge: async () => undefined,
      emoji,
      render: createRenderer(emoji),
      reply: async (content) => { await message.reply({ ...typeof content === 'string' ? { content } : content, failIfNotExists: false }); },
      rawArgs,
      commandMessageId: message.id,
    });
  } catch {
    // Do not log message content or upstream errors containing user input.
    log('error', 'prefix_command_failed', { command: commandName, messageId: message.id });
    try {
      // Mesma resposta do slash (interactionCreate.ts), sem detalhe do erro.
      await message.reply({ content: withEmojis(await emoji('error'), commandFailureMessage), failIfNotExists: false });
    } catch {
      log('error', 'prefix_command_failure_response_failed', { command: commandName, messageId: message.id });
    }
  }
}
