/**
 * Cores dos embeds do bot, em um único lugar (comandos, ajuda, templates e logs).
 * Decisão e motivos em docs/decisions/embed-colors.md.
 */
export const EMBED_COLORS = {
  /** Padrão: preto. 0x010101 em vez de 0x000000 porque o cliente pode tratar 0 como "sem cor" e desenhar a barra cinza; a diferença não se vê. */
  default: 0x010101,
  /** Aviso: amarelo escuro. */
  warning: 0xb8860b,
  /** Perigo: vinho. */
  danger: 0x722f37,
} as const;

export type EmbedLevel = keyof typeof EMBED_COLORS;

/** Cor da barra do embed para o nível. */
export function embedColor(level: EmbedLevel): number {
  return EMBED_COLORS[level];
}
