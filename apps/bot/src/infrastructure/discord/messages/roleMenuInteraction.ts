import {
  ButtonStyle,
  ComponentType,
  GuildMember,
  MessageFlags,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIComponentInMessageActionRow,
  type APIEmbed,
  type APIMessageComponentEmoji,
  type APIStringSelectComponent,
  type ButtonInteraction,
  type Guild,
  type Role,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { EMBED_COLORS } from '#bot/application/messages/embedColors.js';
import { withEmojis } from '#bot/command-system/responses.js';
import type { CommandContext } from '#bot/command-system/types.js';
import { SWATCHES_FILE_NAME, renderSwatches } from '#bot/infrastructure/discord/roles/roleSwatches.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import { isManageable } from './componentFunctions.js';
import {
  groupsOfCategory,
  parseGroupOptionValue,
  parseRoleMenuCustomId,
  roleMenuCustomId,
  roleMenuGroupsSelect,
  type RoleMenuAction,
  type RoleMenuGroup,
  type RoleMenuMode,
} from './roleMenu.js';

/**
 * Cliques do menu de cargos (`kt:rm`, `kt:rg`, `kt:rb`, `kt:rx`; formatos em `roleMenu.ts`). O menu central fica na
 * mensagem do servidor; tudo o que vem depois é só de quem clicou (efêmero). Grupos e cargos são lidos na hora e
 * conferidos contra o `custom_id`: o grupo precisa estar na categoria do menu, e só cargos do grupo, que o bot alcança
 * e sem permissão de administração ou moderação (mesma regra das funções de cargo), são dados ou tirados.
 *
 * Modo `single`: a pessoa fica com um cargo só da categoria inteira; escolher outro tira o anterior. Modo `multiple`:
 * o menu do grupo marca o que a pessoa tem, e a escolha vira exatamente os cargos dela naquele grupo.
 */

export interface RoleMenuDeps {
  getRoleGroups(guildId: string): Promise<readonly RoleMenuGroup[]>;
  emoji: CommandContext['emoji'];
}

type RoleMenuInteraction = ButtonInteraction | StringSelectMenuInteraction;

const LIST_GONE = 'Essa lista de cargos não está mais disponível.';
const GROUP_GONE = 'Esse grupo não está mais nesta lista.';
const GROUP_EMPTY = 'Esse grupo não tem cargos que eu consiga entregar.';
const PICK_GROUP = 'Escolha um grupo.';
const UPDATED_MULTIPLE = 'Pronto. Seus cargos deste grupo foram atualizados.';
const CLEARED_SINGLE = 'Pronto. Tirei o cargo que você tinha nesta lista.';
const CLEARED_MULTIPLE = 'Pronto. Tirei os cargos que você tinha neste grupo.';
const NOTHING_TO_CLEAR = 'Você não tem nenhum cargo para tirar aqui.';
const NO_PERMISSION = 'Preciso da permissão **Gerenciar cargos** para mudar seus cargos.';
const ROLES_SKIPPED = 'Não consegui mudar alguns cargos. Eles estão acima do meu cargo ou têm permissões que eu não entrego.';
const NOT_IN_GUILD = 'Isso só funciona em servidor.';
const GENERIC_FAILURE = 'Não consegui mudar seus cargos agora. Tente de novo daqui a pouco.';

const MISSING_PERMISSION_API_CODES = new Set([50001, 50013]);
const OPTION_TEXT_MAX = 100;
const ALLOWED_MENTIONS = { parse: [] as const };

/** Falha esperada: vira a frase para quem clicou. */
class RoleMenuError extends Error {
  readonly emojiName: string;

  constructor(emojiName: string, message: string) {
    super(message);
    this.name = 'RoleMenuError';
    this.emojiName = emojiName;
  }
}

/** True para os `custom_id` deste módulo. */
export function isRoleMenuCustomId(customId: string): boolean {
  return parseRoleMenuCustomId(customId) !== null;
}

function isMissingPermission(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number' && MISSING_PERMISSION_API_CODES.has(error.code);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0').toUpperCase()}`;
}

/** Emoji do botão na forma da API, a partir do texto do resolver (`<:nome:id>` ou Unicode). */
function buttonEmoji(text: string, fallback: string): APIMessageComponentEmoji {
  const match = /^<(a?):([A-Za-z0-9_]{2,32}):(\d{15,25})>$/u.exec(text);
  if (match) return { name: match[2] ?? fallback, id: match[3] ?? '', ...(match[1] === 'a' ? { animated: true } : {}) };
  return { name: text !== '' ? text : fallback };
}

async function resolveMember(interaction: RoleMenuInteraction, guild: Guild): Promise<GuildMember> {
  return interaction.member instanceof GuildMember ? interaction.member : guild.members.fetch(interaction.user.id);
}

/** Cargos do grupo que existem e que o bot alcança, na ordem do grupo. */
function manageableRoles(guild: Guild, roleIds: readonly string[]): Role[] {
  const roles: Role[] = [];
  for (const id of roleIds) {
    const role = guild.roles.cache.get(id);
    if (role && isManageable(role, guild)) roles.push(role);
  }
  return roles;
}

/** Grupo do `custom_id`, conferido contra a categoria do menu. */
function findGroup(groups: readonly RoleMenuGroup[], categoryId: number, groupId: number): RoleMenuGroup {
  const group = groups.find((candidate) => candidate.id === groupId && candidate.categoryId === categoryId);
  if (!group) throw new RoleMenuError('search', GROUP_GONE);
  return group;
}

/** Mensagem efêmera com o menu dos grupos (vista do "Voltar"). */
async function groupsView(deps: RoleMenuDeps, groups: readonly RoleMenuGroup[], categoryId: number, mode: RoleMenuMode) {
  const select = roleMenuGroupsSelect({ categoryId, mode }, groups);
  if (!select) throw new RoleMenuError('search', LIST_GONE);
  return {
    content: withEmojis(await deps.emoji('folder'), PICK_GROUP),
    embeds: [],
    files: [],
    attachments: [],
    components: [{ type: ComponentType.ActionRow, components: [select] }],
    allowedMentions: ALLOWED_MENTIONS,
  };
}

/** Mensagem efêmera de um grupo: embed com os cargos e a prévia das cores, menu dos cargos, Voltar e Remover. */
async function groupView(
  deps: RoleMenuDeps,
  guild: Guild,
  member: GuildMember,
  group: RoleMenuGroup,
  categoryId: number,
  mode: RoleMenuMode,
  status?: string,
) {
  const roles = manageableRoles(guild, group.roleIds);
  if (roles.length === 0) throw new RoleMenuError('search', GROUP_EMPTY);
  const [folder, check, back, trash] = await Promise.all([deps.emoji('folder'), deps.emoji('sucess'), deps.emoji('left_arrow'), deps.emoji('trash')]);
  const held = roles.filter((role) => member.roles.cache.has(role.id));
  const lines = roles.map((role) => (member.roles.cache.has(role.id) ? withEmojis(`<@&${role.id}>`, check) : `<@&${role.id}>`));
  const swatches = await renderSwatches(roles.map((role) => role.color));
  const embed: APIEmbed = {
    title: truncate(withEmojis(folder, group.name), 256),
    description: lines.join('\n'),
    color: held[0]?.color || roles.find((role) => role.color !== 0)?.color || EMBED_COLORS.default,
    ...(swatches ? { image: { url: `attachment://${SWATCHES_FILE_NAME}` } } : {}),
  };
  const select: APIStringSelectComponent = {
    type: ComponentType.StringSelect,
    custom_id: roleMenuCustomId({ kind: 'roles', categoryId, mode, groupId: group.id }),
    placeholder: mode === 'single' ? 'Escolha um cargo' : 'Escolha os cargos',
    min_values: mode === 'single' ? 1 : 0,
    max_values: mode === 'single' ? 1 : roles.length,
    options: roles.map((role) => ({
      label: truncate(role.name, OPTION_TEXT_MAX),
      value: role.id,
      description: role.color === 0 ? 'Sem cor' : hex(role.color),
      ...(member.roles.cache.has(role.id) ? { default: true } : {}),
    })),
  };
  const buttons: APIButtonComponent[] = [
    { type: ComponentType.Button, style: ButtonStyle.Secondary, label: 'Voltar', emoji: buttonEmoji(back, '⬅️'), custom_id: roleMenuCustomId({ kind: 'back', categoryId, mode }) },
    { type: ComponentType.Button, style: ButtonStyle.Danger, label: 'Remover', emoji: buttonEmoji(trash, '🗑️'), custom_id: roleMenuCustomId({ kind: 'clear', categoryId, mode, groupId: group.id }) },
  ];
  return {
    content: status ?? '',
    embeds: [embed],
    files: swatches ? [{ attachment: Buffer.from(swatches), name: SWATCHES_FILE_NAME }] : [],
    attachments: [],
    components: [
      { type: ComponentType.ActionRow, components: [select] },
      { type: ComponentType.ActionRow, components: buttons },
    ] satisfies APIActionRowComponent<APIComponentInMessageActionRow>[],
    allowedMentions: ALLOWED_MENTIONS,
  };
}

