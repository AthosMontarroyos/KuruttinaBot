/** Uma estrela do céu da Home: posição no quadro 1440 × 900, raio do brilho, intensidade e se tem o brilho em cruz. */
export type Star = { readonly x: number; readonly y: number; readonly r: number; readonly o: number; readonly cross: boolean };

const WIDTH = 1440;
const HEIGHT = 900;

/** Gerador determinístico (mulberry32): o mesmo céu em toda visita e em todo teste. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Campo de estrelas: mais denso no alto e nas laterais, menos atrás do título e da personagem.
 * A magnitude segue uma cauda pesada (Pareto): quase todas fracas e poucas fortes, com brilho em cruz nas mais fortes.
 */
function starField(seed: number, count: number): readonly Star[] {
  const random = seeded(seed);
  const stars: Star[] = [];
  while (stars.length < count) {
    const x = random() * WIDTH;
    const y = random() * HEIGHT;
    let weight = (1 - y / HEIGHT) ** 1.1 * 0.8 + 0.2;
    const center = ((x - 720) / 520) ** 2 + ((y - 430) / 430) ** 2;
    if (center < 1) weight *= 0.25 + 0.75 * center;
    if (random() > weight) continue;
    const magnitude = Math.min((1 - random()) ** (-1 / 2.6) - 1 + 0.25, 3.2);
    const sigma = 0.9 + 0.8 * magnitude;
    stars.push({
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      r: Math.round(sigma * 1.7 * 10) / 10,
      o: Math.round(Math.min(1, 0.35 + magnitude * 0.5) * (0.7 + random() * 0.3) * 100) / 100,
      cross: magnitude > 1.9,
    });
  }
  return stars;
}

export { HEIGHT as starFieldHeight, WIDTH as starFieldWidth, seeded, starField };
