import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditKind, AuditRecord, LogEvidence } from '../apps/bot/src/application/logs/evidence.js';
import { createOwnActions } from '../apps/bot/src/application/logs/ownActions.js';
import { createLogResolver, createSeenCounts } from '../apps/bot/src/application/logs/resolver.js';
import { LOG_RULES } from '../apps/bot/src/application/logs/rules.js';
import type { LogCandidate, LogEntry } from '../apps/bot/src/application/logs/types.js';
import type { LogEventKey } from '../apps/bot/src/application/logs/events.js';

const guildId = '1422623678205657160';
const member = '666948364507545600';
const moderator = '1509331533348212808';
const botId = '1000000000000000001';
const channelId = '1422623678205657161';

let audit: AuditRecord[] = [];
let unavailable = false;
let nextId = 1;
let clock = 1_000_000;

const evidence: LogEvidence = {
  async recent(_guild, kind: AuditKind) {
    if (unavailable) return 'unavailable';
    return audit.filter((record) => record.kind === kind);
  },
};

function record(kind: AuditKind, extra: Partial<AuditRecord> = {}): AuditRecord {
  const created: AuditRecord = { id: `audit-${nextId++}`, kind, executorId: moderator, targetId: null, channelId: null, count: null, reason: null, changes: [], createdAt: clock, ...extra };
  audit.push(created);
  return created;
}

function candidate(key: LogEventKey, extra: Partial<LogCandidate> = {}): LogCandidate {
  return { key, guildId, at: clock, values: { member: `<@${member}>` }, ...extra };
}

function setup(rules = LOG_RULES) {
  const delivered: LogEntry[] = [];
  const suppressed: string[] = [];
  const errors: LogEventKey[] = [];
  const ownActions = createOwnActions(() => clock);
  const resolver = createLogResolver({
    rules, evidence, ownActions, botUserId: () => botId,
    deliver: (entry) => delivered.push(entry),
    onSuppressed: (_key, reason) => suppressed.push(reason),
    onRuleError: (key) => errors.push(key),
    windowMs: 2_000, now: () => clock, seen: createSeenCounts(),
  });
  return { resolver, delivered, suppressed, errors, ownActions };
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(2_100);
}

beforeEach(() => {
  vi.useFakeTimers();
  audit = [];
  unavailable = false;
  nextId = 1;
  clock = 1_000_000;
});
afterEach(() => vi.useRealTimers());

describe('resolvedor de logs: saída da call', () => {
  it('sem evidência de desconexão, é saída comum e o autor é o próprio membro', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('voice.leave', { subjectId: member, actor: { kind: 'user', id: member } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'voice.leave', actor: { kind: 'user', id: member } })]);
  });

  it('com desconexão no audit log, vira "saiu à força" e o responsável é o moderador, sem log de saída', async () => {
    const { resolver, delivered } = setup();
    record('member_disconnect', { count: 1 });
    resolver.submit(candidate('voice.leave', { subjectId: member, actor: { kind: 'user', id: member } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'voice.forced_leave', actor: { kind: 'user', id: moderator } })]);
  });

  it('duas saídas e uma só desconexão: só uma vira à força', async () => {
    const { resolver, delivered } = setup();
    record('member_disconnect', { count: 1 });
    resolver.submit(candidate('voice.leave', { subjectId: member }));
    resolver.submit(candidate('voice.leave', { subjectId: '777000000000000001' }));
    await settle();
    expect(delivered.map((entry) => entry.key).sort()).toEqual(['voice.forced_leave', 'voice.leave']);
  });

  it('saídas simultâneas: a desconexão forçada nomeia todos que saíram, sem apontar um só', async () => {
    const { resolver, delivered } = setup();
    record('member_disconnect', { count: 1 });
    resolver.submit(candidate('voice.leave', { subjectId: member, channelId: '900', values: { member: '<@A>' } }));
    resolver.submit(candidate('voice.leave', { subjectId: '777000000000000001', channelId: '900', values: { member: '<@B>' } }));
    await settle();
    const forced = delivered.find((entry) => entry.key === 'voice.forced_leave');
    expect(forced?.values['member']).toContain('<@A>');
    expect(forced?.values['member']).toContain('<@B>');
  });

  it('movimentações simultâneas para a mesma call: o log de movido nomeia todos', async () => {
    const { resolver, delivered } = setup();
    record('member_move', { count: 1 });
    resolver.submit(candidate('voice.move', { subjectId: member, channelId: '900', values: { member: '<@A>' } }));
    resolver.submit(candidate('voice.move', { subjectId: '777000000000000001', channelId: '900', values: { member: '<@B>' } }));
    await settle();
    const moved = delivered.find((entry) => entry.key === 'voice.moved');
    expect(moved?.values['member']).toContain('<@A>');
    expect(moved?.values['member']).toContain('<@B>');
    expect(delivered.filter((entry) => entry.key === 'voice.move')).toHaveLength(1);
  });

  it('uma saída só e uma desconexão: nomeia só quem saiu', async () => {
    const { resolver, delivered } = setup();
    record('member_disconnect', { count: 1 });
    resolver.submit(candidate('voice.leave', { subjectId: member, channelId: '900', values: { member: '<@A>' } }));
    await settle();
    expect(delivered[0]?.values['member']).toBe('<@A>');
  });

  it('com audit log indisponível, segue o procedimento padrão', async () => {
    const { resolver, delivered } = setup();
    unavailable = true;
    resolver.submit(candidate('voice.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'voice.leave' })]);
  });

  it('expulsão do servidor não gera log de saída da call', async () => {
    const { resolver, delivered, suppressed } = setup();
    record('member_kick', { targetId: member });
    resolver.submit(candidate('voice.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([]);
    expect(suppressed).toHaveLength(1);
  });

  it('movido por moderador substitui "mudou de call"', async () => {
    const { resolver, delivered } = setup();
    record('member_move', { count: 1 });
    resolver.submit(candidate('voice.move', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'voice.moved', actor: { kind: 'user', id: moderator } })]);
  });
});

