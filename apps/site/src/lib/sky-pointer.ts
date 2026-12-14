/** Deslocamento (em px) de cada camada do céu para uma posição do cursor normalizada em -0.5…0.5. A personagem não entra: fica parada. */
export type SkyOffsets = { readonly moonX: number; readonly moonY: number; readonly skyX: number; readonly skyY: number };

function skyOffsets(nx: number, ny: number): SkyOffsets {
  const clamp = (value: number): number => Math.max(-0.5, Math.min(0.5, Number.isFinite(value) ? value : 0));
  const x = clamp(nx);
  const y = clamp(ny);
  return { moonX: -x * 14, moonY: -y * 10, skyX: -x * 26, skyY: -y * 18 };
}

/** Aproxima `current` de `target` (suavização do cursor); `factor` entre 0 e 1. */
function ease(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

export { ease, skyOffsets };
