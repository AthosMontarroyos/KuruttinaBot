import {
  GuildMember,
  MessageFlags,
  type MessageComponentInteraction,
  type Guild,
  type GuildBasedChannel,
  type GuildTextBasedChannel,
  type Role,
} from 'discord.js';
import { ACTION_VARIABLES, renderTemplate, type MessageTemplate } from '@kuruttina/message-templates';
import { isFunctionConfigComplete, isPendingFunction } from '@kuruttina/message-templates/custom-functions';
import { withEmojis } from '#bot/command-system/responses.js';
import type { CommandContext, CommandReply } from '#bot/command-system/types.js';
import { DANGEROUS_ROLE_PERMISSIONS } from '#bot/events/members/autoRole.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import type { TicketOpenResult } from '../tickets/ticketPorts.js';
import { actionValuesFor } from './actionValues.js';
import { toCommandReply } from './toCommandReply.js';

/** Função de um botão: `type` do catálogo e `config` salvo pelo site (validado de novo aqui). */
export interface CustomFunction {
  readonly type: string;
  readonly config: Record<string, unknown>;
}

/** Grupo de cargos como o banco o guarda: `categoryId` nulo quando o grupo está sem categoria. */
export interface RoleGroupInfo {
  readonly id: number;
  readonly categoryId: number | null;
  readonly roleIds: readonly string[];
}

export interface ComponentFunctionDeps {
  getTemplate: (guildId: string, name: string) => Promise<{ content: MessageTemplate } | null>;
  emoji: CommandContext['emoji'];
  /** Grupos de cargos do servidor, lidos na hora do clique: o que o admin muda no painel vale no mesmo instante. */
  getRoleGroups: (guildId: string) => Promise<readonly RoleGroupInfo[]>;
  /** Abre um ticket para quem clicou (função `open_ticket`). Sem ele, a função falha com a mensagem genérica. */
  openTicket?: ((input: { guild: Guild; member: GuildMember; typeId: number }) => Promise<TicketOpenResult>) | undefined;
}

const GENERIC_FAILURE = 'Não consegui executar esta ação. Tente de novo daqui a pouco.';
const TEMPLATE_GONE = 'O template desta ação não existe mais.';
const CHANNEL_GONE = 'O canal desta ação não existe mais.';
const CHANNEL_NOT_SENDABLE = 'Este canal não aceita mensagens.';
const CHANNEL_NOT_VOICE = 'Este canal não é de voz.';
const NO_PERMISSION_CHANNEL = 'Não tenho permissão para enviar neste canal.';
const NO_PERMISSION_MOVE = 'Não tenho permissão para mover membros.';
const NO_PERMISSION_ROLES = 'Não tenho permissão para gerenciar cargos.';
const NOT_IN_VOICE = 'Entre em um canal de voz primeiro.';
const DM_CLOSED = 'Não consegui mandar DM. Suas mensagens diretas podem estar fechadas.';
const ROLES_SKIPPED = 'Não consegui alterar alguns cargos (estão acima do meu cargo, são de integração ou têm permissão de administração ou moderação).';
const GROUP_GONE = 'O grupo de cargos desta ação não existe mais.';
const CATEGORY_GONE = 'A categoria de cargos desta ação não existe mais ou está sem grupos.';
const UNKNOWN_FUNCTION = 'Função desconhecida.';
const INCOMPLETE_FUNCTION = 'Esta ação está incompleta. Revise a configuração no painel.';
const NOT_CONFIGURED = 'Esta ação ainda não foi configurada. Peça a quem administra o servidor para terminar a configuração.';
const NOT_IN_GUILD = 'Isso só funciona em servidor.';

/** Discord reporta permissão insuficiente com esses códigos de erro de API. */
const MISSING_PERMISSION_API_CODES = new Set([50001, 50013]);

/** Falha esperada de uma função: a mensagem vai para quem clicou; `emojiName` é a chave do emoji. */
class ComponentFunctionError extends Error {
  readonly emojiName: string;

  constructor(emojiName: string, message: string) {
    super(message);
    this.name = 'ComponentFunctionError';
    this.emojiName = emojiName;
  }
}

interface Failure {
  readonly emojiName: string;
  readonly message: string;
  readonly errorName: string;
}

