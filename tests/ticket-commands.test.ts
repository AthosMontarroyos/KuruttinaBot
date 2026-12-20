import { PermissionFlagsBits, type Client, type Guild, type GuildMember } from 'discord.js';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { runCommand } from './helpers/run-command.js';
import { CommandsHandler } from '../apps/bot/src/command-system/CommandsHandler.js';
import type { ChatInputCommand, CommandContext, CommandReply, TicketCommandPort, TicketCommandResult } from '../apps/bot/src/command-system/types.js';
import { loadCommands } from '../apps/bot/src/command-system/loadCommands.js';
import { command as abrirTicket } from '../apps/bot/src/commands/public/abrir-ticket.js';
import { command as ticket } from '../apps/bot/src/commands/mod/ticket.js';
import { createRenderer } from '../apps/bot/src/infrastructure/discord/commands/commandContext.js';
import { createTicketCommandPort, type TicketCommandDatabase } from '../apps/bot/src/infrastructure/discord/tickets/ticketCommands.js';
import { handleTicketAutocomplete } from '../apps/bot/src/infrastructure/discord/tickets/ticketAutocomplete.js';
import { filterTypeOptions, findTypeByName, normalizeTypeName } from '../apps/bot/src/infrastructure/discord/tickets/ticketTypeMatch.js';
import type { TicketRecord, TicketTypeRecord } from '../apps/bot/src/infrastructure/discord/tickets/ticketPorts.js';
import type { TicketService } from '../apps/bot/src/infrastructure/discord/tickets/ticketService.js';

