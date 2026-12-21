import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readSiteConfig } from '../apps/site/server/config.js';
import { createPortableApi } from '../apps/site/server/template-portable.js';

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
const targetId = '223456789012345678';
const strangerId = '323456789012345678';
const actorId = '111111111111111111';
const ROLE = '423456789012345678';
const SNOWFLAKE = /[1-9][0-9]{16,19}/u;

const content = {
  content: 'Bem-vindo',
  embeds: [],
  components: [{ kind: 'buttons', buttons: [{ style: 'primary', label: 'Aceitar', customId: 'kt:b:abc12345', component: 7 }] }],
};

describe('exportar e importar modelos com Components', () => {
  let server: Server;
  let origin = '';
  let authorization: { status: 'unauthenticated' } | { status: 'forbidden' } | { status: 'ok'; discordId: string } = { status: 'ok', discordId: actorId };
  const database = {
    templates: { get: vi.fn(), list: vi.fn() },
    customActions: { list: vi.fn() },
    customActionsConfig: { getButton: vi.fn(), getSelect: vi.fn() },
    templateImport: { importBundle: vi.fn() },
  };
  const discord = { listEmojis: vi.fn() };
  const common = [{ id: guildId }, { id: targetId }];

  const post = (path: string, body: unknown, headers: Record<string, string> = { Origin: siteUrl }) => fetch(`${origin}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const exported = async () => (await fetch(`${origin}/api/guilds/${guildId}/template-bundles/boas-vindas`)).text();

  beforeEach(async () => {
    authorization = { status: 'ok', discordId: actorId };
    database.templates.get.mockReset().mockImplementation(async (_guild: string, name: string) => (name === 'boas-vindas' ? { name, content } : null));
    database.templates.list.mockReset().mockResolvedValue([{ name: 'existente' }]);
    database.customActions.list.mockReset().mockResolvedValue([]);
    database.customActionsConfig.getButton.mockReset().mockResolvedValue({ id: 7, name: 'Aceitar regras', version: 1, functions: [{ type: 'add_roles', config: { roleIds: [ROLE] } }] });
    database.customActionsConfig.getSelect.mockReset();
    database.templateImport.importBundle.mockReset().mockResolvedValue({ ok: true, buttons: 1, selects: 0, templates: 1 });
    discord.listEmojis.mockReset().mockResolvedValue({ ok: true, items: [] });
    const api = createPortableApi(
      readSiteConfig(environment),
      {
        getAuthorizedGuild: (_req: IncomingMessage, id: string) => (id === strangerId ? { status: 'forbidden' } : authorization),
        getCommonGuilds: async () => common,
      } as never,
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
  afterEach(async () => { await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))); });

  it('downloads the bundle as an attachment, with the Component as a pending function and no id of the source server', async () => {
    const response = await fetch(`${origin}/api/guilds/${guildId}/template-bundles/boas-vindas`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="boas-vindas.kuruttina.json"');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await response.text();
    expect(text).not.toMatch(SNOWFLAKE);
    const bundle = JSON.parse(text) as { buttons: Array<{ name: string; functions: unknown[] }> };
    expect(bundle.buttons[0]).toEqual(expect.objectContaining({ name: 'Aceitar regras', functions: [{ type: 'add_roles', config: { pending: true } }] }));
  });

  it('answers 404 for a template that does not exist and 401 without a session', async () => {
    expect((await fetch(`${origin}/api/guilds/${guildId}/template-bundles/nao-existe`)).status).toBe(404);
    authorization = { status: 'unauthenticated' };
    expect((await fetch(`${origin}/api/guilds/${guildId}/template-bundles/boas-vindas`)).status).toBe(401);
  });

  it('previews an import without writing and reports what stays pending', async () => {
    const response = await post(`/api/guilds/${guildId}/template-bundles`, { fileJson: await exported(), name: 'novo', preview: true });
    expect(response.status).toBe(200);
    const body = await response.json() as { preview: boolean; summary: { buttons: number }; report: { pending: unknown[] } };
    expect(body.preview).toBe(true);
    expect(body.summary.buttons).toBe(1);
    expect(body.report.pending).toEqual([{ kind: 'button', component: 'Aceitar regras', type: 'add_roles' }]);
    expect(database.templateImport.importBundle).not.toHaveBeenCalled();
  });

  it('imports in one transaction and binds the Component to the new id', async () => {
    const response = await post(`/api/guilds/${guildId}/template-bundles`, { fileJson: await exported(), name: 'novo' });
    expect(response.status).toBe(201);
    const [call] = database.templateImport.importBundle.mock.calls[0] ?? [];
    expect(call).toEqual(expect.objectContaining({ guildId, actorId, templates: [expect.objectContaining({ name: 'novo' })] }));
    const prepared = call.prepare(call.templates[0].content, new Map([['b1', 99]]));
    expect(JSON.stringify(prepared.content)).toContain('"component":99');
    expect(prepared.buttonCount).toBe(1);
  });

  it('refuses a name that is taken, an invalid name, a bad file and a quota that is over', async () => {
    const fileJson = await exported();
    expect((await post(`/api/guilds/${guildId}/template-bundles`, { fileJson, name: 'existente' })).status).toBe(409);
    expect((await post(`/api/guilds/${guildId}/template-bundles`, { fileJson, name: 'Nome Inválido' })).status).toBe(422);
    const bad = await post(`/api/guilds/${guildId}/template-bundles`, { fileJson: '{"x":1}', name: 'novo' });
    expect([bad.status, await bad.json()]).toEqual([422, { error: 'invalid_format' }]);
    database.templateImport.importBundle.mockResolvedValueOnce({ ok: false, code: 'quota' });
    const quota = await post(`/api/guilds/${guildId}/template-bundles`, { fileJson, name: 'novo' });
    expect([quota.status, await quota.json()]).toEqual([409, { error: 'quota' }]);
  });

  it('only accepts POST from the site itself', async () => {
    const response = await post(`/api/guilds/${guildId}/template-bundles`, { fileJson: '{}', name: 'novo' }, { Origin: 'https://evil.example' });
    expect(response.status).toBe(403);
    expect(database.templateImport.importBundle).not.toHaveBeenCalled();
  });

  it('transfers straight to another server of the person and imports there', async () => {
    const response = await post(`/api/guilds/${guildId}/template-bundles/boas-vindas/transfer`, { targetGuildId: targetId });
    expect(response.status).toBe(201);
    expect(database.templateImport.importBundle).toHaveBeenCalledWith(expect.objectContaining({ guildId: targetId, actorId }));
    expect(database.templates.list).toHaveBeenCalledWith(targetId, expect.anything());
  });

  it('refuses to transfer to the same server or to one that is not in common', async () => {
    for (const target of [guildId, strangerId]) {
      const response = await post(`/api/guilds/${guildId}/template-bundles/boas-vindas/transfer`, { targetGuildId: target });
      expect(response.status).toBe(404);
    }
    expect(database.templateImport.importBundle).not.toHaveBeenCalled();
  });
});
