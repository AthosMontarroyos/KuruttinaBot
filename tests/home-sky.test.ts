import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { starField, starFieldHeight, starFieldWidth } from '../apps/site/src/lib/starfield.js';
import { ease, skyOffsets } from '../apps/site/src/lib/sky-pointer.js';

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

describe('home sky pointer', () => {
  it('moves the moon and the sky opposite to the cursor and clamps the range', () => {
    expect(skyOffsets(0, 0)).toEqual({ moonX: -0, moonY: -0, skyX: -0, skyY: -0 });
    const right = skyOffsets(0.5, 0.5);
    expect(right.moonX).toBeLessThan(0);
    expect(right.skyX).toBeLessThan(right.moonX);
    expect(skyOffsets(9, -9)).toEqual(skyOffsets(0.5, -0.5));
    expect(skyOffsets(Number.NaN, Number.POSITIVE_INFINITY).moonX).toBeCloseTo(0);
  });

  it('eases toward the target without overshooting', () => {
    expect(ease(0, 100, 0.14)).toBeCloseTo(14);
    expect(ease(100, 100, 0.14)).toBe(100);
  });
});

describe('home sky stylesheet', () => {
  it('only animates the sky when motion is allowed and never blends layers', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/gu, '');
    expect(outside).not.toMatch(/animation:\s*home-/u);
    expect(css).not.toContain('mix-blend-mode');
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
