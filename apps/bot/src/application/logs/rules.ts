import type { AuditKind, AuditRecord } from './evidence.js';
import type { LogEventKey } from './events.js';
import type { OwnActionKind } from './ownActions.js';
import type { LogRule, LogRules, RuleContext } from './resolver.js';
import { defaultEntry } from './resolver.js';
import { GUILD_SETTINGS_AUDIT_KEYS } from './guildSettings.js';
import type { LogActor, LogCandidate, LogDecision, LogEntry } from './types.js';

/** Quanto do audit log olhar para trás; a frescura de cada entrada é decidida pelo `SeenCounts`. */
const LOOKBACK_MS = 15_000;

type Lookup =
  | { readonly state: 'found'; readonly record: AuditRecord }
  | { readonly state: 'none' }
  | { readonly state: 'unavailable' };

interface LookupOptions {
  readonly target?: string | undefined;
  readonly channel?: string | undefined;
  /** Só entradas que alteraram uma destas chaves. */
  readonly changed?: readonly string[];
  /** `false` consulta sem marcar a unidade da entrada como usada. */
  readonly consume?: boolean;
}

/** Procura no audit log a entrada que explica o candidato. Falha de leitura vira `unavailable`, nunca erro. */
async function lookup(candidate: LogCandidate, context: RuleContext, kinds: AuditKind | readonly AuditKind[], options: LookupOptions = {}): Promise<Lookup> {
  const list = typeof kinds === 'string' ? [kinds] : kinds;
  let unavailable = false;
  for (const kind of list) {
    const records = await context.evidence.recent(candidate.guildId, kind, candidate.at - LOOKBACK_MS);
    if (records === 'unavailable') {
      unavailable = true;
      continue;
    }
    const ordered = [...records].sort((a, b) => b.createdAt - a.createdAt);
    for (const record of ordered) {
      if (options.target !== undefined && record.targetId !== options.target) continue;
      if (options.channel !== undefined && record.channelId !== options.channel) continue;
      if (options.changed && !options.changed.some((key) => record.changes.includes(key))) continue;
      if (context.seen.check(record, candidate.at, options.consume ?? true)) return { state: 'found', record };
    }
  }
  return unavailable ? { state: 'unavailable' } : { state: 'none' };
}

interface OwnAction {
  readonly kind: OwnActionKind;
  readonly targetId: string;
  readonly keep?: boolean;
}

/**
 * Quem fez a ação: primeiro quem pediu a um comando do bot, depois o executor do audit log,
 * por fim o autor que o próprio evento já trazia. Sem nada disso, não identificado.
 */
function actorOf(candidate: LogCandidate, context: RuleContext, found: Lookup, own?: OwnAction): LogActor {
  if (own) {
    const executorId = own.keep
      ? context.ownActions.peek(candidate.guildId, own.kind, own.targetId)
      : context.ownActions.take(candidate.guildId, own.kind, own.targetId);
    if (executorId !== undefined) return { kind: 'user', id: executorId };
  }
  if (found.state === 'found' && found.record.executorId !== null) return { kind: 'user', id: found.record.executorId };
  return candidate.actor ?? { kind: 'unknown' };
}

function entryWith(candidate: LogCandidate, actor: LogActor, extra: { key?: LogEventKey; values?: Readonly<Record<string, string>>; level?: LogEntry['level'] } = {}): LogDecision {
  const base = defaultEntry(candidate);
  return {
    kind: 'emit',
    entry: {
      ...base,
      key: extra.key ?? base.key,
      actor,
      values: extra.values ? { ...base.values, ...extra.values } : base.values,
      ...(extra.level === undefined ? {} : { level: extra.level }),
    },
  };
}

interface AuditRuleOptions {
  readonly kinds: AuditKind | readonly AuditKind[];
  /** Qual id do candidato casa com o alvo da entrada. */
  readonly target?: 'subject' | 'channel' | 'role' | 'none';
  readonly changed?: readonly string[];
  readonly own?: OwnActionKind;
  /** `false` consulta sem consumir a entrada: vários logs de uma mesma alteração (nome e ícone do servidor) dividem uma entrada. */
  readonly consume?: boolean;
  /** Copia o motivo da entrada para `{reason}`. */
  readonly reason?: boolean;
}

function targetOf(candidate: LogCandidate, target: AuditRuleOptions['target']): string | undefined {
  if (target === 'subject' || target === undefined) return candidate.subjectId;
  if (target === 'channel') return candidate.channelId;
  if (target === 'role') return candidate.roleId;
  return undefined;
}

