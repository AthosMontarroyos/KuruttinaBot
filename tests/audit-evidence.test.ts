import { AuditLogEvent } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { createAuditEvidence } from '../apps/bot/src/infrastructure/discord/logs/auditEvidence.js';

const guildId = '1422623678205657160';

function clientWith(entries: readonly Record<string, unknown>[]) {
  const fetchAuditLogs = vi.fn(async () => ({ entries: new Map(entries.map((entry) => [entry['id'], entry])) }));
  const guild = { id: guildId, members: { me: { permissions: { has: () => true } } }, fetchAuditLogs };
  const client = { guilds: { cache: new Map([[guildId, guild]]) } };
  return { client: client as never, fetchAuditLogs };
}

const base = { executorId: '1', targetId: '2', reason: null, changes: [], createdTimestamp: Date.now() };

describe('audit log como evidência dos logs', () => {
  it('o canal de uma entrada de webhook vem do webhook alvo, não do extra', async () => {
    const { client, fetchAuditLogs } = clientWith([
      { ...base, id: 'a', target: { id: '2', channelId: '10' }, extra: null },
      { ...base, id: 'b', target: { id: '3' }, extra: null },
    ]);
    const records = await createAuditEvidence(client).recent(guildId, 'webhook_update', 0);
    expect(fetchAuditLogs).toHaveBeenCalledWith({ type: AuditLogEvent.WebhookUpdate, limit: 15 });
    expect(records).toEqual([
      expect.objectContaining({ id: 'a', channelId: '10' }),
      expect.objectContaining({ id: 'b', channelId: null }),
    ]);
  });

  it('fixar mensagem traz o canal do extra e o autor como alvo', async () => {
    const { client } = clientWith([{ ...base, id: 'c', targetId: '7', target: { id: '7' }, extra: { channel: { id: '11' }, messageId: '99' } }]);
    expect(await createAuditEvidence(client).recent(guildId, 'message_pin', 0)).toEqual([
      expect.objectContaining({ id: 'c', channelId: '11', targetId: '7' }),
    ]);
  });
});