vi.mock('#bot/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD = '666948364507545600';
const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';
const OTHER = '333333333333333333';
const CHANNEL = '900000000000000001';
const NEW_CHANNEL = '900000000000000002';
const STAFF_ROLE = '300000000000000001';

const emptyEmoji = async () => '';

function textOf(reply: CommandReply | undefined): string {
  if (reply === undefined) return '';
  return typeof reply === 'string' ? reply : (reply.content ?? '');
}

/** Contexto de teste: respostas viram lista e emojis ficam vazios (a fala sai sem eles). */
function contextFor(overrides: Partial<CommandContext> = {}): { context: CommandContext; replies: CommandReply[] } {
  const replies: CommandReply[] = [];
  const context: CommandContext = {
    userId: ACTOR,
    guildId: GUILD,
    channelId: CHANNEL,
    apiPing: 0,
    gatewayPing: 0,
    acknowledge: async () => undefined,
    emoji: emptyEmoji,
    render: createRenderer(emptyEmoji),
    reply: async (content) => { replies.push(content); },
    ...overrides,
  };
  return { context, replies };
}

/** Executa uma rota de `/ticket` (ou um alias) pelo despachante, como o bot faz, com canal de texto de servidor. */
async function runTicket(port: TicketCommandPort, target: { path?: string[]; alias?: string }, context: CommandContext): Promise<void> {
  const handler = new CommandsHandler([ticket as ChatInputCommand], undefined, undefined, undefined, undefined, port);
  const full: CommandContext = {
    ...context,
    textChannel: { isThread: false, fetchMessages: async () => [], bulkDelete: async () => 0, deleteMessage: async () => false },
    memberPermissions: { has: () => true },
    appPermissions: { has: () => true },
  };
  if (target.alias !== undefined) await handler.execute(target.alias, full);
  else await handler.execute('ticket', full, target.path ?? []);
}

function typeRecord(overrides: Partial<TicketTypeRecord> & Pick<TicketTypeRecord, 'id' | 'name'>): TicketTypeRecord {
  return {
    enabled: true,
    mode: 'channel',
    parentId: '200000000000000001',
    staffRoleIds: [STAFF_ROLE],
    namePattern: 'ticket-{number}',
    maxOpenPerUser: 3,
    messages: null,
    version: 1,
    updatedAt: new Date(0),
    ...overrides,
  };
}

function ticketRecord(overrides: Partial<TicketRecord> = {}): TicketRecord {
  return {
    id: 7,
    typeId: 1,
    typeName: 'Suporte',
    number: 1,
    mode: 'channel',
    channelId: CHANNEL,
    channelName: 'ticket-1',
    openerId: TARGET,
    claimedBy: null,
    status: 'open',
    createdAt: new Date(0),
    closedAt: null,
    closedBy: null,
    ...overrides,
  };
}

function memberStub(id: string, options: { manageChannels?: boolean; roles?: string[] } = {}): GuildMember {
  const roles = new Set(options.roles ?? []);
  return {
    id,
    permissions: { has: (permission: bigint) => permission === PermissionFlagsBits.ManageChannels && options.manageChannels === true },
    roles: { cache: { has: (role: string) => roles.has(role) } },
  } as unknown as GuildMember;
}

/** Servidor com membros conhecidos; quem não está na lista não existe no Discord. */
function guildStub(members: GuildMember[]): Guild {
  const byId = new Map(members.map((member) => [member.id, member]));
  return {
    id: GUILD,
    members: {
      fetch: async (id: string) => {
        const member = byId.get(id);
        if (!member) throw new Error('Unknown Member');
        return member;
      },
    },
  } as unknown as Guild;
}

interface AdapterHarness {
  readonly port: TicketCommandPort;
  readonly service: Record<'open' | 'close' | 'addMember' | 'removeMember' | 'rename', Mock>;
}

/** Adaptador real sobre um serviço falso (que devolve sucesso) e um banco falso. */
function adapterHarness(options: { members?: GuildMember[]; ticket?: TicketRecord | null } = {}): AdapterHarness {
  const types = [
    typeRecord({ id: 1, name: 'Suporte' }),
    typeRecord({ id: 2, name: 'Dúvidas' }),
    typeRecord({ id: 3, name: 'Desligado', enabled: false }),
  ];
  const guild = guildStub(options.members ?? [memberStub(ACTOR), memberStub(TARGET)]);
  const db = {
    ticketTypes: { list: vi.fn(async () => types) },
    tickets: { findByChannel: vi.fn(async () => (options.ticket === undefined ? ticketRecord() : options.ticket)) },
  } as unknown as TicketCommandDatabase;
  const service = {
    open: vi.fn(async () => ({ ok: true, channelId: NEW_CHANNEL })),
    close: vi.fn(async () => ({ ok: true })),
    addMember: vi.fn(async () => ({ ok: true })),
    removeMember: vi.fn(async () => ({ ok: true })),
    rename: vi.fn(async () => ({ ok: true })),
  };
  const client = { guilds: { cache: new Map([[GUILD, guild]]) } } as unknown as Pick<Client, 'guilds'>;
  const port = createTicketCommandPort({ client, db, service: service as unknown as TicketService });
  return { port, service };
}

/** Porta falsa para os comandos: cada método devolve sucesso por padrão. */
function fakePort(overrides: Partial<TicketCommandPort> = {}): TicketCommandPort & { open: Mock } {
  const ok: TicketCommandResult = { ok: true, channelId: NEW_CHANNEL };
  return {
    listTypes: vi.fn(async () => [{ id: 1, name: 'Suporte' }]),
    open: vi.fn(async () => ok),
    close: vi.fn(async () => ({ ok: true })),
    addMember: vi.fn(async () => ({ ok: true })),
    removeMember: vi.fn(async () => ({ ok: true })),
    rename: vi.fn(async () => ({ ok: true })),
    ...overrides,
  } as TicketCommandPort & { open: Mock };
}

describe('/abrir-ticket', () => {
  it('abre para quem chamou e responde com o canal criado', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ options: [{ name: 'tipo', value: 'Suporte' }], tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(port.open).toHaveBeenCalledWith({ guildId: GUILD, openerId: ACTOR, actorId: ACTOR, typeName: 'Suporte' });
    expect(textOf(replies[0])).toContain(`Pronto! Seu ticket está em <#${NEW_CHANNEL}>.`);
  });

  it('usa o texto do prefixo como nome do tipo, sem espaços das pontas', async () => {
    const port = fakePort();
    const { context } = contextFor({ rawArgs: '  Dúvidas gerais ', tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(port.open).toHaveBeenCalledWith(expect.objectContaining({ typeName: 'Dúvidas gerais' }));
  });

  it('pede o tipo quando ele falta, sem abrir', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ rawArgs: '', tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(port.open).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('Diga qual tipo de ticket abrir');
  });

  it('recusa fora de servidor, sem abrir nada', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ guildId: undefined, channelId: undefined, rawArgs: 'Suporte', tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(port.open).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('só funciona em um servidor');
  });

  it('tipo desconhecido responde a fala do catálogo, vinda do adaptador real', async () => {
    const { port, service } = adapterHarness();
    const { context, replies } = contextFor({ rawArgs: 'inexistente', tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(service.open).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('Não encontrei esse tipo de ticket. Use o nome que aparece na lista.');
  });

  it('casa o nome sem diferenciar acento nem maiúsculas, e ignora tipo desligado', async () => {
    const { port, service } = adapterHarness();
    await expect(port.open({ guildId: GUILD, openerId: ACTOR, actorId: ACTOR, typeName: 'DUVIDAS' })).resolves.toEqual({
      ok: true,
      channelId: NEW_CHANNEL,
    });
    expect(service.open).toHaveBeenCalledWith(expect.objectContaining({ typeId: 2 }));
    await expect(port.open({ guildId: GUILD, openerId: ACTOR, actorId: ACTOR, typeName: 'Desligado' })).resolves.toEqual({
      ok: false,
      reason: 'type_unknown',
    });
  });

  it('mostra a falha do serviço com o texto dele, sem fala própria', async () => {
    const port = fakePort({
      open: vi.fn(async (): Promise<TicketCommandResult> => ({ ok: false, reason: 'service', emojiName: 'warning', message: 'Espere 10 segundos.' })),
    }) as TicketCommandPort & { open: Mock };
    const { context, replies } = contextFor({ rawArgs: 'Suporte', tickets: port });
    await runCommand(abrirTicket as ChatInputCommand, context);
    expect(textOf(replies[0])).toBe('Espere 10 segundos.');
  });
});

describe('abrir para outra pessoa (/ticket abrir)', () => {
  it('quem não é da equipe do tipo não abre para outro membro', async () => {
    const { port, service } = adapterHarness({ members: [memberStub(ACTOR), memberStub(TARGET)] });
    await expect(port.open({ guildId: GUILD, openerId: TARGET, actorId: ACTOR, typeName: 'Suporte' })).resolves.toEqual({
      ok: false,
      reason: 'not_staff',
    });
    expect(service.open).not.toHaveBeenCalled();
  });

  it('cargo de staff do tipo e Gerenciar canais liberam a abertura', async () => {
    const byRole = adapterHarness({ members: [memberStub(ACTOR, { roles: [STAFF_ROLE] }), memberStub(TARGET)] });
    await expect(byRole.port.open({ guildId: GUILD, openerId: TARGET, actorId: ACTOR, typeName: 'Suporte' })).resolves.toMatchObject({ ok: true });
    expect(byRole.service.open).toHaveBeenCalledWith(expect.objectContaining({ actorId: ACTOR, opener: expect.objectContaining({ id: TARGET }) }));

    const byPermission = adapterHarness({ members: [memberStub(ACTOR, { manageChannels: true }), memberStub(TARGET)] });
    await expect(byPermission.port.open({ guildId: GUILD, openerId: TARGET, actorId: ACTOR, typeName: 'Suporte' })).resolves.toMatchObject({ ok: true });
  });

  it('o comando recusa com a fala de equipe quando o autor não é da equipe', async () => {
    const { port } = adapterHarness({ members: [memberStub(ACTOR), memberStub(TARGET)] });
    const { context, replies } = contextFor({ options: [{ name: 'membro', value: TARGET }, { name: 'tipo', value: 'Suporte' }], tickets: port });
    await runTicket(port, { path: ['abrir'] }, context);
    expect(textOf(replies[0])).toContain('Só a equipe deste tipo de ticket pode abrir ticket para outra pessoa.');
  });

  it('membro que não está no servidor é recusado (depois da conferência de equipe)', async () => {
    const { port } = adapterHarness({ members: [memberStub(ACTOR, { manageChannels: true })] });
    await expect(port.open({ guildId: GUILD, openerId: TARGET, actorId: ACTOR, typeName: 'Suporte' })).resolves.toEqual({
      ok: false,
      reason: 'member_missing',
    });
  });
});

describe('/ticket fechar', () => {
  it('fora de um ticket, responde a orientação e não fecha nada', async () => {
    const { port, service } = adapterHarness({ ticket: null });
    const { context, replies } = contextFor({ options: [], tickets: port });
    await runTicket(port, { path: ['fechar'] }, context);
    expect(textOf(replies[0])).toContain('Use este comando dentro de um ticket.');
    expect(service.close).not.toHaveBeenCalled();
  });

  it('fecha com o motivo informado e responde a confirmação', async () => {
    const { port, service } = adapterHarness();
    const { context, replies } = contextFor({ options: [{ name: 'motivo', value: 'Resolvido' }], tickets: port });
    await runTicket(port, { path: ['fechar'] }, context);
    expect(service.close).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Resolvido' }));
    expect(textOf(replies[0])).toContain('Pronto. Ticket fechado.');
  });

  it('motivo com mais de 300 caracteres é recusado antes de qualquer alteração', async () => {
    const { port, service } = adapterHarness();
    const { context, replies } = contextFor({ rawArgs: 'x'.repeat(301), tickets: port });
    await runTicket(port, { alias: 'ticket-fechar' }, context);
    expect(service.close).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('no máximo **300** caracteres');
  });

  it('quem não é autor nem equipe recebe a recusa do serviço', async () => {
    const { port, service } = adapterHarness({ ticket: ticketRecord({ openerId: TARGET }) });
    service.close.mockResolvedValueOnce({ ok: false, emojiName: 'lock', message: 'Só a equipe deste ticket pode fazer isso.' });
    await expect(port.close({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR })).resolves.toEqual({
      ok: false,
      reason: 'service',
      emojiName: 'lock',
      message: 'Só a equipe deste ticket pode fazer isso.',
    });
  });

  it('o autor do ticket pode fechar', async () => {
    const { port, service } = adapterHarness({ ticket: ticketRecord({ openerId: ACTOR }) });
    await expect(port.close({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR })).resolves.toEqual({ ok: true });
    expect(service.close).toHaveBeenCalledWith(expect.objectContaining({ member: expect.objectContaining({ id: ACTOR }) }));
  });
});

describe('/ticket adicionar, remover e renomear', () => {
  it('adicionar e remover entregam o alvo ao serviço', async () => {
    const { port, service } = adapterHarness();
    await expect(port.addMember({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR, targetId: OTHER })).resolves.toEqual({ ok: true });
    expect(service.addMember).toHaveBeenCalledWith(expect.objectContaining({ target: { id: OTHER } }));
    await expect(port.removeMember({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR, targetId: OTHER })).resolves.toEqual({ ok: true });
    expect(service.removeMember).toHaveBeenCalledWith(expect.objectContaining({ target: { id: OTHER } }));
  });

  it('não remove quem abriu o ticket', async () => {
    const { port, service } = adapterHarness({ ticket: ticketRecord({ openerId: TARGET }) });
    await expect(port.removeMember({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR, targetId: TARGET })).resolves.toEqual({
      ok: false,
      reason: 'opener',
    });
    expect(service.removeMember).not.toHaveBeenCalled();
    const { context, replies } = contextFor({ options: [{ name: 'membro', value: TARGET }], tickets: port });
    await runTicket(port, { path: ['remover'] }, context);
    expect(textOf(replies[0])).toContain('Não dá para remover quem abriu o ticket.');
  });

  it('renomear entrega o nome ao serviço, que sanitiza e registra', async () => {
    const { port, service } = adapterHarness();
    await expect(port.rename({ guildId: GUILD, channelId: CHANNEL, actorId: ACTOR, name: 'pagamento pendente' })).resolves.toEqual({ ok: true });
    expect(service.rename).toHaveBeenCalledWith(expect.objectContaining({ name: 'pagamento pendente' }));
  });

  it('renomear sem nome pede o nome e não chama o adaptador', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ rawArgs: '   ', tickets: port });
    await runTicket(port, { alias: 'ticket-renomear' }, context);
    expect(port.rename).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('Diga o novo nome do ticket.');
  });

  it('adicionar sem membro pede o membro', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ rawArgs: '', tickets: port });
    await runTicket(port, { alias: 'ticket-adicionar' }, context);
    expect(port.addMember).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('Diga quem é o membro.');
  });
});

