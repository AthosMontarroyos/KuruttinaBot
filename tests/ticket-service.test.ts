import { ChannelType, PermissionFlagsBits, type GuildMember, type Guild } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '#bot/infrastructure/logging/logger.js';
import type { TicketDatabasePort, TicketRecord, TicketTypeRecord } from '../apps/bot/src/infrastructure/discord/tickets/ticketPorts.js';
import {
  createTicketService,
  formatTicketDuration,
  type TicketService,
} from '../apps/bot/src/infrastructure/discord/tickets/ticketService.js';

vi.mock('#bot/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD_ID = '666948364507545600';
const BOT_ID = '100000000000000001';
const OPENER_ID = '100000000000000002';
const OTHER_ID = '100000000000000003';
const STAFF_ROLE = '300000000000000001';
const PARENT_ID = '200000000000000001';
const CHANNEL_ID = '200000000000000010';
const NEW_CHANNEL_ID = '200000000000000011';
const THREAD_ID = '200000000000000012';
const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const AUTHOR = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];

/** Emojis das falas: os que têm alternativa Unicode viram o próprio caractere, para o botão receber um emoji real. */
const emoji = async (name: string): Promise<string> => (name === 'lock' ? '🔒' : `[${name}]`);

function makeChannel(id: string, options: { thread?: boolean; name?: string } = {}) {
  const thread = options.thread ?? false;
  return {
    id,
    name: options.name ?? 'denuncia-0001-ana',
    guildId: GUILD_ID,
    type: thread ? ChannelType.PrivateThread : ChannelType.GuildText,
    isThread: () => thread,
    isTextBased: () => true,
    send: vi.fn(async (_payload: unknown) => ({})),
    delete: vi.fn(async () => undefined),
    setName: vi.fn(async (_name: string) => undefined),
    setLocked: vi.fn(async (_locked: boolean) => undefined),
    setArchived: vi.fn(async (_archived: boolean) => undefined),
    permissionOverwrites: {
      delete: vi.fn(async (_id: string) => undefined),
      edit: vi.fn(async (_id: string, _options: unknown) => undefined),
    },
    members: {
      add: vi.fn(async (_id: string) => undefined),
      remove: vi.fn(async (_id: string) => undefined),
    },
    // Criação de tópico: o teste que precisa do tópico define o retorno com mockResolvedValue.
    threads: { create: vi.fn(async (_options: unknown): Promise<unknown> => null) },
  };
}

type FakeChannel = ReturnType<typeof makeChannel>;

function makeGuild(channels: readonly FakeChannel[] = []) {
  const byId = new Map(channels.map((channel) => [channel.id, channel] as const));
  return {
    id: GUILD_ID,
    name: 'Servidor de teste',
    memberCount: 10,
    iconURL: () => null,
    bannerURL: () => null,
    client: { user: { id: BOT_ID } },
    channels: {
      fetch: vi.fn(async (id: string) => byId.get(id) ?? null),
      create: vi.fn(async (_options: unknown) => makeChannel(NEW_CHANNEL_ID)),
    },
  };
}

type FakeGuild = ReturnType<typeof makeGuild>;

function makeMember(id: string, guild: FakeGuild, options: { staff?: boolean; manage?: boolean } = {}) {
  const roles = options.staff ? [STAFF_ROLE] : [];
  return {
    id,
    guild,
    user: {
      id,
      username: 'ana',
      displayName: 'Ana',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/a.png',
    },
    roles: { cache: new Map(roles.map((role) => [role, { id: role }] as const)) },
    permissions: { has: (flag: bigint) => options.manage === true && flag === PermissionFlagsBits.ManageChannels },
  };
}

function makeType(overrides: Partial<TicketTypeRecord> = {}): TicketTypeRecord {
  return {
    id: 1,
    name: 'Denúncia',
    enabled: true,
    mode: 'channel',
    parentId: PARENT_ID,
    staffRoleIds: [STAFF_ROLE],
    namePattern: '{tipo}-{numero}-{usuario}',
    maxOpenPerUser: 2,
    messages: {},
    version: 1,
    updatedAt: new Date(NOW),
    ...overrides,
  };
}

