import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { starField, starFieldHeight, starFieldWidth } from '../apps/site/src/lib/starfield.js';
import { maxGapMs, minGapMs, momentDelay, pickMoment } from '../apps/site/src/lib/sky-life.js';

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

describe('home sky life', () => {
  it('waits between 7 and 13 seconds for the next moment', () => {
    expect(momentDelay(() => 0)).toBe(minGapMs);
    expect(momentDelay(() => 0.999999)).toBe(maxGapMs);
    expect(minGapMs).toBeGreaterThanOrEqual(7000);
  });

  it('always picks a valid meteor, distinct sparkles inside the list, and the seal now and then', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      let state = seed + 1;
      const random = (): number => {
        state = (state * 16807) % 2147483647;
        return (state - 1) / 2147483646;
      };
      const moment = pickMoment(10, random);
      expect(moment.meteor).toBeGreaterThanOrEqual(1);
      expect(moment.meteor).toBeLessThanOrEqual(4);
      expect(new Set(moment.sparkles).size).toBe(moment.sparkles.length);
      for (const index of moment.sparkles) {
        expect(index).toBeGreaterThanOrEqual(0);
        expect(index).toBeLessThan(10);
      }
    }
    expect(pickMoment(10, () => 0).flicker).toBe(true);
    expect(pickMoment(10, () => 0.99).flicker).toBe(false);
    expect(pickMoment(1, () => 0.5).sparkles).toEqual([0]);
  });
});

describe('home sky stylesheet', () => {
  it('only animates the sky when motion is allowed and never blends layers', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/gu, '');
    expect(outside).not.toMatch(/animation:\s*home-/u);
    expect(css).not.toContain('mix-blend-mode');
  });

  it('keeps the sky cheap: nothing loops, nothing repaints per frame and nothing follows the cursor', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const home = css.slice(css.indexOf('/* Home: o céu'), css.indexOf('.noscript'));
    // Animação infinita, mesmo num ponto pequeno, mantém o navegador recompondo a cena inteira a cada quadro (sem GPU, ~1 núcleo de CPU).
    expect(home).not.toMatch(/infinite/u);
    // Os movimentos pontuais só rodam quando `useSkyLife` marca o elemento.
    expect(home).toMatch(/\.home-meteor\[data-fire\]/u);
    expect(home).toMatch(/\.home-sparkle\[data-fire\]/u);
    // `background-position` repinta o título a cada quadro: o brilho roda uma vez.
    expect(home).not.toMatch(/home-sheen[^;]*infinite/u);
    // Sem efeito de cursor: nada de variáveis do ponteiro nem camadas que o seguem.
    expect(css).not.toMatch(/--mx|--my|--pxm|--pxs|home-lit|home-halo|data-pointer/u);
  });

  it('draws the moon halo with the design profile, from a token', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const glow = css.slice(css.indexOf('.home-moon-glow {'), css.indexOf('.home-moon img {'));
    expect(glow).toContain('var(--color-moon-halo)');
    // Pico forte exatamente na borda da lua (48,7% do raio do brilho), como na imagem do design.
    expect(glow).toContain('var(--color-moon-halo) 70%, transparent) 48.7%');
    expect(glow).not.toMatch(/var\(--color-star\)/u);
  });

  it('paints the moon halo over the moon, so it lights the rim', async () => {
    const page = await readFile(new URL('../apps/site/src/app/page.tsx', import.meta.url), 'utf8');
    const moon = page.slice(page.indexOf('className="home-moon"'));
    expect(moon.indexOf('<img')).toBeGreaterThan(-1);
    expect(moon.indexOf('home-moon-glow')).toBeGreaterThan(moon.indexOf('<img'));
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