interface RunContext {
  readonly interaction: MessageComponentInteraction;
  readonly guild: Guild;
  readonly deps: ComponentFunctionDeps;
  /** Vira true quando uma função apaga a mensagem do clique: as seguintes que a editam são puladas. */
  messageDeleted: boolean;
  /**
   * Trava global: todo cargo que uma função desta execução dá (ou mantém) fica aqui, e nenhuma função de remover
   * da mesma execução o tira, seja qual for a ordem. Vale só até o fim do clique: em outro clique o cargo pode sair.
   */
  readonly protectedRoleIds: Set<string>;
}

type Handler = (fn: CustomFunction, ctx: RunContext) => Promise<void>;

/** Mesmo formato de `toBasePayload` do roteador: sem menções e sem `flags` (cada chamada decide). */
function toBasePayload(reply: CommandReply) {
  const base = typeof reply === 'string' ? { content: reply } : reply;
  return { ...base, allowedMentions: { parse: [] } };
}

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

function isMissingPermission(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'number' &&
    MISSING_PERMISSION_API_CODES.has(error.code)
  );
}

/** Troca erro de permissão do Discord pela mensagem da função; outros erros seguem para o genérico. */
async function guardPermission<T>(action: Promise<T>, message: string): Promise<T> {
  try {
    return await action;
  } catch (error) {
    if (isMissingPermission(error)) throw new ComponentFunctionError('ops', message);
    throw error;
  }
}

/** Canal de servidor com `send`: exclui DM e grupo de DM. Réplica do `deliveryPoller`, que não exporta a checagem. */
function isGuildSendableChannel(channel: GuildBasedChannel): channel is GuildTextBasedChannel {
  return 'guildId' in channel && typeof channel.guildId === 'string' && 'send' in channel;
}

function textField(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string') throw new ComponentFunctionError('ops', INCOMPLETE_FUNCTION);
  return value;
}

function roleIdsField(config: Record<string, unknown>, key: string): string[] {
  const value = config[key];
  if (!Array.isArray(value)) throw new ComponentFunctionError('ops', INCOMPLETE_FUNCTION);
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== 'string') throw new ComponentFunctionError('ops', INCOMPLETE_FUNCTION);
    ids.push(id);
  }
  return ids;
}

/** Renderiza o template com as variáveis de ação, como o `deliveryPoller` faz, e devolve o payload sem menções. */
async function renderFor(ctx: RunContext, templateName: string) {
  const record = await ctx.deps.getTemplate(ctx.guild.id, templateName);
  if (!record) throw new ComponentFunctionError('search', TEMPLATE_GONE);
  const values = actionValuesFor(ctx.guild, ctx.interaction.user);
  return toBasePayload(toCommandReply(renderTemplate(record.content, ACTION_VARIABLES, values)));
}

/** Canal do servidor pelo id; ausente, de outro servidor ou sem acesso vira "não existe mais". */
async function fetchTargetChannel(ctx: RunContext, channelId: string): Promise<GuildBasedChannel> {
  let channel: GuildBasedChannel | null;
  try {
    channel = await ctx.guild.channels.fetch(channelId);
  } catch {
    channel = null;
  }
  if (!channel || channel.guildId !== ctx.guild.id) throw new ComponentFunctionError('search', CHANNEL_GONE);
  return channel;
}

/** Membro que clicou: o `interaction.member` quando já é `GuildMember`, senão busca no servidor. */
async function resolveMember(ctx: RunContext): Promise<GuildMember> {
  const member = ctx.interaction.member;
  if (member instanceof GuildMember) return member;
  return ctx.guild.members.fetch(ctx.interaction.user.id);
}

/**
 * Cargo que o bot pode alterar: não é @everyone, não é de integração, está abaixo do cargo do bot e não tem
 * permissão de administração ou moderação (mesma lista do auto role, conferida no clique: um cargo que ganhou
 * permissão depois de salvo também fica de fora).
 */
function isManageable(role: Role, guild: Guild): boolean {
  return role.id !== guild.id && !role.managed && role.editable && (role.permissions.bitfield & DANGEROUS_ROLE_PERMISSIONS) === 0n;
}

async function fetchRole(guild: Guild, roleId: string): Promise<Role | null> {
  try {
    return await guild.roles.fetch(roleId);
  } catch {
    return null;
  }
}