function makeTicket(overrides: Partial<TicketRecord> = {}): TicketRecord {
  return {
    id: 7,
    typeId: 1,
    typeName: 'Denúncia',
    number: 1,
    mode: 'channel',
    channelId: CHANNEL_ID,
    channelName: 'denuncia-0001-ana',
    openerId: OPENER_ID,
    claimedBy: null,
    status: 'open',
    createdAt: new Date(NOW - (2 * 60 + 5) * 60_000),
    closedAt: null,
    closedBy: null,
    ...overrides,
  };
}

function makeDb(type: TicketTypeRecord | null = makeType()) {
  const ticket = makeTicket();
  return {
    ticketTypes: { get: vi.fn(async (_guildId: string, _id: number) => type) },
    tickets: {
      reserve: vi.fn(async (_input: unknown) => ({ ok: true as const, ticket: makeTicket({ channelId: null, channelName: null, status: 'opening' }) })),
      markOpen: vi.fn(async (_guildId: string, id: number, channelId: string, channelName: string) => makeTicket({ id, channelId, channelName })),
      discard: vi.fn(async (_guildId: string, _id: number) => undefined),
      findByChannel: vi.fn(async () => null),
      get: vi.fn(async (_guildId: string, _id: number) => ticket),
      close: vi.fn(async (_guildId: string, id: number, closedBy: string) => makeTicket({ id, status: 'closed', closedBy, closedAt: new Date(NOW) })),
      reopen: vi.fn(async (_guildId: string, id: number) => makeTicket({ id, status: 'open' })),
      claim: vi.fn(async (_guildId: string, id: number, userId: string) => ({ ok: true as const, ticket: makeTicket({ id, claimedBy: userId }) })),
      rename: vi.fn(async (_guildId: string, id: number, channelName: string) => makeTicket({ id, channelName })),
      remove: vi.fn(async (_guildId: string, _id: number) => true),
      removeByChannel: vi.fn(async (_guildId: string, _channelId: string) => true),
    },
  };
}

type FakeDb = ReturnType<typeof makeDb>;

function build(db: FakeDb, options: { now?: () => Date; sleep?: (ms: number) => Promise<void>; getTemplate?: () => Promise<null> } = {}) {
  const logs = { submit: vi.fn((_candidate: unknown) => undefined) };
  const getTemplate = options.getTemplate ?? vi.fn(async (_guildId: string, _name: string) => null);
  const sleep = options.sleep ?? vi.fn(async (_ms: number) => undefined);
  const service: TicketService = createTicketService({
    db: db as unknown as TicketDatabasePort,
    logs,
    emoji,
    getTemplate,
    now: options.now ?? (() => new Date(NOW)),
    sleep,
  });
  return { service, logs, sleep };
}

/** Payload enviado ao canal, na última chamada de `send`. */
function sentTo(channel: FakeChannel, call = 0): Record<string, unknown> {
  return vi.mocked(channel.send).mock.calls[call]?.[0] as Record<string, unknown>;
}

function buttonsOf(payload: Record<string, unknown>): { label: string; custom_id: string; style: number }[] {
  const rows = payload.components as { components: { label: string; custom_id: string; style: number }[] }[];
  return rows.flatMap((item) => item.components);
}

