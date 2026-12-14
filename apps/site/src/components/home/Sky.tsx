import type { CSSProperties } from 'react';
import { starField, starFieldHeight, starFieldWidth, type Star } from '../../lib/starfield';

// Três camadas de estrelas, com sementes e densidades diferentes.
const layers: readonly (readonly Star[])[] = [starField(11, 90), starField(23, 80), starField(37, 70)];

function StarLayer({ stars, className }: { stars: readonly Star[]; className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${starFieldWidth} ${starFieldHeight}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {stars.map((star) => (
        <g key={`${star.x}-${star.y}`} opacity={star.o}>
          <circle cx={star.x} cy={star.y} r={star.r} fill="url(#home-star-glow)" />
          {star.cross ? (
            <>
              <rect x={star.x - star.r * 1.5} y={star.y - 0.3} width={star.r * 3} height={0.6} fill="currentColor" opacity={0.28} />
              <rect x={star.x - 0.3} y={star.y - star.r * 1.5} width={0.6} height={star.r * 3} fill="currentColor" opacity={0.28} />
            </>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

/** Névoa: ruído fractal pintado com a cor da névoa do tema; as camadas deslizam em ritmos diferentes. */
function Mist({ className, id, seed, frequency, offset, gain, blur }: { className: string; id: string; seed: number; frequency: string; offset: number; gain: number; blur: number }) {
  return (
    <svg className={`home-mist ${className}`} viewBox="0 0 1800 900" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency={frequency} numOctaves="5" seed={seed} result="n" />
          <feColorMatrix in="n" type="matrix" values={`0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${gain} 0 0 0 ${offset}`} result="a" />
          <feGaussianBlur in="a" stdDeviation={blur} result="b" />
          <feFlood style={{ floodColor: 'var(--color-mist)' }} result="f" />
          <feComposite in="f" in2="b" operator="in" />
        </filter>
      </defs>
      <rect width="1800" height="900" filter={`url(#${id})`} />
    </svg>
  );
}

/** Filtros e gradientes compartilhados: o realce das sombras da personagem (só no tema escuro, via `--home-art-filter`) e o brilho das estrelas. */
function SkyDefs() {
  const table = (values: string) => (
    <feComponentTransfer>
      <feFuncR type="table" tableValues={values} />
      <feFuncG type="table" tableValues={values} />
      <feFuncB type="table" tableValues={values} />
    </feComponentTransfer>
  );
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
      <defs>
        <filter id="home-highlight" colorInterpolationFilters="sRGB">{table('0 .13 .34 .58 .78 .92')}</filter>
        <filter id="home-highlight-small" colorInterpolationFilters="sRGB">{table('0 .1 .27 .44 .56 .64')}</filter>
        <radialGradient id="home-star-glow">
          <stop offset="0" stopColor="currentColor" stopOpacity="1" />
          <stop offset="0.22" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="0.5" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/** Céu atrás de tudo: fundo, brilho central e névoa. As estrelas e os meteoros ficam em `SkyStars` e `Meteors`. */
function SkyBackdrop() {
  return (
    <div className="home-sky" aria-hidden="true">
      <div className="home-skyglow" />
      <div className="home-core" />
      <Mist className="home-mist-back" id="home-mist-1" seed={7} frequency="0.0032 0.0075" offset={-0.55} gain={2.6} blur={14} />
      <Mist className="home-mist-mid" id="home-mist-2" seed={19} frequency="0.0045 0.010" offset={-0.62} gain={2.8} blur={10} />
      <Mist className="home-mist-front" id="home-mist-3" seed={41} frequency="0.0038 0.0085" offset={-0.7} gain={3} blur={12} />
    </div>
  );
}

/** Meteoros: só no tema escuro (`--home-night-display`), atrás da personagem. */
function Meteors() {
  return (
    <div className="home-meteors" aria-hidden="true">
      <i className="home-meteor home-m1" />
      <i className="home-meteor home-m2" />
      <i className="home-meteor home-m3" />
      <i className="home-meteor home-m4" />
    </div>
  );
}

/** Estrelas fixas e alguns brilhos que piscam de vez em quando (`useSkyLife`). O céu não tem animação contínua: ela faz o navegador recompor a cena a cada quadro e custa CPU. */
const sparkles: readonly { x: string; y: string }[] = [
  { x: '8%', y: '18%' },
  { x: '19%', y: '52%' },
  { x: '27%', y: '9%' },
  { x: '38%', y: '31%' },
  { x: '57%', y: '7%' },
  { x: '71%', y: '21%' },
  { x: '83%', y: '12%' },
  { x: '91%', y: '38%' },
  { x: '12%', y: '78%' },
  { x: '88%', y: '68%' },
];

function SkyStars() {
  return (
    <div className="home-stars" aria-hidden="true">
      <div className="home-skyrot">
        {layers.map((stars, index) => (
          <StarLayer key={index} stars={stars} />
        ))}
      </div>
      {sparkles.map((sparkle) => (
        <i key={sparkle.x + sparkle.y} className="home-sparkle" style={{ '--x': sparkle.x, '--y': sparkle.y } as CSSProperties} />
      ))}
    </div>
  );
}

/** Cortinas de névoa que abrem na entrada (só com `no-preference`). */
function Veils() {
  return (
    <>
      <div className="home-veil home-veil-l" aria-hidden="true"><Mist className="" id="home-veil-1" seed={83} frequency="0.0050 0.0110" offset={-0.25} gain={3.4} blur={9} /></div>
      <div className="home-veil home-veil-r" aria-hidden="true"><Mist className="" id="home-veil-2" seed={97} frequency="0.0050 0.0110" offset={-0.25} gain={3.4} blur={9} /></div>
    </>
  );
}

export { Meteors, SkyBackdrop, SkyDefs, SkyStars, Veils };
