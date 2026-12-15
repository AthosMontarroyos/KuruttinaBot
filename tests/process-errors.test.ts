import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { log } from '../apps/bot/src/infrastructure/logging/logger.js';
import { logUnhandledRejections } from '../apps/bot/src/infrastructure/logging/processErrors.js';

vi.mock('../apps/bot/src/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

describe('logUnhandledRejections', () => {
  it('logs only the error name of an unhandled rejection', () => {
    const target = new EventEmitter();
    logUnhandledRejections('startup-1', target as never);

    target.emit('unhandledRejection', new TypeError('token segredo'));
    target.emit('unhandledRejection', 'texto solto');

    expect(log).toHaveBeenCalledWith('error', 'unhandled_rejection', { correlationId: 'startup-1', errorName: 'TypeError' });
    expect(log).toHaveBeenCalledWith('error', 'unhandled_rejection', { correlationId: 'startup-1', errorName: 'UnknownError' });
    expect(JSON.stringify(vi.mocked(log).mock.calls)).not.toContain('segredo');
  });
});
