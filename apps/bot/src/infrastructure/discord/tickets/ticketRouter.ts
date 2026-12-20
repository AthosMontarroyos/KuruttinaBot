import {
  GuildMember,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Guild,
  type InteractionReplyOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import { MAX_CLOSE_REASON } from '@kuruttina/message-templates/ticket-config';
import { withEmojis } from '#bot/command-system/responses.js';
import { createEmojiResolver } from '#bot/infrastructure/discord/commands/commandContext.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import type { TicketRecord } from './ticketPorts.js';
import type { TicketService } from './ticketService.js';

/** Ação de um botão ou modal do ticket. `cancel` não tem ticket; `closemodal` é o envio do formulário de motivo. */
export type TicketAction = 'close' | 'claim' | 'closeyes' | 'closereason' | 'reopen' | 'delete' | 'deleteyes' | 'cancel' | 'closemodal';

export interface TicketCustomId {
  readonly action: TicketAction;
  /** Id do ticket no banco; `null` só no cancelamento. */
  readonly ticketId: number | null;
}

/** Ids estritos: ação conhecida e id numérico de até 15 dígitos (cabe em inteiro seguro). */
const TICKET_BUTTON = /^kt:tk:(close|claim|closeyes|closereason|reopen|delete|deleteyes):(\d{1,15})$/u;
const TICKET_MODAL = /^kt:tk:closemodal:(\d{1,15})$/u;
const CANCEL = 'kt:tk:cancel';
const MODAL_REASON_FIELD = 'reason';

/** Id de botão ou modal do ticket, ou `null` para qualquer outro `custom_id`. */
export function parseTicketCustomId(customId: string): TicketCustomId | null {
  if (customId === CANCEL) return { action: 'cancel', ticketId: null };
  const button = TICKET_BUTTON.exec(customId);
  if (button) return { action: button[1] as TicketAction, ticketId: Number(button[2]) };
  const modal = TICKET_MODAL.exec(customId);
  if (modal) return { action: 'closemodal', ticketId: Number(modal[1]) };
  return null;
}

export function isTicketCustomId(customId: string): boolean {
  return parseTicketCustomId(customId) !== null;
}

/** Formulário "Fechar com motivo": parágrafo opcional, até 300 caracteres. */
function closeReasonModal(ticketId: number): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`kt:tk:closemodal:${ticketId}`)
    .setTitle('Fechar ticket')
    .addLabelComponents((label) => label
      .setLabel('Motivo')
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId(MODAL_REASON_FIELD)
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(MAX_CLOSE_REASON)
        .setRequired(false)));
}

type TicketInteraction = ButtonInteraction | ModalSubmitInteraction;
type Emoji = ReturnType<typeof createEmojiResolver>;

/** Resposta efêmera. Depois de defer ou reply, vai por followUp. Falha de envio fica com quem chamou. */
async function answer(interaction: TicketInteraction, content: string): Promise<void> {
  const options: InteractionReplyOptions = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  if (interaction.deferred || interaction.replied) await interaction.followUp(options);
  else await interaction.reply(options);
}

/**
 * Ticket e membro de um clique ou envio. Confere se o ticket existe e se o canal é o mesmo do botão: um
 * `custom_id` copiado de outro ticket não age aqui. Responde sozinho quando recusa e devolve `null`.
 */
async function ticketContext(
  interaction: TicketInteraction,
  service: TicketService,
  emoji: Emoji,
  ticketId: number,
): Promise<{ ticket: TicketRecord; member: GuildMember } | null> {
  const guild: Guild | null = interaction.guild;
  if (!guild) {
    await answer(interaction, withEmojis(await emoji('ops'), 'Isso só funciona em servidor.'));
    return null;
  }
  const ticket = await service.findTicket(guild.id, ticketId);
  if (!ticket) {
    await answer(interaction, withEmojis(await emoji('search'), 'Este ticket não existe mais.'));
    return null;
  }
  if (ticket.channelId !== interaction.channelId) {
    await answer(interaction, withEmojis(await emoji('warning'), 'Este botão não pertence a este ticket.'));
    return null;
  }
  const member = interaction.member instanceof GuildMember ? interaction.member : await guild.members.fetch(interaction.user.id);
  return { ticket, member };
}

/** Falha de uma ação: mensagem efêmera com o emoji da falha. */
async function answerFailure(interaction: TicketInteraction, emoji: Emoji, result: { emojiName: string; message: string }): Promise<void> {
  await answer(interaction, withEmojis(await emoji(result.emojiName), result.message));
}

