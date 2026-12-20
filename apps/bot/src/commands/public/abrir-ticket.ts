import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommand, CommandContext } from '#bot/command-system/types.js';
import { ticketFailureReply } from '#bot/infrastructure/discord/tickets/ticketCommandReplies.js';

/**
 * Abre um ticket para quem chamou. A categoria `public/` exige o acesso `public`, então o "só em servidor" vale aqui:
 * o slash não aparece em DM (`setContexts`) e o prefixo responde a recusa quando não há servidor.
 */
export const command = {
  data: new SlashCommandBuilder()
    .setName('abrir-ticket')
    .setDescription('Abre um ticket de atendimento neste servidor')
    .setContexts([InteractionContextType.Guild])
    .addStringOption((option) =>
      option
        .setName('tipo')
        .setDescription('Tipo de ticket, como aparece na lista')
        .setRequired(true)
        .setAutocomplete(true),
    ),
  access: { kind: 'public' },
  help: {
    topic: 'public',
    examples: [{ slash: '/abrir-ticket tipo:Suporte', prefix: 'k!abrir-ticket Suporte' }],
  },
  scope: 'global' as const,
  async execute(context: CommandContext): Promise<void> {
    // Reconhece antes de falar com o Discord: abrir o canal pode levar mais que os 3 s da interação.
    await context.acknowledge();
    const { guildId, userId, tickets } = context;
    if (guildId === undefined || userId === undefined) {
      await context.reply(await context.render('ticket.guild_only'));
      return;
    }
    const typed = context.options
      ? context.options.find((option) => option.name === 'tipo')?.value
      : context.rawArgs;
    const typeName = typeof typed === 'string' ? typed.trim() : '';
    if (typeName === '') {
      await context.reply(await context.render('ticket.type_missing'));
      return;
    }
    if (!tickets) {
      await context.reply(await context.render('ticket.failed'));
      return;
    }

    const result = await tickets.open({ guildId, openerId: userId, actorId: userId, typeName });
    if (!result.ok) {
      await context.reply(await ticketFailureReply(context, result));
      return;
    }
    await context.reply(await context.render('ticket.opened', { channel: `<#${result.channelId ?? ''}>` }));
  },
} satisfies ChatInputCommand;
