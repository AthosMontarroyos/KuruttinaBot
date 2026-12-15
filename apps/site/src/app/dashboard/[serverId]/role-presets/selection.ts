import { ROLE_PRESET_LIMITS, type PresetCategory, type PresetFamily } from '@kuruttina/role-presets';

/** Cargo do servidor que o bot reaproveita na importação (nome e cor `#rrggbb`), como lido da API. */
type ReusableRole = { name: string; color: string };

const roleKey = (name: string, hex: string) => `${name}\u0000${hex.toLowerCase()}`;

/**
 * Cores do catálogo que já existem no servidor como cargo que o bot reaproveita (mesmo nome e mesma cor).
 * `existing`: há exatamente um cargo assim, e ele entra no grupo. `repeated`: há dois ou mais iguais; o bot não
 * escolhe nenhum às cegas, então a cor não pode ser marcada.
 */
function matchPresets(category: PresetCategory, reusable: readonly ReusableRole[]): { existing: Set<string>; repeated: Set<string> } {
  const counts = new Map<string, number>();
  for (const role of reusable) counts.set(roleKey(role.name, role.color), (counts.get(roleKey(role.name, role.color)) ?? 0) + 1);
  const existing = new Set<string>();
  const repeated = new Set<string>();
  for (const family of category.families) {
    for (const role of family.roles) {
      const count = counts.get(roleKey(role.name, role.color)) ?? 0;
      if (count === 1) existing.add(role.id);
      else if (count > 1) repeated.add(role.id);
    }
  }
  return { existing, repeated };
}

/** Pedido ainda aberto, só no que importa para as vagas. */
type OpenImport = { status: string; items: readonly { name: string; color: number; status: string }[] };

/** Vagas que pedidos ainda abertos vão ocupar: itens por criar que o bot não vai reaproveitar. */
function reservedSlots(imports: readonly OpenImport[], reusable: readonly ReusableRole[]): number {
  const keys = new Set(reusable.map((role) => roleKey(role.name, role.color)));
  return imports
    .filter((entry) => entry.status === 'pending' || entry.status === 'processing')
    .flatMap((entry) => entry.items)
    .filter((item) => item.status === 'pending' && !keys.has(roleKey(item.name, `#${item.color.toString(16).padStart(6, '0')}`))).length;
}

/** Cores da família que podem ser marcadas: todas, menos as repetidas no servidor. */
function selectableIds(family: PresetFamily, repeated: ReadonlySet<string>): string[] {
  return family.roles.filter((role) => !repeated.has(role.id)).map((role) => role.id);
}

/** `Selecionar todas` marca a família inteira, inclusive as cores que já existem (elas entram no grupo), menos as
 * repetidas; com todas marcadas, vira `Limpar` e desmarca a família. */
function toggleFamilySelection(family: PresetFamily, repeated: ReadonlySet<string>, selected: ReadonlySet<string>): Set<string> {
  const ids = selectableIds(family, repeated);
  const next = new Set(selected);
  const allSelected = ids.length > 0 && ids.every((id) => selected.has(id));
  for (const id of ids) if (allSelected) next.delete(id); else next.add(id);
  return next;
}

type Summary = {
  /** Cargos novos que o pedido cria. */
  count: number;
  /** Cores escolhidas que já existem: entram no grupo sem criar cargo. */
  reused: number;
  /** Tudo o que foi escolhido (`count` + `reused`). */
  total: number;
  /** Quantos grupos de cargos o pedido toca (um por família com cor escolhida). */
  groups: { id: string; name: string; count: number }[];
  /** Cargos do servidor depois de criar este e os pedidos abertos (inclui o @everyone). */
  after: number;
  /** Vagas livres hoje para cargos novos, já descontados os pedidos abertos. */
  free: number;
  overLimit: boolean;
};

/** `serverRoleCount` já inclui o `@everyone`, que o Discord conta no limite de cargos; `reserved` são as vagas de
 * pedidos ainda abertos. */
function summarize(category: PresetCategory, selected: ReadonlySet<string>, existing: ReadonlySet<string>, serverRoleCount: number, reserved = 0): Summary {
  const groups = category.families
    .map((family) => ({ id: family.id, name: family.name, count: family.roles.filter((role) => selected.has(role.id)).length }))
    .filter((group) => group.count > 0);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const reused = [...selected].filter((id) => existing.has(id)).length;
  const count = total - reused;
  const free = Math.max(ROLE_PRESET_LIMITS.rolesPerGuild - serverRoleCount - reserved, 0);
  return { count, reused, total, groups, after: serverRoleCount + reserved + count, free, overLimit: count > free };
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

export { listNames, matchPresets, plural, representativeColor, reservedSlots, selectableIds, summarize, toggleFamilySelection };
export type { OpenImport, ReusableRole, Summary };
