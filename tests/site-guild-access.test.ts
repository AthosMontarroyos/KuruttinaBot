import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createManagerCheck } from '../apps/site/server/guild-access.js';
import type { GuildAuthorization } from '../apps/site/server/http-utils.js';
import type { ManageRolesResult } from '../apps/site/server/discord.js';

const guildId = '123456789012345678';
const userId = '223456789012345678';
let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); });
  server = undefined;
});

async function serve(authorization: GuildAuthorization, permission: ManageRolesResult, config = { botToken: 'token' as string | undefined, devMock: undefined as unknown }) {
  const canManageGuild = vi.fn(async (_guildId: string, _userId: string) => permission);
  const check = createManagerCheck(config, { getAuthorizedGuild: () => authorization }, { canManageGuild });
  server = createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (await check(req, res, path)) return;
    res.writeHead(200).end('passou');
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected local HTTP server.');
  return { origin: `http://127.0.0.1:${address.port}`, canManageGuild };
}

describe('reconferência da permissão antes de alterações no painel', () => {
  it('recusa a alteração de quem perdeu a permissão ou saiu do servidor', async () => {
    const { origin, canManageGuild } = await serve({ status: 'ok', discordId: userId }, { ok: true, allowed: false });
    const response = await fetch(`${origin}/api/guilds/${guildId}/templates`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(canManageGuild).toHaveBeenCalledWith(guildId, userId);
  });

  it('deixa passar quem ainda administra o servidor', async () => {
    const { origin } = await serve({ status: 'ok', discordId: userId }, { ok: true, allowed: true });
    const response = await fetch(`${origin}/api/guilds/${guildId}/logs`, { method: 'PUT', body: '{}' });
    expect(await response.text()).toBe('passou');
  });

  it('não consulta o Discord em leituras nem quando a sessão já não tem o servidor', async () => {
    const forbidden = await serve({ status: 'forbidden' }, { ok: true, allowed: false });
    expect(await (await fetch(`${forbidden.origin}/api/guilds/${guildId}/templates`, { method: 'DELETE' })).text()).toBe('passou');
    expect(await (await fetch(`${forbidden.origin}/api/guilds/${guildId}/roles`)).text()).toBe('passou');
    expect(forbidden.canManageGuild).not.toHaveBeenCalled();
  });

  it('sem como conferir no Discord, a alteração não passa', async () => {
    const { origin } = await serve({ status: 'ok', discordId: userId }, { ok: false, reason: 'unavailable' });
    expect((await fetch(`${origin}/api/guilds/${guildId}/auto-role`, { method: 'PATCH', body: '{}' })).status).toBe(503);
  });
});