describe('resolvedor de logs: saída do servidor', () => {
  it('saída comum', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('member.leave', { subjectId: member, actor: { kind: 'user', id: member } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'member.leave' })]);
  });

  it('expulsão vira moderation.kick com o motivo', async () => {
    const { resolver, delivered } = setup();
    record('member_kick', { targetId: member, reason: 'spam' });
    resolver.submit(candidate('member.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'moderation.kick', actor: { kind: 'user', id: moderator }, values: expect.objectContaining({ reason: 'spam' }) })]);
  });

  it('banimento: só o log de banimento, nos dois ordens de chegada', async () => {
    for (const banFirst of [true, false]) {
      const { resolver, delivered } = setup();
      audit = [];
      record('member_ban_add', { targetId: member });
      const ban = candidate('moderation.ban', { subjectId: member });
      const leave = candidate('member.leave', { subjectId: member });
      for (const item of banFirst ? [ban, leave] : [leave, ban]) resolver.submit(item);
      await settle();
      expect(delivered.map((entry) => entry.key)).toEqual(['moderation.ban']);
    }
  });

  it('/kick do próprio bot mostra quem rodou o comando, não o bot', async () => {
    const { resolver, delivered, ownActions } = setup();
    record('member_kick', { targetId: member, executorId: botId });
    ownActions.recorderFor(guildId, moderator).note('kick', member);
    resolver.submit(candidate('member.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'moderation.kick', actor: { kind: 'user', id: moderator } })]);
  });

  it('/kick do bot sem leitura do audit log ainda mostra quem rodou o comando', async () => {
    const { resolver, delivered, ownActions } = setup();
    unavailable = true;
    ownActions.recorderFor(guildId, moderator).note('kick', member);
    resolver.submit(candidate('member.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'moderation.kick', actor: { kind: 'user', id: moderator } })]);
  });
});

describe('resolvedor de logs: mensagem apagada', () => {
  const deleted = (extra: Partial<LogCandidate> = {}) => candidate('message.delete', { subjectId: member, channelId, actor: { kind: 'user', id: member }, values: { author: `<@${member}>` }, ...extra });

  it('sem entrada no audit log, o próprio autor apagou: log padrão', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(deleted());
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.delete', actor: { kind: 'user', id: member } })]);
  });

  it('com entrada de moderador, vira apagada por moderador com ele no autor', async () => {
    const { resolver, delivered } = setup();
    record('message_delete', { targetId: member, channelId, count: 1 });
    resolver.submit(deleted());
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.delete_by_moderator', actor: { kind: 'user', id: moderator }, values: expect.objectContaining({ actor: `<@${moderator}>` }) })]);
  });

  it('entrada antiga e já usada não torna a exclusão do próprio autor em ação de moderador', async () => {
    const { resolver, delivered } = setup();
    record('message_delete', { targetId: member, channelId, count: 1 });
    resolver.submit(deleted());
    await settle();
    clock += 60_000;
    resolver.submit(deleted({ at: clock }));
    await settle();
    expect(delivered.map((entry) => entry.key)).toEqual(['message.delete_by_moderator', 'message.delete']);
  });

  it('a contagem agregada do audit log explica a segunda exclusão do moderador', async () => {
    const { resolver, delivered } = setup();
    const entry = record('message_delete', { targetId: member, channelId, count: 1 });
    resolver.submit(deleted());
    await settle();
    clock += 3_000;
    audit = audit.map((item) => (item.id === entry.id ? { ...item, count: 2 } : item));
    resolver.submit(deleted({ at: clock }));
    await settle();
    expect(delivered.map((item) => item.key)).toEqual(['message.delete_by_moderator', 'message.delete_by_moderator']);
  });

  it('autor desconhecido (mensagem fora do cache) segue o log padrão, sem afirmar quem apagou', async () => {
    const { resolver, delivered } = setup();
    record('message_delete', { targetId: member, channelId, count: 1 });
    resolver.submit(candidate('message.delete', { channelId, values: {} }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.delete', actor: { kind: 'unknown' } })]);
  });

  it('limpeza em massa pelo /clear mostra quem rodou o comando', async () => {
    const { resolver, delivered, ownActions } = setup();
    record('message_bulk_delete', { targetId: channelId, channelId, executorId: botId, count: 10 });
    ownActions.recorderFor(guildId, moderator).note('clear', channelId);
    resolver.submit(candidate('message.bulk_delete', { channelId, values: { count: '10' } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.bulk_delete', actor: { kind: 'user', id: moderator } })]);
  });
});

describe('resolvedor de logs: cargos gerenciados e aplicativos', () => {
  const botRole = (key: 'role.create' | 'role.delete') => candidate(key, { roleId: '555000000000000001', values: { role: '<@&555000000000000001>', name: 'Helper' }, meta: { managed: true, botId } });

  it('cargo do aplicativo apagado: o autor é o Discord e a causa vem do audit log', async () => {
    const { resolver, delivered } = setup();
    record('member_kick', { targetId: botId });
    resolver.submit(botRole('role.delete'));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'role.delete', actor: { kind: 'discord' }, values: expect.objectContaining({ cause: `Aplicativo removido por <@${moderator}>` }) })]);
  });

  it('cargo do aplicativo apagado sem evidência de quem removeu: só diz que o aplicativo saiu', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(botRole('role.delete'));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ actor: { kind: 'discord' }, values: expect.objectContaining({ cause: 'O aplicativo saiu do servidor.' }) })]);
  });

  it.each([true, false])('cargo criado junto com o aplicativo entra no log do aplicativo (aplicativo primeiro: %s)', async (appFirst) => {
    const { resolver, delivered } = setup();
    record('bot_add', { targetId: botId });
    const app = candidate('app.add', { subjectId: botId, values: { member: `<@${botId}>` } });
    const role = botRole('role.create');
    for (const item of appFirst ? [app, role] : [role, app]) resolver.submit(item);
    await settle();
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toEqual(expect.objectContaining({ key: 'app.add', actor: { kind: 'user', id: moderator }, values: expect.objectContaining({ role: '<@&555000000000000001>' }) }));
  });

  it('cargo gerenciado dado a um membro (impulso) tem o Discord como autor, sem consultar o audit log', async () => {
    const { resolver, delivered } = setup();
    unavailable = true;
    resolver.submit(candidate('member.role_add', { subjectId: member, meta: { managed: true } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'member.role_add', actor: { kind: 'discord' } })]);
  });

  it('cargo comum dado por moderador mostra o moderador', async () => {
    const { resolver, delivered } = setup();
    record('member_role_update', { targetId: member });
    resolver.submit(candidate('member.role_add', { subjectId: member, meta: { managed: false } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ actor: { kind: 'user', id: moderator } })]);
  });
});

