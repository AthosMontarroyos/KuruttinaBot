import {
  ButtonStyle,
  ChannelType,
  ComponentType,
  PermissionFlagsBits,
  ThreadAutoArchiveDuration,
  type APIActionRowComponent,
  type APIButtonComponentWithCustomId,
  type APIEmbed,
  type APIMessageComponentEmoji,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type OverwriteResolvable,
  type PermissionOverwriteOptions,
  type User,
} from 'discord.js';
import { renderTemplate, type MessageTemplate } from '@kuruttina/message-templates';
import {
  DEFAULT_TICKET_MESSAGES,
  TICKET_MESSAGE_VARIABLES,
  buildTicketValues,
  formatTicketNumber,
  renderTicketName,
  sanitizeChannelName,
  validateTicketMessages,
  type TicketMessageKind,
  type TicketMessages,
} from '@kuruttina/message-templates/ticket-config';
import type { LogEventKey } from '#bot/application/logs/events.js';
import type { CommandContext } from '#bot/command-system/types.js';
import { withEmojis } from '#bot/command-system/responses.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import { actionValuesFor } from '../messages/actionValues.js';
import { toCommandReply } from '../messages/toCommandReply.js';
import type {
  ReserveTicketResult,
  TicketActionResult,
  TicketDatabasePort,
  TicketFailure,
  TicketLogPort,
  TicketOpenResult,
  TicketRecord,
  TicketTypeRecord,
} from './ticketPorts.js';

/** Janela da trava de abertura: 1 por pessoa e 10 por servidor dentro dela. */
const OPEN_WINDOW_MS = 10_000;
const OPEN_PER_USER = 1;
const OPEN_PER_GUILD = 10;
/** Tempo entre a mensagem de apagar e a remoção do canal, para quem clicou ler o aviso. */
const DELETE_DELAY_MS = 5_000;
/** Permissões de quem abre (ou é adicionado) ao ticket: ver, enviar, ler histórico, anexar e embutir links. */
const AUTHOR_PERMISSIONS: readonly bigint[] = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];
/** Mesmas permissões como edição de sobreposição (`permissionOverwrites.edit`). */
const AUTHOR_OVERWRITE: PermissionOverwriteOptions = {
  ViewChannel: true,
  SendMessages: true,
  ReadMessageHistory: true,
  AttachFiles: true,
  EmbedLinks: true,
};
/** Códigos de erro da API do Discord para permissão insuficiente. */
const MISSING_PERMISSION_CODES = new Set([50001, 50013]);
/** Categoria ausente (50035, corpo inválido) ou canais esgotados no servidor (30013). */
const CATEGORY_CODES = new Set([50035, 30013]);

const MSG = {
  typeGone: 'Este tipo de ticket não existe mais ou está desligado.',
  guildLimit: 'Este servidor chegou ao limite de tickets abertos. Peça para a equipe fechar alguns.',
  alreadyOpening: 'Já estou abrindo o seu ticket. Aguarde um instante.',
  userRate: 'Você abriu um ticket há pouco. Espere 10 segundos para abrir outro.',
  guildRate: 'Muitos tickets foram abertos agora. Tente de novo em alguns segundos.',
  categoryGone: 'A categoria dos tickets não existe mais ou está cheia. Avise a equipe.',
  parentGone: 'O canal dos tickets não existe mais. Avise a equipe.',
  noPermissionCreate: 'Não tenho permissão para criar o ticket. Confira minhas permissões na categoria ou no canal.',
  noPermissionAction: 'Não tenho permissão para fazer isso neste ticket. Confira minhas permissões no canal.',
  openFailed: 'Não consegui abrir o ticket. Tente de novo daqui a pouco.',
  actionFailed: 'Não consegui fazer isso agora. Tente de novo daqui a pouco.',
  staffOnly: 'Só a equipe deste ticket pode fazer isso.',
  channelGone: 'O canal deste ticket não existe mais.',
  notOpen: 'Este ticket não está aberto.',
  notClosed: 'Este ticket não está fechado.',
  ticketGone: 'Este ticket não existe mais.',
  invalidName: 'Use um nome com letras, números, _ ou -.',
  reopened: 'Ticket reaberto. Quem abriu voltou a ver este canal.',
  reopenedThread: 'Ticket reaberto. Quem abriu voltou ao tópico.',
} as const;

