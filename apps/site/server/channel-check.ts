import type { ServerResponse } from 'node:http';
import type { DiscordBot } from './discord.js';
import { sendDiscordFailure, sendJson } from './http-utils.js';

/**
 * Confere que o canal existe no servidor, na mesma lista do seletor do painel.
 * Responde 422 `invalid_channel` se não existe, 409 se o bot saiu do servidor e 503 se o Discord falhou.
 */
export async function respondUnlessChannelInGuild(
  res: ServerResponse,
  discord: Pick<DiscordBot, 'listChannels'>,
  guildId: string,
  channelId: string,
): Promise<boolean> {
  const result = await discord.listChannels(guildId);
  if (!result.ok) { sendDiscordFailure(res, result.reason); return false; }
  if (!result.items.some((channel) => channel.id === channelId)) { sendJson(res, 422, { error: 'invalid_channel' }); return false; }
  return true;
}
