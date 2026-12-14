/** Tipos de entrada do audit log que as regras consultam. O adaptador do Discord traduz cada um. */
export type AuditKind =
  | 'member_kick' | 'member_ban_add' | 'member_ban_remove' | 'member_update' | 'member_role_update'
  | 'member_disconnect' | 'member_move' | 'bot_add'
  | 'message_delete' | 'message_bulk_delete'
  | 'channel_create' | 'channel_delete' | 'channel_update'
  | 'channel_overwrite_create' | 'channel_overwrite_update' | 'channel_overwrite_delete'
  | 'role_create' | 'role_delete' | 'role_update'
  | 'emoji_create' | 'emoji_delete' | 'emoji_update'
  | 'sticker_create' | 'sticker_update' | 'sticker_delete'
  | 'soundboard_create' | 'soundboard_delete' | 'soundboard_update'
  | 'invite_delete' | 'guild_update'
  | 'thread_create' | 'thread_update' | 'thread_delete' | 'message_pin' | 'message_unpin'
  | 'scheduled_event_create' | 'scheduled_event_update' | 'scheduled_event_delete'
  | 'automod_create' | 'automod_update' | 'automod_delete'
  | 'webhook_create' | 'webhook_update' | 'webhook_delete';

export interface AuditRecord {
  readonly id: string;
  readonly kind: AuditKind;
  readonly executorId: string | null;
  readonly targetId: string | null;
  readonly channelId: string | null;
  /** Algumas ações seguidas viram uma só entrada com contagem (apagar mensagens, desconectar, mover). */
  readonly count: number | null;
  readonly reason: string | null;
  /** Chaves alteradas na entrada (`nick`, `mute`, `communication_disabled_until`...). Vazio quando não se aplica. */
  readonly changes: readonly string[];
  /** Instante em que a entrada foi criada, em ms. */
  readonly createdAt: number;
}

/**
 * Fonte das evidências. `unavailable` quando o bot não pode ler o audit log (sem a permissão
 * Ver registro de auditoria, ou falha na consulta): as regras seguem o procedimento padrão.
 */
export interface LogEvidence {
  recent(guildId: string, kind: AuditKind, sinceMs: number): Promise<readonly AuditRecord[] | 'unavailable'>;
}
