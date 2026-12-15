import { describe, expect, it } from 'vitest';
import { ROLE_PRESET_CATEGORIES } from '@kuruttina/role-presets';
import { listNames, matchPresets, plural, representativeColor, reservedSlots, selectableIds, summarize, toggleFamilySelection } from '../apps/site/src/app/dashboard/[serverId]/role-presets/selection.js';

const colors = ROLE_PRESET_CATEGORIES[0]!;
const azul = colors.families.find((family) => family.id === 'azul')!;
const ciano = azul.roles.find((role) => role.id === 'azul-ciano')!;

describe('role preset selection', () => {
  it('marks a color that exists once as reused and one that exists twice or more as repeated, by name and color', () => {
    const vinho = colors.families.find((family) => family.id === 'vermelho')!.roles.find((role) => role.id === 'vermelho-vinho')!;
    const { existing, repeated } = matchPresets(colors, [
      { name: ciano.name, color: ciano.color.toLowerCase() },
      { name: vinho.name, color: vinho.color },
      { name: vinho.name, color: vinho.color.toLowerCase() },
      // Mesma cor com outro nome não conta.
      { name: 'Turquesa clara', color: ciano.color },
    ]);
    expect([...existing]).toEqual(['azul-ciano']);
    expect([...repeated]).toEqual(['vermelho-vinho']);
  });

  it('lets every color be chosen except the repeated ones, and toggles the whole family', () => {
    const repeated = new Set(['azul-ciano']);
    const ids = selectableIds(azul, repeated);
    expect(ids).toHaveLength(azul.roles.length - 1);
    expect(ids).not.toContain('azul-ciano');
    expect(selectableIds(azul, new Set())).toHaveLength(azul.roles.length);

    const all = toggleFamilySelection(azul, repeated, new Set(['vermelho-vinho']));
    expect(all.has('vermelho-vinho')).toBe(true);
    expect(ids.every((id) => all.has(id))).toBe(true);
    expect(all.has('azul-ciano')).toBe(false);
    // Com a família toda marcada, o mesmo comando limpa só ela.
    const cleared = toggleFamilySelection(azul, repeated, all);
    expect([...cleared]).toEqual(['vermelho-vinho']);
    // Marcada em parte, completa o que falta.
    const partial = toggleFamilySelection(azul, repeated, new Set(['azul-azul']));
    expect(ids.every((id) => partial.has(id))).toBe(true);
  });

  it('does nothing for a family whose colors are all repeated', () => {
    const everything = new Set(azul.roles.map((role) => role.id));
    expect([...toggleFamilySelection(azul, everything, new Set())]).toEqual([]);
  });

  it('summarizes the choice per family, in catalog order, against the 250-role limit', () => {
    const selected = new Set(['azul-ciano', 'vermelho-vinho', 'vermelho-tomate']);
    expect(summarize(colors, selected, new Set(), 87)).toEqual({
      count: 3,
      reused: 0,
      total: 3,
      groups: [{ id: 'vermelho', name: 'Vermelho', count: 2 }, { id: 'azul', name: 'Azul', count: 1 }],
      after: 90,
      free: 163,
      overLimit: false,
    });
    expect(summarize(colors, selected, new Set(), 248)).toMatchObject({ free: 2, overLimit: true });
    expect(summarize(colors, selected, new Set(), 247)).toMatchObject({ free: 3, overLimit: false });
    expect(summarize(colors, new Set(), new Set(), 300)).toMatchObject({ count: 0, total: 0, free: 0, overLimit: false, groups: [] });
  });

  it('counts a color that already exists in its group but not against the free slots', () => {
    const selected = new Set(['azul-ciano', 'vermelho-vinho', 'vermelho-tomate']);
    expect(summarize(colors, selected, new Set(['azul-ciano']), 248)).toMatchObject({
      count: 2, reused: 1, total: 3, free: 2, overLimit: false, after: 250,
      groups: [{ id: 'vermelho', name: 'Vermelho', count: 2 }, { id: 'azul', name: 'Azul', count: 1 }],
    });
    // Pedidos ainda abertos já reservaram vagas.
    expect(summarize(colors, selected, new Set(['azul-ciano']), 240, 9)).toMatchObject({ free: 1, overLimit: true, after: 251 });
  });

  it('reserves the slots of open imports, except colors already created or reused', () => {
    const imports = [
      { status: 'processing', items: [
        { name: 'Rosa', color: 0xff69b4, status: 'pending' },
        { name: 'Vinho', color: 0x722f37, status: 'pending' },
        { name: 'Ouro', color: 0xffd700, status: 'created' },
      ] },
      { status: 'pending', items: [{ name: 'Lilás', color: 0xc8a2c8, status: 'pending' }] },
      { status: 'done', items: [{ name: 'Azul', color: 0x0066ff, status: 'pending' }] },
    ];
    expect(reservedSlots(imports, [{ name: 'Vinho', color: '#722F37' }])).toBe(2);
    expect(reservedSlots([], [])).toBe(0);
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
