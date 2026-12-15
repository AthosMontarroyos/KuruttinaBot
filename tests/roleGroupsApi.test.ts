import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createRoleGroupsApi } from '../apps/site/server/role-groups.js';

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
const actorId = '111111111111111111';

const role = (id: string) => ({ id, name: `Cargo ${id.slice(-1)}`, color: null, managed: false, iconUrl: null, unicodeEmoji: null, dangerous: false });

describe('role groups and categories API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = {
    roleGroups: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
    roleGroupCategories: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), reorder: vi.fn(), remove: vi.fn() },
  };
  const discord = { listRoles: vi.fn() };

  function send(method: string, path: string, body?: unknown, headers: Record<string, string> = { Origin: siteUrl }) {
    return fetch(`${origin}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  }
  const categories = `/api/guilds/${guildId}/role-group-categories`;
  const groups = `/api/guilds/${guildId}/role-groups`;

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    for (const table of Object.values(database)) for (const fn of Object.values(table)) fn.mockReset();
    discord.listRoles.mockReset();
    discord.listRoles.mockResolvedValue({ ok: true, items: [role(roleA), role(roleB)] });
    const api = createRoleGroupsApi(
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

  it('responde 401 sem sessão e 404 sem permissão, sem tocar no banco', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await send('GET', categories)).status).toBe(401);
    expect((await send('POST', categories, { name: 'x' })).status).toBe(401);
    authorization = { status: 'forbidden' };
    expect((await send('GET', categories)).status).toBe(404);
    expect((await send('DELETE', `${categories}/1`)).status).toBe(404);
    for (const fn of Object.values(database.roleGroupCategories)) expect(fn).not.toHaveBeenCalled();
  });

  it('exige a mesma origem para escrever nas categorias', async () => {
    expect((await send('POST', categories, { name: 'x' }, { Origin: 'https://outro.example.com' })).status).toBe(403);
    expect((await send('PATCH', `${categories}/1`, { name: 'x' }, {})).status).toBe(403);
    expect((await send('PUT', categories, { ids: [] }, { Origin: 'https://outro.example.com' })).status).toBe(403);
    expect((await send('DELETE', `${categories}/1`, undefined, {})).status).toBe(403);
    for (const fn of Object.values(database.roleGroupCategories)) expect(fn).not.toHaveBeenCalled();
  });

  it('lista as categorias com a data em ISO', async () => {
    database.roleGroupCategories.list.mockResolvedValueOnce([{ id: 3, name: 'Cores', position: 0, createdAt: new Date('2026-01-01T00:00:00Z') }]);
    const response = await send('GET', categories);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ id: 3, name: 'Cores', position: 0, createdAt: '2026-01-01T00:00:00.000Z' }] });
    expect(database.roleGroupCategories.list).toHaveBeenCalledWith(guildId);
  });

  it('cria categoria com o nome aparado e traduz cota e nome repetido', async () => {
    database.roleGroupCategories.create.mockResolvedValueOnce({ ok: true, id: 7 });
    const created = await send('POST', categories, { name: '  Cores  ' });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ id: 7 });
    expect(database.roleGroupCategories.create).toHaveBeenCalledWith({ guildId, name: 'Cores' });

    database.roleGroupCategories.create.mockResolvedValueOnce({ ok: false, code: 'duplicate' });
    const duplicate = await send('POST', categories, { name: 'Cores' });
    expect([duplicate.status, await duplicate.json()]).toEqual([409, { error: 'duplicate' }]);

    database.roleGroupCategories.create.mockResolvedValueOnce({ ok: false, code: 'quota' });
    const quota = await send('POST', categories, { name: 'Nova' });
    expect([quota.status, await quota.json()]).toEqual([409, { error: 'quota' }]);
  });

  it('recusa nome de categoria vazio, longo demais ou que não é texto', async () => {
    for (const name of ['', '   ', 'a'.repeat(51), 12, null]) {
      const response = await send('POST', categories, { name });
      expect([response.status, await response.json()]).toEqual([422, { error: 'invalid_category_name' }]);
    }
    expect(database.roleGroupCategories.create).not.toHaveBeenCalled();
  });

  it('renomeia, apaga e responde 404 quando a categoria não existe', async () => {
    database.roleGroupCategories.rename.mockResolvedValueOnce({ ok: true });
    expect((await send('PATCH', `${categories}/4`, { name: 'Novo' })).status).toBe(200);
    expect(database.roleGroupCategories.rename).toHaveBeenCalledWith({ guildId, id: 4, name: 'Novo' });

    database.roleGroupCategories.rename.mockResolvedValueOnce({ ok: false, code: 'not_found' });
    expect((await send('PATCH', `${categories}/4`, { name: 'Novo' })).status).toBe(404);

    database.roleGroupCategories.remove.mockResolvedValueOnce(true);
    expect((await send('DELETE', `${categories}/4`)).status).toBe(200);
    database.roleGroupCategories.remove.mockResolvedValueOnce(false);
    expect((await send('DELETE', `${categories}/4`)).status).toBe(404);
    expect((await send('DELETE', `${categories}/abc`)).status).toBe(404);
  });

  it('reordena com a lista completa e devolve 409 quando ela não confere', async () => {
    database.roleGroupCategories.reorder.mockResolvedValueOnce({ ok: true });
    expect((await send('PUT', categories, { ids: [3, 1, 2] })).status).toBe(200);
    expect(database.roleGroupCategories.reorder).toHaveBeenCalledWith({ guildId, ids: [3, 1, 2] });

    database.roleGroupCategories.reorder.mockResolvedValueOnce({ ok: false, code: 'mismatch' });
    const mismatch = await send('PUT', categories, { ids: [1] });
    expect([mismatch.status, await mismatch.json()]).toEqual([409, { error: 'mismatch' }]);

    for (const ids of ['1', [1.5], [0], ['1'], Array.from({ length: 26 }, (_, index) => index + 1)]) {
      const response = await send('PUT', categories, { ids });
      expect([response.status, await response.json()]).toEqual([422, { error: 'invalid_json' }]);
    }
    expect(database.roleGroupCategories.reorder).toHaveBeenCalledTimes(2);
  });

  it('recusa cargo com permissão de administração ou moderação, como o auto role', async () => {
    discord.listRoles.mockResolvedValue({ ok: true, items: [role(roleA), { ...role(roleB), dangerous: true }] });
    const response = await send('POST', groups, { name: 'g', roleIds: [roleA, roleB] });
    expect([response.status, await response.json()]).toEqual([422, { error: 'dangerous_role' }]);
    expect(database.roleGroups.create).not.toHaveBeenCalled();
  });

  it('grava a categoria do grupo, ou nenhuma quando ausente ou nula', async () => {
    database.roleGroups.create.mockResolvedValue({ ok: true, id: 9 });
    expect((await send('POST', groups, { name: 'g', roleIds: [roleA], categoryId: 5 })).status).toBe(201);
    expect(database.roleGroups.create).toHaveBeenLastCalledWith({ guildId, name: 'g', categoryId: 5, roleIds: [roleA], actorId });
    expect((await send('POST', groups, { name: 'g', roleIds: [roleA] })).status).toBe(201);
    expect(database.roleGroups.create).toHaveBeenLastCalledWith({ guildId, name: 'g', categoryId: null, roleIds: [roleA], actorId });
    expect((await send('POST', groups, { name: 'g', roleIds: [roleA], categoryId: null })).status).toBe(201);
    expect(database.roleGroups.create).toHaveBeenLastCalledWith({ guildId, name: 'g', categoryId: null, roleIds: [roleA], actorId });

    database.roleGroups.update.mockResolvedValueOnce({ ok: true, version: 2 });
    expect((await send('PUT', `${groups}/9`, { expectedVersion: 1, name: 'g', roleIds: [roleA], categoryId: 6 })).status).toBe(200);
    expect(database.roleGroups.update).toHaveBeenCalledWith({ guildId, id: 9, expectedVersion: 1, name: 'g', categoryId: 6, roleIds: [roleA], actorId });
  });

  it('recusa categoria de grupo que não é um id válido e traduz a categoria inexistente', async () => {
    for (const categoryId of ['5', 0, -1, 1.5]) {
      const response = await send('POST', groups, { name: 'g', roleIds: [roleA], categoryId });
      expect([response.status, await response.json()]).toEqual([422, { error: 'invalid_category' }]);
    }
    expect(database.roleGroups.create).not.toHaveBeenCalled();

    database.roleGroups.create.mockResolvedValueOnce({ ok: false, code: 'invalid_category' });
    const missing = await send('POST', groups, { name: 'g', roleIds: [roleA], categoryId: 99 });
    expect([missing.status, await missing.json()]).toEqual([422, { error: 'invalid_category' }]);
  });
});
