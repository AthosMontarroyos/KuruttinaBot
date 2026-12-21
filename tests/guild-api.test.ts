import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createGuildApi } from '../apps/site/server/guild.js';
import { createDiscordBot } from '../apps/site/server/discord.js';
import { readSiteConfig } from '../apps/site/server/config.js';
import { listCategories, listChannels as fetchChannels, listRoles } from '../apps/site/src/lib/guild-api.js';

const environment = {
  SESSION_FILE: '',
  APP_ENV: 'production',
  SITE_URL: 'https://kuruttina.kurutta.dev',
  ASSETS_BASE_URL: 'https://assets.example.com/',
  DATABASE_URL: 'postgres://kuruttina_site:test-pw@db.internal:5432/kuruttina',
  DISCORD_BOT_TOKEN: 'secret-bot-token',
};
const guildId = '123456789012345678';

const discordChannels = [
  { id: '300000000000000002', name: 'Voz', type: 4, position: 2 },
  { id: '300000000000000001', name: 'Texto', type: 4, position: 1 },
  { id: '200000000000000003', name: 'regras', type: 0, parent_id: '300000000000000001', position: 1 },
  { id: '200000000000000002', name: 'geral', type: 0, parent_id: '300000000000000001', position: 0 },
  { id: '200000000000000004', name: 'sala-de-voz', type: 2, parent_id: '300000000000000002', position: 0 },
  { id: '200000000000000005', name: 'avisos', type: 5, position: 0 },
  { id: '200000000000000001', name: 'soltos', type: 0, position: 5 },
];