/** Regra comum: o log é o do candidato, e o audit log só diz quem executou. */
function byAudit(options: AuditRuleOptions): LogRule {
  return async (candidate, context) => {
    const targetId = targetOf(candidate, options.target);
    const found = await lookup(candidate, context, options.kinds, { target: targetId, ...(options.changed ? { changed: options.changed } : {}), ...(options.consume === undefined ? {} : { consume: options.consume }) });
    const own = options.own && targetId ? { kind: options.own, targetId } : undefined;
    const actor = actorOf(candidate, context, found, own);
    const reason = options.reason && found.state === 'found' && found.record.reason ? { reason: found.record.reason } : undefined;
    return entryWith(candidate, actor, reason ? { values: reason } : {});
  };
}

/** Mudança só de "Arquivado" sem entrada no audit log é o arquivamento automático do Discord: não vira log. */
const threadUpdate: LogRule = async (candidate, context) => {
  const archiveOnly = candidate.meta?.['archiveOnly'] === true;
  const found = await lookup(candidate, context, 'thread_update', { target: candidate.subjectId, ...(archiveOnly ? { changed: ['archived'] } : {}) });
  if (archiveOnly && found.state !== 'found') return { kind: 'suppress', reason: 'tópico arquivado ou desarquivado pelo próprio Discord' };
  return entryWith(candidate, actorOf(candidate, context, found));
};

const memberLeave: LogRule = async (candidate, context) => {
  const subject = candidate.subjectId;
  if (subject !== undefined) {
    const banPending = context.isPending(candidate.guildId, (other) => other.key === 'moderation.ban' && other.subjectId === subject);
    if (banPending || context.emittedRecently(candidate.guildId, 'moderation.ban', { subjectId: subject })) {
      return { kind: 'suppress', reason: 'saída causada por banimento' };
    }
  }
  const found = await lookup(candidate, context, 'member_kick', { target: subject });
  const own = subject ? { kind: 'kick' as const, targetId: subject } : undefined;
  if (found.state === 'found' || (subject !== undefined && context.ownActions.peek(candidate.guildId, 'kick', subject) !== undefined)) {
    const reason = found.state === 'found' && found.record.reason ? { reason: found.record.reason } : {};
    return entryWith(candidate, actorOf(candidate, context, found, own), { key: 'moderation.kick', values: reason });
  }
  return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
};

const voiceLeave: LogRule = async (candidate, context) => {
  // Expulsão e banimento tiram o membro da call: o log de moderação já conta isso.
  const removed = await lookup(candidate, context, ['member_kick', 'member_ban_add'], { target: candidate.subjectId, consume: false });
  if (removed.state === 'found') return { kind: 'suppress', reason: 'saída da call causada por expulsão ou banimento' };
  // Desconectar não aponta a vítima no audit log: a entrada só prova que alguém foi desconectado agora.
  const disconnected = await lookup(candidate, context, 'member_disconnect');
  if (disconnected.state === 'found') {
    // Quem saiu vem do Gateway; o audit log só prova que alguém foi desconectado. Se outras pessoas saíram da
    // mesma call nesta janela, não dá para saber qual foi a forçada: o log não esconde a desconexão, mas nomeia todos.
    const together = context.pendingMatching(candidate.guildId, (other) => other !== candidate && other.key === 'voice.leave' && other.channelId === candidate.channelId);
    const names = together.map((other) => other.values['member']).filter((name): name is string => typeof name === 'string' && name !== '');
    const member = candidate.values['member'];
    const values = names.length > 0 && member !== undefined ? { member: `${member} (ou ${names.join(', ')}, que saiu junto — o Discord não informa qual foi desconectado)` } : undefined;
    return entryWith(candidate, actorOf(candidate, context, disconnected), { key: 'voice.forced_leave', ...(values ? { values } : {}) });
  }
  return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
};

const voiceMove: LogRule = async (candidate, context) => {
  const moved = await lookup(candidate, context, 'member_move');
  if (moved.state === 'found') {
    // Igual à desconexão: o audit log não aponta quem foi movido. Se outros foram para a mesma call nesta janela, nomeia todos.
    const together = context.pendingMatching(candidate.guildId, (other) => other !== candidate && other.key === 'voice.move' && other.channelId === candidate.channelId);
    const names = together.map((other) => other.values['member']).filter((name): name is string => typeof name === 'string' && name !== '');
    const member = candidate.values['member'];
    const values = names.length > 0 && member !== undefined ? { member: `${member} (ou ${names.join(', ')}, que foi para a mesma call — o Discord não informa qual foi movido)` } : undefined;
    return entryWith(candidate, actorOf(candidate, context, moved), { key: 'voice.moved', ...(values ? { values } : {}) });
  }
  return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
};

