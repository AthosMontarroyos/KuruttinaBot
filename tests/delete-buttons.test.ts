import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

const read = (path: string): Promise<string> => readFile(new URL(`../apps/site/src/${path}`, import.meta.url), 'utf8');

const views = [
  'app/dashboard/[serverId]/custom-actions/view.tsx',
  'app/dashboard/[serverId]/embeds/templates/view.tsx',
];

describe('delete buttons (R8)', () => {
  it('use the 44px trash button and confirm in ConfirmDialog', async () => {
    for (const path of views) {
      const source = await read(path);
      expect(source, path).toContain('dangerIconButton');
      expect(source, path).toContain('<TrashIcon />');
      expect(source, path).not.toMatch(/>Apagar<\/button>/);
      expect(source, path).not.toContain('${iconButton} ${dangerHover}');
    }
    const actions = await read(views[0] as string);
    expect(actions).toContain('<ConfirmDialog');
    expect(actions).not.toContain('Confirmar remoção');
  });

  it('opens the dialog with focus on Cancelar and closes it with Esc', async () => {
    const dialog = await read('components/ConfirmDialog.tsx');
    expect(dialog).toContain('ref={cancelRef}');
    expect(dialog).toContain("event.key === 'Escape' && !busy");
  });
});
