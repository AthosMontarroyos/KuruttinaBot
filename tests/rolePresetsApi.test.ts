import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { findPresetFamily, presetColorToInt } from '@kuruttina/role-presets';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createRolePresetsApi } from '../apps/site/server/role-presets.js';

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
const actorId = '111111111111111111';

const vinho = { id: 'vermelho-vinho', name: 'Vinho', color: presetColorToInt(findPresetFamily('cores', 'vermelho')!.roles.find((role) => role.id === 'vermelho-vinho')!.color) };
const rolesUrl = `/api/guilds/${guildId}/role-preset-imports`;

const role = (id: string, name: string, color: string | null, managed = false) => ({ id, name, color, managed, iconUrl: null, unicodeEmoji: null, dangerous: false });

describe('role presets API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = { rolePresetImports: { create: vi.fn(), get: vi.fn(), listRecent: vi.fn() } };
  const discord = { listRoles: vi.fn(), listReusableRoles: vi.fn(), canManageRoles: vi.fn(), forgetRoles: vi.fn() };

  function send(method: string, path: string, body?: unknown, headers: Record<string, string> = { Origin: siteUrl }) {
    return fetch(`${origin}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  }

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    for (const fn of Object.values(database.rolePresetImports)) fn.mockReset();
    discord.listRoles.mockReset();
    discord.canManageRoles.mockReset();
    discord.canManageRoles.mockResolvedValue({ ok: true, allowed: true });
    discord.listRoles.mockResolvedValue({ ok: true, items: [role('400000000000000001', 'Moderador', null)] });
    discord.listReusableRoles.mockReset();
    discord.listReusableRoles.mockResolvedValue({ ok: true, items: [] });
    database.rolePresetImports.listRecent.mockResolvedValue([]);
    database.rolePresetImports.create.mockResolvedValue({ ok: true, id: 12 });
    const api = createRolePresetsApi(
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

  it('responde 401 sem sessão e 404 sem permissão, sem tocar no banco nem no Discord', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await send('GET', rolesUrl)).status).toBe(401);
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(401);
    authorization = { status: 'forbidden' };
    expect((await send('GET', `${rolesUrl}/3`)).status).toBe(404);
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(404);
    for (const fn of Object.values(database.rolePresetImports)) expect(fn).not.toHaveBeenCalled();
    expect(discord.listRoles).not.toHaveBeenCalled();
    expect(discord.canManageRoles).not.toHaveBeenCalled();
  });

  it('só quem pode gerenciar cargos agora pede cargos; Gerenciar servidor não basta (N11)', async () => {
    discord.canManageRoles.mockResolvedValueOnce({ ok: true, allowed: false });
    const denied = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] });
    expect([denied.status, await denied.json()]).toEqual([403, { error: 'missing_manage_roles' }]);
    expect(discord.canManageRoles).toHaveBeenCalledWith(guildId, actorId);
    expect(discord.listRoles).not.toHaveBeenCalled();
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();

    discord.canManageRoles.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(409);
    discord.canManageRoles.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(503);
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();

    // Acompanhar pedidos continua aberto a quem gerencia o servidor.
    database.rolePresetImports.listRecent.mockResolvedValueOnce([]);
    expect((await send('GET', rolesUrl)).status).toBe(200);
  });

  it('exige a mesma origem para pedir cargos', async () => {
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] }, { Origin: 'https://outro.example.com' })).status).toBe(403);
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] }, {})).status).toBe(403);
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();
  });

  it('pede os cargos com nome e cor do catálogo, na ordem do catálogo, e responde 202', async () => {
    const response = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['azul-ciano', 'vermelho-vinho'] });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ id: 12 });
    expect(database.rolePresetImports.create).toHaveBeenCalledWith({
      guildId, categoryKey: 'cores', categoryName: 'Cores', requestedBy: actorId,
      items: [
        { key: 'vermelho-vinho', familyKey: 'vermelho', familyName: 'Vermelho', name: vinho.name, color: vinho.color },
        { key: 'azul-ciano', familyKey: 'azul', familyName: 'Azul', name: 'Ciano', color: 0x00ffff },
      ],
    });
  });

  it('recusa corpo inválido, id fora do catálogo, repetido ou em excesso, sem consultar o Discord', async () => {
    const cases: Array<[unknown, string]> = [
      ['[]', 'invalid_json'],
      [{ roleIds: ['vermelho-vinho'] }, 'invalid_category'],
      [{ categoryId: 'inexistente', roleIds: ['vermelho-vinho'] }, 'invalid_category'],
      [{ categoryId: 'cores', roleIds: [] }, 'invalid_roles'],
      [{ categoryId: 'cores', roleIds: 'vermelho-vinho' }, 'invalid_roles'],
      [{ categoryId: 'cores', roleIds: ['vermelho-nao-existe'] }, 'invalid_roles'],
      [{ categoryId: 'cores', roleIds: [7] }, 'invalid_roles'],
      [{ categoryId: 'cores', roleIds: ['vermelho-vinho', 'vermelho-vinho'] }, 'duplicate_role'],
      [{ categoryId: 'cores', roleIds: Array.from({ length: 101 }, (_, index) => `x-${index}`) }, 'invalid_roles'],
    ];
    for (const [body, error] of cases) {
      const response = await send('POST', rolesUrl, body);
      expect([response.status, await response.json()], JSON.stringify(body)).toEqual([422, { error }]);
    }
    expect(discord.listRoles).not.toHaveBeenCalled();
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();
  });

  it('não pede cargos que estouram o limite de 250 do servidor, mas não conta os que o bot reaproveita', async () => {
    const crowded = Array.from({ length: 248 }, (_, index) => role(`4000000000000${String(10000 + index)}`, `Cargo ${index}`, null));
    discord.listRoles.mockResolvedValue({ ok: true, items: crowded });
    // 248 cargos + @everyone = 249: sobra uma vaga e o pedido quer duas cores novas.
    const over = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho', 'azul-ciano'] });
    expect([over.status, await over.json()]).toEqual([409, { error: 'role_limit', free: 1 }]);
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();

    // Só a cor que o bot reaproveita (a mesma regra dele, lida do Discord) deixa de ocupar vaga; mesmo nome e cor
    // em um cargo que ele não reaproveita (com permissão, acima dele) não conta.
    discord.listRoles.mockResolvedValue({ ok: true, items: [...crowded, role('500000000000000001', 'Vinho', '#722f37')].slice(1) });
    const notReusable = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho', 'azul-ciano'] });
    expect(notReusable.status).toBe(409);
    discord.listReusableRoles.mockResolvedValue({ ok: true, items: [{ name: 'Vinho', color: '#722f37' }] });
    const fits = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho', 'azul-ciano'] });
    expect(fits.status).toBe(202);
  });

  it('reserva as vagas de pedidos ainda abertos', async () => {
    const crowded = Array.from({ length: 246 }, (_, index) => role(`4000000000000${String(10000 + index)}`, `Cargo ${index}`, null));
    discord.listRoles.mockResolvedValue({ ok: true, items: crowded });
    // 246 + @everyone = 247: sobram 3, mas um pedido aberto ainda vai criar 2 (o item já criado e o reaproveitado não contam).
    database.rolePresetImports.listRecent.mockResolvedValue([
      { id: 3, status: 'processing', items: [
        { name: 'Rosa', color: 0xff69b4, status: 'pending' },
        { name: 'Lilás', color: 0xc8a2c8, status: 'pending' },
        { name: 'Ouro', color: 0xffd700, status: 'created' },
        { name: 'Vinho', color: 0x722f37, status: 'pending' },
      ] },
      { id: 2, status: 'done', items: [{ name: 'Azul', color: 0x0066ff, status: 'pending' }] },
    ]);
    discord.listReusableRoles.mockResolvedValue({ ok: true, items: [{ name: 'Vinho', color: '#722f37' }] });
    const over = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-tomate', 'azul-ciano'] });
    expect([over.status, await over.json()]).toEqual([409, { error: 'role_limit', free: 1 }]);
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['azul-ciano'] })).status).toBe(202);
  });

  it('recusa uma cor com dois ou mais cargos iguais no servidor, sem escolher um às cegas', async () => {
    discord.listReusableRoles.mockResolvedValue({ ok: true, items: [{ name: 'Ciano', color: '#00ffff' }, { name: 'Ciano', color: '#00ffff' }] });
    const response = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho', 'azul-ciano'] });
    expect([response.status, await response.json()]).toEqual([409, { error: 'repeated_role' }]);
    expect(database.rolePresetImports.create).not.toHaveBeenCalled();
  });

  it('lista os cargos que a importação reaproveita', async () => {
    discord.listReusableRoles.mockResolvedValueOnce({ ok: true, items: [{ name: 'Ciano', color: '#00ffff' }] });
    const response = await send('GET', `${rolesUrl}/reusable-roles`);
    expect([response.status, await response.json()]).toEqual([200, { items: [{ name: 'Ciano', color: '#00ffff' }] }]);
    discord.listReusableRoles.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    expect((await send('GET', `${rolesUrl}/reusable-roles`)).status).toBe(409);
    expect((await send('POST', `${rolesUrl}/reusable-roles`, {})).status).toBe(405);
    authorization = { status: 'forbidden' };
    expect((await send('GET', `${rolesUrl}/reusable-roles`)).status).toBe(404);
  });

  it('traduz servidor sem o bot, Discord fora do ar, cota de pedidos e falha do banco', async () => {
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'bot_not_in_guild' });
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(409);
    discord.listRoles.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    expect((await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] })).status).toBe(503);

    database.rolePresetImports.create.mockResolvedValueOnce({ ok: false, code: 'quota' });
    const quota = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] });
    expect([quota.status, await quota.json()]).toEqual([409, { error: 'quota' }]);

    database.rolePresetImports.create.mockRejectedValueOnce(new Error('db down'));
    const failed = await send('POST', rolesUrl, { categoryId: 'cores', roleIds: ['vermelho-vinho'] });
    expect([failed.status, await failed.json()]).toEqual([503, { error: 'unavailable' }]);
  });

  it('lista os pedidos recentes e mostra um pedido, com datas em ISO', async () => {
    const entry = { id: 12, guildId, categoryKey: 'cores', categoryName: 'Cores', status: 'done', error: null, createdAt: new Date('2026-01-01T00:00:00Z'), finishedAt: new Date('2026-01-01T00:01:00Z'), items: [] };
    database.rolePresetImports.listRecent.mockResolvedValueOnce([entry, { ...entry, id: 11, status: 'pending', finishedAt: null }]);
    const list = await send('GET', rolesUrl);
    expect(list.status).toBe(200);
    const body = await list.json() as { items: Array<{ id: number; createdAt: string; finishedAt: string | null }> };
    expect(body.items.map((row) => [row.id, row.createdAt, row.finishedAt])).toEqual([
      [12, '2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z'], [11, '2026-01-01T00:00:00.000Z', null],
    ]);
    expect(database.rolePresetImports.listRecent).toHaveBeenCalledWith(guildId, 10);

    database.rolePresetImports.get.mockResolvedValueOnce(entry);
    expect((await send('GET', `${rolesUrl}/12`)).status).toBe(200);
    expect(database.rolePresetImports.get).toHaveBeenCalledWith(guildId, 12);
    // Pedido encerrado: a lista de cargos guardada deixa de valer, senão os cargos novos aparecem como removidos.
    expect(discord.forgetRoles).toHaveBeenCalledWith(guildId, 0);
    database.rolePresetImports.get.mockResolvedValueOnce(null);
    expect((await send('GET', `${rolesUrl}/99`)).status).toBe(404);
    expect((await send('GET', `${rolesUrl}/abc`)).status).toBe(404);
    expect((await send('DELETE', `${rolesUrl}/12`)).status).toBe(405);
  });
});