const discordRoles = [
  { id: guildId, name: '@everyone', color: 0, position: 0, managed: false },
  { id: '400000000000000001', name: 'Membro', color: 0, position: 1, managed: false, icon: null, unicode_emoji: '🛡️' },
  { id: '400000000000000003', name: 'Admin', color: 0xff0000, position: 5, managed: false, icon: 'abc123', unicode_emoji: null, permissions: '8' },
  { id: '400000000000000002', name: 'Kuruttina', color: 0x5865f2, position: 3, managed: true },
];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('discord bot reads', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads the channels with the bot token and keeps only text and announcement channels, in Discord order', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, discordChannels));
    const result = await createDiscordBot(readSiteConfig(environment)).listChannels(guildId);
    expect(fetchMock).toHaveBeenCalledWith(`https://discord.com/api/v10/guilds/${guildId}/channels`, expect.objectContaining({ headers: { Authorization: 'Bot secret-bot-token' } }));
    expect(result).toEqual({
      ok: true,
      items: [
        { id: '200000000000000005', name: 'avisos', type: 'announcement', category: null },
        { id: '200000000000000001', name: 'soltos', type: 'text', category: null },
        { id: '200000000000000002', name: 'geral', type: 'text', category: 'Texto' },
        { id: '200000000000000003', name: 'regras', type: 'text', category: 'Texto' },
      ],
    });
  });

  it('lists the categories in Discord order from the same call that lists the channels', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, discordChannels));
    const discord = createDiscordBot(readSiteConfig(environment));
    expect(await discord.listCategories(guildId)).toEqual({ ok: true, items: [{ id: '300000000000000001', name: 'Texto' }, { id: '300000000000000002', name: 'Voz' }] });
    await discord.listChannels(guildId);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('lists the roles from the highest to the lowest, without @everyone, with color and managed flag', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, discordRoles));
    const result = await createDiscordBot(readSiteConfig(environment)).listRoles(guildId);
    expect(fetchMock).toHaveBeenCalledWith(`https://discord.com/api/v10/guilds/${guildId}/roles`, expect.objectContaining({ headers: { Authorization: 'Bot secret-bot-token' } }));
    expect(result).toEqual({
      ok: true,
      items: [
        {
          id: '400000000000000003', name: 'Admin', color: '#ff0000', managed: false,
          iconUrl: 'https://cdn.discordapp.com/role-icons/400000000000000003/abc123.png', unicodeEmoji: null, dangerous: true,
        },
        { id: '400000000000000002', name: 'Kuruttina', color: '#5865f2', managed: true, iconUrl: null, unicodeEmoji: null, dangerous: false },
        { id: '400000000000000001', name: 'Membro', color: null, managed: false, iconUrl: null, unicodeEmoji: '🛡️', dangerous: false },
      ],
    });
  });

  it('lists the roles the color import would reuse: same rule as the bot, below its highest role', async () => {
    const botId = '900000000000000001';
    const roles = [
      { id: guildId, name: '@everyone', color: 0, position: 0, managed: false, permissions: '0' },
      { id: '400000000000000001', name: 'Kuruttina', color: 0, position: 5, managed: true, permissions: '268435456' },
      { id: '400000000000000002', name: 'Staff', color: 0xff0000, position: 6, managed: false, permissions: '8' },
      { id: '400000000000000003', name: 'Ciano', color: 0x00ffff, position: 3, managed: false, permissions: '0' },
      { id: '400000000000000004', name: 'Ciano', color: 0x00ffff, position: 2, managed: false, permissions: '0' },
      { id: '400000000000000005', name: 'Vinho', color: 0x722f37, position: 4, managed: false, permissions: '1024' },
      { id: '400000000000000006', name: 'Topo', color: 0x123456, position: 7, managed: false, permissions: '0' },
      { id: '400000000000000007', name: 'Sem cor', color: 0, position: 1, managed: false, permissions: '0' },
    ];
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/users/@me')) return jsonResponse(200, { id: botId });
      if (url.endsWith(`/members/${botId}`)) return jsonResponse(200, { roles: ['400000000000000001'] });
      return jsonResponse(200, roles);
    });
    const result = await createDiscordBot(readSiteConfig(environment)).listReusableRoles(guildId);
    // Fica de fora: gerenciado, com permissão, acima do cargo mais alto do bot (posição 5), sem cor e o @everyone.
    // Os dois Ciano iguais vêm os dois: quem decide o que fazer com repetidos é quem consome a lista.
    expect(result).toEqual({ ok: true, items: [{ name: 'Ciano', color: '#00ffff' }, { name: 'Ciano', color: '#00ffff' }] });
    expect(fetchMock).toHaveBeenCalledWith(`https://discord.com/api/v10/guilds/${guildId}/members/${botId}`, expect.objectContaining({ headers: { Authorization: 'Bot secret-bot-token' } }));
  });

  it('does not list reusable roles when the bot member cannot be read', async () => {
    fetchMock.mockImplementation(async (url: string) => (url.endsWith('/users/@me') ? jsonResponse(200, { id: '900000000000000001' }) : jsonResponse(404, {})));
    expect(await createDiscordBot(readSiteConfig(environment)).listReusableRoles(guildId)).toEqual({ ok: false, reason: 'bot_not_in_guild' });
  });

  it('lists the guild emojis by name without case, with the CDN url, skipping unavailable and malformed ones', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, [
      { id: '600000000000000002', name: 'Zebra', animated: true, available: true },
      { id: '600000000000000001', name: 'alfa', animated: false },
      { id: '600000000000000003', name: 'Indisponivel', animated: false, available: false },
      { id: 'nao-snowflake', name: 'ruim', animated: false },
    ]));
    const result = await createDiscordBot(readSiteConfig(environment)).listEmojis(guildId);
    expect(fetchMock).toHaveBeenCalledWith(`https://discord.com/api/v10/guilds/${guildId}/emojis`, expect.objectContaining({ headers: { Authorization: 'Bot secret-bot-token' } }));
    expect(result).toEqual({
      ok: true,
      items: [
        { id: '600000000000000001', name: 'alfa', animated: false, url: 'https://cdn.discordapp.com/emojis/600000000000000001.png' },
        { id: '600000000000000002', name: 'Zebra', animated: true, url: 'https://cdn.discordapp.com/emojis/600000000000000002.gif' },
      ],
    });
  });

  it('caches each list for a short time', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, discordRoles));
    const discord = createDiscordBot(readSiteConfig(environment));
    await discord.listRoles(guildId);
    await discord.listRoles(guildId);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('checks Manage Roles from the current owner, @everyone and the member roles', async () => {
    const owner = '700000000000000001';
    const member = '700000000000000002';
    const roles = [
      { id: guildId, name: '@everyone', permissions: '1024' },
      { id: '400000000000000001', name: 'Cargos', permissions: String(0x10000000) },
      { id: '400000000000000003', name: 'Admin', permissions: '8' },
      { id: '400000000000000004', name: 'Moderador', permissions: '2' },
    ];
    const answer = (memberRoles: string[] | null) => (url: string) => {
      if (url.endsWith(`/guilds/${guildId}`)) return Promise.resolve(jsonResponse(200, { id: guildId, owner_id: owner }));
      if (url.endsWith('/roles')) return Promise.resolve(jsonResponse(200, roles));
      return Promise.resolve(memberRoles === null ? jsonResponse(404, { code: 10007 }) : jsonResponse(200, { roles: memberRoles }));
    };
    const check = async (memberRoles: string[] | null, userId = member) => {
      fetchMock.mockReset();
      fetchMock.mockImplementation(answer(memberRoles));
      return createDiscordBot(readSiteConfig(environment)).canManageRoles(guildId, userId);
    };
    expect(await check([], owner)).toEqual({ ok: true, allowed: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await check(['400000000000000001'])).toEqual({ ok: true, allowed: true });
    expect(fetchMock).toHaveBeenCalledWith(`https://discord.com/api/v10/guilds/${guildId}/members/${member}`, expect.objectContaining({ headers: { Authorization: 'Bot secret-bot-token' } }));
    expect(await check(['400000000000000003'])).toEqual({ ok: true, allowed: true });
    // Só Gerenciar servidor ou expulsar (aqui, o bit 2) não bastam.
    expect(await check(['400000000000000004'])).toEqual({ ok: true, allowed: false });
    expect(await check([])).toEqual({ ok: true, allowed: false });
    expect(await check(null)).toEqual({ ok: true, allowed: false });
    expect(await check([], 'not-a-snowflake')).toEqual({ ok: true, allowed: false });

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(403, { code: 50001 }));
    expect(await createDiscordBot(readSiteConfig(environment)).canManageRoles(guildId, member)).toEqual({ ok: false, reason: 'bot_not_in_guild' });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(500, {}));
    expect(await createDiscordBot(readSiteConfig(environment)).canManageRoles(guildId, member)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('is unavailable without a token and does not call Discord', async () => {
    const { DISCORD_BOT_TOKEN: _removed, ...withoutToken } = environment;
    const discord = createDiscordBot(readSiteConfig(withoutToken));
    expect(await discord.listChannels(guildId)).toEqual({ ok: false, reason: 'unavailable' });
    expect(await discord.listRoles(guildId)).toEqual({ ok: false, reason: 'unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses ids that are not snowflakes before building the Discord path', async () => {
    const discord = createDiscordBot(readSiteConfig(environment));
    for (const id of ['../users/@me', '12', '']) {
      expect(await discord.listChannels(id)).toEqual({ ok: false, reason: 'unavailable' });
      expect(await discord.listRoles(id)).toEqual({ ok: false, reason: 'unavailable' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([[403], [404]])('reports the bot is not in the guild when Discord answers %i', async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, { message: 'x' }));
    expect(await createDiscordBot(readSiteConfig(environment)).listRoles(guildId)).toEqual({ ok: false, reason: 'bot_not_in_guild' });
  });

  it('keeps a 403 or 404 in cache for a minute, so repeated calls do not spend the bot token', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      fetchMock.mockResolvedValue(jsonResponse(404, { code: 10004 }));
      const discord = createDiscordBot(readSiteConfig(environment));
      expect(await discord.listRoles(guildId)).toEqual({ ok: false, reason: 'bot_not_in_guild' });
      expect(await discord.listRoles(guildId)).toEqual({ ok: false, reason: 'bot_not_in_guild' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      await discord.listRoles(guildId);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits the Retry-After of a 429 before asking Discord again, for the path or for everything when global', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const limited = (headers: Record<string, string>) => new Response('{}', { status: 429, headers: { 'Content-Type': 'application/json', ...headers } });
      const discord = createDiscordBot(readSiteConfig(environment));
      fetchMock.mockResolvedValueOnce(limited({ 'Retry-After': '2' }));
      expect(await discord.listChannels(guildId)).toEqual({ ok: false, reason: 'unavailable' });
      expect(await discord.listChannels(guildId)).toEqual({ ok: false, reason: 'unavailable' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      fetchMock.mockImplementation(async (url: string) => jsonResponse(200, url.endsWith('/roles') ? discordRoles : discordChannels));
      // Outro caminho segue livre quando o limite não é global.
      expect((await discord.listRoles(guildId)).ok).toBe(true);
      vi.advanceTimersByTime(2_100);
      expect((await discord.listChannels(guildId)).ok).toBe(true);

      const other = createDiscordBot(readSiteConfig(environment));
      fetchMock.mockResolvedValueOnce(limited({ 'Retry-After': '5', 'X-RateLimit-Global': 'true' }));
      await other.listChannels(guildId);
      const calls = fetchMock.mock.calls.length;
      expect(await other.listRoles(guildId)).toEqual({ ok: false, reason: 'unavailable' });
      expect(fetchMock).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([[429], [500]])('reports unavailable for Discord status %i, and when the network fails', async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, {}));
    expect(await createDiscordBot(readSiteConfig(environment)).listChannels(guildId)).toEqual({ ok: false, reason: 'unavailable' });
    fetchMock.mockRejectedValueOnce(new Error('rede'));
    expect(await createDiscordBot(readSiteConfig(environment)).listChannels('223456789012345678')).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('guild lists API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: '111111111111111111' };
  const discord = { listChannels: vi.fn(), listCategories: vi.fn(), listRoles: vi.fn(), listEmojis: vi.fn() };
  const authorizedGuilds: string[] = [];
  let commonGuilds: Array<{ id: string; name: string; iconUrl: string | null }> = [];

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: '111111111111111111' };
    for (const mock of Object.values(discord)) mock.mockReset();
    authorizedGuilds.length = 0;
    commonGuilds = [];
    const api = createGuildApi(
      {
        getAuthorizedGuild: (_req: IncomingMessage, id: string) => { authorizedGuilds.push(id); return authorization; },
        getCommonGuilds: async () => commonGuilds,
      } as never,
      discord as never,
    );
    server = createServer((req, res) => {
      if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '')) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected local HTTP server.');
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterEach(async () => { await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))); });

  it('lists the emojis of the other common guilds, skipping the open one, empty ones and failures', async () => {
    commonGuilds = [
      { id: guildId, name: 'Aberto', iconUrl: null },
      { id: '500000000000000001', name: 'Outro', iconUrl: 'https://cdn.example/i.png' },
      { id: '500000000000000002', name: 'Vazio', iconUrl: null },
      { id: '500000000000000003', name: 'Caiu', iconUrl: null },
    ];
    const emoji = { id: '9', name: 'gato', animated: false, url: 'https://cdn.example/9.png' };
    discord.listEmojis
      .mockResolvedValueOnce({ ok: true, items: [emoji] })
      .mockResolvedValueOnce({ ok: true, items: [] })
      .mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    const response = await fetch(`${origin}/api/guilds/${guildId}/shared-emojis`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ id: '500000000000000001', name: 'Outro', iconUrl: 'https://cdn.example/i.png', emojis: [emoji] }] });
    expect(discord.listEmojis).toHaveBeenCalledTimes(3);
    expect(authorizedGuilds).toEqual([guildId]);
  });

  it('refuses the shared emojis to someone who cannot manage the guild', async () => {
    authorization = { status: 'forbidden' };
    const response = await fetch(`${origin}/api/guilds/${guildId}/shared-emojis`);
    expect(response.status).toBeGreaterThanOrEqual(401);
    expect(discord.listEmojis).not.toHaveBeenCalled();
  });

  it.each([
    ['channels', 'listChannels'],
    ['categories', 'listCategories'],
    ['roles', 'listRoles'],
    ['emojis', 'listEmojis'],
  ] as const)('returns the %s of an authorized guild without caching them in the browser', async (list, method) => {
    discord[method].mockResolvedValueOnce({ ok: true, items: [{ id: '1', name: 'x' }] });
    const response = await fetch(`${origin}/api/guilds/${guildId}/${list}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ items: [{ id: '1', name: 'x' }] });
    expect(authorizedGuilds).toEqual([guildId]);
    expect(discord[method]).toHaveBeenCalledWith(guildId);
  });

  it('answers 401 without a session and 404 for a guild the user does not manage, never asking Discord', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await fetch(`${origin}/api/guilds/${guildId}/roles`)).status).toBe(401);
    authorization = { status: 'forbidden' };
    expect((await fetch(`${origin}/api/guilds/${guildId}/roles`)).status).toBe(404);
    expect(discord.listRoles).not.toHaveBeenCalled();
  });

  it('rejects malformed guild ids before authorizing, and ignores other lists', async () => {
    expect((await fetch(`${origin}/api/guilds/abc/channels`)).status).toBe(404);
    expect(authorizedGuilds).toEqual([]);
    expect((await fetch(`${origin}/api/guilds/${guildId}/members`)).status).toBe(404);
    expect(authorizedGuilds).toEqual([]);
  });

  it('maps the Discord failures to 409 (bot not in the guild) and 503, without leaking details', async () => {
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    const missing = await fetch(`${origin}/api/guilds/${guildId}/roles`);
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({ error: 'bot_not_in_guild' });
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    const down = await fetch(`${origin}/api/guilds/${guildId}/roles`);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: 'unavailable' });
    discord.listRoles.mockRejectedValueOnce(new Error('secret-bot-token'));
    const broken = await fetch(`${origin}/api/guilds/${guildId}/roles`);
    expect(broken.status).toBe(503);
    expect(await broken.text()).not.toContain('secret-bot-token');
  });

  it('only accepts GET and HEAD', async () => {
    const response = await fetch(`${origin}/api/guilds/${guildId}/channels`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });
});

describe('guild lists client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['channels', fetchChannels],
    ['categories', listCategories],
    ['roles', listRoles],
  ] as const)('reads the %s of the guild with the session cookie', async (list, read) => {
    const items = [{ id: '200000000000000001', name: 'geral' }];
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items }));
    expect(await read(guildId)).toEqual({ ok: true, items });
    expect(fetchMock).toHaveBeenCalledWith(`/api/guilds/${guildId}/${list}`, expect.objectContaining({ method: 'GET', credentials: 'same-origin' }));
  });

  it.each([
    [409, { error: 'bot_not_in_guild' }, 'bot_not_in_guild'],
    [401, { error: 'unauthenticated' }, 'unauthenticated'],
    [404, { error: 'not_found' }, 'not_found'],
    [503, { error: 'unavailable' }, 'unavailable'],
    [500, { error: 'algo-novo' }, 'unavailable'],
  ] as const)('maps status %i to %s', async (status, body, error) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, body));
    expect(await listRoles(guildId)).toEqual({ ok: false, error });
  });

  it('reports unavailable when the network fails or the answer is not JSON', async () => {
    fetchMock.mockRejectedValueOnce(new Error('rede'));
    expect(await listRoles(guildId)).toEqual({ ok: false, error: 'unavailable' });
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    expect(await listRoles(guildId)).toEqual({ ok: false, error: 'unavailable' });
  });
});

describe('cargo recém-criado', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { vi.useFakeTimers(); fetchMock = vi.fn(async () => jsonResponse(200, discordRoles)); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reads the role list again once it is forgotten, but not right after a read unless asked', async () => {
    const bot = createDiscordBot(readSiteConfig(environment));
    await bot.listRoles(guildId);
    bot.forgetRoles(guildId);
    await bot.listRoles(guildId);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3_000);
    bot.forgetRoles(guildId);
    await bot.listRoles(guildId);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    bot.forgetRoles(guildId, 0);
    await bot.listRoles(guildId);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
