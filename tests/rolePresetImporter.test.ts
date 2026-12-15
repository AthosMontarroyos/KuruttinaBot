import { describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { createRolePresetImporter, type RolePresetImportPort } from '../apps/bot/src/infrastructure/discord/roles/rolePresetImporter.js';

vi.mock('../apps/bot/src/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD_ID = '123456789012345678';
const items = [
  { key: 'vermelho-vinho', name: 'Vinho', color: 0x722f37 },
  { key: 'vermelho-tomate', name: 'Tomate', color: 0xff6347 },
  { key: 'azul-ciano', name: 'Ciano', color: 0x00ffff },
];

function makeQueue(job: { id: number; guildId: string; items: typeof items } | null = { id: 7, guildId: GUILD_ID, items }) {
  const queue = {
    claimPending: vi.fn().mockResolvedValue(job ? [job] : []),
    markItemCreated: vi.fn().mockResolvedValue(true),
    markItemFailed: vi.fn().mockResolvedValue(true),
    markFailed: vi.fn().mockResolvedValue(true),
    finish: vi.fn().mockResolvedValue({ ok: true }),
  };
  return { queue, database: { rolePresetImports: queue } as RolePresetImportPort };
}

type FakeRole = { id: string; name: string; colors: { primaryColor: number }; managed: boolean; editable: boolean; permissions: { bitfield: bigint } };
const role = (id: string, overrides: Partial<FakeRole> = {}): FakeRole => ({ id, name: `cargo-${id}`, colors: { primaryColor: 1 }, managed: false, editable: true, permissions: { bitfield: 0n }, ...overrides });

function makeGuild(options: { existing?: FakeRole[]; manageRoles?: boolean; create?: ReturnType<typeof vi.fn>; me?: boolean } = {}) {
  const existing = options.existing ?? [];
  let next = 1;
  const create = options.create ?? vi.fn(async () => ({ id: `50000000000000000${next++}` }));
  const guild = {
    id: GUILD_ID,
    roles: {
      cache: {
        get size() { return existing.length; },
        find: (predicate: (value: FakeRole) => boolean) => existing.find(predicate),
        filter: (predicate: (value: FakeRole) => boolean) => {
          const found = existing.filter(predicate);
          return { size: found.length, first: () => found[0] };
        },
      },
      fetch: vi.fn().mockResolvedValue(undefined),
      create,
    },
    members: {
      me: options.me === false ? null : { permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.ManageRoles && (options.manageRoles ?? true) } },
      fetchMe: vi.fn().mockRejectedValue(new Error('x')),
    },
  };
  return { guild, create };
}

function makeClient(guild: unknown) {
  return { isReady: () => true, guilds: { cache: { get: () => guild }, fetch: vi.fn().mockRejectedValue(new Error('unknown guild')) } } as never;
}

async function runOnce(client: never, database: RolePresetImportPort, until: () => void): Promise<void> {
  const importer = createRolePresetImporter(client, database, 1_000_000);
  await vi.waitFor(until);
  importer.stop();
}

describe('role preset importer', () => {
  it('creates each role without permissions, records it and closes the import', async () => {
    const { queue, database } = makeQueue();
    const { guild, create } = makeGuild();
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalledWith(7));
    expect(create.mock.calls.map(([payload]) => payload)).toEqual([
      expect.objectContaining({ name: 'Vinho', colors: { primaryColor: 0x722f37 }, permissions: [], hoist: false, mentionable: false }),
      expect.objectContaining({ name: 'Tomate', colors: { primaryColor: 0xff6347 } }),
      expect.objectContaining({ name: 'Ciano', colors: { primaryColor: 0x00ffff } }),
    ]);
    expect(queue.markItemCreated.mock.calls).toEqual([
      [7, 'vermelho-vinho', '500000000000000001'], [7, 'vermelho-tomate', '500000000000000002'], [7, 'azul-ciano', '500000000000000003'],
    ]);
    expect(queue.markItemFailed).not.toHaveBeenCalled();
  });

  it('reuses an identical role that already exists instead of duplicating it', async () => {
    const { queue, database } = makeQueue();
    const { guild, create } = makeGuild({ existing: [role('400000000000000009', { name: 'Vinho', colors: { primaryColor: 0x722f37 } }), role('400000000000000008', { name: 'Tomate', colors: { primaryColor: 0xff6347 }, managed: true })] });
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalled());
    expect(queue.markItemCreated).toHaveBeenCalledWith(7, 'vermelho-vinho', '400000000000000009');
    // O cargo gerenciado (de integração) nunca é reaproveitado; um cargo com permissões também não.
    expect(create.mock.calls.map(([payload]) => payload.name)).toEqual(['Tomate', 'Ciano']);
  });

  it('reuses none of two or more identical roles and fails only that color', async () => {
    const { queue, database } = makeQueue();
    const { guild, create } = makeGuild({ existing: [
      role('400000000000000009', { name: 'Vinho', colors: { primaryColor: 0x722f37 } }),
      role('400000000000000010', { name: 'Vinho', colors: { primaryColor: 0x722f37 } }),
    ] });
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalled());
    expect(queue.markItemFailed.mock.calls).toEqual([[7, 'vermelho-vinho', 'repeated_role']]);
    expect(queue.markItemCreated.mock.calls.map(([, key]) => key)).toEqual(['vermelho-tomate', 'azul-ciano']);
    expect(create.mock.calls.map(([payload]) => payload.name)).toEqual(['Tomate', 'Ciano']);
  });

  it('does not reuse an identical role above the bot, which it could never give to anyone', async () => {
    const { queue, database } = makeQueue();
    const { guild, create } = makeGuild({ existing: [role('400000000000000009', { name: 'Vinho', colors: { primaryColor: 0x722f37 }, editable: false })] });
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalled());
    expect(create.mock.calls.map(([payload]) => payload.name)).toEqual(['Vinho', 'Tomate', 'Ciano']);
    expect(queue.markItemCreated).not.toHaveBeenCalledWith(7, 'vermelho-vinho', '400000000000000009');
  });

  it('does not reuse a role that has permissions', async () => {
    const { queue, database } = makeQueue();
    const { guild, create } = makeGuild({ existing: [role('400000000000000009', { name: 'Vinho', colors: { primaryColor: 0x722f37 }, permissions: { bitfield: 8n } })] });
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('fails the whole import when the bot cannot manage roles or is not in the guild', async () => {
    const denied = makeQueue();
    const { guild, create } = makeGuild({ manageRoles: false });
    await runOnce(makeClient(guild), denied.database, () => expect(denied.queue.markFailed).toHaveBeenCalledWith(7, 'missing_permissions'));
    expect(create).not.toHaveBeenCalled();
    expect(denied.queue.finish).not.toHaveBeenCalled();

    for (const code of [10004, 50001]) {
      const absent = makeQueue();
      const client = { isReady: () => true, guilds: { cache: { get: () => undefined }, fetch: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code })) } } as never;
      await runOnce(client, absent.database, () => expect(absent.queue.markFailed).toHaveBeenCalledWith(7, 'bot_not_in_guild'));
    }
  });

  it('leaves the import open for another try when fetching the guild fails for a temporary reason', async () => {
    const { log } = await import('../apps/bot/src/infrastructure/logging/logger.js');
    vi.mocked(log).mockClear();
    for (const error of [new Error('network'), Object.assign(new Error('Service Unavailable'), { status: 503 })]) {
      const { queue, database } = makeQueue();
      const client = { isReady: () => true, guilds: { cache: { get: () => undefined }, fetch: vi.fn().mockRejectedValue(error) } } as never;
      await runOnce(client, database, () => expect(log).toHaveBeenCalledWith('error', 'role_preset_import_failed', expect.objectContaining({ importId: 7 })));
      expect(queue.markFailed).not.toHaveBeenCalled();
      expect(queue.finish).not.toHaveBeenCalled();
      vi.mocked(log).mockClear();
    }
  });

  it('stops with a stable code when Discord refuses (permission, role limit) and keeps going on other errors', async () => {
    const denied = makeQueue();
    const permission = vi.fn()
      .mockResolvedValueOnce({ id: '500000000000000001' })
      .mockRejectedValueOnce(Object.assign(new Error('Missing Permissions'), { code: 50013 }));
    await runOnce(makeClient(makeGuild({ create: permission }).guild), denied.database, () => expect(denied.queue.finish).toHaveBeenCalled());
    expect(denied.queue.markItemCreated).toHaveBeenCalledTimes(1);
    expect(denied.queue.markItemFailed.mock.calls).toEqual([[7, 'vermelho-tomate', 'missing_permissions'], [7, 'azul-ciano', 'missing_permissions']]);
    expect(permission).toHaveBeenCalledTimes(2);

    const limited = makeQueue();
    const limit = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Maximum number of server roles reached'), { code: 30005 }));
    await runOnce(makeClient(makeGuild({ create: limit }).guild), limited.database, () => expect(limited.queue.finish).toHaveBeenCalled());
    expect(limited.queue.markItemFailed).toHaveBeenCalledTimes(3);
    expect(limited.queue.markItemFailed).toHaveBeenCalledWith(7, 'vermelho-vinho', 'role_limit');

    const flaky = makeQueue();
    const other = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ id: '500000000000000002' });
    await runOnce(makeClient(makeGuild({ create: other }).guild), flaky.database, () => expect(flaky.queue.finish).toHaveBeenCalled());
    expect(flaky.queue.markItemFailed).toHaveBeenCalledWith(7, 'vermelho-vinho', 'create_failed');
    expect(flaky.queue.markItemCreated).toHaveBeenCalledTimes(2);
  });

  it('does not create roles past the 250-role limit of a server', async () => {
    const { queue, database } = makeQueue();
    const crowded = Array.from({ length: 249 }, (_, index) => role(`4000000000000${String(10000 + index)}`));
    const { guild, create } = makeGuild({ existing: crowded });
    // Cada criação entra no cache, como no Discord.
    create.mockImplementation(async (payload: { name: string }) => {
      const created = role(`500000000000000${String(create.mock.calls.length).padStart(3, '0')}`, { name: payload.name });
      crowded.push(created);
      return created;
    });
    await runOnce(makeClient(guild), database, () => expect(queue.finish).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
    expect(queue.markItemFailed.mock.calls).toEqual([[7, 'vermelho-tomate', 'role_limit'], [7, 'azul-ciano', 'role_limit']]);
  });

  it('leaves the import open when recording a created role fails, so it is retried without duplicates', async () => {
    const { queue, database } = makeQueue();
    queue.markItemCreated.mockRejectedValueOnce(new Error('db down'));
    const { guild } = makeGuild();
    await runOnce(makeClient(guild), database, () => expect(queue.markItemCreated).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(queue.finish).not.toHaveBeenCalled();
    expect(queue.markFailed).not.toHaveBeenCalled();
  });

  it('does nothing when the queue is empty', async () => {
    const { queue, database } = makeQueue(null);
    const { guild, create } = makeGuild();
    await runOnce(makeClient(guild), database, () => expect(queue.claimPending).toHaveBeenCalledWith(1));
    expect(create).not.toHaveBeenCalled();
    expect(queue.finish).not.toHaveBeenCalled();
  });
});

describe('role preset importer shutdown', () => {
  it('stop waits for the role being created and starts no other', async () => {
    const { queue, database } = makeQueue();
    let release: (value: { id: string }) => void = () => undefined;
    const create = vi.fn(() => new Promise<{ id: string }>((resolve) => { release = resolve; }));
    const { guild } = makeGuild({ create });
    const importer = createRolePresetImporter(makeClient(guild), database, 1_000_000);
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    let stopped = false;
    const stopping = importer.stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release({ id: '500000000000000001' });
    await stopping;
    expect(stopped).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(queue.finish).not.toHaveBeenCalled();
  });
});
