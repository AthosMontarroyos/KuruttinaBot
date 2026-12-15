import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandContext } from '../apps/bot/src/command-system/types.js';
import { log } from '../apps/bot/src/infrastructure/logging/logger.js';
import { moderationReplies } from '../apps/bot/src/infrastructure/discord/moderation/modUtils.js';

vi.mock('../apps/bot/src/infrastructure/logging/logger.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../apps/bot/src/infrastructure/logging/logger.js')>()),
  log: vi.fn(),
}));

function context(): CommandContext {
  return {
    guildId: 'guild-1',
    reply: vi.fn(async () => {}),
    render: vi.fn(async (key: string, values?: Readonly<Record<string, string>>) => `${key} ${JSON.stringify(values ?? {})}`),
  } as unknown as CommandContext;
}

afterEach(() => { vi.clearAllMocks(); });

describe('moderationReplies', () => {
  it('replies the command failure and logs <command>_failed without the error message', async () => {
    const ctx = context();
    await moderationReplies('kick').reportFailure(ctx, 'target-1', Object.assign(new Error('segredo'), { code: 50013 }));
    expect(ctx.reply).toHaveBeenCalledWith('kick.failed {}');
    expect(log).toHaveBeenCalledWith('error', 'kick_failed', expect.objectContaining({ guildId: 'guild-1', targetId: 'target-1' }));
    expect(JSON.stringify(vi.mocked(log).mock.calls)).not.toContain('segredo');
  });

  it('renders the confirmation with or without a reason and keeps extra values', async () => {
    const ctx = context();
    const target = { id: 't', displayName: 'Alvo' };
    const moderator = { id: 'm', displayName: 'Mod' };
    const { confirmation } = moderationReplies('timeout');
    expect(await confirmation(ctx, target, moderator, undefined, { length: '1 hora' }))
      .toBe('timeout.success_no_reason {"target":"Alvo","target.id":"t","moderator":"Mod","moderator.id":"m","length":"1 hora"}');
    expect(await confirmation(ctx, target, moderator, 'spam'))
      .toBe('timeout.success {"target":"Alvo","target.id":"t","moderator":"Mod","moderator.id":"m","reason":"spam"}');
  });
});
