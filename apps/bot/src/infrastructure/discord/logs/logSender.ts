import { AttachmentBuilder, type Channel, type Client, type Guild, type GuildTextBasedChannel } from 'discord.js';
import type { LogConfig } from '#bot/application/logs/config.js';
import { LOG_EVENTS } from '#bot/application/logs/events.js';
import { emojiNamesInValues, emojiNamesOf, renderLogEmbed, type LogAuthor } from '#bot/application/logs/render.js';
import type { LogActor, LogEntry, LogFile } from '#bot/application/logs/types.js';
import { createEmojiResolver } from '#bot/infrastructure/discord/commands/commandContext.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** O Discord aceita 5 mensagens a cada 5 s por canal; o bot usa 4, o resto é folga. Rajadas pequenas saem na hora. */
const BURST = 4;
const BURST_WINDOW_MS = 5_200;
/** Log que sai com mais atraso que isso gera um aviso no logger interno, para medir a lentidão sem conteúdo. */
const SLOW_MS = 5_000;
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

/**
 * Nome seguro para reenviar: só letras, números, ponto, hífen e sublinhado, com o fim preservado (a extensão de imagem ou
 * o `.bloqueado` decidido pelo copiador nunca é cortado).
 */
function safeFileName(name: string): string {
  const clean = name.replace(/[^\w.-]+/gu, '_').replace(/^\.+/u, '');
  return (clean.length > 80 ? clean.slice(-80) : clean) || 'arquivo';
}

/** Nome do arquivo com prefixo de spoiler: o Discord esconde a imagem até alguém clicar. */
function spoilerFiles(files: readonly LogFile[]): AttachmentBuilder[] {
  return files.map((file, index) => new AttachmentBuilder(Buffer.from(file.data), { name: `SPOILER_${index + 1}-${safeFileName(file.name)}` }));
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
  /** Instantes dos últimos envios por canal, para respeitar o limite sem esperar entre cada mensagem. */
  const sent = new Map<string, number[]>();
  let emoji: { readonly resolve: (name: string) => Promise<string>; readonly at: number } | undefined;
  let stopped = false;

  function emojiResolver(): ((name: string) => Promise<string>) | undefined {
    if (!client.application) return undefined;
    if (!emoji || Date.now() - emoji.at > EMOJI_TTL_MS) emoji = { resolve: createEmojiResolver(client.application), at: Date.now() };
    return emoji.resolve;
  }

  /** Esquece os canais sem envio dentro da janela, para o Map não crescer com cada canal que já recebeu log. */
  function forgetIdleChannels(): void {
    const cutoff = Date.now() - BURST_WINDOW_MS;
    for (const [channelId, times] of sent) {
      if ((times[times.length - 1] ?? 0) <= cutoff) sent.delete(channelId);
    }
  }

  async function waitForSlot(channelId: string): Promise<void> {
    forgetIdleChannels();
    const times = (sent.get(channelId) ?? []).filter((time) => time > Date.now() - BURST_WINDOW_MS);
    const first = times[0];
    if (times.length >= BURST && first !== undefined) {
      await new Promise<void>((resolve) => setTimeout(resolve, first + BURST_WINDOW_MS - Date.now()).unref());
    }
    const recent = times.filter((time) => time > Date.now() - BURST_WINDOW_MS);
    recent.push(Date.now());
    sent.set(channelId, recent);
  }

  function enqueue(channel: GuildTextBasedChannel, payload: Parameters<GuildTextBasedChannel['send']>[0], key: string, at: number): void {
    const queue = queues.get(channel.id) ?? { size: 0, tail: Promise.resolve() };
    if (queue.size >= MAX_QUEUED) {
      log('warn', 'log_queue_full', { guildId: channel.guildId, channelId: channel.id, eventKey: key });
      return;
    }
    queue.size += 1;
    queue.tail = queue.tail
      .then(async () => {
        await waitForSlot(channel.id);
        await channel.send(payload);
        const delayMs = Date.now() - at;
        if (delayMs > SLOW_MS) log('warn', 'log_slow', { guildId: channel.guildId, channelId: channel.id, eventKey: key, delayMs });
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

    const names = [...new Set([...emojiNamesOf(LOG_EVENTS[entry.key]), ...emojiNamesInValues(entry.values)])];
    const [resolved, author] = await Promise.all([Promise.all(names.map((name) => resolveEmoji(name))), describeActor(client, guild, entry.actor)]);
    const embed = renderLogEmbed({
      entry,
      author,
      emojis: Object.fromEntries(names.map((name, index) => [name, resolved[index] ?? ''])),
    });
    // A imagem de antes e depois vai sem spoiler e com o nome que o embed cita (`attachment://`); é o bot que a monta.
    const combined = entry.images?.combined;
    const files = [...(combined ? [new AttachmentBuilder(Buffer.from(combined.data), { name: combined.name })] : []), ...spoilerFiles(entry.files ?? [])];
    // Menção em embed nunca notifica; o parse vazio garante o mesmo em qualquer outro texto.
    enqueue(channel, { embeds: [embed], allowedMentions: { parse: [] }, ...(files.length > 0 ? { files } : {}) }, entry.key, entry.at);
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
