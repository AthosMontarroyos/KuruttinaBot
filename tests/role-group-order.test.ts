import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { moveItem } from '../apps/site/src/lib/move.js';

describe('moveItem', () => {
  it('swaps an item with its neighbour above or below', () => {
    expect(moveItem(['n20', 'n10', 'n1'], 2, -1)).toEqual(['n20', 'n1', 'n10']);
    expect(moveItem(['n20', 'n10', 'n1'], 0, 1)).toEqual(['n10', 'n20', 'n1']);
  });

  it('leaves the list as it is at the ends and does not change the original', () => {
    const roles = ['n20', 'n10'];
    expect(moveItem(roles, 0, -1)).toEqual(['n20', 'n10']);
    expect(moveItem(roles, 1, 1)).toEqual(['n20', 'n10']);
    expect(moveItem(roles, 5, -1)).toEqual(['n20', 'n10']);
    expect(moveItem(roles, 1, -1)).not.toBe(roles);
    expect(roles).toEqual(['n20', 'n10']);
  });
});

describe('role group form (R6)', () => {
  it('picks roles with RoleMultiPicker and orders them in a numbered list', async () => {
    const source = await readFile(new URL('../apps/site/src/app/dashboard/[serverId]/role-groups/view.tsx', import.meta.url), 'utf8');
    expect(source).toContain('<RoleMultiPicker');
    expect(source).not.toContain('RoleSelect');
    expect(source).toContain('A ordem da lista é a ordem dos cargos no grupo, de cima para baixo.');
    expect(source).toContain('moveItem(draft.roleIds, index, direction)');
  });
});