describe('resolvedor de logs: castigo', () => {
  it('castigo que terminou sozinho vira "terminou", com o membro como autor', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('moderation.untimeout', { subjectId: member, actor: { kind: 'user', id: member }, meta: { previousUntil: clock - 500 } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'moderation.timeout_expired', actor: { kind: 'user', id: member } })]);
  });

  it('castigo removido por moderador antes do fim mostra o moderador', async () => {
    const { resolver, delivered } = setup();
    record('member_update', { targetId: member, changes: ['communication_disabled_until'] });
    resolver.submit(candidate('moderation.untimeout', { subjectId: member, meta: { previousUntil: clock + 600_000 } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'moderation.untimeout', actor: { kind: 'user', id: moderator } })]);
  });

  it('apelido e castigo no mesmo instante não se confundem', async () => {
    const { resolver, delivered } = setup();
    record('member_update', { targetId: member, executorId: moderator, changes: ['communication_disabled_until'] });
    resolver.submit(candidate('member.nickname_changed', { subjectId: member, actor: { kind: 'user', id: member } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'member.nickname_changed', actor: { kind: 'user', id: member } })]);
  });
});

describe('resolvedor de logs: robustez', () => {
  it('evento sem regra sai na hora', () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('member.join', { subjectId: member }));
    expect(delivered).toHaveLength(1);
    expect(resolver.pendingCount()).toBe(0);
  });

  it('regra que falha cai no procedimento padrão e avisa o logger', async () => {
    const { resolver, delivered, errors } = setup({ 'voice.leave': async () => { throw new Error('falhou'); } });
    resolver.submit(candidate('voice.leave', { subjectId: member }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'voice.leave' })]);
    expect(errors).toEqual(['voice.leave']);
  });

  it('o desligamento cancela o que ainda espera a janela', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('voice.leave', { subjectId: member }));
    resolver.stop();
    await settle();
    expect(delivered).toEqual([]);
  });
});