/** Entrada de `open`: quem abriu (ou a staff, em nome de alguém) e quem disparou o pedido. */
export interface OpenTicketInput {
  readonly guild: Guild;
  readonly opener: GuildMember;
  readonly typeId: number;
  readonly actorId: string;
}

/** Resposta de um prompt efêmero (confirmação de fechar ou apagar). */
export interface TicketReply {
  readonly content?: string;
  readonly embeds: APIEmbed[];
  readonly components: APIActionRowComponent<APIButtonComponentWithCustomId>[];
}

export type TicketPromptResult = { readonly ok: true; readonly reply: TicketReply } | TicketFailure;

export interface TicketService {
  /** Ticket pelo id dentro do servidor. A rota de botão confere depois se o canal é o mesmo. */
  findTicket(guildId: string, ticketId: number): Promise<TicketRecord | null>;
  open(input: OpenTicketInput): Promise<TicketOpenResult>;
  /** Autor ou staff pode fechar. Usado antes de abrir o formulário de motivo. */
  canClose(ticket: TicketRecord, member: GuildMember): Promise<boolean>;
  requestClose(ticket: TicketRecord, member: GuildMember): Promise<TicketPromptResult>;
  close(input: { ticket: TicketRecord; member: GuildMember; reason?: string | undefined }): Promise<TicketActionResult>;
  reopen(input: { ticket: TicketRecord; member: GuildMember }): Promise<TicketActionResult>;
  requestDelete(ticket: TicketRecord, member: GuildMember): Promise<TicketPromptResult>;
  delete(input: { ticket: TicketRecord; member: GuildMember }): Promise<TicketActionResult>;
  claim(input: { ticket: TicketRecord; member: GuildMember }): Promise<TicketActionResult>;
  addMember(input: { ticket: TicketRecord; member: GuildMember; target: { readonly id: string } }): Promise<TicketActionResult>;
  removeMember(input: { ticket: TicketRecord; member: GuildMember; target: { readonly id: string } }): Promise<TicketActionResult>;
  rename(input: { ticket: TicketRecord; member: GuildMember; name: string }): Promise<TicketActionResult>;
}

export interface TicketServiceOptions {
  readonly db: TicketDatabasePort;
  readonly logs: TicketLogPort;
  readonly emoji: CommandContext['emoji'];
  /** Template salvo em Mensagens, lido para mensagens do tipo que apontam para ele. */
  readonly getTemplate: (guildId: string, name: string) => Promise<{ content: MessageTemplate } | null>;
  readonly now?: () => Date;
  /** Espera antes de apagar o canal; os testes passam uma versão imediata. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Falha esperada com mensagem de usuário. Lançada dentro do serviço e convertida em `TicketFailure`. */
class TicketError extends Error {
  readonly emojiName: string;
  readonly userMessage: string;

  constructor(emojiName: string, userMessage: string) {
    super(userMessage);
    this.name = 'TicketError';
    this.emojiName = emojiName;
    this.userMessage = userMessage;
  }
}

function failure(emojiName: string, message: string): TicketFailure {
  return { ok: false, emojiName, message };
}

function discordCode(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number' ? error.code : undefined;
}

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

function isMissingPermission(error: unknown): boolean {
  const code = discordCode(error);
  return code !== undefined && MISSING_PERMISSION_CODES.has(code);
}

/** Converte qualquer erro em falha para o usuário. Erro inesperado vai para o log, sem detalhe. */
function failureOf(error: unknown, operation: string, generic: string): TicketFailure {
  if (error instanceof TicketError) return failure(error.emojiName, error.userMessage);
  if (isMissingPermission(error)) return failure('ops', operation === 'open' ? MSG.noPermissionCreate : MSG.noPermissionAction);
  log('error', 'ticket_action_failed', { operation, errorName: errorNameOf(error) });
  return failure('ops', generic);
}

/**
 * Duração do ticket em texto curto: "2 h 5 min", "3 min", "1 d 4 h". Dias mostram só horas; horas mostram minutos.
 * Menos de um minuto vira "menos de 1 min".
 */
export function formatTicketDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'menos de 1 min';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  return `${rest} min`;
}

