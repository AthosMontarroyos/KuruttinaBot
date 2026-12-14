/** Persistência dos cargos entregues a quem entra no servidor, isolados em `bot_private.auto_roles`.
 * Há uma configuração por alvo (`member` ou `bot`) e por servidor. O site administra
 * (interruptor, cargos, esperar as regras); o bot só lê.
 * Cada operação abre sua própria transação e nunca concatena identificadores.
 * @typedef {{target: 'member'|'bot', enabled: boolean, roleIds: string[], waitForRules: boolean, version: number, updatedAt: Date}} AutoRoleConfig */

import { withGuildTransaction } from './transaction.js';

/** @param {unknown} error @returns {error is {code: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/** @param {Record<string, any>} row @returns {AutoRoleConfig} */
function toConfig(row) {
  return {
    target: row.target,
    enabled: row.enabled,
    roleIds: row.role_ids,
    waitForRules: row.wait_for_rules,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {'member'|'bot'} target @returns {Promise<AutoRoleConfig|null>} */
export async function get(client, guildId, target) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      // A RLS já escopa por servidor; o filtro explícito segue o padrão do resto do projeto.
      `SELECT target, enabled, role_ids, wait_for_rules, version, updated_at
         FROM bot_private.auto_roles
        WHERE guild_id = $1 AND target = $2`,
      [guildId, target],
    );
    const row = result.rows[0];
    return row ? toConfig(row) : null;
  });
}

/** Lista as configurações do servidor, sempre na ordem bot, member (ordem alfabética do alvo).
 * @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<AutoRoleConfig[]>} */
export async function list(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT target, enabled, role_ids, wait_for_rules, version, updated_at
         FROM bot_private.auto_roles
        WHERE guild_id = $1 ORDER BY target`,
      [guildId],
    );
    return result.rows.map(toConfig);
  });
}

/** Cria (expectedVersion null) ou atualiza a configuração de um alvo, com concorrência otimista pela versão.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, target: 'member'|'bot', expectedVersion: number|null, enabled: boolean, roleIds: readonly string[], waitForRules: boolean, actorId: string}} input
 * @returns {Promise<{ok: true, version: number}|{ok: false, code: 'conflict'}>} */
export async function save(client, { guildId, target, expectedVersion, enabled, roleIds, waitForRules, actorId }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      if (expectedVersion === null) {
        const inserted = await tx.query(
          `INSERT INTO bot_private.auto_roles (guild_id, target, enabled, role_ids, wait_for_rules, created_by, updated_by)
           VALUES ($1, $2, $3, $4::text[], $5, $6, $6) RETURNING version`,
          [guildId, target, enabled, roleIds, waitForRules, actorId],
        );
        return { ok: true, version: inserted.rows[0].version };
      }
      const result = await tx.query(
        `UPDATE bot_private.auto_roles
            SET enabled = $3, role_ids = $4::text[], wait_for_rules = $5, updated_by = $6, version = version + 1
          WHERE guild_id = $1 AND target = $2 AND version = $7
          RETURNING version`,
        [guildId, target, enabled, roleIds, waitForRules, actorId, expectedVersion],
      );
      // Zero linhas: versão antiga ou configuração inexistente.
      if (result.rows.length === 0) return { ok: false, code: 'conflict' };
      return { ok: true, version: result.rows[0].version };
    });
  } catch (error) {
    // Corrida na criação: outra gravação já criou a configuração (chave primária duplicada).
    if (hasCode(error) && error.code === '23505') return { ok: false, code: 'conflict' };
    throw error;
  }
}
