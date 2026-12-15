import { log } from './logger.js';

/**
 * Registra no log, sem mensagem nem stack (podem trazer token ou conteúdo), as rejeições de promise que ninguém
 * tratou. Sem isso o Node encerra o processo na primeira delas. O erro continua sendo um bug: o log aponta onde
 * falta um catch.
 */
export function logUnhandledRejections(correlationId: string, target: Pick<NodeJS.Process, 'on'> = process): void {
  target.on('unhandledRejection', (reason: unknown) => {
    log('error', 'unhandled_rejection', { correlationId, errorName: reason instanceof Error ? reason.name : 'UnknownError' });
  });
}
