import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAutoRoleJoin, handleAutoRoleRules, DANGEROUS_ROLE_PERMISSIONS, type AutoRolePort } from '../apps/bot/src/events/members/autoRole.js';
import { DANGEROUS_ROLE_PERMISSIONS as SITE_DANGEROUS } from '../apps/site/server/discord.js';
import { log } from '../apps/bot/src/infrastructure/logging/logger.js';

vi.mock('../apps/bot/src/infrastructure/logging/logger.js', () => ({ log: vi.fn() }));

const GUILD_ID = '123456789012345678';
const MANAGE_ROLES = 0x10000000n;

type Config = { enabled: boolean; roleIds: readonly string[]; waitForRules: boolean };
type RoleSpec = { position: number; managed?: boolean; permissions?: bigint };

function makeDatabase(configs: Partial<Record<'member' | 'bot', Config | null>> = {}) {
  const get = vi.fn(async (_guildId: string, target: 'member' | 'bot') => configs[target] ?? null);
  return { port: { autoRoles: { get } } as AutoRolePort, get };
}

function makeGuild(roles: Record<string, RoleSpec>, options: { botTop?: number; canManageRoles?: boolean } = {}) {
  const cache = new Map(Object.entries(roles).map(([id, spec]) => [id, { id, position: spec.position, managed: spec.managed ?? false, permissions: { bitfield: spec.permissions ?? 0n } }]));
  return {
    id: GUILD_ID,
    roles: { cache },
    members: {
      me: {
        roles: { highest: { position: options.botTop ?? 10 } },
        permissions: { has: () => options.canManageRoles ?? true },
      },
    },
  };
}

function makeMember(guild: ReturnType<typeof makeGuild>, options: { bot?: boolean; pending?: boolean; has?: string[] } = {}) {
  const add = vi.fn().mockResolvedValue(undefined);
  const member = {
    id: '111111111111111111',
    guild,
    pending: options.pending ?? false,
    user: { bot: options.bot ?? false },
    roles: { add, cache: new Map((options.has ?? []).map((id) => [id, {}])) },
  };
  return { member: member as never, add };
}

const roleA = '400000000000000001';
const roleB = '400000000000000002';
const joinConfig: Config = { enabled: true, roleIds: [roleA, roleB], waitForRules: true };

