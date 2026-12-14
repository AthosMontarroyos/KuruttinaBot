/**
 * Biblioteca de cargos pré-prontos (modelos). Só dados: este módulo não conhece Discord, banco nem rede.
 * O admin escolhe famílias ou cores avulsas; só o que for escolhido vira cargo no servidor.
 * Cada família vira um grupo de cargos (até 25 cores). Os testes conferem matiz, legibilidade e unicidade.
 */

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
          Object.freeze({ id: 'vermelho-cereja', name: 'Cereja', color: '#C62F40' }),
          Object.freeze({ id: 'vermelho-carmim', name: 'Carmim', color: '#DE123E' }),
          Object.freeze({ id: 'vermelho-escarlate', name: 'Escarlate', color: '#F92B06' }),
          Object.freeze({ id: 'vermelho-vermelho', name: 'Vermelho', color: '#E03E3E' }),
          Object.freeze({ id: 'vermelho-tomate', name: 'Tomate', color: '#CA3D21' }),
          Object.freeze({ id: 'vermelho-coral', name: 'Coral', color: '#F5645C' }),
          Object.freeze({ id: 'vermelho-bordo', name: 'Bordô', color: '#B14359' }),
          Object.freeze({ id: 'vermelho-salmao', name: 'Salmão', color: '#EF8B80' }),
        ]),
      }),
      Object.freeze({
        id: 'laranja',
        name: 'Laranja',
        roles: Object.freeze([
          Object.freeze({ id: 'laranja-tangerina', name: 'Tangerina', color: '#F96C1A' }),
          Object.freeze({ id: 'laranja-abobora', name: 'Abóbora', color: '#D55F0B' }),
          Object.freeze({ id: 'laranja-laranja', name: 'Laranja', color: '#FF8800' }),
          Object.freeze({ id: 'laranja-cenoura', name: 'Cenoura', color: '#EA6F3E' }),
          Object.freeze({ id: 'laranja-damasco', name: 'Damasco', color: '#EFAD6C' }),
          Object.freeze({ id: 'laranja-pessego', name: 'Pêssego', color: '#FABD9E' }),
          Object.freeze({ id: 'laranja-ambar', name: 'Âmbar', color: '#E59306' }),
          Object.freeze({ id: 'laranja-cobre', name: 'Cobre', color: '#CA8872' }),
        ]),
      }),
      Object.freeze({
        id: 'amarelo',
        name: 'Amarelo',
        roles: Object.freeze([
          Object.freeze({ id: 'amarelo-amarelo', name: 'Amarelo', color: '#FFD400' }),
          Object.freeze({ id: 'amarelo-limao', name: 'Limão', color: '#F4E625' }),
          Object.freeze({ id: 'amarelo-ouro', name: 'Ouro', color: '#E9B10C' }),
          Object.freeze({ id: 'amarelo-mel', name: 'Mel', color: '#EEB22F' }),
          Object.freeze({ id: 'amarelo-mostarda', name: 'Mostarda', color: '#BF9A22' }),
          Object.freeze({ id: 'amarelo-canario', name: 'Canário', color: '#FFEA47' }),
          Object.freeze({ id: 'amarelo-baunilha', name: 'Baunilha', color: '#F7E6A1' }),
          Object.freeze({ id: 'amarelo-girassol', name: 'Girassol', color: '#FFC31F' }),
        ]),
      }),
      Object.freeze({
        id: 'verde',
        name: 'Verde',
        roles: Object.freeze([
          Object.freeze({ id: 'verde-oliva', name: 'Oliva', color: '#849130' }),
          Object.freeze({ id: 'verde-lima', name: 'Lima', color: '#8ED926' }),
          Object.freeze({ id: 'verde-folha', name: 'Folha', color: '#4DAC39' }),
          Object.freeze({ id: 'verde-floresta', name: 'Floresta', color: '#348950' }),
          Object.freeze({ id: 'verde-esmeralda', name: 'Esmeralda', color: '#25B16B' }),
          Object.freeze({ id: 'verde-jade', name: 'Jade', color: '#46A47F' }),
          Object.freeze({ id: 'verde-menta', name: 'Menta', color: '#81DAAD' }),
          Object.freeze({ id: 'verde-salvia', name: 'Sálvia', color: '#7CAB84' }),
        ]),
      }),
      Object.freeze({
        id: 'turquesa',
        name: 'Turquesa',
        roles: Object.freeze([
          Object.freeze({ id: 'turquesa-turquesa', name: 'Turquesa', color: '#1DCDB6' }),
          Object.freeze({ id: 'turquesa-agua-marinha', name: 'Água-marinha', color: '#86EAD1' }),
          Object.freeze({ id: 'turquesa-ciano', name: 'Ciano', color: '#0BC5DA' }),
          Object.freeze({ id: 'turquesa-petroleo', name: 'Petróleo', color: '#1C879C' }),
          Object.freeze({ id: 'turquesa-lagoa', name: 'Lagoa', color: '#4EB8BC' }),
          Object.freeze({ id: 'turquesa-piscina', name: 'Piscina', color: '#55D3E7' }),
          Object.freeze({ id: 'turquesa-verde-agua', name: 'Verde-água', color: '#5DAC9F' }),
          Object.freeze({ id: 'turquesa-caribe', name: 'Caribe', color: '#00B8AB' }),
        ]),
      }),
      Object.freeze({
        id: 'azul',
        name: 'Azul',
        roles: Object.freeze([
          Object.freeze({ id: 'azul-azul', name: 'Azul', color: '#1D85ED' }),
          Object.freeze({ id: 'azul-ceu', name: 'Céu', color: '#4CBAF0' }),
          Object.freeze({ id: 'azul-oceano', name: 'Oceano', color: '#237BC7' }),
          Object.freeze({ id: 'azul-cobalto', name: 'Cobalto', color: '#4271F0' }),
          Object.freeze({ id: 'azul-safira', name: 'Safira', color: '#7D88E8' }),
          Object.freeze({ id: 'azul-marinho', name: 'Marinho', color: '#3E5FCC' }),
          Object.freeze({ id: 'azul-celeste', name: 'Celeste', color: '#8EC8EB' }),
          Object.freeze({ id: 'azul-pervinca', name: 'Pervinca', color: '#A29DF1' }),
        ]),
      }),
      Object.freeze({
        id: 'roxo',
        name: 'Roxo',
        roles: Object.freeze([
          Object.freeze({ id: 'roxo-roxo', name: 'Roxo', color: '#9059CF' }),
          Object.freeze({ id: 'roxo-violeta', name: 'Violeta', color: '#9D70EB' }),
          Object.freeze({ id: 'roxo-ametista', name: 'Ametista', color: '#A277C5' }),
          Object.freeze({ id: 'roxo-lavanda', name: 'Lavanda', color: '#C3BAF3' }),
          Object.freeze({ id: 'roxo-uva', name: 'Uva', color: '#A038B2' }),
          Object.freeze({ id: 'roxo-indigo', name: 'Índigo', color: '#7853EA' }),
          Object.freeze({ id: 'roxo-orquidea', name: 'Orquídea', color: '#B87DD4' }),
          Object.freeze({ id: 'roxo-lilas', name: 'Lilás', color: '#CD97D8' }),
        ]),
      }),
      Object.freeze({
        id: 'rosa',
        name: 'Rosa',
        roles: Object.freeze([
          Object.freeze({ id: 'rosa-rosa', name: 'Rosa', color: '#E25A9E' }),
          Object.freeze({ id: 'rosa-rosa-choque', name: 'Rosa-choque', color: '#FF33B4' }),
          Object.freeze({ id: 'rosa-magenta', name: 'Magenta', color: '#E619E5' }),
          Object.freeze({ id: 'rosa-framboesa', name: 'Framboesa', color: '#C72368' }),
          Object.freeze({ id: 'rosa-chiclete', name: 'Chiclete', color: '#F5A3D7' }),
          Object.freeze({ id: 'rosa-fucsia', name: 'Fúcsia', color: '#EC13B6' }),
          Object.freeze({ id: 'rosa-flamingo', name: 'Flamingo', color: '#F47B9F' }),
          Object.freeze({ id: 'rosa-rosa-antigo', name: 'Rosa-antigo', color: '#C0728C' }),
        ]),
      }),
      Object.freeze({
        id: 'marrom',
        name: 'Marrom',
        roles: Object.freeze([
          Object.freeze({ id: 'marrom-cafe', name: 'Café', color: '#8D5E3F' }),
          Object.freeze({ id: 'marrom-castanha', name: 'Castanha', color: '#B0523B' }),
          Object.freeze({ id: 'marrom-caramelo', name: 'Caramelo', color: '#C98436' }),
          Object.freeze({ id: 'marrom-avela', name: 'Avelã', color: '#95825F' }),
          Object.freeze({ id: 'marrom-canela', name: 'Canela', color: '#AB7036' }),
          Object.freeze({ id: 'marrom-terra', name: 'Terra', color: '#AB6854' }),
          Object.freeze({ id: 'marrom-bronze', name: 'Bronze', color: '#966F2C' }),
          Object.freeze({ id: 'marrom-areia', name: 'Areia', color: '#D0B78B' }),
        ]),
      }),
      Object.freeze({
        id: 'neutros',
        name: 'Neutros',
        roles: Object.freeze([
          Object.freeze({ id: 'neutros-cinza', name: 'Cinza', color: '#858585' }),
          Object.freeze({ id: 'neutros-chumbo', name: 'Chumbo', color: '#5C6B7A' }),
          Object.freeze({ id: 'neutros-prata', name: 'Prata', color: '#C7C7C7' }),
          Object.freeze({ id: 'neutros-pedra', name: 'Pedra', color: '#9C9386' }),
          Object.freeze({ id: 'neutros-nevoa', name: 'Névoa', color: '#9CA6B4' }),
          Object.freeze({ id: 'neutros-nuvem', name: 'Nuvem', color: '#E8E8E8' }),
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
