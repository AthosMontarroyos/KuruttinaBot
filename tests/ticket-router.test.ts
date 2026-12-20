import { MessageFlags, ModalBuilder } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '#bot/infrastructure/logging/logger.js';
import {
  handleTicketButton,
  handleTicketModal,
  isTicketCustomId,
  parseTicketCustomId,
} from '../apps/bot/src/infrastructure/discord/tickets/ticketRouter.js';
import type { TicketRecord } from '../apps/bot/src/infrastructure/discord/tickets/ticketPorts.js';

vi.mock('#bot/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD_ID = '666948364507545600';
const CHANNEL_ID = '200000000000000010';
const OTHER_CHANNEL_ID = '200000000000000099';
const OPENER_ID = '100000000000000002';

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
    createdAt: new Date(0),
    closedAt: null,
    closedBy: null,
    ...overrides,
  };
}

/** Serviço falso: cada método é um `vi.fn` que o teste pode trocar ou inspecionar. */
function makeService(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
  const ticket = makeTicket();
  return {
    findTicket: vi.fn(async () => ticket),
    canClose: vi.fn(async () => true),
    requestClose: vi.fn(async () => ({ ok: true as const, reply: { embeds: [], components: [] } })),
    close: vi.fn(async (_input: { reason?: string }) => ({ ok: true as const })),
    reopen: vi.fn(async () => ({ ok: true as const })),
    requestDelete: vi.fn(async () => ({ ok: true as const, reply: { embeds: [], components: [] } })),
    delete: vi.fn(async () => ({ ok: true as const })),
    claim: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  };
}

function makeGuild(member: object) {
  return {
    id: GUILD_ID,
    members: { fetch: vi.fn(async (_id: string) => member) },
  };
}

/** Interação de botão ou modal com o estado de resposta que o discord.js mantém (defer, reply). */
function makeInteraction(customId: string, options: { channelId?: string; fields?: Record<string, string> } = {}) {
  // Membro buscado no servidor (o botão não traz GuildMember): o serviço é falso, então basta o id.
  const member = { id: OPENER_ID };
  const interaction = {
    customId,
    channelId: options.channelId ?? CHANNEL_ID,
    guildId: GUILD_ID,
    guild: makeGuild(member),
    member: null,
    user: { id: OPENER_ID },
    client: { application: { emojis: { fetch: vi.fn(async () => ({ find: () => undefined })) } } },
    deferred: false,
    replied: false,
    fields: {
      getTextInputValue: vi.fn((name: string) => options.fields?.[name] ?? ''),
    },
    deferUpdate: vi.fn(async () => { interaction.deferred = true; }),
    deferReply: vi.fn(async () => { interaction.deferred = true; }),
    reply: vi.fn(async (_options: unknown) => { interaction.replied = true; }),
    followUp: vi.fn(async (_options: unknown) => undefined),
    editReply: vi.fn(async (_options: unknown) => undefined),
    update: vi.fn(async (_options: unknown) => undefined),
    showModal: vi.fn(async (_modal: unknown) => { interaction.replied = true; }),
  };
  return { interaction };
}

describe('ids do ticket', () => {
  it.each([
    ['kt:tk:close:7', { action: 'close', ticketId: 7 }],
    ['kt:tk:claim:7', { action: 'claim', ticketId: 7 }],
    ['kt:tk:closeyes:7', { action: 'closeyes', ticketId: 7 }],
    ['kt:tk:closereason:7', { action: 'closereason', ticketId: 7 }],
    ['kt:tk:reopen:7', { action: 'reopen', ticketId: 7 }],
    ['kt:tk:delete:7', { action: 'delete', ticketId: 7 }],
    ['kt:tk:deleteyes:7', { action: 'deleteyes', ticketId: 7 }],
    ['kt:tk:cancel', { action: 'cancel', ticketId: null }],
    ['kt:tk:closemodal:7', { action: 'closemodal', ticketId: 7 }],
    ['kt:tk:close:999999999999999', { action: 'close', ticketId: 999999999999999 }],
  ])('aceita %s', (customId, expected) => {
    expect(parseTicketCustomId(customId)).toEqual(expected);
    expect(isTicketCustomId(customId)).toBe(true);
  });

  it.each([
    'kt:tk:close:',
    'kt:tk:close:abc',
    'kt:tk:close:9999999999999999',
    'kt:tk:close:7:extra',
    'kt:tk:explode:7',
    'kt:tk:closemodal:',
    'kt:tk:cancel:7',
    'kt:c:1-abc',
    'kt:tk:close:' + 'x'.repeat(200),
    '',
  ])('recusa %s', (customId) => {
    expect(parseTicketCustomId(customId)).toBeNull();
    expect(isTicketCustomId(customId)).toBe(false);
  });
});

