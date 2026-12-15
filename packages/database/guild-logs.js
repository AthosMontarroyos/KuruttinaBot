/** Persistência da configuração dos logs do servidor, isolada em
 * `bot_private.guild_log_events`. Há um registro por evento de log (`event_key`) e por
 * servidor. O site administra (ligar e desligar, canal); o bot só lê.
 * O banco guarda só o formato da chave; a lista de eventos válidos vive no código do bot.
 * Cada operação abre sua própria transação e nunca concatena identificadores.
 * @typedef {{eventKey: string, enabled: boolean, channelId: string|null, version: number, updatedAt: Date}} GuildLogEventConfig */

import { withGuildTransaction, withTransaction } from './transaction.js';

/** @param {unknown} error @returns {error is {code: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/** @param {Record<string, any>} row @returns {GuildLogEventConfig} */
function toConfig(row) {
  return {
    eventKey: row.event_key,
    enabled: row.enabled,
    channelId: row.channel_id,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

/** Todas as configurações do servidor, por chave. O bot guarda esta lista em cache curto.
 * @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<GuildLogEventConfig[]>} */
export async function list(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      // A RLS já escopa por servidor; o filtro explícito segue o padrão do resto do projeto.
      `SELECT event_key, enabled, channel_id, version, updated_at
         FROM bot_private.guild_log_events
        WHERE guild_id = $1 ORDER BY event_key`,
      [guildId],
    );
    return result.rows.map(toConfig);
  });
}

/** Servidores com algum dos eventos ligado e com canal, numa consulta só para todos os servidores.
 * Passa por uma função SECURITY DEFINER: a RLS do bot só lê o próprio servidor, e a função devolve só o ID.
 * @param {import('pg').PoolClient} client @param {readonly string[]} eventKeys @returns {Promise<string[]>} */
export async function enabledGuilds(client, eventKeys) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query('SELECT guild_id FROM bot_private.guilds_with_log_events($1::text[]) AS guild_id', [[...eventKeys]]);
    return result.rows.map((row) => row.guild_id);
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {string} eventKey @returns {Promise<GuildLogEventConfig|null>} */
export async function get(client, guildId, eventKey) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT event_key, enabled, channel_id, version, updated_at
         FROM bot_private.guild_log_events
        WHERE guild_id = $1 AND event_key = $2`,
      [guildId, eventKey],
    );
    const row = result.rows[0];
    return row ? toConfig(row) : null;
  });
}

/** Cria (expectedVersion null) ou atualiza a configuração de um evento, com concorrência otimista pela versão.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, eventKey: string, expectedVersion: number|null, enabled: boolean, channelId: string|null, actorId: string}} input
 * @returns {Promise<{ok: true, version: number}|{ok: false, code: 'conflict'}>} */
export async function save(client, { guildId, eventKey, expectedVersion, enabled, channelId, actorId }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      if (expectedVersion === null) {
        const inserted = await tx.query(
          `INSERT INTO bot_private.guild_log_events (guild_id, event_key, enabled, channel_id, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $5) RETURNING version`,
          [guildId, eventKey, enabled, channelId, actorId],
        );
        return { ok: true, version: inserted.rows[0].version };
      }
      const result = await tx.query(
        `UPDATE bot_private.guild_log_events
            SET enabled = $3, channel_id = $4, updated_by = $5, version = version + 1
          WHERE guild_id = $1 AND event_key = $2 AND version = $6
          RETURNING version`,
        [guildId, eventKey, enabled, channelId, actorId, expectedVersion],
      );
      // Zero linhas: versão antiga ou evento inexistente.
      if (result.rows.length === 0) return { ok: false, code: 'conflict' };
      return { ok: true, version: result.rows[0].version };
    });
  } catch (error) {
    // Corrida na criação: outra gravação já criou o evento (chave primária duplicada).
    if (hasCode(error) && error.code === '23505') return { ok: false, code: 'conflict' };
    throw error;
  }
}
