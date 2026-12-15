import { randomUUID } from 'node:crypto';
import { startBot } from '#bot/bootstrap.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import { logUnhandledRejections } from '#bot/infrastructure/logging/processErrors.js';

const correlationId = randomUUID();
logUnhandledRejections(correlationId);

startBot(correlationId).catch((error: unknown) => {
  log('error', 'startup_failed', {
    correlationId,
    errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  process.exitCode = 1;
});