/** Cargos da lista que o bot pode mexer. Cargo apagado é ignorado em silêncio; `skipped` marca os que o bot não alcança. */
async function resolveRoles(ctx: RunContext, roleIds: readonly string[]): Promise<{ manageable: Role[]; skipped: boolean }> {
  const manageable: Role[] = [];
  let skipped = false;
  for (const id of roleIds) {
    const role = await fetchRole(ctx.guild, id);
    if (!role) continue;
    if (isManageable(role, ctx.guild)) manageable.push(role);
    else skipped = true;
  }
  return { manageable, skipped };
}

/** Chamado depois de aplicar o que era possível: se algum cargo ficou de fora, a função conta como falha. */
function failIfRolesSkipped(fn: CustomFunction, skipped: boolean): void {
  if (!skipped) return;
  log('warn', 'component_function_roles_skipped', { type: fn.type });
  throw new ComponentFunctionError('ops', ROLES_SKIPPED);
}

async function sendMessage(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const payload = await renderFor(ctx, textField(fn.config, 'template'));
  await ctx.interaction.followUp({
    ...payload,
    ...(fn.config.ephemeral === true ? { flags: MessageFlags.Ephemeral } : {}),
  });
}

async function sendChannelMessage(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const channel = await fetchTargetChannel(ctx, textField(fn.config, 'channelId'));
  if (!channel.isTextBased() || !isGuildSendableChannel(channel)) {
    throw new ComponentFunctionError('ops', CHANNEL_NOT_SENDABLE);
  }
  const payload = await renderFor(ctx, textField(fn.config, 'template'));
  await guardPermission(channel.send(payload), NO_PERMISSION_CHANNEL);
}

async function editMessage(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const payload = await renderFor(ctx, textField(fn.config, 'template'));
  await ctx.interaction.editReply(payload);
}

async function deleteMessage(_fn: CustomFunction, ctx: RunContext): Promise<void> {
  await ctx.interaction.message.delete();
  ctx.messageDeleted = true;
}

async function dmUser(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const payload = await renderFor(ctx, textField(fn.config, 'template'));
  try {
    await ctx.interaction.user.send(payload);
  } catch {
    throw new ComponentFunctionError('ops', DM_CLOSED);
  }
}

async function moveInVoice(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const member = await resolveMember(ctx);
  if (!member.voice.channelId) throw new ComponentFunctionError('ops', NOT_IN_VOICE);
  const target = await fetchTargetChannel(ctx, textField(fn.config, 'channelId'));
  if (!target.isVoiceBased()) throw new ComponentFunctionError('ops', CHANNEL_NOT_VOICE);
  await guardPermission(member.voice.setChannel(target), NO_PERMISSION_MOVE);
}

