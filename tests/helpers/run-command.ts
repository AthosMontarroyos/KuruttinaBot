import { validateCommandAccess } from '../../apps/bot/src/command-system/access.js';
import type { ChatInputCommand, CommandContext } from '../../apps/bot/src/command-system/types.js';

/**
 * Mesmo caminho do CommandsHandler para um comando sem rotas: confere o acesso declarado e só então chama o executor.
 * Os executores não conferem o acesso de novo.
 */
export async function runCommand(command: ChatInputCommand, context: CommandContext): Promise<void> {
  const denied = await validateCommandAccess(command.access, context);
  if (denied) { await context.reply(denied); return; }
  if (command.execute === undefined) throw new Error(`Command has no executor: ${command.data.name}`);
  await command.execute(context);
}