/** Staff: cargo de staff do tipo (se o tipo ainda existe) ou Gerenciar canais. Também usado pelos comandos de ticket. */
export function isTicketStaff(member: GuildMember, type: TicketTypeRecord | null): boolean {
  if (member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
  return type !== null && type.staffRoleIds.some((id) => member.roles.cache.has(id));
}

function mention(userId: string): string {
  return `<@${userId}>`;
}

/** Referência ao canal: menção enquanto existe, nome depois que foi apagado. */
function ticketRef(channelId: string | null, channelName: string | null): string {
  if (channelId !== null) return `<#${channelId}>`;
  return channelName ?? '';
}

/** Mensagens do tipo: o padrão quando o tipo não tem config válida; a config é validada de novo ao ler. */
function defaultMessages(): TicketMessages {
  const result = validateTicketMessages(undefined);
  if (!result.ok) throw new Error('mensagens padrão de ticket inválidas');
  return result.value;
}

function messagesOf(type: TicketTypeRecord | null): TicketMessages {
  if (type === null) return defaultMessages();
  const result = validateTicketMessages(type.messages);
  if (result.ok) return result.value;
  log('warn', 'ticket_messages_invalid', { typeId: type.id });
  return defaultMessages();
}

/** Modelo da mensagem: `template` aponta para Mensagens (só texto e embeds); ausente vira o modelo pronto. */
async function templateFor(
  kind: TicketMessageKind,
  messages: TicketMessages,
  guildId: string,
  getTemplate: TicketServiceOptions['getTemplate'],
): Promise<MessageTemplate> {
  const source = messages[kind];
  if (source.source === 'custom') return source.content;
  if (source.source === 'template') {
    const record = await getTemplate(guildId, source.template);
    if (record) {
      const { content, embeds } = record.content;
      return content === undefined ? { embeds, components: [] } : { content, embeds, components: [] };
    }
  }
  return DEFAULT_TICKET_MESSAGES[kind];
}

interface MessageBody {
  readonly content?: string;
  readonly embeds: APIEmbed[];
}

/** Texto e embeds do modelo já renderizado, sem componentes (os botões do ticket são acrescentados depois). */
function bodyOf(template: MessageTemplate): MessageBody {
  const reply = toCommandReply({ ...template, components: [] });
  if (typeof reply === 'string') return { content: reply, embeds: [] };
  const embeds = reply.embeds ?? [];
  return reply.content === undefined ? { embeds } : { content: reply.content, embeds };
}

function withRows(body: MessageBody, rows: APIActionRowComponent<APIButtonComponentWithCustomId>[]): TicketReply {
  return body.content === undefined
    ? { embeds: body.embeds, components: rows }
    : { content: body.content, embeds: body.embeds, components: rows };
}

function textReply(content: string): TicketReply {
  return { content, embeds: [], components: [] };
}

function row(...buttons: APIButtonComponentWithCustomId[]): APIActionRowComponent<APIButtonComponentWithCustomId> {
  return { type: ComponentType.ActionRow, components: buttons };
}

function button(
  style: APIButtonComponentWithCustomId['style'],
  label: string,
  customId: string,
  emoji?: APIMessageComponentEmoji,
): APIButtonComponentWithCustomId {
  return { type: ComponentType.Button, style, label, custom_id: customId, ...(emoji === undefined ? {} : { emoji }) };
}

const CUSTOM_EMOJI = /^<(a?):(\w+):(\d+)>$/u;

/** Emoji do catálogo (texto do resolver) na forma do botão: personalizado com id, ou Unicode. */
function buttonEmoji(text: string): APIMessageComponentEmoji | undefined {
  const custom = CUSTOM_EMOJI.exec(text);
  if (custom) return { name: custom[2] ?? '', id: custom[3] ?? '', animated: custom[1] === 'a' };
  return text.trim() === '' ? undefined : { name: text };
}

/**
 * Modo tópico: a staff não é adicionada, só marcada. Se a boas-vindas não marca nenhum cargo da staff, o bot põe
 * os cargos (e o autor, se faltar) no começo do texto, para o aviso chegar a quem atende.
 */
function withStaffMentions(content: string | undefined, staffRoleIds: readonly string[], openerId: string): string {
  const text = content ?? '';
  if (staffRoleIds.some((id) => text.includes(`<@&${id}>`))) return text;
  const mentions = staffRoleIds.map((id) => `<@&${id}>`);
  if (!text.includes(mention(openerId))) mentions.push(mention(openerId));
  return text === '' ? mentions.join(' ') : `${mentions.join(' ')} ${text}`;
}

/** Sobreposições de criação: @everyone sem ver; autor, staff e o bot com as permissões de cada papel. */
function creationOverwrites(guild: Guild, type: TicketTypeRecord, opener: GuildMember): OverwriteResolvable[] {
  return [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: opener.id, allow: [...AUTHOR_PERMISSIONS] },
    ...type.staffRoleIds.map((id) => ({ id, allow: [...AUTHOR_PERMISSIONS] })),
    { id: guild.client.user.id, allow: [...AUTHOR_PERMISSIONS, PermissionFlagsBits.ManageChannels] },
  ];
}

