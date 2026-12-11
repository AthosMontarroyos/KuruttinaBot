import { EventEmitter } from 'node:events';
import { ChannelType, Events, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { createLogConfig } from '../apps/bot/src/application/logs/config.js';
import { createOwnActions } from '../apps/bot/src/application/logs/ownActions.js';
import type { LogCandidate } from '../apps/bot/src/application/logs/types.js';
import { registerLogEvents } from '../apps/bot/src/events/logs/logEvents.js';
import { overwriteChanges, rolePermissionChanges } from '../apps/bot/src/infrastructure/discord/logs/permissionNames.js';

const guildId = '1422623678205657160';
const userId = '666948364507545600';
const botUserId = '1000000000000000001';

function setup() {
  const client = new EventEmitter() as unknown as Client;
  Object.assign(client, { user: { id: botUserId } });
  const submitted: LogCandidate[] = [];
  const config = { destination: async () => null, isActive: async () => true };
  registerLogEvents(client, { submit: (candidate) => submitted.push(candidate), stop: () => undefined, pendingCount: () => 0 }, config);
  const emit = async (event: string, ...args: unknown[]) => {
    (client as unknown as EventEmitter).emit(event, ...args);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { submitted, emit };
}

const roles = (...items: Array<{ id: string; managed?: boolean }>) => ({ cache: new Map(items.map((role) => [role.id, { managed: false, ...role }])) });

describe('Gateway para candidatos de log', () => {
  it('membro e aplicativo entrando viram eventos diferentes', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId, memberCount: 10 };
    await emit(Events.GuildMemberAdd, { id: userId, guild, user: { bot: false, createdTimestamp: 1_000_000 } });
    await emit(Events.GuildMemberAdd, { id: botUserId, guild, user: { bot: true, createdTimestamp: 1_000_000 } });
    expect(submitted.map((candidate) => candidate.key)).toEqual(['member.join', 'app.add']);
    expect(submitted[0]).toMatchObject({ actor: { kind: 'user', id: userId }, values: { member: `<@${userId}>`, memberCount: '10' } });
    // O autor de quem adicionou o aplicativo vem do audit log, não do candidato.
    expect(submitted[1]?.actor).toBeUndefined();
  });

  it('cargo gerenciado trocado é marcado como gerenciado', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const before = { partial: false, id: userId, guild, nickname: null, roles: roles({ id: '1' }), communicationDisabledUntilTimestamp: null };
    const after = { ...before, roles: roles({ id: '1' }, { id: '2', managed: true }) };
    await emit(Events.GuildMemberUpdate, before, after);
    expect(submitted).toEqual([expect.objectContaining({ key: 'member.role_add', roleId: '2', meta: { managed: true }, values: { member: `<@${userId}>`, role: '<@&2>' } })]);
  });

  it('apelido definido, alterado e removido', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const member = (nickname: string | null) => ({ partial: false, id: userId, guild, nickname, roles: roles(), communicationDisabledUntilTimestamp: null });
    await emit(Events.GuildMemberUpdate, member(null), member('A'));
    await emit(Events.GuildMemberUpdate, member('A'), member('B'));
    await emit(Events.GuildMemberUpdate, member('B'), member(null));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['member.nickname_set', 'member.nickname_changed', 'member.nickname_reset']);
  });

  it('castigo terminado leva o fim previsto para a regra decidir se expirou', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const base = { partial: false, id: userId, guild, nickname: null, roles: roles() };
    await emit(Events.GuildMemberUpdate, { ...base, communicationDisabledUntilTimestamp: 5_000 }, { ...base, communicationDisabledUntilTimestamp: null });
    expect(submitted).toEqual([expect.objectContaining({ key: 'moderation.untimeout', meta: { previousUntil: 5_000 } })]);
  });

  it('mensagem apagada: autor, canal e texto; a do próprio bot é ignorada; fora do cache não afirma nada', async () => {
    const { submitted, emit } = setup();
    const base = { guildId, channelId: '3', id: '9', attachments: new Map() };
    await emit(Events.MessageDelete, { ...base, partial: false, content: 'oi', author: { id: userId } });
    await emit(Events.MessageDelete, { ...base, partial: false, content: 'eu', author: { id: botUserId } });
    await emit(Events.MessageDelete, { ...base, partial: true, content: null, author: null });
    expect(submitted).toHaveLength(2);
    expect(submitted[0]).toMatchObject({ key: 'message.delete', subjectId: userId, channelId: '3', values: { content: 'oi', author: `<@${userId}>` } });
    expect(submitted[1]).toMatchObject({ key: 'message.delete', values: { content: 'Conteúdo indisponível' } });
    expect(submitted[1]?.subjectId).toBeUndefined();
    expect(submitted[1]?.actor).toBeUndefined();
  });

  it('mensagem editada só quando o texto mudou e o antes é conhecido', async () => {
    const { submitted, emit } = setup();
    const message = (content: string | null) => ({ guildId, channelId: '3', id: '9', url: 'https://discord.com/x', content, author: { id: userId, bot: false } });
    await emit(Events.MessageUpdate, message('a'), message('b'));
    await emit(Events.MessageUpdate, message('a'), message('a'));
    await emit(Events.MessageUpdate, message(null), message('b'));
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ key: 'message.edit', values: { before: 'a', after: 'b' } });
  });

  it('voz: entrar, sair, mudar, silenciar por moderador e transmitir; silêncio do próprio membro não gera log', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const state = (channelId: string | null, extra: Record<string, unknown> = {}) => ({ id: userId, guild, channelId, channel: null, serverMute: false, serverDeaf: false, streaming: false, suppress: false, requestToSpeakTimestamp: null, ...extra });
    await emit(Events.VoiceStateUpdate, state(null), state('10'));
    await emit(Events.VoiceStateUpdate, state('10'), state(null));
    await emit(Events.VoiceStateUpdate, state('10'), state('11'));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { serverMute: true }));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { streaming: true }));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { selfMute: true }));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['voice.join', 'voice.leave', 'voice.move', 'voice.muted', 'voice.stream_start']);
    expect(submitted[3]).toMatchObject({ values: { kind: 'Microfone' } });
  });

  it('palco: pedir a palavra e ser aceito é autorização; subir sem pedir é entrada no palco', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const stage = { type: ChannelType.GuildStageVoice };
    const state = (suppress: boolean, requestToSpeakTimestamp: number | null) => ({ id: userId, guild, channelId: '10', channel: stage, serverMute: false, serverDeaf: false, streaming: false, suppress, requestToSpeakTimestamp });
    await emit(Events.VoiceStateUpdate, state(true, 5), state(false, null));
    await emit(Events.VoiceStateUpdate, state(true, null), state(false, null));
    await emit(Events.VoiceStateUpdate, state(false, null), state(true, null));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['voice.stage_authorized', 'voice.stage_join', 'voice.stage_leave']);
  });

  it('cargo de aplicativo traz o id do bot para casar com o log do aplicativo', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildRoleCreate, { id: '55', name: 'Helper', color: 0, managed: true, tags: { botId: botUserId }, guild: { id: guildId } });
    expect(submitted).toEqual([expect.objectContaining({ key: 'role.create', subjectId: botUserId, meta: { managed: true, botId: botUserId } })]);
  });

  it('uma falha em um tratador não derruba os outros nem lança', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberAdd, null);
    await emit(Events.GuildBanAdd, { guild: { id: guildId }, user: { id: userId }, reason: 'spam' });
    expect(submitted).toEqual([expect.objectContaining({ key: 'moderation.ban', values: { member: `<@${userId}>`, reason: 'spam' } })]);
  });

  it('servidor sem log ligado não envia nada ao resolvedor', async () => {
    const client = new EventEmitter() as unknown as Client;
    Object.assign(client, { user: { id: botUserId } });
    const submit = vi.fn();
    registerLogEvents(client, { submit, stop: () => undefined, pendingCount: () => 0 }, { destination: async () => null, isActive: async () => false });
    (client as unknown as EventEmitter).emit(Events.GuildBanAdd, { guild: { id: guildId }, user: { id: userId }, reason: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('permissões em português', () => {
  it('lista o antes e o depois de cada permissão de canal que mudou', () => {
    const view = 1n << 10n;
    const send = 1n << 11n;
    expect(overwriteChanges({ allow: 0n, deny: 0n }, { allow: view, deny: send })).toEqual(['Ver canal: Neutra → Permitida', 'Enviar mensagens: Neutra → Negada']);
    expect(overwriteChanges({ allow: view, deny: 0n }, { allow: view, deny: 0n })).toEqual([]);
  });

  it('lista as permissões de cargo que mudaram', () => {
    expect(rolePermissionChanges(1n << 13n, 0n)).toEqual(['Gerenciar mensagens: Permitida → Negada']);
  });
});

describe('cache da configuração dos logs', () => {
  it('lê uma vez dentro do prazo, usa só eventos ligados com canal e dedupe leituras simultâneas', async () => {
    let clock = 0;
    const list = vi.fn(async () => [
      { eventKey: 'member.join', enabled: true, channelId: '1' },
      { eventKey: 'member.leave', enabled: false, channelId: '1' },
      { eventKey: 'voice.join', enabled: true, channelId: null },
    ]);
    const config = createLogConfig({ guildLogs: { list } }, () => undefined, () => clock);
    const [first, second] = await Promise.all([config.destination(guildId, 'member.join'), config.destination(guildId, 'member.leave')]);
    expect(first).toBe('1');
    expect(second).toBeNull();
    expect(await config.destination(guildId, 'voice.join')).toBeNull();
    expect(list).toHaveBeenCalledTimes(1);
    clock = 31_000;
    await config.isActive(guildId);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('falha de leitura desliga os logs por pouco tempo e avisa, sem lançar', async () => {
    let clock = 0;
    const onFailure = vi.fn();
    const list = vi.fn(async () => { throw new Error('banco fora'); });
    const config = createLogConfig({ guildLogs: { list } }, onFailure, () => clock);
    expect(await config.isActive(guildId)).toBe(false);
    expect(await config.isActive(guildId)).toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledTimes(1);
    clock = 6_000;
    await config.isActive(guildId);
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe('ações próprias do bot', () => {
  it('devolve quem pediu a ação uma vez e esquece depois do prazo', () => {
    let clock = 0;
    const actions = createOwnActions(() => clock);
    actions.recorderFor(guildId, userId).note('ban', '1');
    expect(actions.take(guildId, 'ban', '1')).toBe(userId);
    expect(actions.take(guildId, 'ban', '1')).toBeUndefined();
    actions.recorderFor(guildId, userId).note('clear', '2');
    expect(actions.peek(guildId, 'clear', '2')).toBe(userId);
    expect(actions.peek(guildId, 'clear', '2')).toBe(userId);
    clock = 16_000;
    expect(actions.peek(guildId, 'clear', '2')).toBeUndefined();
  });

  it('não confunde servidores nem tipos de ação', () => {
    const actions = createOwnActions(() => 0);
    actions.recorderFor(guildId, userId).note('kick', '1');
    expect(actions.take('999', 'kick', '1')).toBeUndefined();
    expect(actions.take(guildId, 'ban', '1')).toBeUndefined();
    expect(actions.take(guildId, 'kick', '1')).toBe(userId);
  });
});
