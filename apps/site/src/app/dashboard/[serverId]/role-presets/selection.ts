import { ROLE_PRESET_LIMITS, type PresetCategory, type PresetFamily } from '@kuruttina/role-presets';

/** O que o painel precisa saber de um cargo do servidor para achar os que já existem. */
type ExistingRole = { name: string; color: string | null; managed: boolean };

/** Ids do catálogo que já existem no servidor: mesmo nome e mesma cor, mesma regra do bot (que os reaproveita). */
function existingPresetIds(category: PresetCategory, roles: readonly ExistingRole[]): Set<string> {
  const keys = new Set(roles.filter((role) => !role.managed && role.color !== null).map((role) => `${role.name}\u0000${role.color?.toLowerCase()}`));
  const found = new Set<string>();
  for (const family of category.families) {
    for (const role of family.roles) if (keys.has(`${role.name}\u0000${role.color.toLowerCase()}`)) found.add(role.id);
  }
  return found;
}

/** Cores da família que ainda podem ser escolhidas. */
function selectableIds(family: PresetFamily, existing: ReadonlySet<string>): string[] {
  return family.roles.filter((role) => !existing.has(role.id)).map((role) => role.id);
}

/** `Selecionar todas` marca as que faltam; com todas marcadas, vira `Limpar` e desmarca a família. */
function toggleFamilySelection(family: PresetFamily, existing: ReadonlySet<string>, selected: ReadonlySet<string>): Set<string> {
  const ids = selectableIds(family, existing);
  const next = new Set(selected);
  const allSelected = ids.length > 0 && ids.every((id) => selected.has(id));
  for (const id of ids) if (allSelected) next.delete(id); else next.add(id);
  return next;
}

type Summary = {
  /** Cargos que o pedido cria. */
  count: number;
  /** Quantos grupos de cargos o pedido toca (um por família com cor escolhida). */
  groups: { id: string; name: string; count: number }[];
  /** Cargos do servidor depois de criar (inclui o @everyone). */
  after: number;
  /** Vagas livres hoje para cargos novos. */
  free: number;
  overLimit: boolean;
};

/** `serverRoleCount` já inclui o `@everyone`, que o Discord conta no limite de cargos. */
function summarize(category: PresetCategory, selected: ReadonlySet<string>, serverRoleCount: number): Summary {
  const groups = category.families
    .map((family) => ({ id: family.id, name: family.name, count: family.roles.filter((role) => selected.has(role.id)).length }))
    .filter((group) => group.count > 0);
  const count = groups.reduce((total, group) => total + group.count, 0);
  const free = Math.max(ROLE_PRESET_LIMITS.rolesPerGuild - serverRoleCount, 0);
  return { count, groups, after: serverRoleCount + count, free, overLimit: count > free };
}

/** Cor que representa a família em miniatura: a cor de mesmo nome da família ("Vermelho"), senão "Cinza" (Neutros),
 * senão a do meio da lista. */
function representativeColor(family: PresetFamily): string {
  const named = family.roles.find((role) => role.name === family.name) ?? family.roles.find((role) => role.name === 'Cinza');
  return (named ?? family.roles[Math.floor(family.roles.length / 2)] ?? family.roles[0])!.color;
}

/** "Vermelho", "Vermelho e Azul", "Vermelho, Azul e Rosa". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export { existingPresetIds, listNames, plural, representativeColor, selectableIds, summarize, toggleFamilySelection };
export type { ExistingRole, Summary };
