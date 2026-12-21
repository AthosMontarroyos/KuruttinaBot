import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createTicketsApi } from '../apps/site/server/tickets.js';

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
const categoryId = '500000000000000001';
const textId = '500000000000000002';
const announcementId = '500000000000000003';
const roleA = '400000000000000001';
const managed = '400000000000000003';
const actorId = '111111111111111111';

const role = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Cargo ${id.slice(-1)}`, color: null, managed: false, iconUrl: null, unicodeEmoji: null, dangerous: false, ...extra });
const typeInput = (overrides: Record<string, unknown> = {}) => ({
  name: 'Denúncia',
  enabled: true,
  mode: 'channel',
  parentId: categoryId,
  staffRoleIds: [roleA],
  namePattern: 'denuncia-{numero}',
  maxOpenPerUser: 2,
  messages: {},
  ...overrides,
});
const typeRow = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  name: 'Denúncia',
  enabled: true,
  mode: 'channel',
  parentId: categoryId,
  staffRoleIds: [roleA],
  namePattern: 'denuncia-{numero}',
  maxOpenPerUser: 2,
  messages: {},
  version: 3,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  createdBy: actorId,
  updatedBy: actorId,
  ...overrides,
});

describe('tickets API', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = {
    ticketTypes: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), usage: vi.fn() },
    ticketPanels: { list: vi.fn(), add: vi.fn() },
    tickets: { list: vi.fn(), counts: vi.fn() },
    templates: { get: vi.fn(), list: vi.fn(), create: vi.fn(), usage: vi.fn(), update: vi.fn(), remove: vi.fn(), move: vi.fn() },
    folders: { list: vi.fn() },
    customActions: { create: vi.fn(), remove: vi.fn() },
    customActionsConfig: { saveSelect: vi.fn() },
  };
  const discord = { listCategories: vi.fn(), listChannels: vi.fn(), listRoles: vi.fn() };

  const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = { Origin: siteUrl }) => {
    const init: RequestInit = { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } };
    if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
    return fetch(`${origin}${path}`, init);
  };
  const types = `/api/guilds/${guildId}/ticket-types`;
  const panels = `/api/guilds/${guildId}/ticket-panels`;
  const tickets = `/api/guilds/${guildId}/tickets`;

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    for (const group of Object.values(database)) for (const fn of Object.values(group)) fn.mockReset();
    for (const fn of Object.values(discord)) fn.mockReset();
    discord.listCategories.mockResolvedValue({ ok: true, items: [{ id: categoryId, name: 'Suporte' }] });
    discord.listChannels.mockResolvedValue({ ok: true, items: [
      { id: textId, name: 'geral', type: 'text', category: null },
      { id: announcementId, name: 'avisos', type: 'announcement', category: null },
    ] });
    discord.listRoles.mockResolvedValue({ ok: true, items: [role(roleA), role(managed, { managed: true })] });
    database.templates.usage.mockResolvedValue({ templates: 0, buttons: 0, menus: 0 });
    database.templates.get.mockResolvedValue(null);
    database.ticketTypes.usage.mockResolvedValue([]);
    database.ticketTypes.list.mockResolvedValue([]);

    const api = createTicketsApi(
      readSiteConfig(environment),
      { getAuthorizedGuild: (_req: IncomingMessage, _id: string) => authorization } as never,
      database as never,
      discord as never,
    );
    server = createServer((req, res) => {
      if (!api.handle(req, res, (req.url ?? '').split('?')[0] ?? '', (req.url ?? '').split('?')[1] ?? '')) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected local HTTP server.');
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('responde 401 sem sessão e 404 sem acesso ao servidor, sem tocar no banco', async () => {
    authorization = { status: 'unauthenticated' };
    expect((await fetch(`${origin}${types}`)).status).toBe(401);
    expect((await request('POST', types, typeInput())).status).toBe(401);
    authorization = { status: 'forbidden' };
    expect((await request('PUT', `${types}/7`, { expectedVersion: 1, ...typeInput() })).status).toBe(404);
    expect((await request('DELETE', `${types}/7`)).status).toBe(404);
    expect((await request('POST', panels, { name: 'central', from: 'default' })).status).toBe(404);
    expect((await fetch(`${origin}${tickets}`)).status).toBe(404);
    expect(database.ticketTypes.list).not.toHaveBeenCalled();
    expect(database.ticketTypes.create).not.toHaveBeenCalled();
    expect(database.ticketTypes.remove).not.toHaveBeenCalled();
  });

  it('lista os tipos sem quem criou ou editou, e troca mensagens inválidas pelo padrão', async () => {
    database.ticketTypes.list.mockResolvedValueOnce([
      typeRow(),
      typeRow({ id: 8, name: 'Dúvida', messages: { welcome: 'lixo' } }),
    ]);
    const response = await fetch(`${origin}${types}`);
    expect(response.status).toBe(200);
    const body = await response.json() as { items: Array<Record<string, unknown>> };
    expect(body.items[0]).toEqual({
      id: 7, name: 'Denúncia', enabled: true, mode: 'channel', parentId: categoryId, staffRoleIds: [roleA],
      namePattern: 'denuncia-{numero}', maxOpenPerUser: 2,
      messages: { welcome: { source: 'default' }, close_confirm: { source: 'default' }, closed: { source: 'default' }, delete_confirm: { source: 'default' }, deleted: { source: 'default' } },
      version: 3, updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(body.items[1]?.messages).toEqual(body.items[0]?.messages);
    expect(JSON.stringify(body)).not.toContain('createdBy');
    expect(JSON.stringify(body)).not.toContain('updatedBy');
  });

  it('cria um tipo válido e responde 201 com a versão', async () => {
    database.ticketTypes.create.mockResolvedValueOnce({ ok: true, id: 9, version: 1 });
    const response = await request('POST', types, typeInput());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 9, version: 1 });
    expect(database.ticketTypes.create).toHaveBeenCalledWith(expect.objectContaining({
      guildId, actorId, input: expect.objectContaining({ name: 'Denúncia', mode: 'channel', parentId: categoryId, staffRoleIds: [roleA] }),
    }));
  });

  it('cria um tipo em tópico só em canal de texto comum, não em canal de anúncio', async () => {
    database.ticketTypes.create.mockResolvedValue({ ok: true, id: 9, version: 1 });
    expect((await request('POST', types, typeInput({ mode: 'thread', parentId: textId }))).status).toBe(201);
    const announcement = await request('POST', types, typeInput({ mode: 'thread', parentId: announcementId }));
    expect([announcement.status, await announcement.json()]).toEqual([422, { error: 'invalid_reference' }]);
  });

  it('recusa tipo sem {numero} no padrão do nome, com a lista de campos inválidos', async () => {
    const response = await request('POST', types, typeInput({ namePattern: 'denuncia-{tipo}' }));
    expect(response.status).toBe(422);
    const body = await response.json() as { error: string; issues: Array<{ field: string; code: string }> };
    expect(body.error).toBe('validation');
    expect(body.issues).toContainEqual({ field: 'namePattern', code: 'missing_number' });
    expect(database.ticketTypes.create).not.toHaveBeenCalled();
  });

  it('recusa categoria que não existe no Discord', async () => {
    const response = await request('POST', types, typeInput({ parentId: '500000000000000099' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'invalid_reference' });
    expect(database.ticketTypes.create).not.toHaveBeenCalled();
  });

  it('recusa cargo da equipe gerenciado pela integração', async () => {
    const response = await request('POST', types, typeInput({ staffRoleIds: [managed] }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'invalid_roles' });
    expect(database.ticketTypes.create).not.toHaveBeenCalled();
  });

  it('recusa modelo de Mensagens que não existe no servidor', async () => {
    database.templates.get.mockResolvedValueOnce(null);
    const response = await request('POST', types, typeInput({ messages: { welcome: { source: 'template', template: 'sumiu' } } }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'invalid_reference' });
  });

  it('responde 409 quando a versão do tipo mudou', async () => {
    database.ticketTypes.update.mockResolvedValueOnce({ ok: false, code: 'conflict' });
    const response = await request('PUT', `${types}/7`, { expectedVersion: 2, ...typeInput() });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'conflict' });
  });

  it('atualiza com a versão esperada e responde a nova versão', async () => {
    database.ticketTypes.update.mockResolvedValueOnce({ ok: true, version: 4 });
    const response = await request('PUT', `${types}/7`, { expectedVersion: 3, ...typeInput() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 7, version: 4 });
    expect(database.ticketTypes.update).toHaveBeenCalledWith(expect.objectContaining({ guildId, id: 7, expectedVersion: 3, actorId }));
  });

  it('recusa apagar tipo usado por botão ou menu e diz quais são', async () => {
    database.ticketTypes.usage.mockResolvedValueOnce(['Botão de denúncia', 'Menu do site']);
    const response = await request('DELETE', `${types}/7`);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'in_use', components: ['Botão de denúncia', 'Menu do site'] });
    expect(database.ticketTypes.remove).not.toHaveBeenCalled();
  });

  it('apaga tipo sem uso e responde ok; tipo inexistente responde 404', async () => {
    database.ticketTypes.remove.mockResolvedValueOnce(true);
    const ok = await request('DELETE', `${types}/7`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    database.ticketTypes.remove.mockResolvedValueOnce(false);
    expect((await request('DELETE', `${types}/7`)).status).toBe(404);
  });

  it('lista os painéis com o nome e a data de criação', async () => {
    database.ticketPanels.list.mockResolvedValueOnce([{ templateId: 1, name: 'central', createdAt: new Date('2026-02-02T00:00:00Z') }]);
    const response = await fetch(`${origin}${panels}`);
    expect(await response.json()).toEqual({ items: [{ name: 'central', createdAt: '2026-02-02T00:00:00.000Z' }] });
  });

  it('cria painel padrão sem tipos habilitados: só o embed, sem menu, e marca como painel', async () => {
    database.ticketTypes.list.mockResolvedValueOnce([typeRow({ enabled: false })]);
    database.templates.create.mockResolvedValueOnce({ ok: true });
    database.templates.get.mockResolvedValueOnce({ name: 'central', content: {}, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', buttonCount: 0, menuCount: 0, folderId: null, folderName: null });
    database.ticketPanels.add.mockResolvedValueOnce({ ok: true });
    const response = await request('POST', panels, { name: 'central', from: 'default' });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ name: 'central' });
    expect(database.customActions.create).not.toHaveBeenCalled();
    const saved = database.templates.create.mock.calls[0]?.[0] as { content: { embeds: Array<Record<string, unknown>>; components: unknown[] } };
    expect(saved.content.embeds[0]).toMatchObject({ title: '🎫 Central de atendimento', description: 'Escolha abaixo o tipo de atendimento. Eu abro um canal só seu com a equipe.', color: 0x010101 });
    expect(saved.content.components).toEqual([]);
    expect(database.ticketPanels.add).toHaveBeenCalledWith({ guildId, templateName: 'central', actorId });
  });

  it('cria painel padrão com dois tipos habilitados: menu com uma opção por tipo, ligado ao Component', async () => {
    database.ticketTypes.list.mockResolvedValueOnce([typeRow(), typeRow({ id: 8, name: 'Dúvida' }), typeRow({ id: 9, name: 'Antigo', enabled: false })]);
    database.customActions.create.mockResolvedValueOnce({ ok: true, id: 21, version: 1 });
    database.customActionsConfig.saveSelect.mockResolvedValueOnce({ ok: true, version: 2 });
    database.templates.create.mockResolvedValueOnce({ ok: true });
    database.templates.get.mockResolvedValueOnce({ name: 'central', content: {}, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', buttonCount: 0, menuCount: 1, folderId: null, folderName: null });
    database.ticketPanels.add.mockResolvedValueOnce({ ok: true });

    const response = await request('POST', panels, { name: 'central', from: 'default' });
    expect(response.status).toBe(201);
    expect(database.customActions.create).toHaveBeenCalledWith({ kind: 'selects', guildId, name: 'central', actorId });

    const saveArgs = database.customActionsConfig.saveSelect.mock.calls[0]?.[0] as { id: number; expectedVersion: number; keepSelection: boolean; options: Array<{ key: string; label: string; functions: unknown[] }> };
    expect(saveArgs).toMatchObject({ guildId, id: 21, expectedVersion: 1, keepSelection: false });
    expect(saveArgs.options.map((option) => [option.label, option.functions])).toEqual([
      ['Denúncia', [{ type: 'open_ticket', config: { ticketTypeId: 7 } }]],
      ['Dúvida', [{ type: 'open_ticket', config: { ticketTypeId: 8 } }]],
    ]);

    const saved = database.templates.create.mock.calls[0]?.[0] as { content: { components: Array<{ kind: string; menu: Record<string, unknown> & { options: Array<Record<string, unknown>> } }> } };
    const [row] = saved.content.components;
    expect(row?.kind).toBe('select');
    expect(row?.menu).toMatchObject({ placeholder: 'Escolha o tipo de ticket', component: 21 });
    expect(row?.menu.options).toEqual(saveArgs.options.map((option) => ({ label: option.label, value: expect.any(String), componentOption: option.key })));
    expect(new Set(row?.menu.options.map((option) => option.value)).size).toBe(2);
    expect(database.ticketPanels.add).toHaveBeenCalledWith({ guildId, templateName: 'central', actorId });
  });

  it('apaga o menu criado quando o modelo não pode ser salvo', async () => {
    database.ticketTypes.list.mockResolvedValueOnce([typeRow()]);
    database.customActions.create.mockResolvedValueOnce({ ok: true, id: 21, version: 1 });
    database.customActionsConfig.saveSelect.mockResolvedValueOnce({ ok: true, version: 2 });
    database.templates.create.mockResolvedValueOnce({ ok: false, code: 'duplicate' });
    const response = await request('POST', panels, { name: 'central', from: 'default' });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'duplicate' });
    expect(database.customActions.remove).toHaveBeenCalledWith('selects', guildId, 21, expect.any(Function), actorId);
    expect(database.ticketPanels.add).not.toHaveBeenCalled();
  });

  it('copia o conteúdo de um modelo existente e marca como painel', async () => {
    const source = { embeds: [{ title: 'Regras' }], components: [] };
    database.templates.get.mockResolvedValueOnce({ name: 'regras', content: source, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', buttonCount: 0, menuCount: 0, folderId: null, folderName: null });
    database.templates.create.mockResolvedValueOnce({ ok: true });
    database.templates.get.mockResolvedValueOnce({ name: 'copia', content: source, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', buttonCount: 0, menuCount: 0, folderId: null, folderName: null });
    database.ticketPanels.add.mockResolvedValueOnce({ ok: true });
    const response = await request('POST', panels, { name: 'copia', from: 'copy', source: 'regras' });
    expect(response.status).toBe(201);
    const saved = database.templates.create.mock.calls[0]?.[0] as { content: unknown };
    expect(saved.content).toEqual(source);
    expect(database.ticketPanels.add).toHaveBeenCalledWith({ guildId, templateName: 'copia', actorId });
  });

  it('responde 404 ao copiar um modelo que não existe', async () => {
    database.templates.get.mockResolvedValueOnce(null);
    const response = await request('POST', panels, { name: 'copia', from: 'copy', source: 'sumiu' });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(database.templates.create).not.toHaveBeenCalled();
  });

  it('lista os tickets com os contadores, sem os que estão em abertura', async () => {
    database.tickets.list.mockResolvedValueOnce({
      items: [
        { id: 12, typeId: 7, typeName: 'Denúncia', number: 12, mode: 'channel', channelId: '600000000000000001', channelName: 'denuncia-0012', openerId: actorId, claimedBy: null, status: 'open', createdAt: new Date('2026-03-01T10:00:00Z'), closedAt: null, closedBy: null },
        { id: 13, typeId: 7, typeName: 'Denúncia', number: 13, mode: 'channel', channelId: null, channelName: null, openerId: actorId, claimedBy: null, status: 'opening', createdAt: new Date('2026-03-01T11:00:00Z'), closedAt: null, closedBy: null },
      ],
      next: { createdAt: '2026-03-01T10:00:00.000001+00:00', id: 12 },
    });
    database.tickets.counts.mockResolvedValueOnce({ open: 1, closed: 4, unclaimed: 1 });
    const response = await fetch(`${origin}${tickets}?status=open&type=7&limit=2`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [{ id: 12, typeName: 'Denúncia', number: 12, channelId: '600000000000000001', channelName: 'denuncia-0012', openerId: actorId, claimedBy: null, status: 'open', createdAt: '2026-03-01T10:00:00.000Z', closedAt: null }],
      next: '2026-03-01T10:00:00.000001+00:00|12',
      counts: { open: 1, closed: 4, unclaimed: 1 },
    });
    expect(database.tickets.list).toHaveBeenCalledWith(guildId, { status: 'open', typeId: 7, limit: 2 });
  });

  it('passa o cursor `before` ao banco com a data exata e recusa consultas inválidas', async () => {
    database.tickets.list.mockResolvedValueOnce({ items: [], next: null });
    database.tickets.counts.mockResolvedValue({ open: 0, closed: 0, unclaimed: 0 });
    const page = await fetch(`${origin}${tickets}?before=2026-03-01T10:00:00.000001%2B00:00|12`);
    expect(page.status).toBe(200);
    expect(database.tickets.list).toHaveBeenCalledWith(guildId, { before: { createdAt: '2026-03-01T10:00:00.000001+00:00', id: 12 } });

    for (const query of ['status=tudo', 'type=abc', 'type=0', 'limit=0', 'limit=101', 'limit=2.5', 'before=ontem|3', 'before=2026-03-01T10:00:00Z', 'before=2026-03-01T10:00:00Z|x']) {
      const response = await fetch(`${origin}${tickets}?${query}`);
      expect([query, response.status, await response.json()]).toEqual([query, 422, { error: 'invalid_query' }]);
    }
  });

  it('recusa método errado e corpo grande demais no painel', async () => {
    expect((await request('DELETE', panels)).status).toBe(405);
    expect((await request('POST', tickets, {})).status).toBe(405);
    expect((await request('POST', types, typeInput(), { Origin: 'https://evil.example' })).status).toBe(403);
    const response = await request('POST', panels, { name: 'central', from: 'default', padding: 'x'.repeat(5_000) });
    expect(response.status).toBe(413);
  });
});