describe('ticket service: abertura', () => {
  let guild: FakeGuild;
  let opener: ReturnType<typeof makeMember>;
  let channel: FakeChannel;

  beforeEach(() => {
    channel = makeChannel(NEW_CHANNEL_ID);
    guild = makeGuild([]);
    guild.channels.create.mockImplementation(async () => channel);
    opener = makeMember(OPENER_ID, guild);
  });

  it('abre no modo canal com as permissões certas, a boas-vindas com botões e as menções restritas', async () => {
    const db = makeDb();
    const { service, logs } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({ ok: true, channelId: NEW_CHANNEL_ID });
    const options = vi.mocked(guild.channels.create).mock.calls[0]?.[0] as { name: string; type: number; parent: string; permissionOverwrites: unknown[] };
    expect(options).toMatchObject({ name: 'denuncia-0001-ana', type: ChannelType.GuildText, parent: PARENT_ID });
    expect(options.permissionOverwrites).toEqual([
      { id: GUILD_ID, deny: [PermissionFlagsBits.ViewChannel] },
      { id: OPENER_ID, allow: AUTHOR },
      { id: STAFF_ROLE, allow: AUTHOR },
      { id: BOT_ID, allow: [...AUTHOR, PermissionFlagsBits.ManageChannels] },
    ]);
    expect(db.tickets.markOpen).toHaveBeenCalledWith(GUILD_ID, 7, NEW_CHANNEL_ID, 'denuncia-0001-ana');

    const payload = sentTo(channel);
    expect(payload.content).toBe(`<@${OPENER_ID}>`);
    expect(payload.allowedMentions).toEqual({ users: [OPENER_ID], roles: [STAFF_ROLE], parse: [] });
    expect(buttonsOf(payload)).toEqual([
      expect.objectContaining({ label: 'Fechar', custom_id: 'kt:tk:close:7', style: 4 }),
      expect.objectContaining({ label: 'Assumir', custom_id: 'kt:tk:claim:7', style: 2 }),
    ]);
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({
      key: 'ticket.open',
      guildId: GUILD_ID,
      actor: { kind: 'user', id: OPENER_ID },
      subjectId: OPENER_ID,
      channelId: NEW_CHANNEL_ID,
      footer: 'Ticket 7',
      values: expect.objectContaining({ ticket: `<#${NEW_CHANNEL_ID}>`, type: 'Denúncia', number: '0001', opener: `<@${OPENER_ID}>` }),
    }));
  });

  it('no modo tópico cria o tópico privado, adiciona só o autor e marca a staff na boas-vindas', async () => {
    const thread = makeChannel(THREAD_ID, { thread: true });
    const parent = makeChannel(PARENT_ID, { name: 'denuncias' });
    parent.threads.create.mockResolvedValue(thread);
    guild.channels.fetch.mockImplementation(async (id: string) => (id === PARENT_ID ? parent : null));
    const db = makeDb(makeType({ mode: 'thread' }));
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({ ok: true, channelId: THREAD_ID });
    expect(parent.threads.create).toHaveBeenCalledWith(expect.objectContaining({
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 10080,
    }));
    expect(thread.members.add).toHaveBeenCalledOnce();
    expect(thread.members.add).toHaveBeenCalledWith(OPENER_ID);
    expect(guild.channels.create).not.toHaveBeenCalled();
    expect(sentTo(thread).content).toBe(`<@&${STAFF_ROLE}> <@${OPENER_ID}>`);
    expect(sentTo(thread).allowedMentions).toEqual({ users: [OPENER_ID], roles: [STAFF_ROLE], parse: [] });
  });

  it('recusa tipo desligado ou apagado antes de reservar o número', async () => {
    const db = makeDb(makeType({ enabled: false }));
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({ ok: false, emojiName: 'search', message: 'Este tipo de ticket não existe mais ou está desligado.' });
    expect(db.tickets.reserve).not.toHaveBeenCalled();
  });

  it('o limite por pessoa lista os canais dos tickets abertos', async () => {
    const db = makeDb();
    db.tickets.reserve.mockResolvedValue({ ok: false as const, code: 'limit' as const, openChannelIds: ['111111111111111111', '222222222222222222'] } as never);
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({
      ok: false,
      emojiName: 'warning',
      message: 'Você já tem 2 ticket(s) aberto(s) deste tipo: <#111111111111111111>, <#222222222222222222>.',
    });
    expect(guild.channels.create).not.toHaveBeenCalled();
  });

  it('o limite do servidor vira a mensagem de pedir à equipe para fechar tickets', async () => {
    const db = makeDb();
    db.tickets.reserve.mockResolvedValue({ ok: false as const, code: 'guild_limit' as const } as never);
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({
      ok: false,
      emojiName: 'warning',
      message: 'Este servidor chegou ao limite de tickets abertos. Peça para a equipe fechar alguns.',
    });
  });

  it('falha de criação descarta a reserva e explica a permissão que falta', async () => {
    const db = makeDb();
    guild.channels.create.mockRejectedValueOnce(Object.assign(new Error('Missing Permissions'), { code: 50013 }));
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({
      ok: false,
      emojiName: 'ops',
      message: 'Não tenho permissão para criar o ticket. Confira minhas permissões na categoria ou no canal.',
    });
    expect(db.tickets.discard).toHaveBeenCalledWith(GUILD_ID, 7);
    expect(db.tickets.markOpen).not.toHaveBeenCalled();
  });

  it('categoria apagada ou cheia vira a mensagem de avisar a equipe', async () => {
    const db = makeDb();
    guild.channels.create.mockRejectedValueOnce(Object.assign(new Error('Maximum number of channels'), { code: 30013 }));
    const { service } = build(db);

    const result = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(result).toEqual({ ok: false, emojiName: 'ops', message: 'A categoria dos tickets não existe mais ou está cheia. Avise a equipe.' });
    expect(db.tickets.discard).toHaveBeenCalledWith(GUILD_ID, 7);
  });

  it('segundo clique enquanto a abertura está em andamento é recusado na hora', async () => {
    const db = makeDb();
    let release: (value: TicketTypeRecord) => void = () => undefined;
    db.ticketTypes.get.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const { service } = build(db);
    const first = service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    const second = await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });
    release(makeType());
    await first;

    expect(second).toEqual({ ok: false, emojiName: 'coffee', message: 'Já estou abrindo o seu ticket. Aguarde um instante.' });
  });

  it('a mesma pessoa só abre de novo depois de 10 s; o servidor aceita 10 aberturas por janela', async () => {
    let current = NOW;
    const db = makeDb();
    const { service } = build(db, { now: () => new Date(current) });
    const member = () => opener as unknown as GuildMember;

    expect((await service.open({ guild: guild as unknown as Guild, opener: member(), typeId: 1, actorId: OPENER_ID })).ok).toBe(true);
    current = NOW + 5_000;
    expect(await service.open({ guild: guild as unknown as Guild, opener: member(), typeId: 1, actorId: OPENER_ID })).toEqual({
      ok: false,
      emojiName: 'warning',
      message: 'Você abriu um ticket há pouco. Espere 10 segundos para abrir outro.',
    });
    current = NOW + 10_000;
    expect((await service.open({ guild: guild as unknown as Guild, opener: member(), typeId: 1, actorId: OPENER_ID })).ok).toBe(true);

    // Dez pessoas diferentes abrem nesta janela: a décima primeira espera.
    current = NOW + 60_000;
    for (let index = 0; index < 10; index += 1) {
      const other = makeMember(`40000000000000${String(index).padStart(3, '0')}`, guild);
      expect((await service.open({ guild: guild as unknown as Guild, opener: other as unknown as GuildMember, typeId: 1, actorId: other.id })).ok).toBe(true);
    }
    const extra = makeMember('400000000000000999', guild);
    expect(await service.open({ guild: guild as unknown as Guild, opener: extra as unknown as GuildMember, typeId: 1, actorId: extra.id })).toEqual({
      ok: false,
      emojiName: 'coffee',
      message: 'Muitos tickets foram abertos agora. Tente de novo em alguns segundos.',
    });
  });

  it('modelo de boas-vindas de Mensagens: usa só texto e embeds e perde os componentes', async () => {
    const db = makeDb(makeType({ messages: { welcome: { source: 'template', template: 'boas-vindas' } } }));
    const getTemplate = vi.fn(async (_guildId: string, name: string) => (name === 'boas-vindas'
      ? { content: { content: 'Oi {ticket.opener}!', embeds: [{ title: 'Tudo certo' }], components: [{ kind: 'buttons', buttons: [] }] } }
      : null));
    const { service } = build(db, { getTemplate: getTemplate as never });

    await service.open({ guild: guild as unknown as Guild, opener: opener as unknown as GuildMember, typeId: 1, actorId: OPENER_ID });

    expect(getTemplate).toHaveBeenCalledWith(GUILD_ID, 'boas-vindas');
    expect(sentTo(channel).content).toBe(`Oi <@${OPENER_ID}>!`);
    expect(sentTo(channel).embeds).toEqual([expect.objectContaining({ title: 'Tudo certo' })]);
  });
});