describe('botões do ticket', () => {
  beforeEach(() => {
    vi.mocked(log).mockClear();
  });

  it('recusa botão de outro canal e não age no ticket', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:close:7', { channelId: OTHER_CHANNEL_ID });

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
      content: '⚠️ Este botão não pertence a este ticket.',
      flags: MessageFlags.Ephemeral,
    }));
    expect(service.requestClose).not.toHaveBeenCalled();
  });

  it('cancelar atualiza a confirmação sem mexer no ticket', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:cancel');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.update).toHaveBeenCalledWith({
      content: '✅ Tudo certo, nada foi alterado.',
      embeds: [],
      components: [],
    });
    expect(service.findTicket).not.toHaveBeenCalled();
  });

  it('fechar com motivo mostra o formulário com o campo opcional de 300 caracteres', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:closereason:7');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.showModal).toHaveBeenCalledOnce();
    const modal = vi.mocked(interaction.showModal).mock.calls[0]?.[0] as ModalBuilder;
    const json = JSON.stringify(modal.toJSON());
    expect(json).toContain('"custom_id":"kt:tk:closemodal:7"');
    expect(json).toContain('"custom_id":"reason"');
    expect(json).toContain('"max_length":300');
    expect(json).toContain('"required":false');
    expect(json).toContain('"title":"Fechar ticket"');
  });

  it('quem não pode fechar não recebe o formulário', async () => {
    const service = makeService({ canClose: vi.fn(async () => false) });
    const { interaction } = makeInteraction('kt:tk:closereason:7');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: '🔒 Só a equipe deste ticket pode fazer isso.' }));
  });

  it('fechar mostra a confirmação efêmera com os botões do serviço', async () => {
    const reply = { embeds: [{ description: 'Quer mesmo?' }], components: [{ type: 1, components: [] }] };
    const service = makeService({ requestClose: vi.fn(async () => ({ ok: true as const, reply })) });
    const { interaction } = makeInteraction('kt:tk:close:7');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.reply).toHaveBeenCalledWith({ ...reply, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  });

  it('confirmar fechar defere o clique e edita a confirmação com o resultado', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:closeyes:7');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.deferUpdate.mock.invocationCallOrder[0]).toBeLessThan(service.close.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(service.close).toHaveBeenCalledWith(expect.objectContaining({ ticket: expect.objectContaining({ id: 7 }) }));
    expect(interaction.editReply).toHaveBeenCalledWith({ content: '✅ Pronto. Ticket fechado.', embeds: [], components: [] });
  });

  it('falha do serviço vai em followUp efêmero com o emoji da falha', async () => {
    const service = makeService({ claim: vi.fn(async () => ({ ok: false as const, emojiName: 'search', message: 'Este ticket já foi assumido por <@1>.' })) });
    const { interaction } = makeInteraction('kt:tk:claim:7');

    await handleTicketButton(interaction as never, service as never);

    expect(interaction.deferUpdate).toHaveBeenCalledOnce();
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: '🔎 Este ticket já foi assumido por <@1>.',
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  });

  it('erro inesperado vira log sem detalhe e resposta genérica', async () => {
    const service = makeService({ findTicket: vi.fn(async () => { throw new TypeError('database secret'); }) });
    const { interaction } = makeInteraction('kt:tk:close:7');

    await handleTicketButton(interaction as never, service as never);

    expect(log).toHaveBeenCalledWith('error', 'ticket_interaction_failed', { action: 'close', errorName: 'TypeError' });
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
      content: '❌ Não consegui executar esta ação. Tente de novo daqui a pouco.',
    }));
  });
});

describe('formulário de motivo', () => {
  beforeEach(() => {
    vi.mocked(log).mockClear();
  });

  it('envia o motivo aparado para o fechamento e responde depois de defer', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:closemodal:7', { fields: { reason: '  Resolvido pela equipe.  ' } });

    await handleTicketModal(interaction as never, service as never);

    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(service.close).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Resolvido pela equipe.' }));
    expect(interaction.editReply).toHaveBeenCalledWith({ content: '✅ Pronto. Ticket fechado.' });
  });

  it('motivo vazio fecha sem motivo', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:closemodal:7', { fields: { reason: '   ' } });

    await handleTicketModal(interaction as never, service as never);

    expect(vi.mocked(service.close).mock.calls[0]?.[0].reason).toBeUndefined();
  });

  it('formulário de outro canal não fecha nada', async () => {
    const service = makeService();
    const { interaction } = makeInteraction('kt:tk:closemodal:7', { channelId: OTHER_CHANNEL_ID, fields: { reason: 'x' } });

    await handleTicketModal(interaction as never, service as never);

    expect(service.close).not.toHaveBeenCalled();
    // Depois do defer, a recusa segue por followUp efêmero (o defer já respondeu ao Discord).
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: '⚠️ Este botão não pertence a este ticket.', flags: MessageFlags.Ephemeral }));
  });

  it('falha inesperada não sai do handler', async () => {
    const service = makeService({ close: vi.fn(async () => { throw new Error('boom'); }) });
    const { interaction } = makeInteraction('kt:tk:closemodal:7', { fields: { reason: 'x' } });

    await expect(handleTicketModal(interaction as never, service as never)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('error', 'ticket_interaction_failed', { action: 'closemodal', errorName: 'Error' });
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({
      content: '❌ Não consegui executar esta ação. Tente de novo daqui a pouco.',
    }));
  });
});
