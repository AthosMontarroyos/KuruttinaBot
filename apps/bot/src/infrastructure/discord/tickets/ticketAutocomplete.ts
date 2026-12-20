import type { AutocompleteInteraction } from 'discord.js';
import type { TicketCommandPort } from '#bot/command-system/types.js';
import { log } from '#bot/infrastructure/logging/logger.js';
import { filterTypeOptions } from './ticketTypeMatch.js';

/** Comandos e subcomandos cujo `tipo` é o tipo de ticket. */
function hasTypeOption(interaction: AutocompleteInteraction): boolean {
  if (interaction.commandName === 'abrir-ticket') return true;
  return interaction.commandName === 'ticket' && interaction.options.getSubcommand(false) === 'abrir';
}

/**
 * Autocomplete do `tipo` de `/abrir-ticket` e `/ticket abrir`: até 25 tipos habilitados que começam pelo texto
 * digitado. Nunca lança: qualquer falha responde uma lista vazia.
 */
export async function handleTicketAutocomplete(interaction: AutocompleteInteraction, port?: TicketCommandPort): Promise<void> {
  try {
    const focused = interaction.options.getFocused(true);
    const guildId = interaction.guildId;
    if (!port || guildId === null || focused.name !== 'tipo' || !hasTypeOption(interaction)) {
      await interaction.respond([]);
      return;
    }
    const types = await port.listTypes(guildId);
    // Nome e valor do Discord aceitam até 100 caracteres.
    await interaction.respond(filterTypeOptions(types, focused.value).map((type) => ({
      name: type.name.slice(0, 100),
      value: type.name.slice(0, 100),
    })));
  } catch (error: unknown) {
    log('error', 'ticket_autocomplete_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
    await interaction.respond([]).catch(() => undefined);
  }
}