describe('resolvedor de logs: convites', () => {
  const invite = (meta?: Record<string, number>) => candidate('invite.delete', { channelId, values: { code: 'abc' }, ...(meta ? { meta } : {}) });

  it('passou do prazo guardado na criação: convite expirado, sem autor', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(invite({ expiresAt: clock - 1_000 }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'invite.expired', actor: { kind: 'discord' } })]);
  });

  it('exclusão manual com entrada no audit log segue como convite excluído, com o responsável', async () => {
    const { resolver, delivered } = setup();
    record('invite_delete');
    resolver.submit(invite({ expiresAt: clock + 3_600_000, maxUses: 5 }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'invite.delete', actor: { kind: 'user', id: moderator } })]);
  });

  it('sem audit log, antes do prazo e com limite de usos: convite esgotado', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(invite({ expiresAt: clock + 3_600_000, maxUses: 5 }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'invite.exhausted', values: expect.objectContaining({ maxUses: '5' }) })]);
  });

  it('audit log indisponível não autoriza dizer "esgotado"', async () => {
    const { resolver, delivered } = setup();
    unavailable = true;
    resolver.submit(invite({ maxUses: 5 }));
    await settle();
    expect(delivered.map((entry) => entry.key)).toEqual(['invite.delete']);
  });

  it('convite desconhecido, sem entrada no audit log, continua como excluído', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(invite());
    await settle();
    expect(delivered.map((entry) => entry.key)).toEqual(['invite.delete']);
  });
});

describe('resolvedor de logs: servidor alterado', () => {
  it('nome e foto trocados juntos, numa só entrada do audit log, ficam os dois com o responsável', async () => {
    const { resolver, delivered } = setup();
    record('guild_update', { targetId: guildId, changes: ['name', 'icon_hash'] });
    resolver.submit(candidate('server.name_update', { values: { before: 'A', after: 'B' } }));
    resolver.submit(candidate('server.icon_update', { values: { before: 'x', after: 'y' } }));
    await settle();
    expect(delivered.map((entry) => [entry.key, entry.actor])).toEqual([
      ['server.name_update', { kind: 'user', id: moderator }],
      ['server.icon_update', { kind: 'user', id: moderator }],
    ]);
  });

  it('a chave certa decide: mudança de descrição não leva o autor de uma troca de nome', async () => {
    const { resolver, delivered } = setup();
    record('guild_update', { targetId: guildId, changes: ['name'] });
    resolver.submit(candidate('server.description_update', { values: { before: 'a', after: 'b' } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'server.description_update', actor: { kind: 'unknown' } })]);
  });
});

describe('resolvedor de logs: tópico alterado', () => {
  const thread = '1422623678205657170';
  const archived = (extra: Partial<LogCandidate> = {}) => candidate('thread.update', { subjectId: thread, values: { thread: `<#${thread}>`, changes: 'Arquivado: não → sim' }, meta: { archiveOnly: true }, ...extra });

  it('só "Arquivado" e nenhuma entrada no audit log: arquivamento do próprio Discord, sem log', async () => {
    const { resolver, delivered, suppressed } = setup();
    resolver.submit(archived());
    await settle();
    expect(delivered).toEqual([]);
    expect(suppressed).toEqual(['tópico arquivado ou desarquivado pelo próprio Discord']);
  });

  it('só "Arquivado" com o audit log indisponível: também não vira log', async () => {
    const { resolver, delivered } = setup();
    unavailable = true;
    resolver.submit(archived());
    await settle();
    expect(delivered).toEqual([]);
  });

  it('só "Arquivado" com entrada thread_update que mexeu em archived: vira log com o responsável', async () => {
    const { resolver, delivered } = setup();
    record('thread_update', { targetId: thread, changes: ['archived'] });
    resolver.submit(archived());
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'thread.update', actor: { kind: 'user', id: moderator } })]);
  });

  it('entrada do audit log de outra mudança não conta para um arquivamento', async () => {
    const { resolver, delivered } = setup();
    record('thread_update', { targetId: thread, changes: ['name'] });
    resolver.submit(archived());
    await settle();
    expect(delivered).toEqual([]);
  });

  it('outras mudanças continuam virando log, mesmo sem o audit log', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('thread.update', { subjectId: thread, values: { thread: `<#${thread}>`, changes: 'Nome: a → b' } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'thread.update', actor: { kind: 'unknown' } })]);
  });
});