async function fetchChannel(guild: Guild, channelId: string): Promise<GuildBasedChannel | null> {
  try {
    return await guild.channels.fetch(channelId);
  } catch {
    return null;
  }
}

/** Modo canal: canal de texto novo na categoria. Categoria apagada ou cheia vira mensagem clara. */
async function createChannel(guild: Guild, type: TicketTypeRecord, opener: GuildMember, name: string): Promise<GuildBasedChannel> {
  try {
    return await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: type.parentId,
      permissionOverwrites: creationOverwrites(guild, type, opener),
    });
  } catch (error) {
    if (CATEGORY_CODES.has(discordCode(error) ?? 0)) throw new TicketError('ops', MSG.categoryGone);
    throw error;
  }
}

/** Modo tópico: tópico privado no canal de texto escolhido. Se o autor não entrar, o tópico é apagado. */
async function createThread(guild: Guild, type: TicketTypeRecord, opener: GuildMember, name: string): Promise<GuildBasedChannel> {
  const parent = await fetchChannel(guild, type.parentId);
  if (!parent || parent.type !== ChannelType.GuildText) throw new TicketError('search', MSG.parentGone);
  const thread = await parent.threads.create({
    name,
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
  });
  try {
    await thread.members.add(opener.id);
  } catch (error) {
    await thread.delete().catch(() => undefined);
    throw error;
  }
  return thread;
}

/**
 * Serviço dos tickets. A trava de abertura (uma por pessoa a cada 10 s, dez por servidor, e o duplo clique) fica
 * em memória desta instância: um processo só, como o resto do bot.
 */