/** Número do config (id de grupo ou de categoria); qualquer outra coisa é configuração incompleta. */
function idField(config: Record<string, unknown>, key: string): number {
  const value = config[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new ComponentFunctionError('ops', INCOMPLETE_FUNCTION);
  return value;
}

/** Cargos do grupo, lidos agora. Grupo apagado vira "não existe mais". */
async function groupRoleIds(ctx: RunContext, groupId: number): Promise<string[]> {
  const group = (await ctx.deps.getRoleGroups(ctx.guild.id)).find((candidate) => candidate.id === groupId);
  if (!group) throw new ComponentFunctionError('search', GROUP_GONE);
  return [...group.roleIds];
}

/** Cargos de todos os grupos da categoria, sem repetição. Sem nenhum grupo, a categoria não existe mais ou está vazia. */
async function categoryRoleIds(ctx: RunContext, categoryId: number): Promise<string[]> {
  const groups = (await ctx.deps.getRoleGroups(ctx.guild.id)).filter((candidate) => candidate.categoryId === categoryId);
  if (groups.length === 0) throw new ComponentFunctionError('search', CATEGORY_GONE);
  return [...new Set(groups.flatMap((group) => group.roleIds))];
}

/** Dá os cargos a quem clicou. Todos os da lista ficam protegidos até o fim da execução (trava global). */
async function giveRoles(fn: CustomFunction, ctx: RunContext, roleIds: readonly string[]): Promise<void> {
  for (const id of roleIds) ctx.protectedRoleIds.add(id);
  const { manageable, skipped } = await resolveRoles(ctx, roleIds);
  const member = await resolveMember(ctx);
  if (manageable.length > 0) await guardPermission(member.roles.add(manageable), NO_PERMISSION_ROLES);
  failIfRolesSkipped(fn, skipped);
}

/** Tira os cargos de quem clicou, menos os protegidos pela trava global. */
async function takeRoles(fn: CustomFunction, ctx: RunContext, roleIds: readonly string[]): Promise<void> {
  const { manageable, skipped } = await resolveRoles(ctx, roleIds.filter((id) => !ctx.protectedRoleIds.has(id)));
  const member = await resolveMember(ctx);
  if (manageable.length > 0) await guardPermission(member.roles.remove(manageable), NO_PERMISSION_ROLES);
  failIfRolesSkipped(fn, skipped);
}

/** Como `takeRoles`, mas só mexe nos cargos que a pessoa tem: grupos e categorias são grandes e quase tudo é irrelevante. */
async function takeHeldRoles(fn: CustomFunction, ctx: RunContext, roleIds: readonly string[]): Promise<void> {
  const member = await resolveMember(ctx);
  const held = roleIds.filter((id) => !ctx.protectedRoleIds.has(id) && member.roles.cache.has(id));
  const { manageable, skipped } = await resolveRoles(ctx, held);
  if (manageable.length > 0) await guardPermission(member.roles.remove(manageable), NO_PERMISSION_ROLES);
  failIfRolesSkipped(fn, skipped);
}

async function addRoles(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await giveRoles(fn, ctx, roleIdsField(fn.config, 'roleIds'));
}

async function removeRoles(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await takeRoles(fn, ctx, roleIdsField(fn.config, 'roleIds'));
}

/** Dá o cargo a quem não tem e tira de quem tem. O que ela dá fica protegido; o que uma função anterior deu não sai. */
async function toggleRoles(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const { manageable, skipped } = await resolveRoles(ctx, roleIdsField(fn.config, 'roleIds'));
  const member = await resolveMember(ctx);
  const toRemove = manageable.filter((role) => member.roles.cache.has(role.id) && !ctx.protectedRoleIds.has(role.id));
  const toAdd = manageable.filter((role) => !member.roles.cache.has(role.id));
  for (const role of toAdd) ctx.protectedRoleIds.add(role.id);
  if (toRemove.length > 0) await guardPermission(member.roles.remove(toRemove), NO_PERMISSION_ROLES);
  if (toAdd.length > 0) await guardPermission(member.roles.add(toAdd), NO_PERMISSION_ROLES);
  failIfRolesSkipped(fn, skipped);
}

/** Deixa o membro com exatamente os cargos da lista que o bot pode gerenciar; os não editáveis e os protegidos ficam como estão. */
async function setRoles(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const { manageable, skipped } = await resolveRoles(ctx, roleIdsField(fn.config, 'roleIds'));
  const member = await resolveMember(ctx);
  const wanted = new Set(manageable.map((role) => role.id));
  for (const id of wanted) ctx.protectedRoleIds.add(id);
  const toRemove = [...member.roles.cache.values()].filter((role) => isManageable(role, ctx.guild) && !wanted.has(role.id) && !ctx.protectedRoleIds.has(role.id));
  const toAdd = manageable.filter((role) => !member.roles.cache.has(role.id));
  if (toRemove.length > 0) await guardPermission(member.roles.remove(toRemove), NO_PERMISSION_ROLES);
  if (toAdd.length > 0) await guardPermission(member.roles.add(toAdd), NO_PERMISSION_ROLES);
  failIfRolesSkipped(fn, skipped);
}

async function addRoleGroup(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await giveRoles(fn, ctx, await groupRoleIds(ctx, idField(fn.config, 'groupId')));
}

async function removeRoleGroup(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await takeHeldRoles(fn, ctx, await groupRoleIds(ctx, idField(fn.config, 'groupId')));
}

async function addRoleCategory(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await giveRoles(fn, ctx, await categoryRoleIds(ctx, idField(fn.config, 'categoryId')));
}

async function removeRoleCategory(fn: CustomFunction, ctx: RunContext): Promise<void> {
  await takeHeldRoles(fn, ctx, await categoryRoleIds(ctx, idField(fn.config, 'categoryId')));
}

/** Abre um ticket do tipo para quem clicou. Falha do serviço vira a mensagem da função; sucesso confirma em efêmero. */
async function openTicketFunction(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const typeId = idField(fn.config, 'ticketTypeId');
  const openTicket = ctx.deps.openTicket;
  // Sem o serviço no contexto é falha genérica, igual a qualquer erro não previsto.
  if (!openTicket) throw new ComponentFunctionError('error', GENERIC_FAILURE);
  const member = await resolveMember(ctx);
  const result = await openTicket({ guild: ctx.guild, member, typeId });
  if (!result.ok) throw new ComponentFunctionError(result.emojiName, result.message);
  await ctx.interaction.followUp({
    content: withEmojis(await ctx.deps.emoji('sucess'), `Pronto! Seu ticket está em <#${result.channelId}>.`),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ['open_ticket', openTicketFunction],
  ['send_message', sendMessage],
  ['send_channel_message', sendChannelMessage],
  ['edit_message', editMessage],
  ['delete_message', deleteMessage],
  ['dm_user', dmUser],
  ['move_users_in_voice', moveInVoice],
  ['add_roles', addRoles],
  ['remove_roles', removeRoles],
  ['toggle_roles', toggleRoles],
  ['set_roles', setRoles],
  ['add_role_group', addRoleGroup],
  ['remove_role_group', removeRoleGroup],
  ['add_role_category', addRoleCategory],
  ['remove_role_category', removeRoleCategory],
]);

async function runOne(fn: CustomFunction, ctx: RunContext): Promise<void> {
  const handler = HANDLERS.get(fn.type);
  if (!handler) throw new ComponentFunctionError('ops', UNKNOWN_FUNCTION);
  if (!isFunctionConfigComplete(fn)) throw new ComponentFunctionError('ops', INCOMPLETE_FUNCTION);
  await handler(fn, ctx);
}

function toFailure(error: unknown): Failure {
  if (error instanceof ComponentFunctionError) {
    return { emojiName: error.emojiName, message: error.message, errorName: error.name };
  }
  return { emojiName: 'error', message: GENERIC_FAILURE, errorName: errorNameOf(error) };
}

/** Um único followUp efêmero com a primeira falha. Nunca lança: falha ao responder só vira log. */
async function notifyFailure(interaction: MessageComponentInteraction, deps: ComponentFunctionDeps, failure: Failure): Promise<void> {
  try {
    await interaction.followUp({
      content: withEmojis(await deps.emoji(failure.emojiName), failure.message),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    log('error', 'component_function_response_failed', { errorName: errorNameOf(error) });
  }
}

/**
 * Executa, em ordem, as funções configuradas em um botão ou menu do site. Confirma o clique
 * (deferUpdate) antes de tudo; cada função tem seu próprio try/catch, então a falha de
 * uma não impede as seguintes. Se alguma falhou, manda um único followUp efêmero com a
 * primeira falha. Sucesso fica silencioso. Sem funções, ou com alguma pendente, não roda nenhuma e avisa só quem clicou.
 */
export async function runComponentFunctions(
  interaction: MessageComponentInteraction,
  functions: readonly CustomFunction[],
  deps: ComponentFunctionDeps,
): Promise<void> {
  if (!interaction.deferred && !interaction.replied) {
    try {
      await interaction.deferUpdate();
    } catch (error) {
      log('error', 'component_function_defer_failed', { errorName: errorNameOf(error) });
      return;
    }
  }

  const guild = interaction.guild;
  if (!guild) {
    await notifyFailure(interaction, deps, { emojiName: 'ops', message: NOT_IN_GUILD, errorName: 'NotInGuild' });
    return;
  }

  // Sem funções, ou com alguma pendente (veio de outro servidor e falta configurar): nada roda e quem clicou é avisado.
  if (functions.length === 0 || functions.some(isPendingFunction)) {
    await notifyFailure(interaction, deps, { emojiName: 'settings', message: NOT_CONFIGURED, errorName: 'NotConfigured' });
    return;
  }

  const ctx: RunContext = { interaction, guild, deps, messageDeleted: false, protectedRoleIds: new Set() };
  let firstFailure: Failure | null = null;
  for (const fn of functions) {
    // Sem mensagem para editar depois que a própria função a apagou.
    if (fn.type === 'edit_message' && ctx.messageDeleted) continue;
    try {
      await runOne(fn, ctx);
    } catch (error) {
      const failure = toFailure(error);
      firstFailure ??= failure;
      log('error', 'component_function_failed', { type: fn.type, errorName: failure.errorName });
    }
  }

  if (firstFailure) await notifyFailure(interaction, deps, firstFailure);
}
