/**
 * Biblioteca de cargos pré-prontos (modelos). Só dados: este módulo não conhece Discord, banco nem rede.
 * O admin escolhe famílias ou cores avulsas; só o que for escolhido vira cargo no servidor.
 * Cada família vira um grupo de cargos (até 25 cores). Os nomes são de cores conhecidas (CSS/X11, Pantone,
 * tintas e moda) e os testes conferem matiz, contraste e unicidade. `note` avisa quando a família perde
 * legibilidade em um dos temas do Discord.
 */

/** @type {readonly PresetCategory[]} */
export const ROLE_PRESET_CATEGORIES = Object.freeze([
  Object.freeze({
    id: 'cores',
    name: 'Cores',
    description: 'Cargos sem permissões que só mudam a cor do nome de quem os tem.',
    families: Object.freeze([
      Object.freeze({
        id: 'vermelho',
        name: 'Vermelho',
        roles: Object.freeze([
          Object.freeze({ id: 'vermelho-carmesim', name: 'Carmesim', color: '#DC143C' }),
          Object.freeze({ id: 'vermelho-escarlate', name: 'Escarlate', color: '#FF2400' }),
          Object.freeze({ id: 'vermelho-vermelhao', name: 'Vermelhão', color: '#E34234' }),
          Object.freeze({ id: 'vermelho-tomate', name: 'Tomate', color: '#FF6347' }),
          Object.freeze({ id: 'vermelho-salmao', name: 'Salmão', color: '#FA8072' }),
          Object.freeze({ id: 'vermelho-granada', name: 'Granada', color: '#C0392B' }),
          Object.freeze({ id: 'vermelho-terracota', name: 'Terracota', color: '#E2725B' }),
        ]),
      }),
      Object.freeze({
        id: 'laranja',
        name: 'Laranja',
        roles: Object.freeze([
          Object.freeze({ id: 'laranja-laranja', name: 'Laranja', color: '#FF8C00' }),
          Object.freeze({ id: 'laranja-abobora', name: 'Abóbora', color: '#FF7518' }),
          Object.freeze({ id: 'laranja-cenoura', name: 'Cenoura', color: '#ED9121' }),
          Object.freeze({ id: 'laranja-coral', name: 'Coral', color: '#FF7F50' }),
          Object.freeze({ id: 'laranja-laranja-queimado', name: 'Laranja-queimado', color: '#CC5500' }),
        ]),
      }),
      Object.freeze({
        id: 'amarelo',
        name: 'Amarelo',
        roles: Object.freeze([
          Object.freeze({ id: 'amarelo-ouro', name: 'Ouro', color: '#FFD700' }),
          Object.freeze({ id: 'amarelo-ambar', name: 'Âmbar', color: '#FFBF00' }),
          Object.freeze({ id: 'amarelo-acafrao', name: 'Açafrão', color: '#F4C430' }),
          Object.freeze({ id: 'amarelo-mostarda', name: 'Mostarda', color: '#E1AD01' }),
          Object.freeze({ id: 'amarelo-canario', name: 'Canário', color: '#FFEF00' }),
          Object.freeze({ id: 'amarelo-banana', name: 'Banana', color: '#FFE135' }),
        ]),
      }),
      Object.freeze({
        id: 'verde',
        name: 'Verde',
        roles: Object.freeze([
          Object.freeze({ id: 'verde-esmeralda', name: 'Esmeralda', color: '#50C878' }),
          Object.freeze({ id: 'verde-jade', name: 'Jade', color: '#00A86B' }),
          Object.freeze({ id: 'verde-verde-limao', name: 'Verde-limão', color: '#32CD32' }),
          Object.freeze({ id: 'verde-verde-mar', name: 'Verde-mar', color: '#2E8B57' }),
          Object.freeze({ id: 'verde-verde-musgo', name: 'Verde-musgo', color: '#8A9A5B' }),
          Object.freeze({ id: 'verde-verde-primavera', name: 'Verde-primavera', color: '#00FF7F' }),
          Object.freeze({ id: 'verde-verde-floresta', name: 'Verde-floresta', color: '#228B22' }),
        ]),
      }),
      Object.freeze({
        id: 'azul',
        name: 'Azul',
        roles: Object.freeze([
          Object.freeze({ id: 'azul-turquesa', name: 'Turquesa', color: '#40E0D0' }),
          Object.freeze({ id: 'azul-ciano', name: 'Ciano', color: '#00B7EB' }),
          Object.freeze({ id: 'azul-azul-pavao', name: 'Azul-pavão', color: '#33A1C9' }),
          Object.freeze({ id: 'azul-azul-celeste', name: 'Azul-celeste', color: '#007FFF' }),
          Object.freeze({ id: 'azul-azul-aco', name: 'Azul-aço', color: '#4682B4' }),
          Object.freeze({ id: 'azul-azul-centaurea', name: 'Azul-centáurea', color: '#6495ED' }),
          Object.freeze({ id: 'azul-azul-royal', name: 'Azul-royal', color: '#4169E1' }),
        ]),
      }),
      Object.freeze({
        id: 'roxo',
        name: 'Roxo',
        roles: Object.freeze([
          Object.freeze({ id: 'roxo-violeta', name: 'Violeta', color: '#8F00FF' }),
          Object.freeze({ id: 'roxo-ametista', name: 'Ametista', color: '#9966CC' }),
          Object.freeze({ id: 'roxo-roxo-real', name: 'Roxo-real', color: '#7851A9' }),
          Object.freeze({ id: 'roxo-orquidea-escura', name: 'Orquídea-escura', color: '#9932CC' }),
          Object.freeze({ id: 'roxo-orquidea', name: 'Orquídea', color: '#BA55D3' }),
        ]),
      }),
      Object.freeze({
        id: 'rosa',
        name: 'Rosa',
        roles: Object.freeze([
          Object.freeze({ id: 'rosa-rosa-choque', name: 'Rosa-choque', color: '#FF1493' }),
          Object.freeze({ id: 'rosa-rosa-quente', name: 'Rosa-quente', color: '#FF69B4' }),
          Object.freeze({ id: 'rosa-magenta', name: 'Magenta', color: '#FF00FF' }),
          Object.freeze({ id: 'rosa-fucsia', name: 'Fúcsia', color: '#C154C1' }),
          Object.freeze({ id: 'rosa-framboesa', name: 'Framboesa', color: '#E30B5C' }),
          Object.freeze({ id: 'rosa-cereja', name: 'Cereja', color: '#DE3163' }),
        ]),
      }),
      Object.freeze({
        id: 'marrom',
        name: 'Marrom',
        roles: Object.freeze([
          Object.freeze({ id: 'marrom-bronze', name: 'Bronze', color: '#CD7F32' }),
          Object.freeze({ id: 'marrom-cobre', name: 'Cobre', color: '#B87333' }),
          Object.freeze({ id: 'marrom-ferrugem', name: 'Ferrugem', color: '#B7410E' }),
          Object.freeze({ id: 'marrom-madeira', name: 'Madeira', color: '#966F33' }),
          Object.freeze({ id: 'marrom-castanha', name: 'Castanha', color: '#954535' }),
          Object.freeze({ id: 'marrom-caramelo', name: 'Caramelo', color: '#C68E17' }),
          Object.freeze({ id: 'marrom-areia', name: 'Areia', color: '#C19A6B' }),
        ]),
      }),
      Object.freeze({
        id: 'neutros',
        name: 'Neutros',
        roles: Object.freeze([
          Object.freeze({ id: 'neutros-platina', name: 'Platina', color: '#E5E4E2' }),
          Object.freeze({ id: 'neutros-prata', name: 'Prata', color: '#C0C0C0' }),
          Object.freeze({ id: 'neutros-cinza', name: 'Cinza', color: '#808080' }),
          Object.freeze({ id: 'neutros-ardosia', name: 'Ardósia', color: '#708090' }),
          Object.freeze({ id: 'neutros-grafite', name: 'Grafite', color: '#5B5F66' }),
        ]),
      }),
      Object.freeze({
        id: 'pasteis',
        name: 'Pastéis',
        note: 'Tons claros: ficam difíceis de ler no tema claro do Discord.',
        roles: Object.freeze([
          Object.freeze({ id: 'pasteis-rosa-bebe', name: 'Rosa-bebê', color: '#F4C2C2' }),
          Object.freeze({ id: 'pasteis-pessego', name: 'Pêssego', color: '#FFDAB9' }),
          Object.freeze({ id: 'pasteis-amarelo-pastel', name: 'Amarelo-pastel', color: '#FDFD96' }),
          Object.freeze({ id: 'pasteis-menta', name: 'Menta', color: '#98FF98' }),
          Object.freeze({ id: 'pasteis-verde-pastel', name: 'Verde-pastel', color: '#77DD77' }),
          Object.freeze({ id: 'pasteis-azul-bebe', name: 'Azul-bebê', color: '#89CFF0' }),
          Object.freeze({ id: 'pasteis-lilas', name: 'Lilás', color: '#C8A2C8' }),
          Object.freeze({ id: 'pasteis-malva', name: 'Malva', color: '#E0B0FF' }),
        ]),
      }),
      Object.freeze({
        id: 'escuras',
        name: 'Escuras',
        note: 'Tons escuros: ficam difíceis de ler no tema escuro do Discord.',
        roles: Object.freeze([
          Object.freeze({ id: 'escuras-vinho', name: 'Vinho', color: '#722F37' }),
          Object.freeze({ id: 'escuras-bordo', name: 'Bordô', color: '#800020' }),
          Object.freeze({ id: 'escuras-carmim', name: 'Carmim', color: '#960018' }),
          Object.freeze({ id: 'escuras-berinjela', name: 'Berinjela', color: '#614051' }),
          Object.freeze({ id: 'escuras-crepusculo', name: 'Crepúsculo', color: '#5B4B8A' }),
          Object.freeze({ id: 'escuras-ameixa', name: 'Ameixa', color: '#8E4585' }),
          Object.freeze({ id: 'escuras-petroleo', name: 'Petróleo', color: '#006D77' }),
          Object.freeze({ id: 'escuras-verde-oliva', name: 'Verde-oliva', color: '#556B2F' }),
          Object.freeze({ id: 'escuras-cafe', name: 'Café', color: '#6F4E37' }),
        ]),
      }),
    ]),
  }),
]);

