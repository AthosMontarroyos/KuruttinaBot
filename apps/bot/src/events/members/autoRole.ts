import { PermissionFlagsBits, type Guild, type GuildMember, type PartialGuildMember, type Role } from 'discord.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** Quem recebe os cargos: pessoas ou bots. */
export type AutoRoleTarget = 'member' | 'bot';

/** Porta mínima consumida pelo tratador: só a leitura da configuração de auto role. */
export interface AutoRolePort {
  readonly autoRoles: {
    get(guildId: string, target: AutoRoleTarget): Promise<{
      enabled: boolean;
      roleIds: readonly string[];
      waitForRules: boolean;
    } | null>;
  };
}

/**
 * Permissões que um cargo entregue automaticamente nunca pode ter: quem entra ficaria com poder de administração ou
 * de moderação. Mesma lista do site (`DANGEROUS_ROLE_PERMISSIONS` em `apps/site/server/discord.ts`); o teste
 * `tests/autoRole.test.ts` falha se as duas divergirem.
 */
export const DANGEROUS_ROLE_PERMISSIONS: bigint =
  PermissionFlagsBits.Administrator
  | PermissionFlagsBits.KickMembers
  | PermissionFlagsBits.BanMembers
  | PermissionFlagsBits.ManageChannels
  | PermissionFlagsBits.ManageGuild
  | PermissionFlagsBits.ManageRoles
  | PermissionFlagsBits.ManageWebhooks
  | PermissionFlagsBits.ModerateMembers;

/** Motivo gravado no registro de auditoria do Discord. */
const AUDIT_REASON = 'Cargo automático (auto role)';

/**
 * Cargos que o bot pode mesmo entregar: existem, não são gerenciados, estão abaixo do cargo mais alto do bot e não têm
 * permissão de administração. Quem já está com o cargo também fica de fora. Devolve também o motivo de cada recusa.
 */
function pickDeliverable(guild: Guild, member: GuildMember | PartialGuildMember, roleIds: readonly string[]): { ids: string[]; skipped: number } {
  const me = guild.members.me;
  const ceiling = me?.roles.highest.position ?? 0;
  const ids: string[] = [];
  let skipped = 0;
  for (const roleId of roleIds) {
    const role: Role | undefined = guild.roles.cache.get(roleId);
    if (!role || role.managed || role.id === guild.id || role.position >= ceiling || (role.permissions.bitfield & DANGEROUS_ROLE_PERMISSIONS) !== 0n) {
      skipped += 1;
      continue;
    }
    if (!member.roles.cache.has(roleId)) ids.push(roleId);
  }
  return { ids, skipped };
}

/** Lê a configuração e entrega os cargos. Devolve sem fazer nada quando não há o que entregar. */
async function deliver(target: AutoRoleTarget, member: GuildMember | PartialGuildMember, database: AutoRolePort, whenPending: 'deliver' | 'only-after-rules'): Promise<void> {
  const config = await database.autoRoles.get(member.guild.id, target);
  if (!config || !config.enabled || config.roleIds.length === 0) return;
  // Membro na triagem de regras ainda não aceitou: com `waitForRules`, a entrega fica para quando ele aceitar.
  if (target === 'member' && config.waitForRules && member.pending === true && whenPending === 'only-after-rules') return;

  const guild = member.guild;
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    log('warn', 'auto_role_missing_permission', { guildId: guild.id, target });
    return;
  }
  const { ids, skipped } = pickDeliverable(guild, member, config.roleIds);
  if (skipped > 0) log('warn', 'auto_role_roles_skipped', { guildId: guild.id, target, skipped });
  if (ids.length === 0) return;
  await member.roles.add(ids, AUDIT_REASON);
}

/**
 * Entrega os cargos configurados em "Auto role" quando alguém entra no servidor. Bots recebem a lista de bots; pessoas,
 * a de membros. Com "esperar a aceitação das regras", quem ainda está na triagem recebe depois, em `handleAutoRoleRules`.
 * Nunca lança: uma falha só gera log, sem nome de usuário.
 */
export async function handleAutoRoleJoin(member: GuildMember, database: AutoRolePort): Promise<void> {
  try {
    await deliver(member.user.bot ? 'bot' : 'member', member, database, 'only-after-rules');
  } catch (error) {
    log('error', 'auto_role_failed', { guildId: member.guild.id, stage: 'join', errorName: error instanceof Error ? error.name : 'UnknownError' });
  }
}

/**
 * Entrega os cargos de membros a quem acabou de aceitar as regras do servidor (`pending` passou de `true` para `false`).
 * Só age quando a configuração pede para esperar a aceitação; sem isso, a entrega já aconteceu na entrada.
 */
export async function handleAutoRoleRules(before: GuildMember | PartialGuildMember, after: GuildMember, database: AutoRolePort): Promise<void> {
  if (before.pending !== true || after.pending !== false || after.user.bot) return;
  try {
    const config = await database.autoRoles.get(after.guild.id, 'member');
    if (!config || !config.waitForRules) return;
    await deliver('member', after, database, 'deliver');
  } catch (error) {
    log('error', 'auto_role_failed', { guildId: after.guild.id, stage: 'rules', errorName: error instanceof Error ? error.name : 'UnknownError' });
  }
}
