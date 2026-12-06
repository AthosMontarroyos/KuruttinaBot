import type { Channel, Client, Guild, GuildTextBasedChannel } from 'discord.js';
import type { LogConfig } from '#bot/application/logs/config.js';
import { LOG_EVENTS } from '#bot/application/logs/events.js';
import { emojiNamesOf, renderLogEmbed, type LogAuthor } from '#bot/application/logs/render.js';
import type { LogActor, LogEntry } from '#bot/application/logs/types.js';
import { createEmojiResolver } from '#bot/infrastructure/discord/commands/commandContext.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** O Discord aceita 5 mensagens a cada 5 s por canal; fica folga abaixo disso. */
const GAP_MS = 1_200;
/** Fila por canal limitada: uma rajada (voz, apagar em massa) não cresce sem fim na memória. */
const MAX_QUEUED = 40;
/** Os emojis do bot mudam raramente; a lista é relida de tempos em tempos. */
const EMOJI_TTL_MS = 5 * 60_000;

export interface LogSender {
  /** Entrega o log no canal configurado para o evento. Nunca lança: falha vira linha no logger interno. */
  send(entry: LogEntry): void;
  /** Para de aceitar logs; o que já está na fila termina de sair. */
  stop(): void;
}

interface ChannelQueue {
  size: number;
  tail: Promise<void>;
}

function isGuildSendable(channel: Channel | null | undefined, guildId: string): channel is GuildTextBasedChannel {
  return channel != null && 'guildId' in channel && channel.guildId === guildId && channel.isTextBased() && 'send' in channel;
}

async function describeActor(client: Client, guild: Guild, actor: LogActor): Promise<LogAuthor> {
  if (actor.kind === 'discord') return { name: 'Discord' };
  if (actor.kind === 'unknown') return { name: 'Autor não identificado', iconUrl: guild.iconURL() ?? undefined };
  const member = guild.members.cache.get(actor.id);
  const user = member?.user ?? client.users.cache.get(actor.id) ?? await client.users.fetch(actor.id).catch(() => null);
  if (!user) return { name: `Usuário ${actor.id}` };
  return { name: member?.displayName ?? user.displayName, iconUrl: (member ?? user).displayAvatarURL({ size: 64 }) };
}

export function createLogSender(client: Client, config: LogConfig): LogSender {
  const queues = new Map<string, ChannelQueue>();
  let emoji: { readonly resolve: (name: string) => Promise<string>; readonly at: number } | undefined;
  let stopped = false;

  function emojiResolver(): ((name: string) => Promise<string>) | undefined {
    if (!client.application) return undefined;
    if (!emoji || Date.now() - emoji.at > EMOJI_TTL_MS) emoji = { resolve: createEmojiResolver(client.application), at: Date.now() };
    return emoji.resolve;
  }

  function enqueue(channel: GuildTextBasedChannel, payload: Parameters<GuildTextBasedChannel['send']>[0], key: string): void {
    const queue = queues.get(channel.id) ?? { size: 0, tail: Promise.resolve() };
    if (queue.size >= MAX_QUEUED) {
      log('warn', 'log_queue_full', { guildId: channel.guildId, channelId: channel.id, eventKey: key });
      return;
    }
    queue.size += 1;
    queue.tail = queue.tail
      .then(async () => {
        await channel.send(payload);
        await new Promise<void>((resolve) => setTimeout(resolve, GAP_MS).unref());
      })
      .catch((error: unknown) => {
        // Canal apagado e falta de permissão caem aqui. Sem conteúdo nem nomes no logger.
        log('error', 'log_delivery_failed', { guildId: channel.guildId, channelId: channel.id, eventKey: key, errorName: error instanceof Error ? error.name : 'UnknownError' });
      })
      .finally(() => {
        queue.size -= 1;
        if (queue.size === 0) queues.delete(channel.id);
      });
    queues.set(channel.id, queue);
  }

  async function deliver(entry: LogEntry): Promise<void> {
    const destination = await config.destination(entry.guildId, entry.key);
    if (destination === null) return;
    const guild = client.guilds.cache.get(entry.guildId);
    const resolveEmoji = emojiResolver();
    if (!guild || !resolveEmoji) return;
    const channel = guild.channels.cache.get(destination) ?? await guild.channels.fetch(destination).catch(() => null);
    if (!isGuildSendable(channel, guild.id)) return;

    const names = emojiNamesOf(LOG_EVENTS[entry.key]);
    const resolved = await Promise.all(names.map((name) => resolveEmoji(name)));
    const embed = renderLogEmbed({
      entry,
      author: await describeActor(client, guild, entry.actor),
      emojis: Object.fromEntries(names.map((name, index) => [name, resolved[index] ?? ''])),
    });
    // Menção em embed nunca notifica; o parse vazio garante o mesmo em qualquer outro texto.
    enqueue(channel, { embeds: [embed], allowedMentions: { parse: [] } }, entry.key);
  }

  return {
    send(entry) {
      if (stopped) return;
      void deliver(entry).catch((error: unknown) => {
        log('error', 'log_render_failed', { guildId: entry.guildId, eventKey: entry.key, errorName: error instanceof Error ? error.name : 'UnknownError' });
      });
    },
    stop() {
      stopped = true;
    },
  };
}