/** Troca os cargos do membro; recusa de permissão do Discord vira a frase de permissão. */
async function applyRoles(member: GuildMember, toAdd: readonly Role[], toRemove: readonly Role[]): Promise<GuildMember> {
  try {
    let current = member;
    if (toRemove.length > 0) current = await current.roles.remove([...toRemove]);
    if (toAdd.length > 0) current = await current.roles.add([...toAdd]);
    return current;
  } catch (error) {
    if (isMissingPermission(error)) throw new RoleMenuError('Angry', NO_PERMISSION);
    throw error;
  }
}

/**
 * Menu central (na mensagem do servidor): renova as opções do próprio menu, que também limpa a escolha, quando a
 * mensagem é do bot. Mensagem de webhook o bot não edita; nesse caso as opções ficam como foram enviadas.
 */
async function refreshCentralMenu(interaction: StringSelectMenuInteraction, groups: readonly RoleMenuGroup[], action: Extract<RoleMenuAction, { kind: 'groups' }>): Promise<void> {
  const message = interaction.message;
  if (message.flags.has(MessageFlags.Ephemeral) || !message.editable) return;
  try {
    const rows = message.components.map((row) => row.toJSON()) as unknown as Array<{ components?: Array<Record<string, unknown>> }>;
    const placeholderOf = (component: Record<string, unknown>) => (typeof component.placeholder === 'string' ? component.placeholder : undefined);
    let changed = false;
    for (const row of rows) {
      if (!Array.isArray(row.components)) continue;
      row.components = row.components.map((component) => {
        if (component.custom_id !== interaction.customId) return component;
        const fresh = roleMenuGroupsSelect({ categoryId: action.categoryId, mode: action.mode, placeholder: placeholderOf(component) }, groups);
        if (!fresh) return component;
        changed = true;
        return { ...fresh };
      });
    }
    if (changed) await message.edit({ components: rows as never });
  } catch (error) {
    log('warn', 'role_menu_refresh_failed', { customId: interaction.customId, errorName: error instanceof Error ? error.name : 'UnknownError' });
  }
}

