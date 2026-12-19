import type { GuildTextBasedChannel, TextBasedChannel } from 'discord.js';
import type { CommandContext, HasPermission } from '#bot/command-system/types.js';
import { MESSAGE_CATALOG, type MessageCatalogEntry, type MessageKey } from '#bot/application/messages/catalog.js';
import { fillEmojis, renderTemplate } from '@kuruttina/message-templates';
import { toCommandReply } from '../messages/toCommandReply.js';
import { ownActions } from '#bot/application/logs/ownActions.js';
import { createClearChannelAdapter } from '../moderation/clearAdapter.js';
import { createMemberModerationAdapter } from '../moderation/memberModerationAdapter.js';

export interface CommandClientPort {
  readonly application: { readonly emojis: {
    fetch(): Promise<{ find(predicate: (emoji: { name: string | null }) => boolean): { toString(): string } | undefined }>;
  } };
  readonly ws: { readonly ping: number };
}

/** Alternativas Unicode. `slap` fica de fora: é complemento e some quando indisponível. */
const emojiFallbacks: Readonly<Record<string, string>> = {
  dancing: '💃',
  stats: '📊',
  gateway: '🌐',
  warning: '⚠️',
  loading: '⏳',
  cleaning: '🧹',
  error: '❌',
  search: '🔎',
  add: '➕',
  sucess: '✅',
  // Sem emoji próprio nas aplicações: o log de permissões usa só esta alternativa Unicode até o Ops criar `neutral`.
  neutral: '➖',
  Angry: '😠',
  Disappointed: '😞',
  cry: '😢',
  ops: '😅',
  question: '❓',
  ChannelBrowser: '🏘️',
  guild: '🏘️',
  ID: '🪪',
  developer: '🧑‍💻',
  lock: '🔒',
  book: '📖',
  coffee: '☕',
  photo: '🖼️',
  label: '🏷️',
  shield: '🛡️',
  left_arrow: '⬅️',
  trash: '🗑️',
  folder: '📁',
  right_arrow: '➡️',
  home: '🏠',
  settings: '⚙️',
  moderation: '🛡️',
  SpinningDancing: '💃',
  Documentation: '📚',
};

type AppEmojiList = Awaited<ReturnType<CommandClientPort['application']['emojis']['fetch']>>;

/** Os emojis da aplicação mudam raramente; a lista é relida depois deste tempo. */
const APP_EMOJI_TTL_MS = 5 * 60_000;
/** Lista compartilhada entre comandos e cliques, por aplicação, para não pedir à API antes de responder. */
const appEmojiCache = new WeakMap<object, { readonly list: Promise<AppEmojiList>; readonly at: number }>();

function cachedAppEmojis(application: CommandClientPort['application']): Promise<AppEmojiList> {
  const cached = appEmojiCache.get(application);
  if (cached && Date.now() - cached.at <= APP_EMOJI_TTL_MS) return cached.list;
  const list = application.emojis.fetch();
  const entry = { list, at: Date.now() };
  appEmojiCache.set(application, entry);
  // Falha não fica em cache: a próxima execução tenta de novo.
  list.catch(() => { if (appEmojiCache.get(application) === entry) appEmojiCache.delete(application); });
  return list;
}

export function createEmojiResolver(application: CommandClientPort['application']): CommandContext['emoji'] {
  // Uma lista por execução (mesmo se falhar), vinda do cache da aplicação quando ainda vale.
  let emojis: Promise<AppEmojiList> | undefined;
  return async (name) => {
    try {
      const collection = await (emojis ??= cachedAppEmojis(application));
      return collection.find((emoji) => emoji.name === name)?.toString() ?? emojiFallbacks[name] ?? '';
    } catch {
      return emojiFallbacks[name] ?? '';
    }
  };
}

/** Cria o `render` do contexto, reutilizando o `emoji` (e seu cache) do comando. */
export function createRenderer(emoji: CommandContext['emoji']): CommandContext['render'] {
  return async (key: MessageKey, values = {}) => {
    if (!Object.hasOwn(MESSAGE_CATALOG, key)) throw new Error(`Fala desconhecida no catálogo: ${String(key)}`);
    const entry = (MESSAGE_CATALOG as Readonly<Record<string, MessageCatalogEntry>>)[key] as MessageCatalogEntry;
    const aliases = Object.entries(entry.emojis);
    const resolved = await Promise.all(aliases.map(([, name]) => emoji(name)));
    const emojis = Object.fromEntries(aliases.map(([alias], index) => [alias, resolved[index] ?? '']));
    return toCommandReply(renderTemplate(fillEmojis(entry.template, emojis), entry.variables, values));
  };
}

function isGuildTextChannel(channel: TextBasedChannel | null | undefined): channel is GuildTextBasedChannel {
  return channel != null && !channel.isDMBased() && 'bulkDelete' in channel;
}

export function createChannelContext(
  channel: TextBasedChannel | null | undefined,
  memberPermissions?: HasPermission,
  appPermissions?: HasPermission,
  /** Quem rodou o comando: o log do servidor mostra essa pessoa nas ações que o bot executa por ela. */
  executorId?: string,
): Pick<CommandContext, 'textChannel' | 'channelId' | 'guildId' | 'memberPermissions' | 'appPermissions' | 'sendMessage' | 'memberModeration'> {
  if (!isGuildTextChannel(channel)) return {};
  const botMember = channel.guild.members.me;
  const actions = executorId === undefined ? undefined : ownActions.recorderFor(channel.guild.id, executorId);
  return {
    textChannel: createClearChannelAdapter(channel, actions),
    channelId: channel.id,
    guildId: channel.guild.id,
    memberPermissions,
    appPermissions: appPermissions ?? (botMember ? channel.permissionsFor(botMember) ?? undefined : undefined),
    sendMessage: (content) => channel.send(content),
    memberModeration: createMemberModerationAdapter(channel.guild, actions),
  };
}
