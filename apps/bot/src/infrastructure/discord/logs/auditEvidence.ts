import { AuditLogEvent, PermissionFlagsBits, type Client } from 'discord.js';
import type { AuditKind, AuditRecord, LogEvidence } from '#bot/application/logs/evidence.js';
import { log } from '#bot/infrastructure/logging/logger.js';

const EVENTS: Readonly<Record<AuditKind, AuditLogEvent>> = {
  member_kick: AuditLogEvent.MemberKick,
  member_ban_add: AuditLogEvent.MemberBanAdd,
  member_ban_remove: AuditLogEvent.MemberBanRemove,
  member_update: AuditLogEvent.MemberUpdate,
  member_role_update: AuditLogEvent.MemberRoleUpdate,
  member_disconnect: AuditLogEvent.MemberDisconnect,
  member_move: AuditLogEvent.MemberMove,
  bot_add: AuditLogEvent.BotAdd,
  message_delete: AuditLogEvent.MessageDelete,
  message_bulk_delete: AuditLogEvent.MessageBulkDelete,
  channel_create: AuditLogEvent.ChannelCreate,
  channel_delete: AuditLogEvent.ChannelDelete,
  channel_update: AuditLogEvent.ChannelUpdate,
  channel_overwrite_create: AuditLogEvent.ChannelOverwriteCreate,
  channel_overwrite_update: AuditLogEvent.ChannelOverwriteUpdate,
  channel_overwrite_delete: AuditLogEvent.ChannelOverwriteDelete,
  role_create: AuditLogEvent.RoleCreate,
  role_delete: AuditLogEvent.RoleDelete,
  role_update: AuditLogEvent.RoleUpdate,
  emoji_create: AuditLogEvent.EmojiCreate,
  emoji_delete: AuditLogEvent.EmojiDelete,
  emoji_update: AuditLogEvent.EmojiUpdate,
  sticker_create: AuditLogEvent.StickerCreate,
  sticker_update: AuditLogEvent.StickerUpdate,
  sticker_delete: AuditLogEvent.StickerDelete,
  soundboard_create: AuditLogEvent.SoundboardSoundCreate,
  soundboard_delete: AuditLogEvent.SoundboardSoundDelete,
  soundboard_update: AuditLogEvent.SoundboardSoundUpdate,
  invite_delete: AuditLogEvent.InviteDelete,
  guild_update: AuditLogEvent.GuildUpdate,
  thread_create: AuditLogEvent.ThreadCreate,
  thread_update: AuditLogEvent.ThreadUpdate,
  thread_delete: AuditLogEvent.ThreadDelete,
  message_pin: AuditLogEvent.MessagePin,
  message_unpin: AuditLogEvent.MessageUnpin,
  scheduled_event_create: AuditLogEvent.GuildScheduledEventCreate,
  scheduled_event_update: AuditLogEvent.GuildScheduledEventUpdate,
  scheduled_event_delete: AuditLogEvent.GuildScheduledEventDelete,
  automod_create: AuditLogEvent.AutoModerationRuleCreate,
  automod_update: AuditLogEvent.AutoModerationRuleUpdate,
  automod_delete: AuditLogEvent.AutoModerationRuleDelete,
  webhook_create: AuditLogEvent.WebhookCreate,
  webhook_update: AuditLogEvent.WebhookUpdate,
  webhook_delete: AuditLogEvent.WebhookDelete,
};

/** Várias regras consultam o mesmo tipo quase juntas: uma leitura serve a todas. */
const SHARE_MS = 800;
const LIMIT = 15;
const WARN_EVERY_MS = 10 * 60_000;

interface Shared {
  readonly at: number;
  readonly result: Promise<readonly AuditRecord[] | 'unavailable'>;
}

function channelIdOf(extra: unknown): string | null {
  if (extra !== null && typeof extra === 'object' && 'channel' in extra) {
    const channel = (extra as { channel?: { id?: unknown } }).channel;
    if (channel && typeof channel.id === 'string') return channel.id;
  }
  return null;
}

const WEBHOOK_KINDS: ReadonlySet<AuditKind> = new Set(['webhook_create', 'webhook_update', 'webhook_delete']);

/** O webhook alvo da entrada: o discord.js o monta com o canal (da lista de webhooks da resposta, ou de `channel_id`
 * nas mudanças quando ele já foi apagado). */
function webhookChannelOf(target: unknown): string | null {
  if (target !== null && typeof target === 'object' && 'channelId' in target) {
    const channelId = (target as { channelId?: unknown }).channelId;
    if (typeof channelId === 'string') return channelId;
  }
  return null;
}

function countOf(extra: unknown): number | null {
  if (extra !== null && typeof extra === 'object' && 'count' in extra) {
    const count = Number((extra as { count: unknown }).count);
    if (Number.isFinite(count)) return count;
  }
  return null;
}

/**
 * Lê o audit log do Discord como evidência para as regras de conflito. Sem a permissão
 * Ver registro de auditoria, ou com falha de leitura, devolve `unavailable` e as regras
 * seguem o procedimento padrão, sem afirmar quem fez a ação.
 */
export function createAuditEvidence(client: Client): LogEvidence {
  const shared = new Map<string, Shared>();
  const warned = new Map<string, number>();

  function warnOnce(guildId: string, reason: string): void {
    const last = warned.get(guildId) ?? 0;
    if (Date.now() - last < WARN_EVERY_MS) return;
    warned.set(guildId, Date.now());
    log('warn', 'log_audit_unavailable', { guildId, reason });
  }

  async function read(guildId: string, kind: AuditKind): Promise<readonly AuditRecord[] | 'unavailable'> {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return 'unavailable';
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
      warnOnce(guildId, 'missing_permission');
      return 'unavailable';
    }
    try {
      const logs = await guild.fetchAuditLogs({ type: EVENTS[kind], limit: LIMIT });
      return [...logs.entries.values()].map((entry): AuditRecord => ({
        id: entry.id,
        kind,
        executorId: entry.executorId,
        // Em apagar em massa o alvo é o canal; o canal da entrada é o próprio alvo. Em webhook, o canal vem do webhook.
        targetId: entry.targetId,
        channelId: kind === 'message_bulk_delete' ? entry.targetId : WEBHOOK_KINDS.has(kind) ? webhookChannelOf(entry.target) : channelIdOf(entry.extra),
        count: countOf(entry.extra),
        reason: entry.reason,
        changes: entry.changes.map((change) => change.key),
        createdAt: entry.createdTimestamp,
      }));
    } catch (error: unknown) {
      warnOnce(guildId, error instanceof Error ? error.name : 'UnknownError');
      return 'unavailable';
    }
  }

  return {
    async recent(guildId, kind, sinceMs) {
      const key = `${guildId}:${kind}`;
      let entry = shared.get(key);
      if (!entry || Date.now() - entry.at > SHARE_MS) {
        entry = { at: Date.now(), result: read(guildId, kind) };
        shared.set(key, entry);
        if (shared.size > 200) {
          const oldest = shared.keys().next().value;
          if (oldest !== undefined) shared.delete(oldest);
        }
      }
      const result = await entry.result;
      return result === 'unavailable' ? result : result.filter((record) => record.createdAt >= sinceMs);
    },
  };
}
