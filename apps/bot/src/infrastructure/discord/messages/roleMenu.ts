import { ComponentType, type APIStringSelectComponent } from 'discord.js';
import type { MessageTemplate, TemplateRoleMenu } from '@kuruttina/message-templates';

/**
 * Menu de cargos de uma categoria (linha `role_menu` do template): o menu central lista os grupos da categoria e cada
 * escolha abre, só para quem clicou, o menu dos cargos daquele grupo. Nada disso fica no banco além do grupo e da
 * categoria: o `custom_id` carrega a categoria e o modo, e os grupos são lidos na hora (o que o admin muda no painel vale
 * no próximo clique).
 *
 * Formatos de `custom_id` (todos com até 100 caracteres):
 * - `kt:rm:<categoria>:<s|m>`: menu dos grupos (o central, na mensagem, e o de "Voltar", só para quem clicou);
 * - `kt:rg:<categoria>:<s|m>:<grupo>`: menu dos cargos de um grupo;
 * - `kt:rb:<categoria>:<s|m>`: botão Voltar;
 * - `kt:rx:<categoria>:<s|m>:<grupo>`: botão Remover.
 */

/** Grupo de cargos como o bot o lê do banco. `categoryId` nulo quando o grupo está sem categoria. */
export interface RoleMenuGroup {
  readonly id: number;
  readonly name: string;
  readonly categoryId: number | null;
  readonly roleIds: readonly string[];
}

export type RoleMenuMode = TemplateRoleMenu['mode'];

/** Grupos de cada categoria usada pelos menus de cargos de um template. */
export type RoleMenuGroups = ReadonlyMap<number, readonly RoleMenuGroup[]>;

export type RoleMenuAction =
  | { readonly kind: 'groups'; readonly categoryId: number; readonly mode: RoleMenuMode }
  | { readonly kind: 'roles'; readonly categoryId: number; readonly mode: RoleMenuMode; readonly groupId: number }
  | { readonly kind: 'back'; readonly categoryId: number; readonly mode: RoleMenuMode }
  | { readonly kind: 'clear'; readonly categoryId: number; readonly mode: RoleMenuMode; readonly groupId: number };

const MODE_CODE: Readonly<Record<RoleMenuMode, string>> = { single: 's', multiple: 'm' };
const CUSTOM_ID = /^kt:(rm|rg|rb|rx):([1-9][0-9]{0,15}):([sm])(?::([1-9][0-9]{0,15}))?$/u;
const OPTION_LABEL_MAX = 100;
const GROUP_VALUE = /^g([1-9][0-9]{0,15})$/u;

export function roleMenuCustomId(action: RoleMenuAction): string {
  const base = `${action.categoryId}:${MODE_CODE[action.mode]}`;
  switch (action.kind) {
    case 'groups': return `kt:rm:${base}`;
    case 'back': return `kt:rb:${base}`;
    case 'roles': return `kt:rg:${base}:${action.groupId}`;
    case 'clear': return `kt:rx:${base}:${action.groupId}`;
  }
}

/** Lê um `custom_id` do menu de cargos; qualquer outro formato (ou id fora do inteiro seguro) devolve `null`. */
export function parseRoleMenuCustomId(customId: string): RoleMenuAction | null {
  const match = CUSTOM_ID.exec(customId);
  if (!match) return null;
  const [, kind, categoryText, modeCode, groupText] = match;
  const categoryId = Number(categoryText);
  const mode: RoleMenuMode = modeCode === 'm' ? 'multiple' : 'single';
  if (!Number.isSafeInteger(categoryId)) return null;
  if (kind === 'rm' || kind === 'rb') {
    if (groupText !== undefined) return null;
    return { kind: kind === 'rm' ? 'groups' : 'back', categoryId, mode };
  }
  const groupId = Number(groupText);
  if (groupText === undefined || !Number.isSafeInteger(groupId)) return null;
  return { kind: kind === 'rg' ? 'roles' : 'clear', categoryId, mode, groupId };
}

/** Valor de uma opção do menu dos grupos: `g<id>`. */
export function groupOptionValue(groupId: number): string {
  return `g${groupId}`;
}

/** Id do grupo de um valor `g<id>`, ou `null`. */
export function parseGroupOptionValue(value: string): number | null {
  const match = GROUP_VALUE.exec(value);
  const id = match ? Number(match[1]) : Number.NaN;
  return Number.isSafeInteger(id) ? id : null;
}

/** Grupos da categoria que têm ao menos um cargo, na ordem em que o banco os devolve (por nome), no máximo 25. */
export function groupsOfCategory(groups: readonly RoleMenuGroup[], categoryId: number): RoleMenuGroup[] {
  return groups.filter((group) => group.categoryId === categoryId && group.roleIds.length > 0).slice(0, 25);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** "1 cargo", "7 cargos". */
export function rolesCountLabel(count: number): string {
  return count === 1 ? '1 cargo' : `${count} cargos`;
}

/**
 * Menu dos grupos de uma categoria, pronto para o Discord. Sem grupo com cargo, devolve `null`: o Discord não aceita
 * menu vazio, então a linha fica de fora da mensagem.
 */
export function roleMenuGroupsSelect(
  menu: { categoryId: number; mode: RoleMenuMode; placeholder?: string | undefined },
  groups: readonly RoleMenuGroup[],
): APIStringSelectComponent | null {
  const listed = groupsOfCategory(groups, menu.categoryId);
  if (listed.length === 0) return null;
  return {
    type: ComponentType.StringSelect,
    custom_id: roleMenuCustomId({ kind: 'groups', categoryId: menu.categoryId, mode: menu.mode }),
    placeholder: menu.placeholder ?? 'Escolha um grupo',
    min_values: 1,
    max_values: 1,
    options: listed.map((group) => ({
      label: truncate(group.name, OPTION_LABEL_MAX),
      value: groupOptionValue(group.id),
      description: rolesCountLabel(group.roleIds.length),
    })),
  };
}

/** Categorias usadas pelas linhas `role_menu` do template, sem repetição. */
export function roleMenuCategories(template: MessageTemplate): number[] {
  const ids: number[] = [];
  for (const row of template.components) {
    if (row.kind === 'role_menu' && !ids.includes(row.menu.categoryId)) ids.push(row.menu.categoryId);
  }
  return ids;
}

/**
 * Lê os grupos das categorias dos menus de cargos do template, para o `toCommandReply` montar as opções. Template sem
 * menu de cargos não consulta o banco.
 */
export async function loadRoleMenuGroups(
  template: MessageTemplate,
  guildId: string,
  getRoleGroups: (guildId: string) => Promise<readonly RoleMenuGroup[]>,
): Promise<RoleMenuGroups> {
  const categories = roleMenuCategories(template);
  if (categories.length === 0) return new Map();
  const groups = await getRoleGroups(guildId);
  return new Map(categories.map((categoryId) => [categoryId, groups.filter((group) => group.categoryId === categoryId)]));
}
