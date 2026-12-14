import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

describe('home stylesheet', () => {
  it('only animates the sky when motion is allowed and never blends layers', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/gu, '');
    expect(outside).not.toMatch(/animation:\s*home-/u);
    expect(css).not.toContain('mix-blend-mode');
  });

  it('keeps the background flat: no mist, stars, meteors, sparkles, veils or glow behind the scene', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const page = await readFile(new URL('../apps/site/src/app/page.tsx', import.meta.url), 'utf8');
    const sky = await readFile(new URL('../apps/site/src/components/home/Sky.tsx', import.meta.url), 'utf8');
    // O fundo é a cor lisa do tema (`bg-background`): nada desenhado atrás da lua e da personagem.
    expect(css).not.toMatch(/home-(sky|skyglow|core|mist|stars|sparkle|skyrot|meteors?|veil|flicker)|--color-(sky|mist|star|core)/u);
    expect(page).not.toMatch(/SkyBackdrop|SkyStars|Meteors|Veils|useSkyLife/u);
    expect(page).toContain('bg-background');
    expect(sky).not.toMatch(/feTurbulence|starField/u);
  });

  it('keeps the Home cheap: nothing loops, nothing repaints per frame and nothing follows the cursor', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    const home = css.slice(css.indexOf('/* Home: a guardiã'), css.indexOf('.noscript'));
    // Animação infinita faz o navegador recompor a cena inteira a cada quadro (sem GPU, ~1 núcleo de CPU).
    expect(home).not.toMatch(/infinite/u);
    // `background-position` repinta o título a cada quadro: o brilho roda uma vez.
    expect(home).not.toMatch(/home-sheen[^;]*infinite/u);
    // Sem efeito de cursor: nada de variáveis do ponteiro nem camadas que o seguem.
    expect(css).not.toMatch(/--mx|--my|--pxm|--pxs|home-lit|home-halo|data-pointer/u);
  });

  it('draws the moon halo from the design image, masked to the rim so no haze covers the moon', async () => {
    const css = await readFile(new URL('../apps/site/src/app/globals.css', import.meta.url), 'utf8');
    // O brilho do design tem raios e estrias (não é radial): vem de imagem, não de gradiente de fundo.
    const rest = css.slice(css.indexOf('.home-moon img.home-moon-glow {'));
    const glow = rest.slice(0, rest.indexOf('}'));
    expect(glow).toMatch(/inset: 0;[\s\S]*filter: var\(--home-moon-glow-filter\)/u);
    expect(glow).not.toContain('background');
    // A neblina da imagem (superfície da lua e fora da borda) parece nuvem: a máscara fica só com o anel da borda.
    expect(glow).toMatch(/mask-image: radial-gradient\(circle closest-side, transparent 0, transparent 46%, #000 48\.5%/u);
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
