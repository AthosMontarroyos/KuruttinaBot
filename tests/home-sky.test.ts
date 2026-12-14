import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { starField, starFieldHeight, starFieldWidth } from '../apps/site/src/lib/starfield.js';

describe('home star field', () => {
  it('is the same sky on every visit', () => {
    expect(starField(11, 90)).toEqual(starField(11, 90));
    expect(starField(11, 90)).not.toEqual(starField(23, 90));
  });

  it('keeps every star inside the frame, with a valid brightness', () => {
    const stars = starField(37, 70);
    expect(stars).toHaveLength(70);
    for (const star of stars) {
      expect(star.x).toBeGreaterThanOrEqual(0);
      expect(star.x).toBeLessThanOrEqual(starFieldWidth);
      expect(star.y).toBeGreaterThanOrEqual(0);
      expect(star.y).toBeLessThanOrEqual(starFieldHeight);
      expect(star.o).toBeGreaterThan(0);
      expect(star.o).toBeLessThanOrEqual(1);
      expect(star.r).toBeGreaterThan(0);
    }
  });

  it('is denser near the top than near the bottom', () => {
    const stars = starField(11, 400);
    const top = stars.filter((star) => star.y < starFieldHeight / 2).length;
    expect(top).toBeGreaterThan(stars.length - top);
  });

  it('gives the cross glow only to a minority of stars', () => {
    const stars = starField(11, 400);
    const crossed = stars.filter((star) => star.cross).length;
    expect(crossed).toBeGreaterThan(0);
    expect(crossed).toBeLessThan(stars.length / 3);
  });
});

describe('home sky stylesheet', () => {
  it('only animates the sky when motion is allowed and never blends layers', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/gu, '');
    expect(outside).not.toMatch(/animation:\s*home-/u);
    expect(css).not.toContain('mix-blend-mode');
  });

  it('keeps the sky cheap: nothing repaints per frame and nothing follows the cursor', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    // A névoa (ruído `feTurbulence`) desliza por `transform`, que a GPU compõe; `translate` em SVG repinta o ruído a cada quadro.
    expect(css).toMatch(/@keyframes home-drift-a \{[^}]*transform: translate3d/u);
    expect(css).toMatch(/@keyframes home-drift-b \{[^}]*transform: translate3d/u);
    // `background-position` repinta o título a cada quadro: o brilho roda uma vez, nunca em laço.
    expect(css).not.toMatch(/home-sheen[^;]*infinite/u);
    // Sem efeito de cursor: nada de variáveis do ponteiro nem camadas que o seguem.
    expect(css).not.toMatch(/--mx|--my|--pxm|--pxs|home-lit|home-halo|data-pointer/u);
  });

  it('keeps the theme-dependent Home values identical in both dark blocks', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const homeVars = (block: string): string[] => block.match(/--home-[a-z-]+:[^;]+;/gu) ?? [];
    const system = css.slice(css.indexOf(':root:not([data-theme="light"])'), css.indexOf(':root[data-theme="dark"]'));
    const manual = css.slice(css.indexOf(':root[data-theme="dark"]'));
    expect(homeVars(system).length).toBeGreaterThan(0);
    expect(homeVars(manual.slice(0, manual.indexOf('}')))).toEqual(homeVars(system));
  });
});