/** Limites que o catálogo precisa respeitar: o Discord e o projeto (grupos de cargos). */
export const ROLE_PRESET_LIMITS = Object.freeze({
  /** Nome de cargo do Discord. */
  roleName: 100,
  /** Nome de grupo de cargos do projeto. */
  groupName: 50,
  /** Cargos por grupo (máximo de opções de um seletor do Discord). */
  rolesPerGroup: 25,
  /** Cargos que um servidor do Discord aceita no total. */
  rolesPerGuild: 250,
});

/** @typedef {{id: string, name: string, color: string}} PresetRole `color` em `#RRGGBB`.
 * @typedef {{id: string, name: string, note?: string, roles: readonly PresetRole[]}} PresetFamily
 * @typedef {{id: string, name: string, description: string, families: readonly PresetFamily[]}} PresetCategory */

/** @param {string} categoryId @returns {PresetCategory | undefined} */
export function findPresetCategory(categoryId) {
  return ROLE_PRESET_CATEGORIES.find((category) => category.id === categoryId);
}

/** @param {string} categoryId @param {string} familyId @returns {PresetFamily | undefined} */
export function findPresetFamily(categoryId, familyId) {
  return findPresetCategory(categoryId)?.families.find((family) => family.id === familyId);
}

/** @param {string} categoryId @param {string} roleId @returns {{family: PresetFamily, role: PresetRole} | undefined} */
export function findPresetRole(categoryId, roleId) {
  for (const family of findPresetCategory(categoryId)?.families ?? []) {
    const role = family.roles.find((candidate) => candidate.id === roleId);
    if (role) return { family, role };
  }
  return undefined;
}

/** Cor no formato inteiro que a API do Discord espera (`#RRGGBB` → 0xRRGGBB).
 * @param {string} hex @returns {number} */
export function presetColorToInt(hex) {
  if (!/^#[0-9A-F]{6}$/u.test(hex)) throw new RangeError('Cor de cargo inválida.');
  return Number.parseInt(hex.slice(1), 16);
}
