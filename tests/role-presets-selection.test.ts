import { describe, expect, it } from 'vitest';
import { ROLE_PRESET_CATEGORIES } from '@kuruttina/role-presets';
import { existingPresetIds, listNames, plural, representativeColor, selectableIds, summarize, toggleFamilySelection } from '../apps/site/src/app/dashboard/[serverId]/role-presets/selection.js';

const colors = ROLE_PRESET_CATEGORIES[0]!;
const azul = colors.families.find((family) => family.id === 'azul')!;
const ciano = azul.roles.find((role) => role.id === 'azul-ciano')!;

describe('role preset selection', () => {
  it('finds the presets that already exist by name and color, ignoring case and managed roles', () => {
    const found = existingPresetIds(colors, [
      { name: ciano.name, color: ciano.color.toLowerCase(), managed: false },
      { name: 'Vinho', color: '#000000', managed: false },
      { name: 'Tomate', color: '#ff6347', managed: true },
      { name: 'Moderador', color: null, managed: false },
    ]);
    expect([...found]).toEqual(['azul-ciano']);
  });

  it('lists what can still be chosen in a family and toggles the whole family', () => {
    const existing = new Set(['azul-ciano']);
    const ids = selectableIds(azul, existing);
    expect(ids).toHaveLength(azul.roles.length - 1);
    expect(ids).not.toContain('azul-ciano');

    const all = toggleFamilySelection(azul, existing, new Set(['vermelho-vinho']));
    expect(all.has('vermelho-vinho')).toBe(true);
    expect(ids.every((id) => all.has(id))).toBe(true);
    // Com a família toda marcada, o mesmo comando limpa só ela.
    const cleared = toggleFamilySelection(azul, existing, all);
    expect([...cleared]).toEqual(['vermelho-vinho']);
    // Marcada em parte, completa o que falta.
    const partial = toggleFamilySelection(azul, existing, new Set(['azul-azul']));
    expect(ids.every((id) => partial.has(id))).toBe(true);
  });

  it('does nothing for a family whose colors all exist already', () => {
    const everything = new Set(azul.roles.map((role) => role.id));
    expect([...toggleFamilySelection(azul, everything, new Set())]).toEqual([]);
  });

  it('summarizes the choice per family, in catalog order, against the 250-role limit', () => {
    const selected = new Set(['azul-ciano', 'vermelho-vinho', 'vermelho-tomate']);
    expect(summarize(colors, selected, 87)).toEqual({
      count: 3,
      groups: [{ id: 'vermelho', name: 'Vermelho', count: 2 }, { id: 'azul', name: 'Azul', count: 1 }],
      after: 90,
      free: 163,
      overLimit: false,
    });
    expect(summarize(colors, selected, 248)).toMatchObject({ free: 2, overLimit: true });
    expect(summarize(colors, selected, 247)).toMatchObject({ free: 3, overLimit: false });
    expect(summarize(colors, new Set(), 300)).toMatchObject({ count: 0, free: 0, overLimit: false, groups: [] });
  });

  it('picks the color that stands for each family', () => {
    const color = (id: string) => representativeColor(colors.families.find((family) => family.id === id)!);
    expect(color('vermelho')).toBe(colors.families.find((family) => family.id === 'vermelho')!.roles.find((role) => role.name === 'Vermelho')!.color);
    expect(color('neutros')).toBe(colors.families.find((family) => family.id === 'neutros')!.roles.find((role) => role.name === 'Cinza')!.color);
    for (const family of colors.families) expect(family.roles.map((role) => role.color)).toContain(representativeColor(family));
  });

  it('writes lists and counts in portuguese', () => {
    expect(listNames([])).toBe('');
    expect(listNames(['Vermelho'])).toBe('Vermelho');
    expect(listNames(['Vermelho', 'Azul'])).toBe('Vermelho e Azul');
    expect(listNames(['Vermelho', 'Azul', 'Rosa'])).toBe('Vermelho, Azul e Rosa');
    expect(plural(1, 'grupo', 'grupos')).toBe('1 grupo');
    expect(plural(3, 'grupo', 'grupos')).toBe('3 grupos');
  });
});