const messageDelete: LogRule = async (candidate, context) => {
  const author = candidate.subjectId;
  // Sem o autor (mensagem fora do cache) não há como casar a entrada: segue o log padrão, sem afirmar quem apagou.
  if (author === undefined) return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
  const found = await lookup(candidate, context, 'message_delete', { target: author, channel: candidate.channelId });
  // Quem apaga a própria mensagem não deixa entrada no audit log.
  if (found.state !== 'found' || found.record.executorId === null || found.record.executorId === author) {
    return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
  }
  const actor = actorOf(candidate, context, found, candidate.channelId ? { kind: 'clear', targetId: candidate.channelId, keep: true } : undefined);
  const executorId = actor.kind === 'user' ? actor.id : found.record.executorId;
  return entryWith(candidate, actor, { key: 'message.delete_by_moderator', values: { actor: `<@${executorId}>` } });
};

const messageBulkDelete: LogRule = async (candidate, context) => {
  const channel = candidate.channelId;
  const found = await lookup(candidate, context, 'message_bulk_delete', { target: channel });
  const own = channel ? { kind: 'clear' as const, targetId: channel, keep: true } : undefined;
  return entryWith(candidate, actorOf(candidate, context, found, own));
};

const untimeout: LogRule = async (candidate, context) => {
  const previousUntil = typeof candidate.meta?.['previousUntil'] === 'number' ? candidate.meta['previousUntil'] : undefined;
  // O castigo terminou sozinho: não há executor, o autor é o próprio membro.
  if (previousUntil !== undefined && previousUntil <= candidate.at + 2_000) {
    return entryWith(candidate, candidate.actor ?? { kind: 'unknown' }, { key: 'moderation.timeout_expired' });
  }
  return byAudit({ kinds: 'member_update', changed: ['communication_disabled_until'], own: 'untimeout', reason: true })(candidate, context);
};

/** Cargo gerenciado (aplicativo, impulso, integração) é dado e tirado pelo Discord, sem executor humano. */
const managedRoleChange: LogRule = async (candidate, context) => {
  if (candidate.meta?.['managed'] === true) return entryWith(candidate, { kind: 'discord' });
  return byAudit({ kinds: 'member_role_update', target: 'subject' })(candidate, context);
};

/**
 * O Discord apaga o convite quando ele expira ou chega ao limite de usos, e avisa com o mesmo evento da exclusão por uma
 * pessoa. O prazo e o limite vêm do que o bot guardou na criação (meta). Passou do prazo: expirou, sem autor. Sem entrada
 * no audit log (lido com sucesso) e com limite de usos: esgotou, uma dedução, já que exclusão manual deixa entrada.
 * Sem esses dados, ou com o audit log indisponível, vale o log de exclusão, sem afirmar o motivo.
 */
const inviteDelete: LogRule = async (candidate, context) => {
  const expiresAt = typeof candidate.meta?.['expiresAt'] === 'number' ? candidate.meta['expiresAt'] : undefined;
  if (expiresAt !== undefined && expiresAt <= candidate.at + 5_000) return entryWith(candidate, { kind: 'discord' }, { key: 'invite.expired' });
  const found = await lookup(candidate, context, 'invite_delete');
  const maxUses = typeof candidate.meta?.['maxUses'] === 'number' ? candidate.meta['maxUses'] : 0;
  if (found.state === 'none' && maxUses > 0) return entryWith(candidate, { kind: 'discord' }, { key: 'invite.exhausted', values: { maxUses: String(maxUses) } });
  return entryWith(candidate, actorOf(candidate, context, found));
};

/**
 * O Gateway só avisa que os webhooks de um canal mudaram. O audit log diz o que foi: a entrada mais recente do
 * mesmo canal entre criar, alterar e apagar decide o log (e o autor). Entrada de outro canal não conta, nem uma sem
 * canal conhecido. Sem entrada, ou com o audit log indisponível, fica o aviso genérico de webhooks alterados, sem
 * afirmar o que aconteceu.
 */
