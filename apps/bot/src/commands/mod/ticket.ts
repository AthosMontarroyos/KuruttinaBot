import { SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommand, CommandContext, TicketCommandResult } from '#bot/command-system/types.js';
import { MAX_CLOSE_REASON } from '@kuruttina/message-templates/ticket-config';
import { ticketFailureReply } from '#bot/infrastructure/discord/tickets/ticketCommandReplies.js';

/** Alvo de um `k!` no início dos argumentos: menção (`<@id>`) ou ID puro, seguido de espaço ou do fim. */
const TARGET_START = /^(?:<@!?(\d{17,20})>|(\d{17,20}))(?=\s|$)/u;

/** Separa o membro do resto dos argumentos do prefixo. `null` quando não começa com um alvo. */
export function splitTarget(rawArgs: string): { readonly userId: string; readonly rest: string } | null {
  const match = TARGET_START.exec(rawArgs);
  if (!match) return null;
  return { userId: match[1] ?? match[2] ?? '', rest: rawArgs.slice(match[0].length).trim() };
}

function slashText(context: CommandContext, name: string): string | undefined {
  const value = context.options?.find((option) => option.name === name)?.value;
  return typeof value === 'string' ? value : undefined;
}

/** `membro` e `tipo` do slash `abrir`; sem membro não há alvo. */
function slashTarget(context: CommandContext): { readonly userId: string; readonly rest: string } | null {
  const userId = slashText(context, 'membro');
  return userId === undefined ? null : { userId, rest: slashText(context, 'tipo') ?? '' };
}

/** Fala de sucesso do catálogo, ou a recusa do serviço com o texto dele. */
async function done(context: CommandContext, result: TicketCommandResult, key: 'ticket.closed' | 'ticket.renamed'): Promise<void> {
  await context.reply(result.ok ? await context.render(key) : await ticketFailureReply(context, result));
}

async function abrir(context: CommandContext): Promise<void> {
  // Reconhece antes de falar com o Discord: abrir o canal pode levar mais que os 3 s da interação.
  await context.acknowledge();
  const target = context.options ? slashTarget(context) : splitTarget(context.rawArgs ?? '');
  if (target === null) {
    await context.reply(await context.render('ticket.missing_member'));
    return;
  }
  const typeName = target.rest.trim();
  if (typeName === '') {
    await context.reply(await context.render('ticket.type_missing'));
    return;
  }
  const { guildId, userId: actorId, tickets } = context;
  if (guildId === undefined || actorId === undefined || !tickets) {
    await context.reply(await context.render('ticket.failed'));
    return;
  }

  const result = await tickets.open({ guildId, openerId: target.userId, actorId, typeName });
  if (!result.ok) {
    await context.reply(await ticketFailureReply(context, result));
    return;
  }
  await context.reply(await context.render('ticket.opened_for', {
    member: `<@${target.userId}>`,
    channel: `<#${result.channelId ?? ''}>`,
  }));
}

async function fechar(context: CommandContext): Promise<void> {
  await context.acknowledge();
  const raw = context.options ? slashText(context, 'motivo') : (context.rawArgs ?? '');
  const reason = (raw ?? '').trim();
  if ([...reason].length > MAX_CLOSE_REASON) {
    await context.reply(await context.render('ticket.reason_too_long'));
    return;
  }
  const { guildId, channelId, userId: actorId, tickets } = context;
  if (guildId === undefined || channelId === undefined || actorId === undefined || !tickets) {
    await context.reply(await context.render('ticket.not_ticket'));
    return;
  }
  const result = await tickets.close({ guildId, channelId, actorId, reason: reason === '' ? undefined : reason });
  await done(context, result, 'ticket.closed');
}

