/**
 * Biblioteca de cargos pré-prontos (modelos). Só dados: este módulo não conhece Discord, banco nem rede.
 * O admin escolhe famílias ou cores avulsas; só o que for escolhido vira cargo no servidor.
 * Cada família vira um grupo de cargos (até 25 cores) e traz a cor, as versões Pastel, Claro e Escuro e
 * alguns nomes comuns (Vinho, Salmão, Turquesa...). Os testes conferem matiz, unicidade e limites.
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
          Object.freeze({ id: 'vermelho-vermelho-pastel', name: 'Vermelho Pastel', color: '#FF9E9E' }),
          Object.freeze({ id: 'vermelho-vermelho-claro', name: 'Vermelho Claro', color: '#FF5C5C' }),
          Object.freeze({ id: 'vermelho-vermelho', name: 'Vermelho', color: '#E60000' }),
          Object.freeze({ id: 'vermelho-vermelho-escuro', name: 'Vermelho Escuro', color: '#8B0000' }),
          Object.freeze({ id: 'vermelho-tomate', name: 'Tomate', color: '#FF6347' }),
          Object.freeze({ id: 'vermelho-salmao', name: 'Salmão', color: '#FA8072' }),
          Object.freeze({ id: 'vermelho-vinho', name: 'Vinho', color: '#722F37' }),
          Object.freeze({ id: 'vermelho-bordo', name: 'Bordô', color: '#800020' }),
        ]),
      }),
      Object.freeze({
        id: 'laranja',
        name: 'Laranja',
        roles: Object.freeze([
          Object.freeze({ id: 'laranja-laranja-pastel', name: 'Laranja Pastel', color: '#FFB347' }),
          Object.freeze({ id: 'laranja-laranja-claro', name: 'Laranja Claro', color: '#FFA500' }),
          Object.freeze({ id: 'laranja-laranja', name: 'Laranja', color: '#FF7F00' }),
          Object.freeze({ id: 'laranja-laranja-escuro', name: 'Laranja Escuro', color: '#CC5500' }),
          Object.freeze({ id: 'laranja-abobora', name: 'Abóbora', color: '#FF7518' }),
          Object.freeze({ id: 'laranja-cenoura', name: 'Cenoura', color: '#ED9121' }),
          Object.freeze({ id: 'laranja-coral', name: 'Coral', color: '#FF7F50' }),
          Object.freeze({ id: 'laranja-pessego', name: 'Pêssego', color: '#FFDAB9' }),
        ]),
      }),
      Object.freeze({
        id: 'amarelo',
        name: 'Amarelo',
        roles: Object.freeze([
          Object.freeze({ id: 'amarelo-amarelo-pastel', name: 'Amarelo Pastel', color: '#FDFD96' }),
          Object.freeze({ id: 'amarelo-amarelo-claro', name: 'Amarelo Claro', color: '#FFF176' }),
          Object.freeze({ id: 'amarelo-amarelo', name: 'Amarelo', color: '#FFF200' }),
          Object.freeze({ id: 'amarelo-amarelo-escuro', name: 'Amarelo Escuro', color: '#B8860B' }),
          Object.freeze({ id: 'amarelo-ouro', name: 'Ouro', color: '#FFD700' }),
          Object.freeze({ id: 'amarelo-mostarda', name: 'Mostarda', color: '#E1AD01' }),
          Object.freeze({ id: 'amarelo-ambar', name: 'Âmbar', color: '#FFBF00' }),
        ]),
      }),
      Object.freeze({
        id: 'verde',
        name: 'Verde',
        roles: Object.freeze([
          Object.freeze({ id: 'verde-verde-pastel', name: 'Verde Pastel', color: '#77DD77' }),
          Object.freeze({ id: 'verde-verde-claro', name: 'Verde Claro', color: '#90EE90' }),
          Object.freeze({ id: 'verde-verde', name: 'Verde', color: '#22B14C' }),
          Object.freeze({ id: 'verde-verde-escuro', name: 'Verde Escuro', color: '#006400' }),
          Object.freeze({ id: 'verde-verde-limao', name: 'Verde Limão', color: '#32CD32' }),
          Object.freeze({ id: 'verde-esmeralda', name: 'Esmeralda', color: '#50C878' }),
          Object.freeze({ id: 'verde-menta', name: 'Menta', color: '#3EB489' }),
          Object.freeze({ id: 'verde-verde-musgo', name: 'Verde Musgo', color: '#8A9A5B' }),
        ]),
      }),
      Object.freeze({
        id: 'azul',
        name: 'Azul',
        roles: Object.freeze([
          Object.freeze({ id: 'azul-azul-bebe', name: 'Azul Bebê', color: '#89CFF0' }),
          Object.freeze({ id: 'azul-azul-claro', name: 'Azul Claro', color: '#66B2FF' }),
          Object.freeze({ id: 'azul-azul', name: 'Azul', color: '#0066FF' }),
          Object.freeze({ id: 'azul-azul-escuro', name: 'Azul Escuro', color: '#0033CC' }),
          Object.freeze({ id: 'azul-azul-marinho', name: 'Azul Marinho', color: '#000080' }),
          Object.freeze({ id: 'azul-azul-royal', name: 'Azul Royal', color: '#4169E1' }),
          Object.freeze({ id: 'azul-ciano', name: 'Ciano', color: '#00FFFF' }),
          Object.freeze({ id: 'azul-turquesa', name: 'Turquesa', color: '#40E0D0' }),
        ]),
      }),
      Object.freeze({
        id: 'roxo',
        name: 'Roxo',
        roles: Object.freeze([
          Object.freeze({ id: 'roxo-roxo-pastel', name: 'Roxo Pastel', color: '#C3B1E1' }),
          Object.freeze({ id: 'roxo-lavanda', name: 'Lavanda', color: '#B57EDC' }),
          Object.freeze({ id: 'roxo-roxo-claro', name: 'Roxo Claro', color: '#9370DB' }),
          Object.freeze({ id: 'roxo-roxo', name: 'Roxo', color: '#8A2BE2' }),
          Object.freeze({ id: 'roxo-violeta', name: 'Violeta', color: '#8F00FF' }),
          Object.freeze({ id: 'roxo-roxo-escuro', name: 'Roxo Escuro', color: '#5B2A86' }),
          Object.freeze({ id: 'roxo-crepusculo', name: 'Crepúsculo', color: '#5B4B8A' }),
        ]),
      }),
      Object.freeze({
        id: 'rosa',
        name: 'Rosa',
        roles: Object.freeze([
          Object.freeze({ id: 'rosa-rosa-pastel', name: 'Rosa Pastel', color: '#FFD1DC' }),
          Object.freeze({ id: 'rosa-rosa-claro', name: 'Rosa Claro', color: '#FFB6C1' }),
          Object.freeze({ id: 'rosa-rosa', name: 'Rosa', color: '#FF69B4' }),
          Object.freeze({ id: 'rosa-rosa-choque', name: 'Rosa Choque', color: '#FF1493' }),
          Object.freeze({ id: 'rosa-rosa-escuro', name: 'Rosa Escuro', color: '#C71585' }),
          Object.freeze({ id: 'rosa-magenta', name: 'Magenta', color: '#FF00FF' }),
          Object.freeze({ id: 'rosa-framboesa', name: 'Framboesa', color: '#E30B5C' }),
          Object.freeze({ id: 'rosa-cereja', name: 'Cereja', color: '#DE3163' }),
        ]),
      }),
      Object.freeze({
        id: 'marrom',
        name: 'Marrom',
        roles: Object.freeze([
          Object.freeze({ id: 'marrom-bege', name: 'Bege', color: '#E3CBA8' }),
          Object.freeze({ id: 'marrom-marrom-claro', name: 'Marrom Claro', color: '#D2B48C' }),
          Object.freeze({ id: 'marrom-caramelo', name: 'Caramelo', color: '#C68E17' }),
          Object.freeze({ id: 'marrom-bronze', name: 'Bronze', color: '#CD7F32' }),
          Object.freeze({ id: 'marrom-cobre', name: 'Cobre', color: '#B87333' }),
          Object.freeze({ id: 'marrom-marrom', name: 'Marrom', color: '#964B00' }),
          Object.freeze({ id: 'marrom-chocolate', name: 'Chocolate', color: '#7B3F00' }),
          Object.freeze({ id: 'marrom-cafe', name: 'Café', color: '#6F4E37' }),
        ]),
      }),
      Object.freeze({
        id: 'neutros',
        name: 'Neutros',
        roles: Object.freeze([
          Object.freeze({ id: 'neutros-branco', name: 'Branco', color: '#FFFFFF' }),
          Object.freeze({ id: 'neutros-cinza-claro', name: 'Cinza Claro', color: '#D3D3D3' }),
          Object.freeze({ id: 'neutros-prata', name: 'Prata', color: '#C0C0C0' }),
          Object.freeze({ id: 'neutros-cinza', name: 'Cinza', color: '#808080' }),
          Object.freeze({ id: 'neutros-ardosia', name: 'Ardósia', color: '#708090' }),
          Object.freeze({ id: 'neutros-grafite', name: 'Grafite', color: '#5B5F66' }),
          Object.freeze({ id: 'neutros-cinza-escuro', name: 'Cinza Escuro', color: '#4D4D4D' }),
          // Preto de verdade (#000000) é a cor 0 do Discord, que significa "sem cor" e some o destaque do cargo; por isso o mais perto possível.
          Object.freeze({ id: 'neutros-preto', name: 'Preto', color: '#010101' }),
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
 * @typedef {{id: string, name: string, roles: readonly PresetRole[]}} PresetFamily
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