const webhookChange: LogRule = async (candidate, context) => {
  if (candidate.channelId === undefined) return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
  const channel = candidate.channelId;
  const kinds = [['webhook_create', 'webhook.create'], ['webhook_delete', 'webhook.delete'], ['webhook_update', 'webhook.update']] as const;
  let best: { kind: (typeof kinds)[number]; record: AuditRecord } | undefined;
  for (const kind of kinds) {
    const found = await lookup(candidate, context, kind[0], { channel, consume: false });
    if (found.state === 'found' && (best === undefined || found.record.createdAt > best.record.createdAt)) best = { kind, record: found.record };
  }
  if (!best) return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
  const consumed = await lookup(candidate, context, best.kind[0], { channel });
  // Webhook que o bot criou para um envio do painel: o log credita quem pediu o envio, não o bot.
  const own = best.kind[0] === 'webhook_create' ? { kind: 'webhook_create' as const, targetId: channel } : undefined;
  return entryWith(candidate, actorOf(candidate, context, consumed, own), { key: best.kind[1] });
};

/**
 * Fixar e desafixar: a entrada do audit log traz o canal e, como alvo, o autor da mensagem. Só vale a entrada do
 * mesmo canal e do mesmo autor; sem canal no candidato, nenhuma entrada prova quem foi.
 */
function pinChange(kind: 'message_pin' | 'message_unpin'): LogRule {
  return async (candidate, context) => {
    if (candidate.channelId === undefined) return entryWith(candidate, candidate.actor ?? { kind: 'unknown' });
    const authorId = typeof candidate.meta?.['authorId'] === 'string' ? candidate.meta['authorId'] : undefined;
    const found = await lookup(candidate, context, kind, { channel: candidate.channelId, ...(authorId === undefined ? {} : { target: authorId }) });
    return entryWith(candidate, actorOf(candidate, context, found));
  };
}

const appAdd: LogRule = async (candidate, context) => {
  // O Discord cria o cargo do aplicativo junto: ele entra neste log em vez de virar um "cargo criado".
  const role = context.claim(candidate.guildId, (other) => other.key === 'role.create' && other.meta?.['botId'] === candidate.subjectId);
  const found = await lookup(candidate, context, 'bot_add', { target: candidate.subjectId });
  return entryWith(candidate, actorOf(candidate, context, found), role?.values['role'] ? { values: { role: role.values['role'] } } : {});
};

const roleCreate: LogRule = async (candidate, context) => {
  const managed = candidate.meta?.['managed'] === true;
  const botId = typeof candidate.meta?.['botId'] === 'string' ? candidate.meta['botId'] : undefined;
  if (!managed) return byAudit({ kinds: 'role_create', target: 'role' })(candidate, context);
  if (botId !== undefined) {
    const app = context.claim(candidate.guildId, (other) => other.key === 'app.add' && other.subjectId === botId);
    if (app) {
      const found = await lookup(candidate, context, 'bot_add', { target: botId });
      return entryWith(app, actorOf(app, context, found), { values: { role: candidate.values['role'] ?? '' } });
    }
    if (context.emittedRecently(candidate.guildId, 'app.add', { subjectId: botId })) return { kind: 'suppress', reason: 'cargo do aplicativo já incluído no log do aplicativo' };
  }
  return entryWith(candidate, { kind: 'discord' });
};

const roleDelete: LogRule = async (candidate, context) => {
  if (candidate.meta?.['managed'] !== true) return byAudit({ kinds: 'role_delete', target: 'role' })(candidate, context);
  const botId = typeof candidate.meta['botId'] === 'string' ? candidate.meta['botId'] : undefined;
  let cause: string | undefined;
  if (botId !== undefined) {
    const removed = await lookup(candidate, context, 'member_kick', { target: botId, consume: false });
    cause = removed.state === 'found' && removed.record.executorId ? `Aplicativo removido por <@${removed.record.executorId}>` : 'O aplicativo saiu do servidor.';
  }
  return entryWith(candidate, { kind: 'discord' }, { level: 'default', ...(cause ? { values: { cause } } : {}) });
};