describe('resolvedor de logs: webhooks', () => {
  it('a entrada mais recente do audit log decide se foi criado, alterado ou apagado', async () => {
    const { resolver, delivered } = setup();
    record('webhook_create', { createdAt: clock - 5_000, executorId: '111', channelId });
    record('webhook_delete', { createdAt: clock - 100, channelId });
    resolver.submit(candidate('webhook.update', { channelId, values: { channel: `<#${channelId}>` } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'webhook.delete', actor: { kind: 'user', id: moderator } })]);
  });

  it('webhook criado pelo bot para um envio do painel: credita quem pediu o envio', async () => {
    const requester = '555555555555555555';
    const { resolver, delivered, ownActions } = setup();
    ownActions.recorderFor(guildId, requester).note('webhook_create', channelId);
    record('webhook_create', { createdAt: clock - 100, executorId: botId, channelId });
    resolver.submit(candidate('webhook.update', { channelId, values: { channel: `<#${channelId}>` } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'webhook.create', actor: { kind: 'user', id: requester } })]);
  });

  it('entrada de outro canal, ou sem canal conhecido, não explica a mudança deste canal', async () => {
    const { resolver, delivered } = setup();
    const otherChannel = '1422623678205657999';
    record('webhook_create', { createdAt: clock - 2_000, executorId: '111', channelId });
    // Mais recentes, mas de outro canal ou sem canal: não podem trocar o log nem o autor.
    record('webhook_delete', { createdAt: clock - 100, channelId: otherChannel });
    record('webhook_update', { createdAt: clock - 50, executorId: '222' });
    resolver.submit(candidate('webhook.update', { channelId, values: { channel: `<#${channelId}>` } }));
    resolver.submit(candidate('webhook.update', { channelId: otherChannel, values: { channel: `<#${otherChannel}>` } }));
    await settle();
    expect(delivered).toEqual([
      expect.objectContaining({ key: 'webhook.create', actor: { kind: 'user', id: '111' } }),
      expect.objectContaining({ key: 'webhook.delete', actor: { kind: 'user', id: moderator } }),
    ]);
  });

  it('sem entrada ou sem audit log: aviso genérico, sem afirmar o que foi', async () => {
    const { resolver, delivered } = setup();
    resolver.submit(candidate('webhook.update', { channelId, values: { channel: `<#${channelId}>` } }));
    unavailable = true;
    resolver.submit(candidate('webhook.update', { channelId, values: { channel: `<#${channelId}>` } }));
    await settle();
    expect(delivered.map((entry) => entry.key)).toEqual(['webhook.update', 'webhook.update']);
  });
});


describe('resolvedor de logs: fixar mensagem', () => {
  const otherChannel = '1422623678205657999';
  const pin = (extra: Partial<LogCandidate> = {}) => candidate('message.pin', { channelId, meta: { authorId: member }, values: { channel: `<#${channelId}>` }, ...extra });

  it('casa a entrada pelo canal e pelo autor da mensagem', async () => {
    const { resolver, delivered } = setup();
    record('message_pin', { channelId, targetId: member, createdAt: clock - 1_000 });
    // Mais recentes, mas de outro canal ou de outro autor.
    record('message_pin', { channelId: otherChannel, targetId: member, executorId: '222', createdAt: clock - 100 });
    record('message_pin', { channelId, targetId: '333', executorId: '444', createdAt: clock - 50 });
    resolver.submit(pin());
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.pin', actor: { kind: 'user', id: moderator } })]);
  });

  it('só entrada de outro canal: autor não identificado', async () => {
    const { resolver, delivered } = setup();
    record('message_unpin', { channelId: otherChannel, targetId: member });
    resolver.submit(candidate('message.unpin', { channelId, meta: { authorId: member } }));
    await settle();
    expect(delivered).toEqual([expect.objectContaining({ key: 'message.unpin', actor: { kind: 'unknown' } })]);
  });
});
