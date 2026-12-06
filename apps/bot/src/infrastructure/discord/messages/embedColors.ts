/**
 * Cores dos embeds do sistema de logs do servidor, em um único lugar.
 * Decisão e motivos em docs/decisions/log-embed-colors.md.
 *
 * Os embeds que já existem (comandos, ajuda, templates) continuam com a cor
 * própria deles; esta paleta só vale para os logs.
 */
export const LOG_EMBED_COLORS = {
  /** Padrão: preto. 0x010101 em vez de 0x000000 porque o cliente pode tratar 0 como "sem cor" e desenhar a barra cinza; a diferença não se vê. */
  default: 0x010101,
  /** Aviso: amarelo escuro. */
  warning: 0xb8860b,
  /** Perigo: vinho. */
  danger: 0x722f37,
} as const;

export type LogEmbedLevel = keyof typeof LOG_EMBED_COLORS;

/** Cor da barra do embed para o nível do log. */
export function logEmbedColor(level: LogEmbedLevel): number {
  return LOG_EMBED_COLORS[level];
}