/** Escolha no menu dos grupos: abre o grupo, numa mensagem nova só de quem clicou (ou na mesma, quando já era efêmera). */
async function openGroup(interaction: StringSelectMenuInteraction, guild: Guild, deps: RoleMenuDeps, action: Extract<RoleMenuAction, { kind: 'groups' }>): Promise<void> {
  const fromCentral = !interaction.message.flags.has(MessageFlags.Ephemeral);
  if (fromCentral) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else await interaction.deferUpdate();
  const groups = await deps.getRoleGroups(guild.id);
  if (fromCentral) await refreshCentralMenu(interaction, groups, action);
  if (groupsOfCategory(groups, action.categoryId).length === 0) throw new RoleMenuError('search', LIST_GONE);
  const groupId = parseGroupOptionValue(interaction.values[0] ?? '');
  if (groupId === null) throw new RoleMenuError('search', GROUP_GONE);
  const group = findGroup(groups, action.categoryId, groupId);
  const member = await resolveMember(interaction, guild);
  await interaction.editReply(await groupView(deps, guild, member, group, action.categoryId, action.mode));
}

/** Escolha no menu dos cargos de um grupo. */
async function chooseRoles(interaction: StringSelectMenuInteraction, guild: Guild, deps: RoleMenuDeps, action: Extract<RoleMenuAction, { kind: 'roles' }>): Promise<void> {
  await interaction.deferUpdate();
  const groups = await deps.getRoleGroups(guild.id);
  const group = findGroup(groups, action.categoryId, action.groupId);
  const offered = manageableRoles(guild, group.roleIds);
  if (offered.length === 0) throw new RoleMenuError('search', GROUP_EMPTY);
  // Só cargos do grupo que o bot alcança; valor fora disso é ignorado.
  const chosen = offered.filter((role) => interaction.values.includes(role.id));
  const skipped = interaction.values.some((id) => group.roleIds.includes(id) && !offered.some((role) => role.id === id));
  const member = await resolveMember(interaction, guild);
  let toAdd: Role[];
  let toRemove: Role[];
  if (action.mode === 'single') {
    const pick = chosen[0];
    if (!pick) throw new RoleMenuError('search', GROUP_EMPTY);
    const categoryRoleIds = new Set(groupsOfCategory(groups, action.categoryId).flatMap((item) => item.roleIds));
    toRemove = manageableRoles(guild, [...categoryRoleIds]).filter((role) => role.id !== pick.id && member.roles.cache.has(role.id));
    toAdd = member.roles.cache.has(pick.id) ? [] : [pick];
  } else {
    toAdd = chosen.filter((role) => !member.roles.cache.has(role.id));
    toRemove = offered.filter((role) => member.roles.cache.has(role.id) && !chosen.includes(role));
  }
  const updated = await applyRoles(member, toAdd, toRemove);
  const status = skipped
    ? withEmojis(await deps.emoji('ops'), ROLES_SKIPPED)
    : action.mode === 'single' && chosen[0]
      ? withEmojis(await deps.emoji('sucess'), `Pronto. Agora você tem o cargo <@&${chosen[0].id}>.`)
      : withEmojis(await deps.emoji('sucess'), UPDATED_MULTIPLE);
  await interaction.editReply(await groupView(deps, guild, updated, group, action.categoryId, action.mode, status));
}

