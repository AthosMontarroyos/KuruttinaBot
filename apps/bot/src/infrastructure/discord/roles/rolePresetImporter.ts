import { PermissionFlagsBits, type Client, type Guild, type Role } from 'discord.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** Item de um pedido de importação, como devolvido por `database.rolePresetImports.claimPending`. */
interface ImportItem {
  readonly key: string;
  readonly name: string;
  readonly color: number;
}

interface ClaimedImport {
  readonly id: number;
  readonly guildId: string;
  readonly items: readonly ImportItem[];
}

/** Porta mínima consumida pelo importador: a fila de importação de cargos pré-prontos. */
export interface RolePresetImportPort {
  readonly rolePresetImports: {
    claimPending(limit?: number): Promise<readonly ClaimedImport[]>;
    markItemCreated(importId: number, key: string, roleId: string): Promise<boolean>;
    markItemFailed(importId: number, key: string, errorCode: string): Promise<boolean>;
    markFailed(importId: number, errorCode: string): Promise<boolean>;
    finish(importId: number): Promise<{ ok: boolean }>;
  };
}

/** Códigos de falha gravados na fila: estáveis, minúsculos, com `_`. */
const BOT_NOT_IN_GUILD = 'bot_not_in_guild';
const MISSING_PERMISSIONS = 'missing_permissions';
const ROLE_LIMIT = 'role_limit';
const CREATE_FAILED = 'create_failed';
const REPEATED_ROLE = 'repeated_role';

/** Limite de cargos de um servidor do Discord. */
const GUILD_ROLE_LIMIT = 250;
/** Erros de API do Discord: sem permissão (50001, 50013) e limite de cargos do servidor (30005). */
const MISSING_PERMISSION_API_CODES = new Set([50001, 50013]);
const ROLE_LIMIT_API_CODE = 30005;
/** Erros de API que provam que o bot não está (ou não alcança) o servidor: Unknown Guild e Missing Access. */
const NOT_IN_GUILD_API_CODES = new Set([10004, 50001]);
/** Motivo gravado no registro de auditoria do Discord. */
const AUDIT_REASON = 'Cargos pré-prontos (importação pelo painel)';

