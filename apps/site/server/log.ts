/**
 * Log do servidor do site: uma linha JSON por evento, sem conteúdo de usuário, token ou SQL.
 * Erro e aviso vão para stderr; o resto para stdout.
 */
export type SiteLogLevel = 'info' | 'warn' | 'error';

export function siteLog(level: SiteLogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const stream = level === 'info' ? process.stdout : process.stderr;
  stream.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`);
}

/** Só o nome da classe do erro: a mensagem pode trazer dado do usuário ou do banco. */
export function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
