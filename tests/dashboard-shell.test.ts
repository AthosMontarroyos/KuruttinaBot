import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

const read = (path: string): Promise<string> => readFile(new URL(`../apps/site/src/${path}`, import.meta.url), 'utf8');

describe('server dashboard grid', () => {
  it('shares the column width and the content inset between the top bar and the sidebar', async () => {
    const [shell, topBar, page] = await Promise.all([read('components/dashboard/shell.ts'), read('components/ServerTopBar.tsx'), read('app/dashboard/[serverId]/page.tsx')]);
    expect(shell).toContain('min-[701px]:w-[var(--sidebar-w,224px)]');
    expect(shell).toContain('min-[701px]:px-10');
    for (const source of [topBar, page]) {
      expect(source).toContain('serverColumnWidth');
      expect(source).toContain("components/dashboard/shell'".replace('components/', source === topBar ? './' : '../../../components/'));
    }
    expect(topBar).toContain('serverContentInset');
    expect(page).toContain('serverContentInset');
  });

  it('does not bring back the 5% margin that left the top bar and the content on different edges', async () => {
    const [topBar, page] = await Promise.all([read('components/ServerTopBar.tsx'), read('app/dashboard/[serverId]/page.tsx')]);
    expect(topBar).not.toContain('px-[5%]');
    expect(page).not.toContain('px-[5%]');
  });

  it('keeps the top bar controls at one size and the sidebar fixed while scrolling', async () => {
    const [topBar, page] = await Promise.all([read('components/ServerTopBar.tsx'), read('app/dashboard/[serverId]/page.tsx')]);
    for (const control of ['<LanguageIndicator fixed />', '<ThemeToggle fixed />', 'fixed />']) expect(topBar).toContain(control);
    expect(topBar).toContain('min-[701px]:sticky');
    expect(page).toContain('min-[701px]:sticky');
  });

  it('keeps the panel at one size on any screen width: no vw or clamp in the panel files', async () => {
    const files = ['components/dashboard/shell.ts', 'components/ServerTopBar.tsx', 'app/dashboard/page.tsx', 'app/dashboard/[serverId]/page.tsx', 'app/dashboard/[serverId]/overview/view.tsx'];
    for (const file of files) {
      const source = await read(file);
      expect(source, file).not.toMatch(/\d(?:\.\d+)?vw\b/);
      expect(source, file).not.toContain('clamp(');
    }
  });

  it('lets the user drag the sidebar edge and collapse it to icons', async () => {
    const page = await read('app/dashboard/[serverId]/page.tsx');
    expect(page).toContain('role="separator"');
    expect(page).toContain('aria-valuenow');
    expect(page).toContain('Recolher a barra lateral');
    expect(page).toContain('Expandir a barra lateral');
  });
});
