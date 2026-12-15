/** Monta a fala unindo emojis do bot e texto, omitindo emoji que não pôde ser resolvido. */
export function withEmojis(...parts: string[]): string {
  return parts.filter((part) => part !== '').join(' ');
}

/** Mensagem de falha genérica, igual no slash e no prefixo `k!`. */
export const commandFailureMessage = 'Não consegui executar este comando. Tente de novo daqui a pouco.';