describe('prefixo de /ticket', () => {
  it('`k!ticket @membro tipo` abre para o membro (rota de menção)', async () => {
    const port = fakePort();
    const { context } = contextFor({ rawArgs: `<@${TARGET}> Suporte`, tickets: port });
    await runTicket(port, { path: [] }, context);
    expect(port.open).toHaveBeenCalledWith({ guildId: GUILD, openerId: TARGET, actorId: ACTOR, typeName: 'Suporte' });
  });

  it('aceita a menção com apelido (<@!id>); o ID puro vai pelo alias da rota', async () => {
    const port = fakePort();
    await runTicket(port, { path: [] }, contextFor({ rawArgs: `<@!${TARGET}> Suporte`, tickets: port }).context);
    await runTicket(port, { alias: 'ticket-abrir' }, contextFor({ rawArgs: `${TARGET} Suporte`, tickets: port }).context);
    expect(port.open).toHaveBeenNthCalledWith(1, expect.objectContaining({ openerId: TARGET }));
    expect(port.open).toHaveBeenNthCalledWith(2, expect.objectContaining({ openerId: TARGET }));
  });

  it('ID puro sem alias não abre: a raiz só aceita menção', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ rawArgs: `${TARGET} Suporte`, tickets: port });
    await runTicket(port, { path: [] }, context);
    expect(port.open).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('exige um subcomando');
  });

  it('`k!ticket` sem menção mostra o uso e não executa', async () => {
    const port = fakePort();
    const { context, replies } = contextFor({ rawArgs: 'Suporte', tickets: port });
    await runTicket(port, { path: [] }, context);
    expect(port.open).not.toHaveBeenCalled();
    expect(textOf(replies[0])).toContain('Este comando exige um subcomando.');
    expect(textOf(replies[0])).toContain('`k!ticket-abrir`');
  });

  it('cada alias chega à sua rota', async () => {
    const port = fakePort();
    const { context } = contextFor({ rawArgs: `${TARGET} Suporte`, tickets: port });
    await runTicket(port, { alias: 'ticket-abrir' }, context);
    expect(port.open).toHaveBeenCalledWith(expect.objectContaining({ typeName: 'Suporte' }));
  });
});