function apiCode(error: unknown): number | undefined {
  return error !== null && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'number'
    ? (error as { code: number }).code
    : undefined;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

/**
 * Cargo igual já existente (mesmo nome e cor, sem permissões, não gerenciado e abaixo do maior cargo do bot): é
 * reaproveitado em vez de duplicar. Um cargo acima do bot nunca entra, porque o bot não conseguiria dá-lo a ninguém.
 * Com dois ou mais iguais, nenhum é escolhido às cegas (`'repeated'`): o item falha com `repeated_role`.
 */
function findEquivalent(guild: Guild, item: ImportItem, taken: ReadonlySet<string>): Role | 'repeated' | undefined {
  const matches = guild.roles.cache.filter((role) =>
    !taken.has(role.id) && !role.managed && role.editable && role.id !== guild.id && role.name === item.name && role.colors.primaryColor === item.color && role.permissions.bitfield === 0n);
  if (matches.size > 1) return 'repeated';
  return matches.first();
}

/**
 * Consome a fila de importação de cargos pré-prontos: reivindica um pedido, cria no servidor um cargo por item
 * (sem permissões, só com nome e cor), anota cada resultado e, no fim, fecha o pedido, o que cria a categoria e os
 * grupos de cargos no banco. Uma falha em um item nunca impede os demais; falta de permissão ou de vaga de cargos
 * encerra o restante do pedido com um código estável. Um pedido que caiu no meio volta para a fila e reaproveita os
 * cargos já criados, sem duplicar.
 */
export function createRolePresetImporter(client: Client, database: RolePresetImportPort, intervalMs = 5000): { stop(): Promise<void> } {
  const queue = database.rolePresetImports;
  let stopped = false;
  let cycleRunning = false;

  async function failAll(job: ClaimedImport, code: string, from = 0): Promise<void> {
    for (const item of job.items.slice(from)) await queue.markItemFailed(job.id, item.key, code);
  }

  async function importOne(job: ClaimedImport): Promise<void> {
    let guild: Guild;
    try {
      guild = client.guilds.cache.get(job.guildId) ?? await client.guilds.fetch(job.guildId);
    } catch (error) {
      // Só o Discord dizendo que o servidor não existe ou não é acessível encerra o pedido; erro de rede, 5xx ou
      // timeout sobe e o pedido volta para a fila.
      const code = apiCode(error);
      if (code === undefined || !NOT_IN_GUILD_API_CODES.has(code)) throw error;
      await queue.markFailed(job.id, BOT_NOT_IN_GUILD);
      return;
    }
    const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      log('warn', 'role_preset_missing_permission', { importId: job.id, guildId: job.guildId });
      await queue.markFailed(job.id, MISSING_PERMISSIONS);
      return;
    }

    await guild.roles.fetch();
    const taken = new Set<string>();
    for (const [index, item] of job.items.entries()) {
      if (stopped) return;
      let roleId: string | undefined;
      const equivalent = findEquivalent(guild, item, taken);
      if (equivalent === 'repeated') {
        await queue.markItemFailed(job.id, item.key, REPEATED_ROLE);
        continue;
      } else if (equivalent) {
        roleId = equivalent.id;
      } else if (guild.roles.cache.size >= GUILD_ROLE_LIMIT) {
        await failAll(job, ROLE_LIMIT, index);
        break;
      } else {
        try {
          const role = await guild.roles.create({ name: item.name, colors: { primaryColor: item.color }, permissions: [], hoist: false, mentionable: false, reason: AUDIT_REASON });
          roleId = role.id;
        } catch (error) {
          const code = apiCode(error);
          if (code !== undefined && MISSING_PERMISSION_API_CODES.has(code)) {
            await failAll(job, MISSING_PERMISSIONS, index);
            break;
          }
          if (code === ROLE_LIMIT_API_CODE) {
            await failAll(job, ROLE_LIMIT, index);
            break;
          }
          log('error', 'role_preset_create_failed', { importId: job.id, guildId: job.guildId, errorName: errorName(error), apiCode: code ?? null });
          await queue.markItemFailed(job.id, item.key, CREATE_FAILED);
          continue;
        }
      }
      taken.add(roleId);
      // Se anotar falhar, o erro sobe e o pedido volta para a fila: o cargo criado é reaproveitado na próxima vez.
      await queue.markItemCreated(job.id, item.key, roleId);
    }

    const result = await queue.finish(job.id);
    if (!result.ok) log('warn', 'role_preset_finish_skipped', { importId: job.id, guildId: job.guildId });
  }

  // O ciclo em andamento, para o desligamento esperar ele terminar antes de fechar o banco.
  let current: Promise<void> | undefined;
  function tick(): Promise<void> {
    // Antes do READY (ou do login) os canais e servidores não estão em cache e o trabalho falharia à toa;
    // o próximo tick tenta de novo.
    if (stopped || cycleRunning || !client.isReady()) return Promise.resolve();
    current = cycle().finally(() => { current = undefined; });
    return current;
  }

  async function cycle(): Promise<void> {
    cycleRunning = true;
    try {
      // Um pedido por ciclo: criar dezenas de cargos leva tempo, e o próximo ciclo não começa antes de este acabar.
      const [job] = await queue.claimPending(1);
      if (!job) return;
      try {
        await importOne(job);
      } catch (error) {
        // Sem fechar o pedido: ele fica em processamento e volta para a fila sozinho.
        log('error', 'role_preset_import_failed', { importId: job.id, guildId: job.guildId, errorName: errorName(error) });
      }
    } catch (error) {
      log('error', 'role_preset_poll_failed', { errorName: errorName(error) });
    } finally {
      cycleRunning = false;
    }
  }

  void tick();
  const timer = setInterval(() => { void tick(); }, intervalMs);

  return {
    async stop(): Promise<void> {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
}
