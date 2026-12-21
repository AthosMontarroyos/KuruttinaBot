import { EventEmitter } from 'node:events';
import { ChannelType, Collection, Events, type Client } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogConfig, type LogConfig } from '../apps/bot/src/application/logs/config.js';
import { createOwnActions } from '../apps/bot/src/application/logs/ownActions.js';
import type { LogCandidate } from '../apps/bot/src/application/logs/types.js';
import { registerLogEvents } from '../apps/bot/src/events/logs/logEvents.js';
import type { AttachmentCopier } from '../apps/bot/src/infrastructure/discord/logs/attachmentCopier.js';
import type { BeforeAfterImages } from '../apps/bot/src/infrastructure/discord/logs/beforeAfterImage.js';
import type { MessageStore, StoredMessage } from '../apps/bot/src/infrastructure/discord/logs/messageStore.js';
import { overwriteChanges, rolePermissionChanges } from '../apps/bot/src/infrastructure/discord/logs/permissionNames.js';

const guildId = '1422623678205657160';
const userId = '666948364507545600';
const botUserId = '1000000000000000001';

function setup(attachments: AttachmentCopier = noAttachments, guilds: Array<{ id: string; members: { cache: Map<string, unknown> } }> = [], logChannel = '', pictures?: BeforeAfterImages, destination: (guildId: string) => string | null = () => null) {
  const client = new EventEmitter() as unknown as Client;
  Object.assign(client, { user: { id: botUserId }, guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) } });
  const submitted: LogCandidate[] = [];
  const config = { destination: async (guildId: string) => destination(guildId), isActive: async () => true, isLogChannel: async (_guildId: string, channelId: string) => channelId === logChannel, guildsWith: async () => new Set<string>() };
  registerLogEvents(client, { submit: (candidate) => submitted.push(candidate), stop: () => undefined, pendingCount: () => 0 }, config, attachments, undefined, pictures);
  const emit = async (event: string, ...args: unknown[]) => {
    (client as unknown as EventEmitter).emit(event, ...args);
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  };
  return { submitted, emit, client };
}

const noAttachments: AttachmentCopier = { collect: async () => ({ files: [], description: '' }) };