describe('autocomplete do tipo', () => {
  it('filtra pelo começo do texto, sem acento nem caixa, e limita a 25', () => {
    const types = [
      { id: 1, name: 'Dúvidas' },
      { id: 2, name: 'Suporte' },
      ...Array.from({ length: 30 }, (_, index) => ({ id: index + 10, name: `Duvida ${index}` })),
    ];
    const matches = filterTypeOptions(types, 'DUV');
    expect(matches).toHaveLength(25);
    expect(matches[0]?.name).toBe('Dúvidas');
    expect(filterTypeOptions(types, 'sup').map((type) => type.name)).toEqual(['Suporte']);
    expect(filterTypeOptions(types, 'nada')).toEqual([]);
  });

  it('normaliza e acha o tipo pelo nome digitado', () => {
    expect(normalizeTypeName('  Atenção ')).toBe('atencao');
    expect(findTypeByName([{ name: 'Dúvidas' }], 'duvidas')).toEqual({ name: 'Dúvidas' });
    expect(findTypeByName([{ name: 'Dúvidas' }], '   ')).toBeUndefined();
  });

  function interaction(options: { commandName: string; subcommand?: string | null; name?: string; value?: string; guildId?: string | null }) {
    return {
      commandName: options.commandName,
      guildId: options.guildId === undefined ? GUILD : options.guildId,
      options: {
        getFocused: () => ({ name: options.name ?? 'tipo', value: options.value ?? '' }),
        getSubcommand: () => options.subcommand ?? null,
      },
      respond: vi.fn(async () => undefined),
    };
  }

  it('responde os tipos que casam com o texto digitado', async () => {
    const port = fakePort({ listTypes: vi.fn(async () => [{ id: 1, name: 'Suporte' }, { id: 2, name: 'Dúvidas' }]) });
    const fake = interaction({ commandName: 'abrir-ticket', value: 'su' });
    await handleTicketAutocomplete(fake as never, port);
    expect(fake.respond).toHaveBeenCalledWith([{ name: 'Suporte', value: 'Suporte' }]);
  });

  it('`/ticket abrir` tem autocomplete; outros subcomandos respondem lista vazia', async () => {
    const port = fakePort();
    const abrir = interaction({ commandName: 'ticket', subcommand: 'abrir', value: '' });
    await handleTicketAutocomplete(abrir as never, port);
    expect(abrir.respond).toHaveBeenCalledWith([{ name: 'Suporte', value: 'Suporte' }]);

    const fechar = interaction({ commandName: 'ticket', subcommand: 'fechar', value: '' });
    await handleTicketAutocomplete(fechar as never, port);
    expect(fechar.respond).toHaveBeenCalledWith([]);
  });

  it('sem servidor, outro campo ou sem porta, responde lista vazia', async () => {
    const port = fakePort();
    const dm = interaction({ commandName: 'abrir-ticket', guildId: null });
    await handleTicketAutocomplete(dm as never, port);
    expect(dm.respond).toHaveBeenCalledWith([]);

    const otherField = interaction({ commandName: 'abrir-ticket', name: 'outro' });
    await handleTicketAutocomplete(otherField as never, port);
    expect(otherField.respond).toHaveBeenCalledWith([]);

    const noPort = interaction({ commandName: 'abrir-ticket' });
    await handleTicketAutocomplete(noPort as never, undefined);
    expect(noPort.respond).toHaveBeenCalledWith([]);
  });

  it('erro ao listar os tipos nunca lança: responde lista vazia', async () => {
    const port = fakePort({ listTypes: vi.fn(async () => { throw new Error('banco fora'); }) });
    const fake = interaction({ commandName: 'abrir-ticket' });
    await expect(handleTicketAutocomplete(fake as never, port)).resolves.toBeUndefined();
    expect(fake.respond).toHaveBeenLastCalledWith([]);
  });
});

describe('cadastro dos comandos de ticket', () => {
  it('o loader descobre os dois comandos, com a rota de menção e os aliases esperados', async () => {
    const commands = await loadCommands();
    const names = commands.map((command) => command.data.name);
    expect(names).toEqual(expect.arrayContaining(['ticket', 'abrir-ticket']));
    expect(ticket.routes.find((route) => route.mentionDefault === true)?.path).toEqual(['abrir']);
    expect(ticket.routes.flatMap((route) => route.aliases)).toEqual([
      'ticket-abrir', 'ticket-fechar', 'ticket-adicionar', 'ticket-remover', 'ticket-renomear',
    ]);
    expect(abrirTicket.access).toEqual({ kind: 'public' });
  });
});
