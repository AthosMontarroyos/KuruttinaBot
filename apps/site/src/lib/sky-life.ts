/**
 * Vida do céu da Home: em vez de animações infinitas (que fazem o navegador recompor a cena inteira a cada quadro, mesmo para um ponto pequeno),
 * um "momento" dispara de tempos em tempos (um meteoro, alguns brilhos e, às vezes, o selo) e dura 1–2 s; no resto do tempo nada anima.
 */

type SkyMoment = {
  /** Índice (1–4) do meteoro. */
  meteor: number;
  /** Índices dos brilhos que piscam. */
  sparkles: number[];
  /** O selo 狂 pisca neste momento. */
  flicker: boolean;
};

const minGapMs = 7000;
const maxGapMs = 13000;
const meteorCount = 4;

/** Espera até o próximo momento (aleatório entre 7 e 13 s). `random` devolve [0, 1). */
function momentDelay(random: () => number = Math.random): number {
  return Math.round(minGapMs + random() * (maxGapMs - minGapMs));
}

/** Sorteia o que acontece no momento: um meteoro, dois brilhos diferentes e o selo em ~1 de cada 3. */
function pickMoment(sparkleCount: number, random: () => number = Math.random): SkyMoment {
  const meteor = 1 + Math.floor(random() * meteorCount) % meteorCount;
  const first = Math.floor(random() * sparkleCount) % sparkleCount;
  const second = (first + 1 + Math.floor(random() * Math.max(1, sparkleCount - 1))) % sparkleCount;
  return { meteor, sparkles: first === second ? [first] : [first, second], flicker: random() < 1 / 3 };
}

export { maxGapMs, minGapMs, momentDelay, pickMoment };
export type { SkyMoment };