/** Botão Remover: no modo `single` tira o cargo da categoria inteira; no `multiple`, os do grupo. */
async function clearRoles(interaction: ButtonInteraction, guild: Guild, deps: RoleMenuDeps, action: Extract<RoleMenuAction, { kind: 'clear' }>): Promise<void> {
  await interaction.deferUpdate();
  const groups = await deps.getRoleGroups(guild.id);
  const group = findGroup(groups, action.categoryId, action.groupId);
  const member = await resolveMember(interaction, guild);
  const scope = action.mode === 'single' ? groupsOfCategory(groups, action.categoryId).flatMap((item) => item.roleIds) : group.roleIds;
  const toRemove = manageableRoles(guild, [...new Set(scope)]).filter((role) => member.roles.cache.has(role.id));
  const updated = await applyRoles(member, [], toRemove);
  const status = toRemove.length === 0
    ? withEmojis(await deps.emoji('search'), NOTHING_TO_CLEAR)
    : withEmojis(await deps.emoji('sucess'), action.mode === 'single' ? CLEARED_SINGLE : CLEARED_MULTIPLE);
  await interaction.editReply(await groupView(deps, guild, updated, group, action.categoryId, action.mode, status));
}

/** Botão Voltar: volta ao menu dos grupos, na mesma mensagem efêmera. */
async function goBack(interaction: ButtonInteraction, guild: Guild, deps: RoleMenuDeps, action: Extract<RoleMenuAction, { kind: 'back' }>): Promise<void> {
  await interaction.deferUpdate();
  const groups = await deps.getRoleGroups(guild.id);
  await interaction.editReply(await groupsView(deps, groups, action.categoryId, action.mode));
}

async function replyFailure(interaction: RoleMenuInteraction, text: string): Promise<void> {
  const payload = { content: text, embeds: [], components: [], files: [], attachments: [], allowedMentions: ALLOWED_MENTIONS };
  if (!interaction.deferred && !interaction.replied) {
    await interaction.reply({ content: text, flags: MessageFlags.Ephemeral, allowedMentions: ALLOWED_MENTIONS });
  } else if (interaction.message.flags.has(MessageFlags.Ephemeral) || interaction.ephemeral) {
    // A mensagem efêmera vira o aviso; o "Voltar" do menu central continua disponível abrindo de novo.
    await interaction.editReply(payload);
  } else {
    await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral, allowedMentions: ALLOWED_MENTIONS });
  }
}

/** Trata um clique do menu de cargos. Devolve `false` quando o `custom_id` não é deste módulo. */
export async function handleRoleMenuInteraction(interaction: RoleMenuInteraction, deps: RoleMenuDeps): Promise<boolean> {
  const action = parseRoleMenuCustomId(interaction.customId);
  if (!action) return false;
  try {
    const guild = interaction.guild;
    if (!guild) throw new RoleMenuError('ops', NOT_IN_GUILD);
    if (interaction.isStringSelectMenu()) {
      if (action.kind === 'groups') await openGroup(interaction, guild, deps, action);
      else if (action.kind === 'roles') await chooseRoles(interaction, guild, deps, action);
      else return false;
    } else if (interaction.isButton()) {
      if (action.kind === 'back') await goBack(interaction, guild, deps, action);
      else if (action.kind === 'clear') await clearRoles(interaction, guild, deps, action);
      else return false;
    }
  } catch (error) {
    const expected = error instanceof RoleMenuError;
    if (!expected) {
      log('error', 'role_menu_failed', { customId: interaction.customId, errorName: error instanceof Error ? error.name : 'UnknownError' });
    }
    try {
      const text = expected
        ? withEmojis(await deps.emoji(error.emojiName), error.message)
        : withEmojis(await deps.emoji('ops'), GENERIC_FAILURE);
      await replyFailure(interaction, text);
    } catch {
      log('error', 'role_menu_response_failed', { customId: interaction.customId });
    }
  }
  return true;
}