describe('ticket service: fechar, reabrir e apagar', () => {
  let guild: FakeGuild;
  let channel: FakeChannel;
  let db: FakeDb;

  beforeEach(() => {
    channel = makeChannel(CHANNEL_ID);
    guild = makeGuild([channel]);
    db = makeDb();
  });

  it('o autor fecha: some do canal, a mensagem leva o motivo e o log leva a duração, sem guardar o motivo', async () => {
    const { service, logs } = build(db);
    const author = makeMember(OPENER_ID, guild);

    const result = await service.close({ ticket: makeTicket(), member: author as unknown as GuildMember, reason: 'Resolvido pela equipe.' });

    expect(result).toEqual({ ok: true });
    expect(db.tickets.close).toHaveBeenCalledWith(GUILD_ID, 7, OPENER_ID);
    expect(channel.permissionOverwrites.delete).toHaveBeenCalledWith(OPENER_ID);
    expect(sentTo(channel).embeds).toEqual([expect.objectContaining({
      description: `<@${OPENER_ID}> fechou este ticket.`,
      fields: [{ name: 'Motivo', value: 'Resolvido pela equipe.' }],
    })]);
    expect(sentTo(channel).components).toEqual([expect.objectContaining({ components: [
      expect.objectContaining({ custom_id: 'kt:tk:reopen:7' }),
      expect.objectContaining({ custom_id: 'kt:tk:delete:7' }),
    ] })]);
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({
      key: 'ticket.close',
      values: expect.objectContaining({ reason: 'Resolvido pela equipe.', duration: '2 h 5 min', claimer: 'Ninguém' }),
    }));
  });

  it('no modo tópico, fechar manda a mensagem antes de trancar e arquivar', async () => {
    const thread = makeChannel(CHANNEL_ID, { thread: true });
    guild = makeGuild([thread]);
    const { service } = build(db);
    const author = makeMember(OPENER_ID, guild);

    await service.close({ ticket: makeTicket({ mode: 'thread' }), member: author as unknown as GuildMember });

    expect(thread.permissionOverwrites.delete).not.toHaveBeenCalled();
    expect(thread.setLocked).toHaveBeenCalledWith(true);
    expect(thread.setArchived).toHaveBeenCalledWith(true);
    expect(thread.send.mock.invocationCallOrder[0]).toBeLessThan(thread.setLocked.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(thread.setLocked.mock.invocationCallOrder[0]).toBeLessThan(thread.setArchived.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
  });

  it('quem não é autor nem staff não fecha e não reabre', async () => {
    const { service } = build(db);
    const stranger = makeMember(OTHER_ID, guild);

    expect(await service.close({ ticket: makeTicket(), member: stranger as unknown as GuildMember })).toEqual({
      ok: false,
      emojiName: 'lock',
      message: 'Só a equipe deste ticket pode fazer isso.',
    });
    expect(db.tickets.close).not.toHaveBeenCalled();

    const author = makeMember(OPENER_ID, guild);
    expect(await service.reopen({ ticket: makeTicket({ status: 'closed' }), member: author as unknown as GuildMember })).toEqual({
      ok: false,
      emojiName: 'lock',
      message: 'Só a equipe deste ticket pode fazer isso.',
    });
    expect(db.tickets.reopen).not.toHaveBeenCalled();
  });

  it('staff reabre: restaura a permissão do autor e confirma no canal', async () => {
    const { service, logs } = build(db);
    const staff = makeMember(OTHER_ID, guild, { staff: true });

    const result = await service.reopen({ ticket: makeTicket({ status: 'closed' }), member: staff as unknown as GuildMember });

    expect(result).toEqual({ ok: true });
    expect(channel.permissionOverwrites.edit).toHaveBeenCalledWith(OPENER_ID, expect.objectContaining({ ViewChannel: true, SendMessages: true }));
    expect(sentTo(channel).content).toBe('[sucess] Ticket reaberto. Quem abriu voltou a ver este canal.');
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({ key: 'ticket.reopen', actor: { kind: 'user', id: OTHER_ID } }));
  });

  it('apagar avisa, espera 5 s, remove a linha e só então apaga o canal', async () => {
    const sleep = vi.fn(async (_ms: number) => undefined);
    const { service, logs } = build(db, { sleep });
    const staff = makeMember(OTHER_ID, guild, { manage: true });

    const result = await service.delete({ ticket: makeTicket({ status: 'closed' }), member: staff as unknown as GuildMember });

    expect(result).toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(5000);
    expect(channel.send.mock.invocationCallOrder[0]).toBeLessThan(sleep.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(sleep.mock.invocationCallOrder[0]).toBeLessThan(db.tickets.remove.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(db.tickets.remove).toHaveBeenCalledWith(GUILD_ID, 7);
    expect(db.tickets.remove.mock.invocationCallOrder[0]).toBeLessThan(channel.delete.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({ key: 'ticket.delete', values: expect.objectContaining({ name: 'denuncia-0001-ana' }) }));
  });

  it('o pedido de apagar e de fechar sai como confirmação com os botões certos, e quem não pode recebe recusa', async () => {
    const { service } = build(db);
    const author = makeMember(OPENER_ID, guild);
    const close = await service.requestClose(makeTicket(), author as unknown as GuildMember);
    if (!close.ok) throw new Error('confirmação de fechar deveria existir para o autor');
    expect(buttonsOf(close.reply as unknown as Record<string, unknown>).map((button) => button.custom_id)).toEqual([
      'kt:tk:closeyes:7', 'kt:tk:closereason:7', 'kt:tk:cancel',
    ]);

    const del = await service.requestDelete(makeTicket({ status: 'closed' }), author as unknown as GuildMember);
    expect(del).toEqual({ ok: false, emojiName: 'lock', message: 'Só a equipe deste ticket pode fazer isso.' });
  });

});

describe('ticket service: staff, membros e nome', () => {
  let guild: FakeGuild;
  let channel: FakeChannel;
  let db: FakeDb;

  beforeEach(() => {
    channel = makeChannel(CHANNEL_ID);
    guild = makeGuild([channel]);
    db = makeDb();
  });

  it('assumir duas vezes: o segundo recebe quem já assumiu', async () => {
    const { service, logs } = build(db);
    const staff = makeMember(OTHER_ID, guild, { staff: true });
    expect(await service.claim({ ticket: makeTicket(), member: staff as unknown as GuildMember })).toEqual({ ok: true });
    expect(sentTo(channel).content).toBe(`[moderation] <@${OTHER_ID}> assumiu este ticket.`);
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({ key: 'ticket.claim' }));

    db.tickets.claim.mockResolvedValueOnce({ ok: false, claimedBy: OTHER_ID } as never);
    expect(await service.claim({ ticket: makeTicket(), member: staff as unknown as GuildMember })).toEqual({
      ok: false,
      emojiName: 'search',
      message: `Este ticket já foi assumido por <@${OTHER_ID}>.`,
    });
  });

  it('adicionar e remover membro no canal e no tópico; só staff', async () => {
    const staff = makeMember(OTHER_ID, guild, { staff: true });
    const { service, logs } = build(db);
    const target = { id: '100000000000000009' };

    expect(await service.addMember({ ticket: makeTicket(), member: staff as unknown as GuildMember, target })).toEqual({ ok: true });
    expect(channel.permissionOverwrites.edit).toHaveBeenCalledWith(target.id, expect.objectContaining({ ViewChannel: true }));
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({ key: 'ticket.member_add', values: expect.objectContaining({ member: `<@${target.id}>` }) }));

    expect(await service.removeMember({ ticket: makeTicket(), member: staff as unknown as GuildMember, target })).toEqual({ ok: true });
    expect(channel.permissionOverwrites.delete).toHaveBeenCalledWith(target.id);

    const author = makeMember(OPENER_ID, guild);
    expect(await service.addMember({ ticket: makeTicket(), member: author as unknown as GuildMember, target })).toEqual({
      ok: false,
      emojiName: 'lock',
      message: 'Só a equipe deste ticket pode fazer isso.',
    });
  });

  it('remover membro de tópico usa o gerenciador de membros do tópico', async () => {
    const thread = makeChannel(CHANNEL_ID, { thread: true });
    guild = makeGuild([thread]);
    const { service } = build(db);
    const staff = makeMember(OTHER_ID, guild, { staff: true });

    await service.removeMember({ ticket: makeTicket({ mode: 'thread' }), member: staff as unknown as GuildMember, target: { id: OPENER_ID } });

    expect(thread.members.remove).toHaveBeenCalledWith(OPENER_ID);
  });

  it('renomear sanitiza o nome, troca no canal e loga antes e depois', async () => {
    const { service, logs } = build(db);
    const staff = makeMember(OTHER_ID, guild, { staff: true });

    expect(await service.rename({ ticket: makeTicket(), member: staff as unknown as GuildMember, name: 'Caso da Ana!' })).toEqual({ ok: true });
    expect(channel.setName).toHaveBeenCalledWith('caso-da-ana');
    expect(db.tickets.rename).toHaveBeenCalledWith(GUILD_ID, 7, 'caso-da-ana');
    expect(logs.submit).toHaveBeenCalledWith(expect.objectContaining({
      key: 'ticket.rename',
      values: expect.objectContaining({ before: 'denuncia-0001-ana', after: 'caso-da-ana' }),
    }));

    expect(await service.rename({ ticket: makeTicket(), member: staff as unknown as GuildMember, name: '!!!' })).toEqual({
      ok: false,
      emojiName: 'warning',
      message: 'Use um nome com letras, números, _ ou -.',
    });
  });

  it('falha inesperada do banco vira mensagem genérica, sem detalhe', async () => {
    db.tickets.close.mockRejectedValueOnce(new TypeError('secret detail'));
    const { service } = build(db);
    const author = makeMember(OPENER_ID, guild);

    const result = await service.close({ ticket: makeTicket(), member: author as unknown as GuildMember });

    expect(result).toEqual({ ok: false, emojiName: 'ops', message: 'Não consegui fazer isso agora. Tente de novo daqui a pouco.' });
    expect(vi.mocked(log)).toHaveBeenCalledWith('error', 'ticket_action_failed', { operation: 'close', errorName: 'TypeError' });
  });
});

describe('formatTicketDuration', () => {
  it.each([
    [0, 'menos de 1 min'],
    [59_000, 'menos de 1 min'],
    [3 * 60_000, '3 min'],
    [(2 * 60 + 5) * 60_000, '2 h 5 min'],
    [2 * 3600_000, '2 h'],
    [(24 + 4) * 3600_000, '1 d 4 h'],
    [(24 + 4) * 3600_000 + 30 * 60_000, '1 d 4 h'],
    [3 * 86400_000, '3 d'],
  ])('%i ms vira "%s"', (ms, expected) => {
    expect(formatTicketDuration(ms)).toBe(expected);
  });
});