describe('auto role', () => {
  beforeEach(() => { vi.mocked(log).mockClear(); });

  it('usa a mesma lista de permissões perigosas do site', () => {
    expect(DANGEROUS_ROLE_PERMISSIONS).toBe(SITE_DANGEROUS);
  });

  it('entrega todos os cargos de membros a quem entra', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 }, [roleB]: { position: 3 } });
    const { member, add } = makeMember(guild);
    const { port, get } = makeDatabase({ member: joinConfig });
    await handleAutoRoleJoin(member, port);
    expect(get).toHaveBeenCalledWith(GUILD_ID, 'member');
    expect(add).toHaveBeenCalledExactlyOnceWith([roleA, roleB], expect.any(String));
  });

  it('usa a lista de bots quando quem entra é um bot, sem esperar regras', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } });
    const { member, add } = makeMember(guild, { bot: true, pending: true });
    const { port, get } = makeDatabase({ bot: { enabled: true, roleIds: [roleA], waitForRules: true }, member: joinConfig });
    await handleAutoRoleJoin(member, port);
    expect(get).toHaveBeenCalledWith(GUILD_ID, 'bot');
    expect(add).toHaveBeenCalledExactlyOnceWith([roleA], expect.any(String));
  });

  it('não faz nada com a configuração desligada, sem cargos ou inexistente', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } });
    for (const config of [null, { ...joinConfig, enabled: false }, { ...joinConfig, roleIds: [] }]) {
      const { member, add } = makeMember(guild);
      await handleAutoRoleJoin(member, makeDatabase({ member: config }).port);
      expect(add).not.toHaveBeenCalled();
    }
  });

  it('com "esperar as regras", quem ainda está na triagem fica sem cargo na entrada e recebe ao aceitar', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 }, [roleB]: { position: 3 } });
    const { member, add } = makeMember(guild, { pending: true });
    const { port } = makeDatabase({ member: joinConfig });
    await handleAutoRoleJoin(member, port);
    expect(add).not.toHaveBeenCalled();

    const accepted = makeMember(guild, { pending: false });
    await handleAutoRoleRules(member, accepted.member, port);
    expect(accepted.add).toHaveBeenCalledExactlyOnceWith([roleA, roleB], expect.any(String));
  });

  it('sem "esperar as regras", entrega na entrada mesmo na triagem e não repete ao aceitar', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } });
    const config: Config = { enabled: true, roleIds: [roleA], waitForRules: false };
    const { member, add } = makeMember(guild, { pending: true });
    const { port } = makeDatabase({ member: config });
    await handleAutoRoleJoin(member, port);
    expect(add).toHaveBeenCalledOnce();

    const accepted = makeMember(guild, { pending: false });
    await handleAutoRoleRules(member, accepted.member, port);
    expect(accepted.add).not.toHaveBeenCalled();
  });

  it('só reage quando pending passa de true para false e ignora bots', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } });
    const { port, get } = makeDatabase({ member: joinConfig });
    const stillPending = makeMember(guild, { pending: true });
    const unknownBefore = makeMember(guild, { pending: false });
    (unknownBefore.member as { pending: boolean | null }).pending = null;
    await handleAutoRoleRules(stillPending.member, makeMember(guild, { pending: true }).member, port);
    await handleAutoRoleRules(unknownBefore.member, makeMember(guild, { pending: false }).member, port);
    await handleAutoRoleRules(stillPending.member, makeMember(guild, { pending: false, bot: true }).member, port);
    expect(get).not.toHaveBeenCalled();
  });

  it('pula cargo apagado, gerenciado, acima do bot, no mesmo nível e com permissão perigosa', async () => {
    const guild = makeGuild({
      [roleA]: { position: 2 },
      '400000000000000003': { position: 2, managed: true },
      '400000000000000004': { position: 11 },
      '400000000000000005': { position: 10 },
      '400000000000000006': { position: 2, permissions: 0x8n },
      '400000000000000007': { position: 2, permissions: MANAGE_ROLES },
    }, { botTop: 10 });
    const { member, add } = makeMember(guild);
    const config: Config = {
      enabled: true, waitForRules: false,
      roleIds: [roleA, '400000000000000003', '400000000000000004', '400000000000000005', '400000000000000006', '400000000000000007', '400000000000000099'],
    };
    await handleAutoRoleJoin(member, makeDatabase({ member: config }).port);
    expect(add).toHaveBeenCalledExactlyOnceWith([roleA], expect.any(String));
    expect(log).toHaveBeenCalledWith('warn', 'auto_role_roles_skipped', { guildId: GUILD_ID, target: 'member', skipped: 6 });
  });

  it('não repete o cargo que a pessoa já tem e não chama o Discord quando nada falta', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 }, [roleB]: { position: 3 } });
    const partial = makeMember(guild, { has: [roleA] });
    await handleAutoRoleJoin(partial.member, makeDatabase({ member: joinConfig }).port);
    expect(partial.add).toHaveBeenCalledExactlyOnceWith([roleB], expect.any(String));
    const complete = makeMember(guild, { has: [roleA, roleB] });
    await handleAutoRoleJoin(complete.member, makeDatabase({ member: joinConfig }).port);
    expect(complete.add).not.toHaveBeenCalled();
  });

  it('sem Gerenciar cargos, avisa no log e não tenta entregar', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } }, { canManageRoles: false });
    const { member, add } = makeMember(guild);
    await handleAutoRoleJoin(member, makeDatabase({ member: joinConfig }).port);
    expect(add).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('warn', 'auto_role_missing_permission', { guildId: GUILD_ID, target: 'member' });
  });

  it('falha do Discord ou do banco vira só log, sem lançar nem expor dados', async () => {
    const guild = makeGuild({ [roleA]: { position: 2 } });
    const { member, add } = makeMember(guild);
    add.mockRejectedValueOnce(new TypeError('Missing Permissions para Fulana'));
    await expect(handleAutoRoleJoin(member, makeDatabase({ member: { ...joinConfig, roleIds: [roleA] } }).port)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledExactlyOnceWith('error', 'auto_role_failed', { guildId: GUILD_ID, stage: 'join', errorName: 'TypeError' });

    vi.mocked(log).mockClear();
    const broken = { autoRoles: { get: vi.fn().mockRejectedValue(new Error('db down')) } } as AutoRolePort;
    await expect(handleAutoRoleJoin(makeMember(guild).member, broken)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('error', 'auto_role_failed', { guildId: GUILD_ID, stage: 'join', errorName: 'Error' });
  });
});
