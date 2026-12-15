import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandContext } from '../apps/bot/src/command-system/types.js';
import { moderationReplies } from '../apps/bot/src/infrastructure/discord/moderation/modUtils.js';

function context(): CommandContext {
  return {
    guildId: 'guild-1',
    reply: vi.fn(async () => {}),
    render: vi.fn(async (key: string, values?: Readonly<Record<string, string>>) => `${key} ${JSON.stringify(values ?? {})}`),
  } as unknown as CommandContext;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('moderationReplies', () => {
  it('replies the command failure and logs <command>_failed without the error message', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const ctx = context();
    await moderationReplies('kick').reportFailure(ctx, 'target-1', Object.assign(new Error('segredo'), { code: 50013 }));
    expect(ctx.reply).toHaveBeenCalledWith('kick.failed {}');
    const written = stderr.mock.calls.map((call) => String(call[0])).join('');
    expect(written).toContain('kick_failed');
    expect(written).toContain('target-1');
    expect(written).not.toContain('segredo');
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