/** Regras de conflito. A chave sem regra aqui sai na hora, pelo procedimento padrão. */
export const LOG_RULES: LogRules = {
  'member.leave': memberLeave,
  'app.add': appAdd,
  'app.remove': byAudit({ kinds: 'member_kick', target: 'subject' }),
  'member.nickname_set': byAudit({ kinds: 'member_update', changed: ['nick'] }),
  'member.nickname_changed': byAudit({ kinds: 'member_update', changed: ['nick'] }),
  'member.nickname_reset': byAudit({ kinds: 'member_update', changed: ['nick'] }),
  'member.role_add': managedRoleChange,
  'member.role_remove': managedRoleChange,
  'moderation.ban': byAudit({ kinds: 'member_ban_add', own: 'ban', reason: true }),
  'moderation.unban': byAudit({ kinds: 'member_ban_remove', own: 'unban', reason: true }),
  'moderation.timeout': byAudit({ kinds: 'member_update', changed: ['communication_disabled_until'], own: 'timeout', reason: true }),
  'moderation.untimeout': untimeout,
  'message.delete': messageDelete,
  'message.bulk_delete': messageBulkDelete,
  'voice.leave': voiceLeave,
  'voice.move': voiceMove,
  'voice.stage_authorized': byAudit({ kinds: 'member_update' }),
  'voice.muted': byAudit({ kinds: 'member_update', changed: ['mute'] }),
  'voice.unmuted': byAudit({ kinds: 'member_update', changed: ['mute'] }),
  'voice.deafened': byAudit({ kinds: 'member_update', changed: ['deaf'] }),
  'voice.undeafened': byAudit({ kinds: 'member_update', changed: ['deaf'] }),
  'channel.create': byAudit({ kinds: 'channel_create', target: 'channel' }),
  'channel.delete': byAudit({ kinds: 'channel_delete', target: 'channel' }),
  'channel.update': byAudit({ kinds: 'channel_update', target: 'channel' }),
  'channel.permissions': byAudit({ kinds: ['channel_overwrite_create', 'channel_overwrite_update', 'channel_overwrite_delete'], target: 'channel' }),
  'role.create': roleCreate,
  'role.delete': roleDelete,
  'role.update': byAudit({ kinds: 'role_update', target: 'role' }),
  'emoji.create': byAudit({ kinds: 'emoji_create' }),
  'emoji.delete': byAudit({ kinds: 'emoji_delete' }),
  'emoji.update': byAudit({ kinds: 'emoji_update' }),
  'sticker.create': byAudit({ kinds: 'sticker_create' }),
  'sticker.update': byAudit({ kinds: 'sticker_update' }),
  'sticker.delete': byAudit({ kinds: 'sticker_delete' }),
  'soundboard.create': byAudit({ kinds: 'soundboard_create' }),
  'soundboard.delete': byAudit({ kinds: 'soundboard_delete' }),
  'soundboard.update': byAudit({ kinds: 'soundboard_update' }),
  'invite.delete': inviteDelete,
  // Alterações do servidor: o audit log só diz quem foi. Uma entrada pode trazer várias mudanças (nome e ícone juntos),
  // então cada log consulta a sua chave sem consumir a entrada.
  'server.name_update': byAudit({ kinds: 'guild_update', target: 'none', changed: ['name'], consume: false }),
  'server.icon_update': byAudit({ kinds: 'guild_update', target: 'none', changed: ['icon_hash'], consume: false }),
  'server.banner_update': byAudit({ kinds: 'guild_update', target: 'none', changed: ['banner_hash'], consume: false }),
  'server.splash_update': byAudit({ kinds: 'guild_update', target: 'none', changed: ['splash_hash'], consume: false }),
  'server.description_update': byAudit({ kinds: 'guild_update', target: 'none', changed: ['description'], consume: false }),
  'thread.create': byAudit({ kinds: 'thread_create' }),
  'thread.delete': byAudit({ kinds: 'thread_delete' }),
  'thread.update': threadUpdate,
  'message.pin': pinChange('message_pin'),
  'message.unpin': pinChange('message_unpin'),
  'scheduled_event.create': byAudit({ kinds: 'scheduled_event_create' }),
  'scheduled_event.update': byAudit({ kinds: 'scheduled_event_update' }),
  'scheduled_event.delete': byAudit({ kinds: 'scheduled_event_delete' }),
  'automod.create': byAudit({ kinds: 'automod_create' }),
  'automod.update': byAudit({ kinds: 'automod_update' }),
  'automod.delete': byAudit({ kinds: 'automod_delete' }),
  'webhook.update': webhookChange,
  'server.update': byAudit({ kinds: 'guild_update', target: 'none', changed: GUILD_SETTINGS_AUDIT_KEYS, consume: false }),
};