/** Adicionar ou remover um membro: mesmo formato, o que muda é a operação e a fala de sucesso. */
async function membro(context: CommandContext, action: 'add' | 'remove'): Promise<void> {
  await context.acknowledge();
  const targetId = context.options ? slashText(context, 'membro') : splitTarget(context.rawArgs ?? '')?.userId;
  if (targetId === undefined || targetId === '') {
    await context.reply(await context.render('ticket.missing_member'));
    return;
  }
  const { guildId, channelId, userId: actorId, tickets } = context;
  if (guildId === undefined || channelId === undefined || actorId === undefined || !tickets) {
    await context.reply(await context.render('ticket.not_ticket'));
    return;
  }
  const input = { guildId, channelId, actorId, targetId };
  const result = action === 'add' ? await tickets.addMember(input) : await tickets.removeMember(input);
  if (!result.ok) {
    await context.reply(await ticketFailureReply(context, result));
    return;
  }
  await context.reply(await context.render(action === 'add' ? 'ticket.member_added' : 'ticket.member_removed', { member: `<@${targetId}>` }));
}

async function renomear(context: CommandContext): Promise<void> {
  await context.acknowledge();
  const name = (context.options ? slashText(context, 'nome') : (context.rawArgs ?? '')) ?? '';
  if (name.trim() === '') {
    await context.reply(await context.render('ticket.missing_name'));
    return;
  }
  const { guildId, channelId, userId: actorId, tickets } = context;
  if (guildId === undefined || channelId === undefined || actorId === undefined || !tickets) {
    await context.reply(await context.render('ticket.not_ticket'));
    return;
  }
  const result = await tickets.rename({ guildId, channelId, actorId, name });
  await done(context, result, 'ticket.renamed');
}

export const command = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Gerencia tickets: abre para um membro, fecha, altera membros e renomeia')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('abrir')
        .setDescription('Abre um ticket para um membro')
        .addUserOption((option) => option.setName('membro').setDescription('Membro que vai receber o ticket').setRequired(true))
        .addStringOption((option) =>
          option.setName('tipo').setDescription('Tipo de ticket, como aparece na lista').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('fechar')
        .setDescription('Fecha este ticket, com motivo opcional')
        .addStringOption((option) =>
          option.setName('motivo').setDescription('Motivo do fechamento').setMaxLength(MAX_CLOSE_REASON).setRequired(false),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('adicionar')
        .setDescription('Adiciona um membro a este ticket')
        .addUserOption((option) => option.setName('membro').setDescription('Membro que será adicionado').setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('remover')
        .setDescription('Remove um membro deste ticket')
        .addUserOption((option) => option.setName('membro').setDescription('Membro que será removido').setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('renomear')
        .setDescription('Muda o nome deste ticket')
        .addStringOption((option) => option.setName('nome').setDescription('Novo nome do canal').setMaxLength(100).setRequired(true)),
    ),
  access: {
    kind: 'guild',
    userPermissions: [],
    botPermissions: [],
    requireChannelSend: true,
    messages: {
      guildOnly: 'Use este comando em um canal de texto de servidor.',
    },
  },
  help: { topic: 'mod' },
  scope: 'global' as const,
  routes: [
    {
      path: ['abrir'],
      aliases: ['ticket-abrir'],
      mentionDefault: true,
      examples: [
        { slash: '/ticket abrir membro:@Fulano tipo:Suporte', prefix: 'k!ticket @Fulano Suporte' },
        { slash: '/ticket abrir membro:123456789012345678 tipo:Suporte', prefix: 'k!ticket-abrir 123456789012345678 Suporte' },
      ],
      execute: abrir,
    },
    {
      path: ['fechar'],
      aliases: ['ticket-fechar'],
      examples: [
        { slash: '/ticket fechar motivo:Resolvido', prefix: 'k!ticket-fechar Resolvido' },
      ],
      execute: fechar,
    },
    {
      path: ['adicionar'],
      aliases: ['ticket-adicionar'],
      examples: [
        { slash: '/ticket adicionar membro:@Fulano', prefix: 'k!ticket-adicionar @Fulano' },
      ],
      execute: (context: CommandContext) => membro(context, 'add'),
    },
    {
      path: ['remover'],
      aliases: ['ticket-remover'],
      examples: [
        { slash: '/ticket remover membro:@Fulano', prefix: 'k!ticket-remover @Fulano' },
      ],
      execute: (context: CommandContext) => membro(context, 'remove'),
    },
    {
      path: ['renomear'],
      aliases: ['ticket-renomear'],
      examples: [
        { slash: '/ticket renomear nome:pagamento-pendente', prefix: 'k!ticket-renomear pagamento-pendente' },
      ],
      execute: renomear,
    },
  ],
} satisfies ChatInputCommand;
