import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createAutoRoleApi } from '../apps/site/server/auto-role.js';

const environment = {
  SESSION_FILE: '',
  APP_ENV: 'production',
  SITE_URL: 'https://kuruttina.kurutta.dev',
  ASSETS_BASE_URL: 'https://assets.example.com/',
  DATABASE_URL: 'postgres://kuruttina_site:test-pw@db.internal:5432/kuruttina',
  DISCORD_BOT_TOKEN: 'secret-bot-token',
};
const siteUrl = environment.SITE_URL;
const guildId = '123456789012345678';
const roleA = '400000000000000001';
const roleB = '400000000000000002';
const managed = '400000000000000003';
const dangerous = '400000000000000004';
const actorId = '111111111111111111';

const role = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Cargo ${id.slice(-1)}`, color: null, managed: false, iconUrl: null, unicodeEmoji: null, dangerous: false, ...extra });

describe('auto role API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = { autoRoles: { list: vi.fn(), save: vi.fn() } };
  const discord = { listRoles: vi.fn() };

  function put(path: string, body: unknown, headers: Record<string, string> = { Origin: siteUrl }) {
    return fetch(`${origin}${path}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  const validBody = (overrides: Record<string, unknown> = {}) => ({ expectedVersion: null, enabled: true, roleIds: [roleA, roleB], waitForRules: true, ...overrides });
  const path = (target: string) => `/api/guilds/${guildId}/auto-role/${target}`;

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    database.autoRoles.list.mockReset();
    database.autoRoles.save.mockReset();
    discord.listRoles.mockReset();
    discord.listRoles.mockResolvedValue({ ok: true, items: [role(roleA), role(roleB), role(managed, { managed: true }), role(dangerous, { dangerous: true })] });
    const api = createAutoRoleApi(
      readSiteConfig(environment),
      { getAuthorizedGuild: (_req: IncomingMessage, _id: string) => authorization } as never,
      database as never,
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

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('responde 401 sem sessão e 404 sem permissão no servidor, sem tocar no banco', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await fetch(`${origin}/api/guilds/${guildId}/auto-role`)).status).toBe(401);
    expect((await put(path('member'), validBody())).status).toBe(401);
    authorization = { status: 'forbidden' };
    expect((await put(path('member'), validBody())).status).toBe(404);
    expect(database.autoRoles.list).not.toHaveBeenCalled();
    expect(database.autoRoles.save).not.toHaveBeenCalled();
  });

  it('lista só o que já foi salvo, com a data em ISO', async () => {
    database.autoRoles.list.mockResolvedValueOnce([{ target: 'member', enabled: true, roleIds: [roleA], waitForRules: false, version: 2, updatedAt: new Date('2026-01-01T00:00:00Z') }]);
    const response = await fetch(`${origin}/api/guilds/${guildId}/auto-role`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ target: 'member', enabled: true, roleIds: [roleA], waitForRules: false, version: 2, updatedAt: '2026-01-01T00:00:00.000Z' }] });
    expect(database.autoRoles.list).toHaveBeenCalledWith(guildId);
  });

  it('cria a configuração de membros e responde a versão', async () => {
    database.autoRoles.save.mockResolvedValueOnce({ ok: true, version: 1 });
    const response = await put(path('member'), validBody());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ target: 'member', version: 1 });
    expect(database.autoRoles.save).toHaveBeenCalledWith({ guildId, target: 'member', expectedVersion: null, enabled: true, roleIds: [roleA, roleB], waitForRules: true, actorId });
  });

  it('para bots, guarda sempre o padrão de esperar as regras', async () => {
    database.autoRoles.save.mockResolvedValueOnce({ ok: true, version: 1 });
    await put(path('bot'), validBody({ waitForRules: false }));
    expect(database.autoRoles.save).toHaveBeenCalledWith(expect.objectContaining({ target: 'bot', waitForRules: true }));
  });

  it('aceita desligar sem cargos sem consultar o Discord', async () => {
    database.autoRoles.save.mockResolvedValueOnce({ ok: true, version: 3 });
    const response = await put(path('member'), validBody({ expectedVersion: 2, enabled: false, roleIds: [] }));
    expect(response.status).toBe(200);
    expect(discord.listRoles).not.toHaveBeenCalled();
  });

  it('recusa ligar sem cargo, cargo repetido, id inválido, mais de 25 e tipos errados', async () => {
    expect(await (await put(path('member'), validBody({ roleIds: [] }))).json()).toEqual({ error: 'roles_required' });
    expect(await (await put(path('member'), validBody({ roleIds: [roleA, roleA] }))).json()).toEqual({ error: 'duplicate_role' });
    expect(await (await put(path('member'), validBody({ roleIds: ['abc'] }))).json()).toEqual({ error: 'invalid_roles' });
    const many = Array.from({ length: 26 }, (_, index) => String(400000000000000100n + BigInt(index)));
    expect(await (await put(path('member'), validBody({ roleIds: many }))).json()).toEqual({ error: 'invalid_roles' });
    for (const body of [{ ...validBody(), enabled: 'sim' }, { ...validBody(), waitForRules: 1 }, { ...validBody(), expectedVersion: 0 }, [], 'texto']) {
      const response = await put(path('member'), body);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: 'invalid_json' });
    }
    expect(database.autoRoles.save).not.toHaveBeenCalled();
  });

  it('confere os cargos no Discord: inexistente e gerenciado são recusados, administração também', async () => {
    const unknown = await put(path('member'), validBody({ roleIds: [roleA, '400000000000000099'] }));
    expect(unknown.status).toBe(422);
    expect(await unknown.json()).toEqual({ error: 'invalid_roles' });
    expect(await (await put(path('member'), validBody({ roleIds: [managed] }))).json()).toEqual({ error: 'invalid_roles' });
    const risky = await put(path('member'), validBody({ roleIds: [roleA, dangerous] }));
    expect(risky.status).toBe(422);
    expect(await risky.json()).toEqual({ error: 'dangerous_role' });
    expect(database.autoRoles.save).not.toHaveBeenCalled();
  });

  it('traduz falhas do Discord: 409 sem o bot no servidor e 503 fora do ar', async () => {
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    expect((await put(path('member'), validBody())).status).toBe(409);
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    expect((await put(path('member'), validBody())).status).toBe(503);
  });

  it('responde 409 quando a versão mudou e 503 quando o banco falha', async () => {
    database.autoRoles.save.mockResolvedValueOnce({ ok: false, code: 'conflict' });
    const conflict = await put(path('member'), validBody({ expectedVersion: 1 }));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: 'conflict' });
    database.autoRoles.save.mockRejectedValueOnce(new Error('db down'));
    expect((await put(path('member'), validBody())).status).toBe(503);
  });

  it('exige a origem do site, recusa alvo desconhecido e métodos errados', async () => {
    expect((await put(path('member'), validBody(), { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await put(path('role'), validBody())).status).toBe(404);
    expect((await fetch(`${origin}${path('member')}`, { method: 'GET' })).status).toBe(405);
    expect((await fetch(`${origin}/api/guilds/${guildId}/auto-role`, { method: 'POST', headers: { Origin: siteUrl } })).status).toBe(405);
    expect(database.autoRoles.save).not.toHaveBeenCalled();
  });

  it('recusa corpo grande demais', async () => {
    const response = await put(path('member'), JSON.stringify({ ...validBody(), padding: 'x'.repeat(5_000) }));
    expect(response.status).toBe(413);
  });
});
