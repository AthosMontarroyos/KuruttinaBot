import { withEmojis } from '#bot/command-system/responses.js';
import type { CommandContext, CommandReply, TicketCommandReason, TicketCommandResult } from '#bot/command-system/types.js';
import type { MessageKey } from '#bot/application/messages/catalog.js';

type Failure = Extract<TicketCommandResult, { ok: false }>;

/** Falas do catálogo para cada motivo que o comando escolhe. `service` usa o texto do próprio serviço. */
const reasonKeys = {
  type_unknown: 'ticket.type_unknown',
  not_staff: 'ticket.not_staff',
  member_missing: 'ticket.member_missing',
  not_ticket: 'ticket.not_ticket',
  opener: 'ticket.opener_protected',
  unavailable: 'ticket.failed',
} as const satisfies Record<Exclude<TicketCommandReason, 'service'>, MessageKey>;

/** Resposta de uma recusa: fala do catálogo, ou a falha do serviço com o emoji dela. */
export async function ticketFailureReply(context: CommandContext, failure: Failure): Promise<CommandReply> {
  if (failure.reason === 'service') return withEmojis(await context.emoji(failure.emojiName), failure.message);
  return context.render(reasonKeys[failure.reason]);
}