export function createTicketService(options: TicketServiceOptions): TicketService {
  const { db, logs, emoji, getTemplate } = options;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const inProgress = new Set<string>();
  const userOpens = new Map<string, number[]>();
  const guildOpens = new Map<string, number[]>();

  /** Aberturas dentro da janela; limpa a entrada quando não sobra nenhuma. */
  function recentOpens(map: Map<string, number[]>, key: string, at: number): number[] {
    const kept = (map.get(key) ?? []).filter((stamp) => at - stamp < OPEN_WINDOW_MS);
    if (kept.length === 0) map.delete(key);
    else map.set(key, kept);
    return kept;
  }

  function openGate(guildId: string, openerId: string, at: number): TicketFailure | null {
    if (recentOpens(userOpens, `${guildId}:${openerId}`, at).length >= OPEN_PER_USER) return failure('warning', MSG.userRate);
    if (recentOpens(guildOpens, guildId, at).length >= OPEN_PER_GUILD) return failure('coffee', MSG.guildRate);
    return null;
  }

  function recordOpen(guildId: string, openerId: string, at: number): void {
    const userKey = `${guildId}:${openerId}`;
    userOpens.set(userKey, [...recentOpens(userOpens, userKey, at), at]);
    guildOpens.set(guildId, [...recentOpens(guildOpens, guildId, at), at]);
  }

  function limitMessage(reserved: Extract<ReserveTicketResult, { ok: false }>): TicketFailure {
    if (reserved.code === 'guild_limit') return failure('warning', MSG.guildLimit);
    const ids = reserved.openChannelIds.map((id) => `<#${id}>`).join(', ');
    return failure('warning', `Você já tem ${reserved.openChannelIds.length} ticket(s) aberto(s) deste tipo: ${ids}.`);
  }

  async function typeOf(guildId: string, typeId: number | null): Promise<TicketTypeRecord | null> {
    return typeId === null ? null : db.ticketTypes.get(guildId, typeId);
  }

  async function mayManage(member: GuildMember, ticket: TicketRecord): Promise<boolean> {
    return isTicketStaff(member, await typeOf(member.guild.id, ticket.typeId));
  }

  async function mayClose(member: GuildMember, ticket: TicketRecord): Promise<boolean> {
    return ticket.openerId === member.id || (await mayManage(member, ticket));
  }

  async function channelOf(guild: Guild, ticket: TicketRecord): Promise<GuildBasedChannel | null> {
    return ticket.channelId === null ? null : fetchChannel(guild, ticket.channelId);
  }

  async function sendTo(channel: GuildBasedChannel, reply: TicketReply): Promise<void> {
    if (!channel.isTextBased()) return;
    await channel.send({ ...reply, allowedMentions: { parse: [] } });
  }

  /** Valores de variável: ação (do usuário que disparou) mais as de ticket. */
  function ticketValues(
    guild: Guild,
    user: User,
    ticket: TicketRecord,
    extra: { channelId?: string | null; closerId?: string | null; reason?: string | null } = {},
  ): Record<string, string> {
    return {
      ...actionValuesFor(guild, user),
      ...buildTicketValues({
        number: ticket.number,
        typeName: ticket.typeName,
        channelId: extra.channelId ?? ticket.channelId,
        openerId: ticket.openerId,
        claimerId: ticket.claimedBy,
        closerId: extra.closerId ?? null,
        reason: extra.reason ?? null,
      }),
    };
  }

  async function renderMessage(
    guildId: string,
    type: TicketTypeRecord | null,
    kind: TicketMessageKind,
    values: Record<string, string>,
  ): Promise<MessageBody> {
    const template = await templateFor(kind, messagesOf(type), guildId, getTemplate);
    return bodyOf(renderTemplate(template, TICKET_MESSAGE_VARIABLES, values));
  }

  /** Registro de log do ticket: valores comuns (ticket, tipo, número, autor, quem fez) mais os da ação. */
  function logTicket(
    key: LogEventKey,
    guildId: string,
    actorId: string,
    ticket: TicketRecord,
    extra: Record<string, string>,
    channelId: string | null,
  ): void {
    const values: Record<string, string> = {
      ticket: ticketRef(channelId, ticket.channelName),
      type: ticket.typeName,
      number: formatTicketNumber(ticket.number),
      opener: mention(ticket.openerId),
      actor: mention(actorId),
      ...extra,
    };
    logs.submit({
      key,
      guildId,
      at: now().getTime(),
      actor: { kind: 'user', id: actorId },
      subjectId: ticket.openerId,
      values,
      footer: `Ticket ${ticket.id}`,
      ...(channelId === null ? {} : { channelId }),
    });
  }

  async function sendWelcome(
    guild: Guild,
    type: TicketTypeRecord,
    opener: GuildMember,
    ticket: TicketRecord,
    channel: GuildBasedChannel,
  ): Promise<void> {
    const messages = messagesOf(type);
    const template = await templateFor('welcome', messages, guild.id, getTemplate);
    const values = { ...actionValuesFor(guild, opener.user), ...buildTicketValues({ number: ticket.number, typeName: type.name, channelId: channel.id, openerId: opener.id }) };
    const body = bodyOf(renderTemplate(template, TICKET_MESSAGE_VARIABLES, values));
    const content = type.mode === 'thread' ? withStaffMentions(body.content, type.staffRoleIds, opener.id) : body.content;
    const buttons = row(
      button(ButtonStyle.Danger, 'Fechar', `kt:tk:close:${ticket.id}`, buttonEmoji(await emoji('lock'))),
      button(ButtonStyle.Secondary, 'Assumir', `kt:tk:claim:${ticket.id}`),
    );
    if (!channel.isTextBased()) return;
    await channel.send({
      ...(content === undefined ? {} : { content }),
      embeds: body.embeds,
      components: [buttons],
      allowedMentions: { users: [opener.id], roles: [...type.staffRoleIds], parse: [] },
    });
  }

  /** Abertura de fato, depois da trava. Reserva o número, cria o canal, marca como aberto e envia a boas-vindas. */
  async function openUnlocked(input: OpenTicketInput): Promise<TicketOpenResult> {
    const { guild, opener } = input;
    const type = await db.ticketTypes.get(guild.id, input.typeId);
    if (!type || !type.enabled) return failure('search', MSG.typeGone);

    const reserved = await db.tickets.reserve({
      guildId: guild.id,
      typeId: type.id,
      typeName: type.name,
      mode: type.mode,
      openerId: opener.id,
      maxOpen: type.maxOpenPerUser,
    });
    if (!reserved.ok) return limitMessage(reserved);
    const reservedTicket = reserved.ticket;

    const name = renderTicketName(type.namePattern, { number: reservedTicket.number, typeName: type.name, username: opener.user.username });
    let channel: GuildBasedChannel;
    try {
      channel = type.mode === 'channel'
        ? await createChannel(guild, type, opener, name)
        : await createThread(guild, type, opener, name);
    } catch (error) {
      await db.tickets.discard(guild.id, reservedTicket.id).catch((discardError: unknown) => {
        log('error', 'ticket_discard_failed', { errorName: errorNameOf(discardError) });
      });
      return failureOf(error, 'open', MSG.openFailed);
    }

    let ticket: TicketRecord;
    try {
      const marked = await db.tickets.markOpen(guild.id, reservedTicket.id, channel.id, name);
      if (!marked) throw new Error('ticket_not_opening');
      ticket = marked;
    } catch (error) {
      await channel.delete().catch(() => undefined);
      await db.tickets.discard(guild.id, reservedTicket.id).catch(() => undefined);
      return failureOf(error, 'open', MSG.openFailed);
    }

    // A boas-vindas não desfaz a abertura: se falhar, o canal fica e o erro vai para o log.
    await sendWelcome(guild, type, opener, ticket, channel).catch((error: unknown) => {
      log('error', 'ticket_welcome_failed', { errorName: errorNameOf(error) });
    });
    logTicket('ticket.open', guild.id, input.actorId, ticket, {}, channel.id);
    return { ok: true, channelId: channel.id };
  }

  async function requestCloseReply(ticket: TicketRecord, member: GuildMember): Promise<TicketPromptResult> {
    if (!(await mayClose(member, ticket))) return failure('lock', MSG.staffOnly);
    const type = await typeOf(member.guild.id, ticket.typeId);
    const body = await renderMessage(member.guild.id, type, 'close_confirm', ticketValues(member.guild, member.user, ticket));
    const rows = [row(
      button(ButtonStyle.Danger, 'Fechar', `kt:tk:closeyes:${ticket.id}`),
      button(ButtonStyle.Secondary, 'Fechar com motivo', `kt:tk:closereason:${ticket.id}`),
      button(ButtonStyle.Secondary, 'Cancelar', 'kt:tk:cancel'),
    )];
    return { ok: true, reply: withRows(body, rows) };
  }

  return {
    async findTicket(guildId, ticketId) {
      return db.tickets.get(guildId, ticketId);
    },

    async open(input) {
      const key = `${input.guild.id}:${input.opener.id}`;
      if (inProgress.has(key)) return failure('coffee', MSG.alreadyOpening);
      const at = now().getTime();
      const gate = openGate(input.guild.id, input.opener.id, at);
      if (gate) return gate;
      recordOpen(input.guild.id, input.opener.id, at);
      inProgress.add(key);
      try {
        return await openUnlocked(input);
      } catch (error) {
        return failureOf(error, 'open', MSG.openFailed);
      } finally {
        inProgress.delete(key);
      }
    },

    async canClose(ticket, member) {
      return mayClose(member, ticket);
    },

    async requestClose(ticket, member) {
      try {
        return await requestCloseReply(ticket, member);
      } catch (error) {
        return failureOf(error, 'request_close', MSG.actionFailed);
      }
    },

    async close({ ticket, member, reason }) {
      try {
        const guild = member.guild;
        if (!(await mayClose(member, ticket))) return failure('lock', MSG.staffOnly);
        const channel = await channelOf(guild, ticket);
        if (!channel) return failure('search', MSG.channelGone);
        const closed = await db.tickets.close(guild.id, ticket.id, member.id);
        if (!closed) return failure('search', MSG.notOpen);

        // Canal: o autor perde a permissão de ver. Tópico: a mensagem sai antes de trancar e arquivar.
        if (closed.mode === 'channel' && !channel.isThread()) await channel.permissionOverwrites.delete(closed.openerId);
        const type = await typeOf(guild.id, closed.typeId);
        const body = await renderMessage(guild.id, type, 'closed', ticketValues(guild, member.user, closed, { closerId: member.id, reason: reason ?? null }));
        await sendTo(channel, withRows(body, [row(
          button(ButtonStyle.Secondary, 'Reabrir', `kt:tk:reopen:${closed.id}`),
          button(ButtonStyle.Danger, 'Apagar', `kt:tk:delete:${closed.id}`),
        )]));
        if (channel.isThread()) {
          await channel.setLocked(true);
          await channel.setArchived(true);
        }

        logTicket('ticket.close', guild.id, member.id, closed, {
          claimer: closed.claimedBy === null ? 'Ninguém' : mention(closed.claimedBy),
          duration: formatTicketDuration(now().getTime() - closed.createdAt.getTime()),
          ...(reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() }),
        }, channel.id);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'close', MSG.actionFailed);
      }
    },

    async reopen({ ticket, member }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const channel = await channelOf(guild, ticket);
        if (!channel) return failure('search', MSG.channelGone);
        const reopened = await db.tickets.reopen(guild.id, ticket.id);
        if (!reopened) return failure('search', MSG.notClosed);

        if (channel.isThread()) {
          await channel.setArchived(false);
          await channel.setLocked(false);
          await channel.members.add(reopened.openerId);
        } else {
          await channel.permissionOverwrites.edit(reopened.openerId, AUTHOR_OVERWRITE);
        }
        const text = channel.isThread() ? MSG.reopenedThread : MSG.reopened;
        await sendTo(channel, textReply(withEmojis(await emoji('sucess'), text)));
        logTicket('ticket.reopen', guild.id, member.id, reopened, {}, channel.id);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'reopen', MSG.actionFailed);
      }
    },

    async requestDelete(ticket, member) {
      try {
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const type = await typeOf(member.guild.id, ticket.typeId);
        const body = await renderMessage(member.guild.id, type, 'delete_confirm', ticketValues(member.guild, member.user, ticket));
        return { ok: true, reply: withRows(body, [row(
          button(ButtonStyle.Danger, 'Apagar', `kt:tk:deleteyes:${ticket.id}`),
          button(ButtonStyle.Secondary, 'Cancelar', 'kt:tk:cancel'),
        )]) };
      } catch (error) {
        return failureOf(error, 'request_delete', MSG.actionFailed);
      }
    },

    async delete({ ticket, member }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const channel = await channelOf(guild, ticket);
        if (channel) {
          const type = await typeOf(guild.id, ticket.typeId);
          const body = await renderMessage(guild.id, type, 'deleted', ticketValues(guild, member.user, ticket, { closerId: member.id }));
          await sendTo(channel, withRows(body, []));
          await sleep(DELETE_DELAY_MS);
        }
        const removed = await db.tickets.remove(guild.id, ticket.id);
        if (!removed) return failure('search', MSG.ticketGone);
        const name = channel?.name ?? ticket.channelName ?? '';
        if (channel) await channel.delete();
        logTicket('ticket.delete', guild.id, member.id, ticket, { name }, null);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'delete', MSG.actionFailed);
      }
    },

    async claim({ ticket, member }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const result = await db.tickets.claim(guild.id, ticket.id, member.id);
        if (!result.ok) {
          return result.claimedBy === null
            ? failure('search', MSG.notOpen)
            : failure('search', `Este ticket já foi assumido por ${mention(result.claimedBy)}.`);
        }
        const channel = await channelOf(guild, ticket);
        if (channel) {
          await sendTo(channel, textReply(withEmojis(await emoji('moderation'), `${mention(member.id)} assumiu este ticket.`)));
        }
        logTicket('ticket.claim', guild.id, member.id, result.ticket, {}, ticket.channelId);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'claim', MSG.actionFailed);
      }
    },

    async addMember({ ticket, member, target }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const channel = await channelOf(guild, ticket);
        if (!channel) return failure('search', MSG.channelGone);
        if (channel.isThread()) await channel.members.add(target.id);
        else await channel.permissionOverwrites.edit(target.id, AUTHOR_OVERWRITE);
        logTicket('ticket.member_add', guild.id, member.id, ticket, { member: mention(target.id) }, channel.id);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'member_add', MSG.actionFailed);
      }
    },

    async removeMember({ ticket, member, target }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const channel = await channelOf(guild, ticket);
        if (!channel) return failure('search', MSG.channelGone);
        if (channel.isThread()) await channel.members.remove(target.id);
        else await channel.permissionOverwrites.delete(target.id);
        logTicket('ticket.member_remove', guild.id, member.id, ticket, { member: mention(target.id) }, channel.id);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'member_remove', MSG.actionFailed);
      }
    },

    async rename({ ticket, member, name }) {
      try {
        const guild = member.guild;
        if (!(await mayManage(member, ticket))) return failure('lock', MSG.staffOnly);
        const clean = sanitizeChannelName(name.trim());
        if (clean === '') return failure('warning', MSG.invalidName);
        const channel = await channelOf(guild, ticket);
        if (!channel) return failure('search', MSG.channelGone);
        const before = channel.name;
        await channel.setName(clean);
        const renamed = await db.tickets.rename(guild.id, ticket.id, clean);
        logTicket('ticket.rename', guild.id, member.id, renamed ?? ticket, { before, after: clean }, channel.id);
        return { ok: true };
      } catch (error) {
        return failureOf(error, 'rename', MSG.actionFailed);
      }
    },
  };
}
