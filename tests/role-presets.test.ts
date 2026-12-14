import { describe, expect, it } from 'vitest';
import {
  ROLE_PRESET_CATEGORIES,
  ROLE_PRESET_LIMITS,
  findPresetCategory,
  findPresetFamily,
  findPresetRole,
  presetColorToInt,
} from '@kuruttina/role-presets';

type Family = (typeof ROLE_PRESET_CATEGORIES)[number]['families'][number];

const colors = ROLE_PRESET_CATEGORIES.find((category) => category.id === 'cores');
if (!colors) throw new Error('Categoria Cores ausente.');
const allRoles = ROLE_PRESET_CATEGORIES.flatMap((category) => category.families.flatMap((family) => family.roles.map((role) => ({ family, role }))));

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16)) as [number, number, number];
}

/** Matiz (0–360), saturação e luminosidade (0–100) em HSL. */
function hsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = rgb(hex).map((value) => value / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l: l * 100 };
  const s = delta / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

function distance(a: string, b: string): number {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

/** Regra de cada família: o nome precisa descrever o que o admin vai ver (matiz, tom claro ou escuro). */
const familyRules: Record<string, (color: { h: number; s: number; l: number }) => boolean> = {
  vermelho: ({ h, s }) => (h >= 345 || h <= 12) && s >= 40,
  laranja: ({ h, s }) => h >= 13 && h <= 40 && s >= 40,
  amarelo: ({ h, s }) => h >= 40 && h <= 58 && s >= 60,
  verde: ({ h, s }) => h >= 60 && h <= 160 && s >= 20,
  azul: ({ h, s }) => h >= 161 && h <= 245 && s >= 40,
  roxo: ({ h, s }) => h >= 246 && h <= 295 && s >= 35,
  rosa: ({ h, s }) => h >= 296 && h <= 344 && s >= 35,
  marrom: ({ h, s, l }) => h >= 10 && h <= 42 && s >= 20 && s <= 90 && l <= 62,
  neutros: ({ s }) => s <= 16,
  pasteis: ({ l }) => l >= 64,
  escuras: ({ l }) => l <= 42,
};

/** Contraste mínimo com o fundo escuro (#313338) e o claro (#FFFFFF) do chat. Pastéis e escuras perdem
 * legibilidade em um dos temas de propósito; por isso a família traz `note` e a tela avisa. */
const contrastFloor: Record<string, { dark: number; light: number }> = {
  pasteis: { dark: 2, light: 1.05 },
  escuras: { dark: 1.15, light: 4.5 },
};
const defaultFloor = { dark: 1.8, light: 1.15 };

describe('biblioteca de cargos pré-prontos', () => {
  it('tem a categoria Cores com uma família por matiz, mais pastéis e escuras', () => {
    expect(colors.name).toBe('Cores');
    expect(colors.families.map((family) => family.id)).toEqual(Object.keys(familyRules));
    expect(findPresetCategory('cores')).toBe(colors);
    expect(findPresetCategory('inexistente')).toBeUndefined();
  });

  it('cabe nos limites: cada família é um grupo e a biblioteca não exagera', () => {
    for (const family of colors.families) {
      // Quem perde legibilidade em um tema avisa na própria família.
      expect(Boolean(family.note), family.name).toBe(family.id in contrastFloor);
      expect(family.roles.length, family.name).toBeGreaterThanOrEqual(5);
      expect(family.roles.length, family.name).toBeLessThanOrEqual(ROLE_PRESET_LIMITS.rolesPerGroup);
      expect(family.name.length).toBeLessThanOrEqual(ROLE_PRESET_LIMITS.groupName);
    }
    // O Discord aceita 250 cargos por servidor; a biblioteca inteira ocupa bem menos de metade.
    expect(allRoles.length).toBeLessThanOrEqual(ROLE_PRESET_LIMITS.rolesPerGuild / 2);
    expect(colors.families.length).toBeLessThanOrEqual(25);
  });

  it('usa nomes e ids válidos e sem repetição', () => {
    const ids = allRoles.map(({ role }) => role.id);
    const names = allRoles.map(({ role }) => role.name.toLocaleLowerCase('pt-BR'));
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
    for (const { family, role } of allRoles) {
      expect(role.id.startsWith(`${family.id}-`), role.id).toBe(true);
      expect(role.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)+$/u);
      expect(role.name, role.id).toBe(role.name.trim());
      expect(role.name.length).toBeGreaterThan(0);
      expect(role.name.length).toBeLessThanOrEqual(ROLE_PRESET_LIMITS.roleName);
      // O Discord recusa nomes que viram menção.
      expect(role.name.startsWith('@')).toBe(false);
    }
  });

  it('usa cores #RRGGBB únicas, nunca o preto que o Discord trata como “sem cor”', () => {
    const hexes = allRoles.map(({ role }) => role.color);
    for (const hex of hexes) expect(hex).toMatch(/^#[0-9A-F]{6}$/u);
    expect(hexes).not.toContain('#000000');
    expect(new Set(hexes).size).toBe(hexes.length);
  });

  it.each(colors.families.map((family) => [family.name, family] as [string, Family]))('família %s: todas as cores combinam com o nome', (_name, family) => {
    const rule = familyRules[family.id];
    expect(rule).toBeDefined();
    for (const role of family.roles) expect(rule?.(hsl(role.color)), `${role.name} ${role.color} ${JSON.stringify(hsl(role.color))}`).toBe(true);
  });

  it('mantém as cores legíveis no chat escuro e distintas entre si', () => {
    for (const { family, role } of allRoles) {
      // Fundos de mensagem do Discord: escuro (#313338) e claro (#FFFFFF).
      const floor = contrastFloor[family.id] ?? defaultFloor;
      expect(contrast(role.color, '#313338'), `${role.name} no escuro`).toBeGreaterThanOrEqual(floor.dark);
      expect(contrast(role.color, '#FFFFFF'), `${role.name} no claro`).toBeGreaterThanOrEqual(floor.light);
    }
    for (const family of colors.families) {
      for (const [index, first] of family.roles.entries()) {
        for (const second of family.roles.slice(index + 1)) {
          expect(distance(first.color, second.color), `${first.name} e ${second.name}`).toBeGreaterThanOrEqual(22);
        }
      }
    }
  });

  it('localiza famílias e cores e converte a cor para o formato do Discord', () => {
    expect(findPresetFamily('cores', 'azul')?.name).toBe('Azul');
    expect(findPresetFamily('cores', 'escuras')?.note).toContain('tema escuro');
    expect(findPresetFamily('cores', 'nenhuma')).toBeUndefined();
    const found = findPresetRole('cores', 'pasteis-menta');
    expect(found?.family.id).toBe('pasteis');
    expect(found?.role.name).toBe('Menta');
    expect(findPresetRole('cores', 'pasteis-nada')).toBeUndefined();
    expect(presetColorToInt('#FF8800')).toBe(0xff8800);
    expect(() => presetColorToInt('#ff8800')).toThrow(RangeError);
    expect(() => presetColorToInt('vermelho')).toThrow(RangeError);
  });
});
