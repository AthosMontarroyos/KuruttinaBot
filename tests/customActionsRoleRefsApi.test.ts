import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createCustomActionsApi } from '../apps/site/server/custom-actions.js';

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
const button = `/api/guilds/${guildId}/custom-buttons/5`;
const menu = `/api/guilds/${guildId}/custom-selects/6`;

describe('custom actions: grupos e categorias de cargos referenciados', () => {
  let server: Server;
  let origin = '';
  const database = {
    roleGroups: { list: vi.fn() },
    roleGroupCategories: { list: vi.fn() },
    templates: { get: vi.fn() },
    customActionsConfig: { saveButton: vi.fn(), saveSelect: vi.fn() },
    ticketTypes: { list: vi.fn() },
  };
  const discord = { listRoles: vi.fn(), listChannels: vi.fn(), listVoiceChannels: vi.fn() };

  const put = (path: string, body: unknown) => fetch(`${origin}${path}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: siteUrl }, body: JSON.stringify(body),
  });
  const buttonBody = (...functions: unknown[]) => ({ expectedVersion: 1, functions });

  beforeEach(async () => {
    database.roleGroups.list.mockReset().mockResolvedValue([{ id: 3, name: 'Vermelho' }]);
    database.roleGroupCategories.list.mockReset().mockResolvedValue([{ id: 1, name: 'Cores' }]);
    database.customActionsConfig.saveButton.mockReset().mockResolvedValue({ ok: true, version: 2 });
    database.customActionsConfig.saveSelect.mockReset().mockResolvedValue({ ok: true, version: 2 });
    database.ticketTypes.list.mockReset().mockResolvedValue([{ id: 7, name: 'Denúncia' }]);
    for (const fn of Object.values(discord)) fn.mockReset();
    const api = createCustomActionsApi(
      readSiteConfig(environment),
      { getAuthorizedGuild: (_req: IncomingMessage, _id: string) => ({ status: 'ok', discordId: actorId }) } as never,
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

  it('salva um botão que usa grupo e categoria que existem no servidor, sem consultar o Discord', async () => {
    const functions = [
      { type: 'remove_role_category', config: { categoryId: 1 } },
      { type: 'add_role_group', config: { groupId: 3 } },
    ];
    const response = await put(button, buttonBody(...functions));
    expect(response.status).toBe(200);
    expect(database.customActionsConfig.saveButton).toHaveBeenCalledWith(expect.objectContaining({ guildId, id: 5, functions }));
    expect(discord.listRoles).not.toHaveBeenCalled();
  });

  it('recusa grupo ou categoria que não existe neste servidor', async () => {
    for (const fn of [
      { type: 'add_role_group', config: { groupId: 99 } },
      { type: 'remove_role_group', config: { groupId: 99 } },
      { type: 'add_role_category', config: { categoryId: 99 } },
      { type: 'remove_role_category', config: { categoryId: 99 } },
    ]) {
      const response = await put(button, buttonBody(fn));
      expect([response.status, await response.json()], fn.type).toEqual([422, { error: 'invalid_reference' }]);
    }
    expect(database.customActionsConfig.saveButton).not.toHaveBeenCalled();
  });

  it('recusa cargo com permissão de administração ou moderação em dar, tirar ou trocar cargos', async () => {
    const adminRole = '400000000000000009';
    discord.listRoles.mockResolvedValue({ ok: true, items: [{ id: adminRole, name: 'Admin', color: null, managed: false, iconUrl: null, unicodeEmoji: null, dangerous: true }] });
    for (const type of ['add_roles', 'remove_roles', 'toggle_roles', 'set_roles']) {
      const response = await put(button, buttonBody({ type, config: { roleIds: [adminRole] } }));
      expect([response.status, await response.json()], type).toEqual([422, { error: 'dangerous_role' }]);
    }
    expect(database.customActionsConfig.saveButton).not.toHaveBeenCalled();
  });

  it('recusa id mal formado antes de consultar o banco', async () => {
    for (const config of [{ groupId: '3' }, { groupId: 0 }, { groupId: 1.5 }, {}, { categoryId: 3 }]) {
      const response = await put(button, buttonBody({ type: 'add_role_group', config }));
      expect([response.status, await response.json()]).toEqual([422, { error: 'invalid_functions' }]);
    }
    expect(database.roleGroups.list).not.toHaveBeenCalled();
  });

  it('salva um botão que abre ticket de um tipo existente e recusa tipo que não existe no servidor', async () => {
    const ok = await put(button, buttonBody({ type: 'open_ticket', config: { ticketTypeId: 7 } }));
    expect(ok.status).toBe(200);
    expect(database.customActionsConfig.saveButton).toHaveBeenCalledWith(expect.objectContaining({ guildId, id: 5, functions: [{ type: 'open_ticket', config: { ticketTypeId: 7 } }] }));
    const unknown = await put(button, buttonBody({ type: 'open_ticket', config: { ticketTypeId: 99 } }));
    expect([unknown.status, await unknown.json()]).toEqual([422, { error: 'invalid_reference' }]);
    expect(database.customActionsConfig.saveButton).toHaveBeenCalledTimes(1);
  });

  it('confere também as funções das opções de um menu', async () => {
    const options = (groupId: number) => ({ expectedVersion: 1, keepSelection: false, options: [
      { key: 'k1abc234', label: 'Vermelho', functions: [{ type: 'add_role_group', config: { groupId } }] },
    ] });
    const ok = await put(menu, options(3));
    const bad = await put(menu, options(77));
    expect([ok.status, bad.status]).toEqual([200, 422]);
  });
  it('guarda a função pendente só com o que já vale e sem consultar o servidor pelo que falta', async () => {
    const response = await put(button, buttonBody(
      { type: 'add_role_group', config: { pending: true } },
      { type: 'add_roles', config: { roleIds: [], pending: true } },
      { type: 'send_message', config: { template: 'boas-vindas', pending: true } },
    ));
    expect(response.status).toBe(200);
    expect(database.customActionsConfig.saveButton).toHaveBeenCalledWith(expect.objectContaining({
      functions: [
        { type: 'add_role_group', config: { pending: true } },
        { type: 'add_roles', config: { pending: true } },
        { type: 'send_message', config: { template: 'boas-vindas', ephemeral: false } },
      ],
    }));
    expect(discord.listRoles).not.toHaveBeenCalled();
  });

  it('segue recusando função incompleta sem a marca de pendente', async () => {
    const response = await put(button, buttonBody({ type: 'add_roles', config: {} }));
    expect(response.status).toBe(422);
    expect(database.customActionsConfig.saveButton).not.toHaveBeenCalled();
  });

  it('confere o que a função pendente já tem: grupo que não existe continua sendo recusado', async () => {
    const response = await put(menu, { expectedVersion: 1, keepSelection: false, options: [
      { key: 'k1abc234', label: 'Vermelho', functions: [{ type: 'add_role_group', config: { groupId: 77, pending: true } }] },
    ] });
    expect(response.status).toBe(422);
  });
});