/** Falha inesperada: registra só o nome do erro e responde com a mensagem genérica. */
async function answerUnexpected(interaction: TicketInteraction, emoji: Emoji, event: string, action: string, error: unknown): Promise<void> {
  log('error', event, { action, errorName: error instanceof Error ? error.name : 'UnknownError' });
  try {
    await answer(interaction, withEmojis(await emoji('error'), 'Não consegui executar esta ação. Tente de novo daqui a pouco.'));
  } catch (answerError) {
    log('error', 'ticket_interaction_response_failed', { action, errorName: answerError instanceof Error ? answerError.name : 'UnknownError' });
  }
}

/**
 * Botões do ticket (`kt:tk:`). Nunca lança: falha vira log e resposta genérica. A confirmação de fechar e de apagar
 * sai como efêmera; as ações que mudam o canal confirmam o clique e publicam no próprio canal.
 */
export async function handleTicketButton(interaction: ButtonInteraction, service: TicketService): Promise<void> {
  const parsed = parseTicketCustomId(interaction.customId);
  if (!parsed || parsed.action === 'closemodal') return;
  const emoji = createEmojiResolver(interaction.client.application);
  const action = parsed.action;
  try {
    if (action === 'cancel') {
      await interaction.update({ content: withEmojis(await emoji('sucess'), 'Tudo certo, nada foi alterado.'), embeds: [], components: [] });
      return;
    }
    if (parsed.ticketId === null) return;
    const context = await ticketContext(interaction, service, emoji, parsed.ticketId);
    if (!context) return;
    const { ticket, member } = context;

    switch (action) {
      case 'close': {
        const result = await service.requestClose(ticket, member);
        if (!result.ok) return await answerFailure(interaction, emoji, result);
        await interaction.reply({ ...result.reply, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
      case 'closereason': {
        if (!(await service.canClose(ticket, member))) {
          return await answerFailure(interaction, emoji, { emojiName: 'lock', message: 'Só a equipe deste ticket pode fazer isso.' });
        }
        await interaction.showModal(closeReasonModal(ticket.id));
        return;
      }
      case 'closeyes': {
        await interaction.deferUpdate();
        const result = await service.close({ ticket, member });
        if (!result.ok) return await answerFailure(interaction, emoji, result);
        await interaction.editReply({ content: withEmojis(await emoji('sucess'), 'Pronto. Ticket fechado.'), embeds: [], components: [] });
        return;
      }
      case 'claim': {
        await interaction.deferUpdate();
        const result = await service.claim({ ticket, member });
        if (!result.ok) await answerFailure(interaction, emoji, result);
        return;
      }
      case 'reopen': {
        await interaction.deferUpdate();
        const result = await service.reopen({ ticket, member });
        if (!result.ok) await answerFailure(interaction, emoji, result);
        return;
      }
      case 'delete': {
        const result = await service.requestDelete(ticket, member);
        if (!result.ok) return await answerFailure(interaction, emoji, result);
        await interaction.reply({ ...result.reply, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
      case 'deleteyes': {
        await interaction.deferUpdate();
        const result = await service.delete({ ticket, member });
        if (!result.ok) return await answerFailure(interaction, emoji, result);
        await interaction.editReply({ content: withEmojis(await emoji('sucess'), 'Pronto. Ticket apagado.'), embeds: [], components: [] });
        return;
      }
    }
  } catch (error) {
    await answerUnexpected(interaction, emoji, 'ticket_interaction_failed', action, error);
  }
}

/**
 * Formulário de motivo (`kt:tk:closemodal:<id>`). Defere a resposta antes de ler o banco; o motivo vai só para a
 * mensagem de fechamento e para o log. Nunca lança.
 */
export async function handleTicketModal(interaction: ModalSubmitInteraction, service: TicketService): Promise<void> {
  const parsed = parseTicketCustomId(interaction.customId);
  if (!parsed || parsed.action !== 'closemodal' || parsed.ticketId === null) return;
  const emoji = createEmojiResolver(interaction.client.application);
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const context = await ticketContext(interaction, service, emoji, parsed.ticketId);
    if (!context) return;
    const { ticket, member } = context;
    const reason = interaction.fields.getTextInputValue(MODAL_REASON_FIELD).trim();
    const result = await service.close({ ticket, member, reason: reason === '' ? undefined : reason });
    if (!result.ok) return await answerFailure(interaction, emoji, result);
    await interaction.editReply({ content: withEmojis(await emoji('sucess'), 'Pronto. Ticket fechado.') });
  } catch (error) {
    await answerUnexpected(interaction, emoji, 'ticket_interaction_failed', 'closemodal', error);
  }
}
