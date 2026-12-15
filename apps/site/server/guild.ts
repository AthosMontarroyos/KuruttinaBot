/**
 * API de leituras do servidor (`GET /api/guilds/:guildId/channels|categories|roles|voice-channels|emojis`), consumida só pelo
 * painel do site, nos seletores de canal, categoria, cargo, canal de voz e emoji. Autorização por servidor vem de `auth.ts`
 * (`getAuthorizedGuild`); a leitura no Discord, de `discord.ts`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { DiscordBot, DiscordListResult } from './discord.js';
import { runForGuild, sendDiscordFailure, sendJson } from './http-utils.js';

type Auth = Awaited<ReturnType<typeof createAuth>>;
type Lists = 'channels' | 'categories' | 'roles' | 'voice-channels' | 'emojis';

const listPath = /^\/api\/guilds\/([^/]+)\/(channels|categories|roles|voice-channels|emojis)$/u;

export function createGuildApi(auth: Auth, discord: DiscordBot) {
  const readers: Record<Lists, (guildId: string) => Promise<DiscordListResult<unknown>>> = {
    channels: (guildId) => discord.listChannels(guildId),
    categories: (guildId) => discord.listCategories(guildId),
    roles: (guildId) => discord.listRoles(guildId),
    'voice-channels': (guildId) => discord.listVoiceChannels(guildId),
    emojis: (guildId) => discord.listEmojis(guildId),
  };

  async function respond(res: ServerResponse, guildId: string, list: Lists): Promise<void> {
    const result = await readers[list](guildId);
    if (result.ok) { sendJson(res, 200, { items: result.items }); return; }
    sendDiscordFailure(res, result.reason);
  }

  // Devolve true quando a rota é de uma dessas listas e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const match = listPath.exec(path);
    if (!match) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true; }
    const guildId = match[1] ?? '';
    runForGuild(res, guildId, () => auth.getAuthorizedGuild(req, guildId), () => respond(res, guildId, match[2] as Lists));
    return true;
  };

  return { handle };
}
