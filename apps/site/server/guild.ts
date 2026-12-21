/**
 * API de leituras do servidor (`GET /api/guilds/:guildId/channels|categories|roles|voice-channels|emojis|shared-emojis`), consumida só pelo
 * painel do site, nos seletores de canal, categoria, cargo, canal de voz e emoji. Autorização por servidor vem de `auth.ts`
 * (`getAuthorizedGuild`); a leitura no Discord, de `discord.ts`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createAuth } from './auth.js';
import type { DiscordBot, DiscordListResult } from './discord.js';
import { runForGuild, sendDiscordFailure, sendJson } from './http-utils.js';

type Auth = Awaited<ReturnType<typeof createAuth>>;
type Lists = 'channels' | 'categories' | 'roles' | 'voice-channels' | 'emojis';

const sharedEmojisPath = /^\/api\/guilds\/([^/]+)\/shared-emojis$/u;
/** Máximo de servidores em comum com emojis numa resposta. */
const maxSharedGuilds = 25;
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

  // Emojis dos outros servidores que a pessoa administra e em que o bot também está; quem falha no Discord fica de fora.
  async function respondShared(res: ServerResponse, req: IncomingMessage, guildId: string): Promise<void> {
    const guilds = (await auth.getCommonGuilds(req)).filter((guild) => guild.id !== guildId).slice(0, maxSharedGuilds);
    const lists = await Promise.all(guilds.map((guild) => discord.listEmojis(guild.id)));
    const items = guilds.flatMap((guild, index) => {
      const list = lists[index];
      return list?.ok && list.items.length > 0 ? [{ id: guild.id, name: guild.name, iconUrl: guild.iconUrl, emojis: list.items }] : [];
    });
    sendJson(res, 200, { items });
  }

  // Devolve true quando a rota é de uma dessas listas e já foi (ou será) respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string, search = ''): boolean {
    const shared = sharedEmojisPath.exec(path);
    if (shared) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true; }
      const sharedGuildId = shared[1] ?? '';
      runForGuild(res, sharedGuildId, () => auth.getAuthorizedGuild(req, sharedGuildId), () => respondShared(res, req, sharedGuildId));
      return true;
    }
    const match = listPath.exec(path);
    if (!match) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true; }
    const guildId = match[1] ?? '';
    const list = match[2] as Lists;
    // `?fresh=1`: o painel achou um cargo que não está na lista e pede uma leitura nova (só depois da autorização).
    const fresh = list === 'roles' && new URLSearchParams(search).get('fresh') === '1';
    runForGuild(res, guildId, () => auth.getAuthorizedGuild(req, guildId), () => {
      if (fresh) discord.forgetRoles(guildId);
      return respond(res, guildId, list);
    });
    return true;
  };

  return { handle };
}