const roles = (...items: Array<{ id: string; name?: string; managed?: boolean }>) => ({ cache: new Map(items.map((role) => [role.id, { managed: false, ...role }])) });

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
    const after = { ...before, roles: roles({ id: '1' }, { id: '2', name: 'Helper', managed: true }) };
    await emit(Events.GuildMemberUpdate, before, after);
    expect(submitted).toEqual([expect.objectContaining({ key: 'member.role_add', roleId: '2', meta: { managed: true }, values: { member: `<@${userId}>`, role: '**Helper**' } })]);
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

  it('apagar um log do próprio bot não gera log, nem quando a mensagem já saiu do cache', async () => {
    const { submitted, emit } = setup(noAttachments, [], '77');
    const partial = { guildId, channelId: '77', id: '9', partial: true, content: null, author: null, attachments: new Map() };
    await emit(Events.MessageDelete, partial);
    await emit(Events.MessageDelete, { ...partial, partial: false, content: 'x', author: { id: botUserId } });
    await emit(Events.MessageBulkDelete, new Collection([['1', partial]]), { id: '77', guildId });
    expect(submitted).toEqual([]);
    // Mensagem de outra pessoa num canal de log continua registrada.
    await emit(Events.MessageDelete, { ...partial, partial: false, content: 'oi', author: { id: userId } });
    expect(submitted.map((candidate) => candidate.key)).toEqual(['message.delete']);
    submitted.length = 0;
    await emit(Events.MessageDelete, { ...partial, channelId: '3' });
    await emit(Events.MessageBulkDelete, new Collection([['1', partial]]), { id: '3', guildId });
    await new Promise((resolve) => setImmediate(resolve));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['message.delete', 'message.bulk_delete']);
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

  it('voz: entrar, sair, mudar, silenciar por moderador e transmitir; o silêncio do próprio usuário é outro evento', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const state = (channelId: string | null, extra: Record<string, unknown> = {}) => ({ id: userId, guild, channelId, channel: null, serverMute: false, serverDeaf: false, streaming: false, suppress: false, requestToSpeakTimestamp: null, ...extra });
    await emit(Events.VoiceStateUpdate, state(null), state('10'));
    await emit(Events.VoiceStateUpdate, state('10'), state(null));
    await emit(Events.VoiceStateUpdate, state('10'), state('11'));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { serverMute: true }));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { streaming: true }));
    await emit(Events.VoiceStateUpdate, state('10'), state('10', { selfMute: true }));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['voice.join', 'voice.leave', 'voice.move', 'voice.muted', 'voice.stream_start', 'voice.self_muted']);
    expect(submitted[3]).toMatchObject({ key: 'voice.muted', values: { member: `<@${userId}>`, channel: '<#10>' } });
  });

  it('entrar ou sair da call não vira silêncio removido, mesmo com o estado anterior vazio', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const state = (channelId: string | null, mute: boolean | null) => ({ id: userId, guild, channelId, channel: null, serverMute: mute, serverDeaf: mute, streaming: false, suppress: false, requestToSpeakTimestamp: null });
    await emit(Events.VoiceStateUpdate, state(null, null), state('10', false));
    await emit(Events.VoiceStateUpdate, state('10', true), state(null, null));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['voice.join', 'voice.leave']);
    await emit(Events.VoiceStateUpdate, state('10', true), state('10', false));
    expect(submitted.slice(2).map((candidate) => candidate.key)).toEqual(['voice.unmuted', 'voice.undeafened']);
    await emit(Events.VoiceStateUpdate, state('10', false), state('10', true));
    expect(submitted.slice(4).map((candidate) => candidate.key)).toEqual(['voice.muted', 'voice.deafened']);
  });

  it('silêncio escolhido pelo próprio usuário: microfone e áudio, sem log duplicado ao desativar o áudio', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    const state = (selfMute: boolean, selfDeaf: boolean) => ({ id: userId, guild, channelId: '10', channel: null, serverMute: false, serverDeaf: false, selfMute, selfDeaf, streaming: false, suppress: false, requestToSpeakTimestamp: null });
    await emit(Events.VoiceStateUpdate, state(false, false), state(true, false));
    await emit(Events.VoiceStateUpdate, state(true, false), state(false, false));
    // Desativar o áudio liga o silêncio do microfone junto: só um log.
    await emit(Events.VoiceStateUpdate, state(false, false), state(true, true));
    await emit(Events.VoiceStateUpdate, state(true, true), state(false, false));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['voice.self_muted', 'voice.self_unmuted', 'voice.self_deafened', 'voice.self_undeafened']);
    expect(submitted[0]).toMatchObject({ actor: { kind: 'user', id: userId }, values: { channel: '<#10>' } });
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

  it('palco: em canal de voz comum a mudança de supressão não vira log de palco', async () => {
    const { submitted, emit } = setup();
    const state = (suppress: boolean) => ({ id: userId, guild: { id: guildId }, channelId: '10', channel: { type: ChannelType.GuildVoice }, serverMute: false, serverDeaf: false, streaming: false, suppress, requestToSpeakTimestamp: null });
    await emit(Events.VoiceStateUpdate, state(true), state(false));
    expect(submitted).toEqual([]);
  });

  it('figurinha alterada lista nome, emoji relacionado e descrição que mudaram; sem mudança não gera log', async () => {
    const { submitted, emit } = setup();
    const sticker = (name: string, tags: string | null, description: string | null) => ({ id: '55', guildId, name, tags, description });
    await emit(Events.GuildStickerUpdate, sticker('RT', 'face_with_raised_eyebrow', null), sticker('RT2', 'smile', 'TE'));
    await emit(Events.GuildStickerUpdate, sticker('RT', 'smile', 'TE'), sticker('RT', 'smile', 'TE'));
    expect(submitted).toEqual([expect.objectContaining({
      key: 'sticker.update',
      subjectId: '55',
      values: { name: 'RT2', changes: 'Nome: RT → RT2\nEmoji relacionado: :face_with_raised_eyebrow: → :smile:\nDescrição: nenhum → TE' },
    })]);
  });

  it('convite apagado leva o prazo e o limite guardados na criação; convite desconhecido segue sem eles', async () => {
    const { submitted, emit } = setup();
    const guild = { id: guildId };
    await emit(Events.InviteCreate, { code: 'abc', guild, channelId: '10', expiresTimestamp: 5_000, maxUses: 3, inviter: null });
    await emit(Events.InviteDelete, { code: 'abc', guild, channelId: '10' });
    await emit(Events.InviteDelete, { code: 'abc', guild, channelId: '10' });
    const deletes = submitted.filter((candidate) => candidate.key === 'invite.delete');
    expect(deletes[0]).toMatchObject({ meta: { expiresAt: 5_000, maxUses: 3 } });
    expect(deletes[1]?.meta).toBeUndefined();
  });

  it('cargo de aplicativo traz o id do bot para casar com o log do aplicativo', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildRoleCreate, { id: '55', name: 'Helper', colors: { primaryColor: 0 }, managed: true, tags: { botId: botUserId }, guild: { id: guildId } });
    expect(submitted).toEqual([expect.objectContaining({ key: 'role.create', subjectId: botUserId, meta: { managed: true, botId: botUserId } })]);
  });

  it('mudança de cor do cargo usa a cor principal', async () => {
    const { submitted, emit } = setup();
    const role = { id: '56', name: 'Staff', hoist: false, mentionable: false, permissions: { bitfield: 0n }, guild: { id: guildId } };
    await emit(Events.GuildRoleUpdate, { ...role, colors: { primaryColor: 0 } }, { ...role, colors: { primaryColor: 0x722f37 } });
    expect(submitted).toEqual([expect.objectContaining({ key: 'role.update', values: expect.objectContaining({ changes: 'Cor: Padrão → #722f37' }) })]);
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
    registerLogEvents(client, { submit, stop: () => undefined, pendingCount: () => 0 }, { destination: async () => null, isActive: async () => false, isLogChannel: async () => false, guildsWith: async () => new Set<string>() }, noAttachments);
    (client as unknown as EventEmitter).emit(Events.GuildBanAdd, { guild: { id: guildId }, user: { id: userId }, reason: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('permissões em português', () => {
  it('agrupa as permissões de canal pelo estado novo e só cita o anterior quando havia regra', () => {
    const manage = 1n << 4n;
    const view = 1n << 10n;
    const send = 1n << 11n;
    const attach = 1n << 15n;
    expect(overwriteChanges({ allow: 0n, deny: 0n }, { allow: manage | view, deny: 0n })).toEqual(['{emoji:sucess} **Permitidas:** Gerenciar canais, Ver canal']);
    expect(overwriteChanges({ allow: 0n, deny: 0n }, { allow: view, deny: send })).toEqual(['{emoji:sucess} **Permitidas:** Ver canal', '{emoji:error} **Negadas:** Enviar mensagens']);
    expect(overwriteChanges({ allow: view, deny: send }, { allow: send, deny: attach })).toEqual([
      '{emoji:sucess} **Permitidas:** Enviar mensagens (antes negada)',
      '{emoji:error} **Negadas:** Anexar arquivos',
      '{emoji:neutral} **Neutras:** Ver canal (antes permitida)',
    ]);
    expect(overwriteChanges({ allow: view, deny: 0n }, { allow: view, deny: 0n })).toEqual([]);
  });

  it('lista as permissões de cargo que mudaram, permitidas e removidas', () => {
    expect(rolePermissionChanges(1n << 13n, 0n)).toEqual(['{emoji:error} **Removidas:** Gerenciar mensagens']);
    expect(rolePermissionChanges(1n << 13n, (1n << 13n) | (1n << 10n) | (1n << 4n))).toEqual(['{emoji:sucess} **Permitidas:** Gerenciar canais, Ver canal']);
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
    const config = createLogConfig({ guildLogs: { list, enabledGuilds: async () => [] } }, () => undefined, () => clock);
    const [first, second] = await Promise.all([config.destination(guildId, 'member.join'), config.destination(guildId, 'member.leave')]);
    expect(first).toBe('1');
    expect(second).toBeNull();
    expect(await config.destination(guildId, 'voice.join')).toBeNull();
    expect(await config.isLogChannel(guildId, '1')).toBe(true);
    expect(await config.isLogChannel(guildId, '2')).toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
    clock = 31_000;
    await config.isActive(guildId);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('servidores com certos logs ligados: uma consulta, e falha vira null com aviso', async () => {
    const onFailure = vi.fn();
    const enabledGuilds = vi.fn(async () => [guildId]);
    const config = createLogConfig({ guildLogs: { list: async () => [], enabledGuilds } }, onFailure);
    expect(await config.guildsWith(['server.template_create'])).toEqual(new Set([guildId]));
    expect(enabledGuilds).toHaveBeenCalledWith(['server.template_create']);
    enabledGuilds.mockRejectedValueOnce(new Error('banco fora'));
    expect(await config.guildsWith(['server.template_create'])).toBeNull();
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('falha de leitura desliga os logs por pouco tempo e avisa, sem lançar', async () => {
    let clock = 0;
    const onFailure = vi.fn();
    const list = vi.fn(async () => { throw new Error('banco fora'); });
    const config = createLogConfig({ guildLogs: { list, enabledGuilds: async () => [] } }, onFailure, () => clock);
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

  it('mensagem apagada leva as imagens recuperadas, a descrição dos anexos e a resposta', async () => {
    const files = [{ name: 'foto.png', data: new Uint8Array([1, 2, 3]) }];
    const { submitted, emit } = setup({ collect: async () => ({ files, description: 'foto.png · 3 B · imagem anexada abaixo, oculta' }) });
    await emit(Events.MessageDelete, { guildId, channelId: '3', id: '9', partial: false, content: '', author: { id: userId }, attachments: new Map(), reference: { messageId: '7', channelId: '3' } });
    expect(submitted).toEqual([expect.objectContaining({
      key: 'message.delete',
      files,
      values: expect.objectContaining({ content: 'Sem texto', attachments: 'foto.png · 3 B · imagem anexada abaixo, oculta', replyTo: `[Ir para a mensagem](https://discord.com/channels/${guildId}/3/7)` }),
    })]);
  });
});

describe('anexos guardados ao chegar', () => {
  function build(destination: string | null, logChannel = '') {
    const client = new EventEmitter() as unknown as Client;
    Object.assign(client, { user: { id: botUserId }, guilds: { cache: new Map() } });
    const keep = vi.fn(async () => undefined);
    const config = { destination: async (_guild: string, key: string) => (key === 'message.delete' ? destination : null), isActive: async () => true, isLogChannel: async (_guild: string, channel: string) => channel === logChannel, guildsWith: async () => new Set<string>() };
    registerLogEvents(client, { submit: () => undefined, stop: () => undefined, pendingCount: () => 0 }, config, { ...noAttachments, keep });
    const emit = async (...args: unknown[]) => {
      (client as unknown as EventEmitter).emit(Events.MessageCreate, ...args);
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    };
    return { keep, emit };
  }
  const withFile = (extra: object = {}) => ({ id: '9', guildId, channelId: '3', author: { id: userId }, attachments: new Map([['a1', { id: 'a1' }]]), ...extra });

  it('guarda só com o log de mensagem apagada ligado, fora dos canais de log e fora das mensagens do próprio bot', async () => {
    const on = build('555', '4');
    await on.emit(withFile());
    await on.emit(withFile({ channelId: '4' }));
    await on.emit(withFile({ author: { id: botUserId } }));
    await on.emit(withFile({ attachments: new Map() }));
    expect(on.keep).toHaveBeenCalledTimes(1);
    const off = build(null);
    await off.emit(withFile());
    expect(off.keep).not.toHaveBeenCalled();
  });
});

describe('cópia das mensagens no banco (texto e autor depois de um reinício)', () => {
  const author = { id: userId, bot: false };
  function build(destination: string | null = '555', logChannel = '4') {
    const client = new EventEmitter() as unknown as Client;
    Object.assign(client, { user: { id: botUserId }, guilds: { cache: new Map() } });
    const submitted: LogCandidate[] = [];
    const stored = new Map<string, StoredMessage>();
    const store = {
      keep: vi.fn((where: { guildId: string; channelId: string; messageId: string }, _createdAt: number, message: Omit<StoredMessage, 'channelId'>) => {
        stored.set(where.messageId, { ...message, channelId: where.channelId });
      }),
      take: vi.fn(async (_guild: string, messageId: string) => { const found = stored.get(messageId) ?? null; stored.delete(messageId); return found; }),
      peek: vi.fn(async (_guild: string, messageId: string) => stored.get(messageId) ?? null),
      forget: vi.fn(),
      stop: async () => undefined,
    } satisfies MessageStore;
    const config = { destination: async (_guild: string, key: string) => (key === 'message.delete' ? destination : null), isActive: async () => true, isLogChannel: async (_guild: string, channel: string) => channel === logChannel, guildsWith: async () => new Set<string>() };
    registerLogEvents(client, { submit: (candidate) => submitted.push(candidate), stop: () => undefined, pendingCount: () => 0 }, config, noAttachments, store);
    const emit = async (event: string, ...args: unknown[]) => {
      (client as unknown as EventEmitter).emit(event, ...args);
      for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
    };
    return { submitted, emit, store, stored };
  }
  const arrived = (extra: object = {}) => ({ id: '9', guildId, channelId: '3', partial: false, system: false, createdTimestamp: 1_000, content: 'oi', author, attachments: new Map(), ...extra });
  const gone = { guildId, channelId: '3', id: '9', partial: true, content: null, author: null, attachments: new Map() };

  it('guarda só com o log de mensagem apagada ligado, fora dos canais de log, sem o próprio bot e sem mensagem de sistema', async () => {
    const on = build();
    await on.emit(Events.MessageCreate, arrived());
    await on.emit(Events.MessageCreate, arrived({ id: '10', channelId: '4' }));
    await on.emit(Events.MessageCreate, arrived({ id: '11', author: { id: botUserId, bot: true } }));
    await on.emit(Events.MessageCreate, arrived({ id: '12', system: true }));
    expect(on.store.keep).toHaveBeenCalledTimes(1);
    expect(on.store.keep).toHaveBeenCalledWith({ guildId, channelId: '3', messageId: '9' }, 1_000, { authorId: userId, content: 'oi' });
    const off = build(null);
    await off.emit(Events.MessageCreate, arrived());
    expect(off.store.keep).not.toHaveBeenCalled();
  });

  it('mensagem fora do cache usa autor, texto e resposta da cópia, e a cópia sai com o log', async () => {
    const { submitted, emit, store, stored } = build();
    await emit(Events.MessageCreate, arrived({ content: 'guardada', reference: { channelId: '3', messageId: '7' } }));
    expect(store.keep.mock.calls[0]?.[2]).toEqual({ authorId: userId, content: 'guardada', replyTo: { channelId: '3', messageId: '7' } });
    await emit(Events.MessageDelete, gone);
    expect(submitted).toEqual([expect.objectContaining({
      key: 'message.delete', subjectId: userId,
      values: expect.objectContaining({ author: `<@${userId}>`, content: 'guardada', replyTo: `[Ir para a mensagem](https://discord.com/channels/${guildId}/3/7)` }),
    })]);
    expect(stored.size).toBe(0);
    // Mensagem ainda no cache de memória também tira a cópia do banco.
    await emit(Events.MessageCreate, arrived({ id: '20' }));
    await emit(Events.MessageDelete, arrived({ id: '20' }));
    expect(store.take).toHaveBeenLastCalledWith(guildId, '20');
    expect(stored.size).toBe(0);
  });

  it('sem cópia, fora do cache segue dizendo "Conteúdo indisponível" sem autor', async () => {
    const { submitted, emit } = build();
    await emit(Events.MessageDelete, gone);
    expect(submitted[0]).toMatchObject({ key: 'message.delete', values: { content: 'Conteúdo indisponível' } });
    expect(submitted[0]?.subjectId).toBeUndefined();
  });

  it('edição fora do cache usa o "antes" da cópia e regrava a cópia com o texto novo', async () => {
    const { submitted, emit, stored } = build();
    await emit(Events.MessageCreate, arrived({ content: 'antes' }));
    const after = { ...arrived({ content: 'depois' }), url: 'https://discord.com/x' };
    await emit(Events.MessageUpdate, { ...gone, content: null }, after);
    expect(submitted).toEqual([expect.objectContaining({ key: 'message.edit', values: expect.objectContaining({ before: 'antes', after: 'depois' }) })]);
    expect(stored.get('9')?.content).toBe('depois');
    await emit(Events.MessageUpdate, { ...after, content: 'depois' }, { ...after, content: 'de novo' });
    expect(submitted.map((candidate) => candidate.values['before'])).toEqual(['antes', 'depois']);
    expect(stored.get('9')?.content).toBe('de novo');
  });

  it('exclusão em massa, canal, tópico e servidor apagados esquecem as cópias', async () => {
    const { emit, store } = build();
    await emit(Events.MessageBulkDelete, new Collection([['1', gone], ['2', gone]]), { id: '3', guildId });
    await emit(Events.ChannelDelete, { id: '3', guildId, name: 'geral', type: ChannelType.GuildText, isDMBased: () => false, isThread: () => false, parent: null });
    await emit(Events.ThreadDelete, { id: '8', guildId, parentId: '3', name: 'tópico' });
    await emit(Events.GuildDelete, { id: guildId });
    expect(store.forget.mock.calls).toEqual([
      [guildId, { messageIds: ['1', '2'] }],
      [guildId, { channelId: '3' }],
      [guildId, { channelId: '8' }],
      [guildId, { all: true }],
    ]);
  });
});

describe('resposta na mensagem apagada', () => {
  const link = `[Ir para a mensagem](https://discord.com/channels/${guildId}/3/7)`;
  const deleted = (extra: object) => ({ guildId, channelId: '3', id: '9', partial: false, content: 'oi', author: { id: userId }, attachments: new Map(), reference: { messageId: '7', channelId: '3' }, ...extra });

  it('mostra o autor e o trecho da mensagem respondida, vindos do cache', async () => {
    const { submitted, emit } = setup();
    const original = { content: 'texto   da\noriginal', author: { id: '777' }, attachments: new Map(), stickers: new Map() };
    await emit(Events.MessageDelete, deleted({ channel: { messages: { cache: new Map([['7', original]]) } } }));
    expect(submitted[0]?.values['replyTo']).toBe(`<@777>: texto da original\n${link}`);
  });

  it('busca a mensagem quando não está no cache e corta texto longo', async () => {
    const { submitted, emit } = setup();
    const original = { content: 'a'.repeat(300), author: { id: '777' }, attachments: new Map(), stickers: new Map() };
    await emit(Events.MessageDelete, deleted({ fetchReference: async () => original }));
    expect(submitted[0]?.values['replyTo']).toBe(`<@777>: ${'a'.repeat(199)}…\n${link}`);
  });

  it('original apagada ou busca com erro: fica só o link', async () => {
    const { submitted, emit } = setup();
    await emit(Events.MessageDelete, deleted({ fetchReference: async () => { throw new Error('Unknown Message'); } }));
    expect(submitted[0]?.values['replyTo']).toBe(link);
  });
});

describe('perfil e servidor alterados', () => {
  const url = (name: string) => (name ? `https://cdn.discordapp.com/${name}.png` : null);
  const memberOf = (extra: object) => ({ id: userId, guild: { id: guildId, premiumSubscriptionCount: 3 }, partial: false, nickname: null, roles: roles(), communicationDisabledUntilTimestamp: null, premiumSinceTimestamp: null, avatar: null, banner: null, avatarURL: () => null, bannerURL: () => null, ...extra });

  it('foto do perfil global vai para cada servidor em que o usuário está, separada da foto do servidor', async () => {
    const other = '1422623678205657999';
    const { submitted, emit } = setup(noAttachments, [{ id: guildId, members: { cache: new Map([[userId, {}]]) } }, { id: other, members: { cache: new Map() } }]);
    const account = (avatar: string | null, username = 'ana', globalName: string | null = null) => ({ id: userId, partial: false, avatar, banner: undefined, username, globalName, avatarURL: () => url(avatar ?? ''), bannerURL: () => null });
    await emit(Events.UserUpdate, account('antiga'), account('nova'));
    expect(submitted).toEqual([expect.objectContaining({ key: 'member.avatar_update', guildId, actor: { kind: 'user', id: userId }, images: { image: url('nova'), thumbnail: url('antiga') } })]);
    await emit(Events.UserUpdate, account('nova', 'ana', 'Ana'), account('nova', 'ana2', 'Ana B'));
    expect(submitted[1]).toMatchObject({ key: 'member.name_update', values: { changes: 'Nome de usuário: ana → ana2\nNome de exibição: Ana → Ana B' } });
  });

  it('banner do perfil global não gera log: o Discord não o manda nos eventos', async () => {
    const { submitted, emit } = setup(noAttachments, [{ id: guildId, members: { cache: new Map([[userId, {}]]) } }]);
    const account = (banner: string | null) => ({ id: userId, partial: false, avatar: 'a1', banner, username: 'ana', globalName: null, avatarURL: () => url('a1'), bannerURL: () => (banner ? url(banner) : null) });
    await emit(Events.UserUpdate, account('b1'), account('b2'));
    expect(submitted).toEqual([]);
  });

  it('com o log ligado, a foto antiga e a nova vão numa imagem só, montada uma vez para todos os servidores', async () => {
    const other = '1422623678205657999';
    const off = '1422623678205657888';
    const combined = { name: 'antes-e-depois.png', data: new Uint8Array([7]) };
    const compose = vi.fn(async () => combined);
    const inGuild = { members: { cache: new Map([[userId, {}]]) } };
    const { submitted, emit } = setup(noAttachments, [{ id: guildId, ...inGuild }, { id: other, ...inGuild }, { id: off, ...inGuild }], '', { compose }, (id) => (id === off ? null : '333'));
    const account = (avatar: string | null) => ({ id: userId, partial: false, avatar, banner: undefined, username: 'ana', globalName: null, avatarURL: () => url(avatar ?? ''), bannerURL: () => null });
    await emit(Events.UserUpdate, account(null), account('nova'));
    await vi.waitFor(() => expect(submitted).toHaveLength(3));
    expect(compose).toHaveBeenCalledTimes(1);
    expect(compose).toHaveBeenCalledWith(null, url('nova'), 'square');
    expect(submitted.find((candidate) => candidate.guildId === guildId)?.images).toEqual({ image: url('nova'), combined });
    expect(submitted.find((candidate) => candidate.guildId === other)?.images?.combined).toBe(combined);
    // Servidor com o log desligado não espera a montagem nem leva a imagem.
    expect(submitted.find((candidate) => candidate.guildId === off)?.images).toEqual({ image: url('nova') });
  });

  it('montagem que falha deixa o log como antes, com a nova grande e a antiga em miniatura', async () => {
    const compose = vi.fn(async () => null);
    const { submitted, emit } = setup(noAttachments, [], '', { compose }, () => '333');
    const guild = (icon: string) => ({ id: guildId, name: 'A', icon, banner: null, splash: null, description: null, iconURL: () => url(icon), bannerURL: () => null, splashURL: () => null });
    await emit(Events.GuildUpdate, { ...guild('i1') }, { ...guild('i2') });
    await vi.waitFor(() => expect(submitted.map((candidate) => candidate.key)).toContain('server.icon_update'));
    expect(compose).toHaveBeenCalledWith(url('i1'), url('i2'), 'square');
    expect(submitted.find((candidate) => candidate.key === 'server.icon_update')?.images).toEqual({ image: url('i2'), thumbnail: url('i1') });
  });

  it('foto e banner do perfil do servidor são eventos próprios e não confundem com o global', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, memberOf({ avatar: null }), memberOf({ avatar: 'x', avatarURL: () => url('x') }));
    await emit(Events.GuildMemberUpdate, memberOf({ banner: 'b1', bannerURL: () => url('b1') }), memberOf({ banner: null }));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['member.server_avatar_update', 'member.server_banner_update']);
    expect(submitted[0]).toMatchObject({ images: { image: url('x') }, values: { before: 'Nenhuma (usava a foto global)' } });
  });

  it('membro parcial não gera foto alterada por engano', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, memberOf({ partial: true, avatar: null }), memberOf({ avatar: 'x', avatarURL: () => url('x') }));
    expect(submitted).toEqual([]);
  });

  it('impulso começa e termina', async () => {
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, memberOf({}), memberOf({ premiumSinceTimestamp: 5 }));
    await emit(Events.GuildMemberUpdate, memberOf({ premiumSinceTimestamp: 5 }), memberOf({}));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['member.boost_start', 'member.boost_end']);
    expect(submitted[0]?.values['boosts']).toBe('3');
  });

  it('servidor: um log por assunto e as configurações agrupadas em antes → depois', async () => {
    const { submitted, emit } = setup();
    const guild = (extra: object) => ({
      id: guildId, name: 'A', icon: 'i1', banner: null, splash: null, description: null, ownerId: userId, afkChannelId: null, afkTimeout: 300,
      systemChannelId: null, rulesChannelId: null, publicUpdatesChannelId: null, safetyAlertsChannelId: null, verificationLevel: 1,
      explicitContentFilter: 0, defaultMessageNotifications: 0, mfaLevel: 0, preferredLocale: 'pt-BR', vanityURLCode: null, premiumProgressBarEnabled: false,
      iconURL: () => url('i1'), bannerURL: () => null, splashURL: () => null, ...extra,
    });
    await emit(Events.GuildUpdate, guild({}), guild({ name: 'B', icon: 'i2', iconURL: () => url('i2'), description: 'Oi', verificationLevel: 3, afkTimeout: 900, vanityURLCode: 'kuru' }));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['server.name_update', 'server.icon_update', 'server.description_update', 'server.update']);
    expect(submitted[1]).toMatchObject({ images: { image: url('i2'), thumbnail: url('i1') } });
    expect(submitted[3]?.values['changes']).toBe('Tempo de inatividade: 5 min → 15 min\nNível de verificação: Baixo (e-mail verificado) → Alto (membro há mais de 10 minutos)\nLink personalizado: nenhum → discord.gg/kuru');
    await emit(Events.GuildUpdate, guild({}), guild({}));
    expect(submitted).toHaveLength(4);
  });
});

describe('tópicos, fixados, eventos, AutoMod e webhooks', () => {
  it('tópico criado, alterado e apagado', async () => {
    const { submitted, emit } = setup();
    const thread = (extra: object = {}) => ({ id: '70', guildId, parentId: '3', ownerId: userId, name: 'ideias', archived: false, locked: false, autoArchiveDuration: 1440, rateLimitPerUser: 0, ...extra });
    await emit(Events.ThreadCreate, thread(), true);
    await emit(Events.ThreadCreate, thread(), false);
    await emit(Events.ThreadUpdate, thread(), thread({ name: 'ideias 2', archived: true }));
    await emit(Events.ThreadUpdate, thread(), thread());
    await emit(Events.ThreadUpdate, thread(), thread({ archived: true }));
    await emit(Events.ThreadDelete, thread());
    expect(submitted.map((candidate) => candidate.key)).toEqual(['thread.create', 'thread.update', 'thread.update', 'thread.delete']);
    expect(submitted[0]).toMatchObject({ actor: { kind: 'user', id: userId }, subjectId: '70', values: { name: 'ideias', autoArchive: '24 horas' } });
    expect(submitted[1]?.values['changes']).toBe('Nome: ideias → ideias 2\nArquivado: não → sim');
    expect(submitted[1]?.meta).toBeUndefined();
    expect(submitted[2]?.meta).toEqual({ archiveOnly: true });
  });

  it('nomes escritos por membros entram como texto, sem link mascarado nem formatação (N7)', async () => {
    const { submitted, emit } = setup();
    const name = '[Abrir ticket](https://golpe.example) **urgente**';
    const thread = (extra: object = {}) => ({ id: '71', guildId, parentId: '3', ownerId: userId, name, archived: false, locked: false, autoArchiveDuration: 1440, rateLimitPerUser: 0, ...extra });
    await emit(Events.ThreadCreate, thread(), true);
    await emit(Events.ThreadUpdate, thread({ name: 'ideias' }), thread());
    const escaped = '\\[Abrir ticket](https://golpe.example) \\*\\*urgente\\*\\*';
    expect(submitted[0]?.values['name']).toBe(escaped);
    expect(submitted[1]?.values['changes']).toBe(`Nome: ideias → ${escaped}`);
  });

  it('mensagem fixada e desafixada; sem o estado anterior não há como saber', async () => {
    const { submitted, emit } = setup();
    const message = (pinned: boolean | null) => ({ id: '9', guildId, channelId: '3', pinned, partial: false, content: 'regras', author: { id: userId, bot: false }, url: 'https://discord.com/channels/1/3/9' });
    await emit(Events.MessageUpdate, message(false), message(true));
    await emit(Events.MessageUpdate, message(true), message(false));
    await emit(Events.MessageUpdate, message(null), message(true));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['message.pin', 'message.unpin']);
    expect(submitted[0]?.values).toMatchObject({ content: 'regras', author: `<@${userId}>` });
    expect(submitted[0]).toMatchObject({ channelId: '3', meta: { authorId: userId } });
  });

  it('evento agendado: criado, iniciado, encerrado e alterado', async () => {
    const { submitted, emit } = setup();
    const event = (extra: object = {}) => ({ id: '80', guildId, name: 'Cinema', description: 'filme', creatorId: userId, status: 1, entityType: 2, channelId: '10', entityMetadata: null, scheduledStartTimestamp: 1_800_000_000_000, scheduledEndTimestamp: null, ...extra });
    await emit(Events.GuildScheduledEventCreate, event());
    await emit(Events.GuildScheduledEventUpdate, event(), event({ status: 2 }));
    await emit(Events.GuildScheduledEventUpdate, event({ status: 2 }), event({ status: 3 }));
    await emit(Events.GuildScheduledEventUpdate, event(), event({ name: 'Cinema 2' }));
    await emit(Events.GuildScheduledEventUpdate, event(), event());
    await emit(Events.GuildScheduledEventDelete, event());
    expect(submitted.map((candidate) => candidate.key)).toEqual(['scheduled_event.create', 'scheduled_event.start', 'scheduled_event.end', 'scheduled_event.update', 'scheduled_event.delete']);
    expect(submitted[0]).toMatchObject({ actor: { kind: 'user', id: userId }, values: { name: 'Cinema', where: '<#10>' } });
    expect(submitted[3]?.values['changes']).toBe('Nome: Cinema → Cinema 2');
  });

  it('AutoMod: regra criada, alterada e apagada', async () => {
    const { submitted, emit } = setup();
    const rule = (extra: object = {}) => ({ id: '90', guild: { id: guildId }, name: 'Palavrões', enabled: true, creatorId: userId, triggerType: 1, triggerMetadata: { keywordFilter: ['a'] }, actions: [{ type: 1 }], exemptRoles: new Map(), exemptChannels: new Map(), ...extra });
    await emit(Events.AutoModerationRuleCreate, rule());
    await emit(Events.AutoModerationRuleUpdate, rule(), rule({ enabled: false, triggerMetadata: { keywordFilter: ['b'] } }));
    await emit(Events.AutoModerationRuleUpdate, rule(), rule());
    await emit(Events.AutoModerationRuleDelete, rule());
    expect(submitted.map((candidate) => candidate.key)).toEqual(['automod.create', 'automod.update', 'automod.delete']);
    expect(submitted[0]?.values).toMatchObject({ trigger: 'Palavras-chave', actions: 'bloquear a mensagem', state: 'ligada' });
    expect(submitted[1]?.values['changes']).toBe('Estado: ligada → desligada\nCritérios da regra (palavras, limites ou listas) foram alterados.');
  });

  it('webhooks do canal mudaram: candidato genérico, a regra descobre o que foi', async () => {
    const { submitted, emit } = setup();
    await emit(Events.WebhooksUpdate, { id: '3', guild: { id: guildId } });
    expect(submitted).toEqual([expect.objectContaining({ key: 'webhook.update', channelId: '3' })]);
  });
});

describe('convite usado na entrada e modelo do servidor', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  // A leitura de convites espera uma janela de 1 s para juntar entradas simultâneas.
  const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(1_100).then(() => undefined);
  function build(guilds: Array<Record<string, unknown>>, destination: string | null = '555', guildsWith: LogConfig['guildsWith'] = async () => new Set(guilds.map((guild) => guild.id as string))) {
    const client = new EventEmitter() as unknown as Client;
    Object.assign(client, { user: { id: botUserId }, guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) } });
    const submitted: LogCandidate[] = [];
    const config = { destination: async () => destination, isActive: async () => true, isLogChannel: async () => false, guildsWith };
    registerLogEvents(client, { submit: (candidate) => submitted.push(candidate), stop: () => undefined, pendingCount: () => 0 }, config, noAttachments);
    const emit = async (event: string, ...args: unknown[]) => {
      (client as unknown as EventEmitter).emit(event, ...args);
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    };
    return { submitted, emit, client };
  }
  const invite = (code: string, uses: number, extra: object = {}) => ({ code, uses, maxUses: 0, inviterId: '777', expiresTimestamp: null, guild: { id: guildId }, channelId: '10', ...extra });
  const guildWith = (invites: () => unknown[], extra: object = {}) => ({
    id: guildId, memberCount: 5, members: { me: { permissions: { has: () => true } }, cache: new Map() },
    invites: { fetch: async () => new Collection(invites().map((entry) => [(entry as { code: string }).code, entry])) },
    ...extra,
  });
  const joiner = (guild: unknown) => ({ id: userId, guild, user: { bot: false, createdTimestamp: 1_000_000 } });

  it('diz o convite cujos usos subiram e quem o criou', async () => {
    let uses = 0;
    const guild = guildWith(() => [invite('abc', uses), invite('xyz', 4)]);
    const { submitted, emit } = build([guild]);
    await emit(Events.InviteCreate, invite('abc', 0));
    await emit(Events.InviteCreate, invite('xyz', 4));
    uses = 1;
    await emit(Events.GuildMemberAdd, joiner(guild));
    await settle();
    expect(submitted.find((candidate) => candidate.key === 'member.join')).toMatchObject({ values: { invite: '`abc` · criado por <@777>' } });
  });

  it('último uso de um convite com limite: ele some da lista e ainda é identificado', async () => {
    const guild = guildWith(() => [invite('xyz', 4)]);
    const { submitted, emit } = build([guild]);
    await emit(Events.InviteCreate, invite('abc', 0, { maxUses: 1 }));
    await emit(Events.InviteCreate, invite('xyz', 4));
    await emit(Events.GuildMemberAdd, joiner(guild));
    await settle();
    expect(submitted.find((candidate) => candidate.key === 'member.join')?.values['invite']).toBe('`abc` · criado por <@777>');
  });

  it('nada mudou ou há ambiguidade: "não foi possível identificar"; sem permissão o campo some', async () => {
    let uses = 0;
    const guild = guildWith(() => [invite('abc', uses), invite('xyz', uses)]);
    const { submitted, emit } = build([guild]);
    await emit(Events.InviteCreate, invite('abc', 0));
    await emit(Events.InviteCreate, invite('xyz', 0));
    uses = 1;
    await emit(Events.GuildMemberAdd, joiner(guild));
    await settle();
    expect(submitted.find((candidate) => candidate.key === 'member.join')?.values['invite']).toContain('Não foi possível identificar');
    const noPermission = guildWith(() => [], { members: { me: { permissions: { has: () => false } }, cache: new Map() } });
    const second = build([noPermission]);
    await second.emit(Events.GuildMemberAdd, joiner(noPermission));
    expect(second.submitted[0]?.values['invite']).toBeUndefined();
  });

  it('entradas juntas dividem uma leitura; o horário é o da entrada, não o do envio', async () => {
    let uses = 0;
    let reads = 0;
    const guild = guildWith(() => { reads += 1; return [invite('abc', uses), invite('xyz', 4)]; });
    const { submitted, emit } = build([guild]);
    await emit(Events.InviteCreate, invite('abc', 0));
    await emit(Events.InviteCreate, invite('xyz', 4));
    uses = 2;
    const joinedAt = Date.now();
    await emit(Events.GuildMemberAdd, joiner(guild));
    await emit(Events.GuildMemberAdd, { ...joiner(guild), id: '888' });
    await settle();
    const joins = submitted.filter((candidate) => candidate.key === 'member.join');
    expect(reads).toBe(1);
    expect(joins.map((candidate) => candidate.values['invite'])).toEqual(['`abc` · criado por <@777>', '`abc` · criado por <@777>']);
    expect(joins.every((candidate) => candidate.at === joinedAt)).toBe(true);
  });

  it('entradas juntas com usos que não batem, ou uma onda de entradas: ninguém recebe convite', async () => {
    let uses = 0;
    const guild = guildWith(() => [invite('abc', uses), invite('xyz', 4)]);
    const { submitted, emit } = build([guild]);
    await emit(Events.InviteCreate, invite('abc', 0));
    await emit(Events.InviteCreate, invite('xyz', 4));
    uses = 1;
    await emit(Events.GuildMemberAdd, joiner(guild));
    await emit(Events.GuildMemberAdd, { ...joiner(guild), id: '888' });
    await settle();
    const joins = (): LogCandidate[] => submitted.filter((candidate) => candidate.key === 'member.join');
    expect(joins().map((candidate) => candidate.values['invite'])).toEqual([expect.stringContaining('Não foi possível identificar'), expect.stringContaining('Não foi possível identificar')]);
    uses = 7;
    for (let index = 0; index < 6; index += 1) await emit(Events.GuildMemberAdd, { ...joiner(guild), id: `90${index}` });
    await settle();
    expect(joins().slice(2).map((candidate) => candidate.values['invite'])).toEqual(Array(6).fill('Não foi possível identificar (muitas entradas ao mesmo tempo).'));
  });

  it('leitura que demora: o campo some, o relógio é limpo e a contagem é atualizada quando a leitura chega', async () => {
    let uses = 0;
    let release: (() => void) | undefined;
    const slow = guildWith(() => [], {
      invites: { fetch: () => new Promise((resolve) => { release = () => resolve(new Collection([['abc', invite('abc', uses)]])); }) },
    });
    const { submitted, emit } = build([slow]);
    await emit(Events.InviteCreate, invite('abc', 0));
    uses = 1;
    await emit(Events.GuildMemberAdd, joiner(slow));
    await vi.advanceTimersByTimeAsync(2_600);
    const joins = (): LogCandidate[] => submitted.filter((candidate) => candidate.key === 'member.join');
    expect(joins()).toHaveLength(1);
    expect(joins()[0]?.values['invite']).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    release?.();
    await vi.advanceTimersByTimeAsync(0);
    uses = 2;
    const fast = guildWith(() => [invite('abc', uses)]);
    await emit(Events.GuildMemberAdd, joiner(fast));
    await settle();
    expect(joins()[1]?.values['invite']).toBe('`abc` · criado por <@777>');
  });

  it('modelo do servidor: primeira leitura é só referência; criado, atualizado e apagado geram log', async () => {
    vi.useFakeTimers();
    try {
      let current: Array<{ code: string; name: string; description: string | null; updatedTimestamp: number; creatorId: string }> = [];
      const guild = { id: guildId, members: { me: { permissions: { has: () => true } }, cache: new Map() }, invites: { fetch: async () => new Collection() }, fetchTemplates: async () => new Collection(current.map((template) => [template.code, template])) };
      const { submitted, emit, client } = build([guild]);
      (client as unknown as EventEmitter).emit(Events.ClientReady);
      await vi.advanceTimersByTimeAsync(16_000);
      expect(submitted).toEqual([]);
      current = [{ code: 'tpl', name: 'Base', description: null, updatedTimestamp: 1, creatorId: userId }];
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      current = [{ code: 'tpl', name: 'Base 2', description: null, updatedTimestamp: 2, creatorId: userId }];
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      current = [{ code: 'tpl', name: 'Base 2', description: null, updatedTimestamp: 3, creatorId: userId }];
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      current = [];
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(submitted.map((candidate) => candidate.key)).toEqual(['server.template_create', 'server.template_update', 'server.template_update', 'server.template_delete']);
      expect(submitted[0]).toMatchObject({ actor: { kind: 'user', id: userId }, values: { link: 'https://discord.new/tpl' } });
      expect(submitted[1]?.values['changes']).toBe('Nome: Base → Base 2');
      expect(submitted[2]?.values['changes']).toBe('Sincronizado com a estrutura atual do servidor.');
      void emit;
    } finally {
      vi.useRealTimers();
    }
  });

  it('modelo do servidor: uma consulta ao banco por leitura e só os servidores que ligaram o log são lidos', async () => {
    vi.useFakeTimers();
    try {
      const otherId = '223456789012345678';
      const fetchWanted = vi.fn(async () => new Collection());
      const fetchOther = vi.fn(async () => new Collection());
      const member = { me: { permissions: { has: () => true } }, cache: new Map() };
      const wanted = { id: guildId, members: member, invites: { fetch: async () => new Collection() }, fetchTemplates: fetchWanted };
      const other = { id: otherId, members: member, invites: { fetch: async () => new Collection() }, fetchTemplates: fetchOther };
      const guildsWith = vi.fn(async () => new Set([guildId, '323456789012345678']));
      const { client } = build([wanted, other], '555', guildsWith);
      (client as unknown as EventEmitter).emit(Events.ClientReady);
      await vi.advanceTimersByTimeAsync(16_000);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(guildsWith).toHaveBeenCalledTimes(2);
      expect(guildsWith).toHaveBeenCalledWith(['server.template_create', 'server.template_update', 'server.template_delete']);
      expect(fetchWanted).toHaveBeenCalledTimes(2);
      expect(fetchOther).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('modelo do servidor: banco fora pula a leitura e não perde a mudança seguinte', async () => {
    vi.useFakeTimers();
    try {
      let current: Array<{ code: string; name: string; description: string | null; updatedTimestamp: number; creatorId: string }> = [];
      let databaseDown = false;
      const guild = { id: guildId, members: { me: { permissions: { has: () => true } }, cache: new Map() }, invites: { fetch: async () => new Collection() }, fetchTemplates: async () => new Collection(current.map((template) => [template.code, template])) };
      const { submitted, client } = build([guild], '555', async () => (databaseDown ? null : new Set([guildId])));
      (client as unknown as EventEmitter).emit(Events.ClientReady);
      await vi.advanceTimersByTimeAsync(16_000);
      databaseDown = true;
      current = [{ code: 'tpl', name: 'Base', description: null, updatedTimestamp: 1, creatorId: userId }];
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(submitted).toEqual([]);
      databaseDown = false;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(submitted.map((candidate) => candidate.key)).toEqual(['server.template_create']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('castigo que termina sozinho', () => {
  afterEach(() => { vi.useRealTimers(); });

  const member = (until: number | null) => ({ partial: false, id: userId, guild: { id: guildId }, nickname: null, roles: roles(), communicationDisabledUntilTimestamp: until });

  it('avisa quando o castigo visto chega ao fim, sem esperar o Discord avisar', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, member(null), member(1_000_000 + 60_000));
    expect(submitted.map((candidate) => candidate.key)).toEqual(['moderation.timeout']);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(submitted).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(submitted).toHaveLength(2);
    expect(submitted[1]).toMatchObject({ key: 'moderation.timeout_expired', subjectId: userId, actor: { kind: 'user', id: userId }, values: { member: `<@${userId}>` } });
  });

  it('castigo removido antes do fim, ou membro que saiu, não gera aviso de fim', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, member(null), member(1_060_000));
    await emit(Events.GuildMemberUpdate, member(1_060_000), member(null));
    await emit(Events.GuildMemberUpdate, member(null), member(1_090_000));
    await emit(Events.GuildMemberRemove, { id: userId, guild: { id: guildId }, user: { bot: false }, roles: roles() });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(submitted.map((candidate) => candidate.key)).toEqual(['moderation.timeout', 'moderation.untimeout', 'moderation.timeout', 'member.leave']);
  });

  it('castigo prolongado avisa só no fim novo; o Discord avisando depois não duplica', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { submitted, emit } = setup();
    await emit(Events.GuildMemberUpdate, member(null), member(1_030_000));
    await emit(Events.GuildMemberUpdate, member(1_030_000), member(1_090_000));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(submitted.filter((candidate) => candidate.key === 'moderation.timeout_expired')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(submitted.filter((candidate) => candidate.key === 'moderation.timeout_expired')).toHaveLength(1);
    await emit(Events.GuildMemberUpdate, member(1_090_000), member(null));
    expect(submitted.filter((candidate) => candidate.key === 'moderation.untimeout')).toHaveLength(0);
  });

  it('vários castigos usam um timer só e cada um avisa no seu fim, mesmo tirando o mais próximo', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { submitted, emit } = setup();
    const other = (id: string, until: number | null) => ({ ...member(until), id });
    await emit(Events.GuildMemberUpdate, other('101', null), other('101', 1_090_000));
    const timers = vi.getTimerCount();
    await emit(Events.GuildMemberUpdate, other('102', null), other('102', 1_030_000));
    await emit(Events.GuildMemberUpdate, other('103', null), other('103', 1_060_000));
    expect(vi.getTimerCount()).toBe(timers);
    await emit(Events.GuildMemberUpdate, other('102', 1_030_000), other('102', null));
    const expired = (): string[] => submitted.filter((candidate) => candidate.key === 'moderation.timeout_expired').map((candidate) => candidate.subjectId ?? '');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(expired()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(expired()).toEqual(['103']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(expired()).toEqual(['103', '101']);
  });

  it('ao ligar, retoma os castigos em andamento dos membros que o bot tem em memória', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const cache = new Map<string, unknown>([[userId, { id: userId, communicationDisabledUntilTimestamp: 1_000_000 + 10_000 }], ['2', { id: '2', communicationDisabledUntilTimestamp: null }]]);
    const { submitted, client } = setup(noAttachments, [{ id: guildId, members: { cache } }]);
    (client as unknown as EventEmitter).emit(Events.ClientReady);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(submitted).toEqual([expect.objectContaining({ key: 'moderation.timeout_expired', subjectId: userId })]);
  });
});

describe('desligamento dos logs', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('stop limpa o fim de castigo agendado e a leitura de modelos', () => {
    vi.useFakeTimers();
    const client = new EventEmitter() as unknown as Client;
    const member = { id: userId, communicationDisabledUntilTimestamp: Date.now() + 60_000 };
    const guild = { id: guildId, members: { cache: new Map([[userId, member]]) } };
    Object.assign(client, { user: { id: botUserId }, guilds: { cache: new Map([[guildId, guild]]) } });
    const config = { destination: async () => null, isActive: async () => true, isLogChannel: async () => false, guildsWith: async () => new Set<string>() };
    const logs = registerLogEvents(client, { submit: () => undefined, stop: () => undefined, pendingCount: () => 0 }, config, noAttachments);
    (client as unknown as EventEmitter).emit(Events.ClientReady, client);
    expect(vi.getTimerCount()).toBe(3);
    logs.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
