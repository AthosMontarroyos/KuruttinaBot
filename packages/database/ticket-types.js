/** Persistência dos tipos de ticket, isolados em `bot_private.ticket_types`.
 * O site administra (criar, editar, apagar, listar uso); o bot só lê.
 * Cada operação abre sua própria transação e nunca concatena identificadores.
 * O conteúdo de `messages` é gravado como jsonb e revalidado por quem lê (ticket-config.js).
 * @typedef {{id: number, name: string, enabled: boolean, mode: 'channel'|'thread', parentId: string, staffRoleIds: string[], namePattern: string, maxOpenPerUser: number, messages: unknown, version: number, updatedAt: Date}} TicketTypeRecord */

import { withGuildTransaction } from './transaction.js';

/** Código de cota do trigger (migração 20261220120000_tickets.sql). */
const QUOTA_CODE = 'KT013';
/** Constraint UNIQUE (guild_id, name) de ticket_types. */
const NAME_UNIQUE_CONSTRAINT = 'ticket_types_guild_id_name_key';

/** @param {unknown} error @returns {error is {code: string, constraint?: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/** @param {Record<string, any>} row @returns {TicketTypeRecord} */
function toRecord(row) {
  return {
    id: Number(row.id),
    name: row.name,
    enabled: row.enabled,
    mode: row.mode,
    parentId: row.parent_id,
    staffRoleIds: row.staff_role_ids,
    namePattern: row.name_pattern,
    maxOpenPerUser: row.max_open_per_user,
    messages: row.messages,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

const COLUMNS = `id, name, enabled, mode, parent_id, staff_role_ids, name_pattern, max_open_per_user, messages, version, updated_at`;

/** @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<TicketTypeRecord[]>} */
export async function list(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT ${COLUMNS} FROM bot_private.ticket_types WHERE guild_id = $1 ORDER BY name, id`,
      [guildId],
    );
    return result.rows.map(toRecord);
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<TicketTypeRecord|null>} */
export async function get(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT ${COLUMNS} FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2`,
      [guildId, id],
    );
    const row = result.rows[0];
    return row ? toRecord(row) : null;
  });
}

/** Cria um tipo. A cota de 25 vem do trigger (KT013); o nome repetido, do UNIQUE (23505).
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, input: import('@kuruttina/message-templates/ticket-config').TicketTypeInput, actorId: string}} args
 * @returns {Promise<{ok: true, id: number, version: number}|{ok: false, code: 'quota'|'duplicate'}>} */
export async function create(client, { guildId, input, actorId }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const result = await tx.query(
        `INSERT INTO bot_private.ticket_types
           (guild_id, name, enabled, mode, parent_id, staff_role_ids, name_pattern, max_open_per_user, messages, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9::jsonb, $10, $10)
         RETURNING id, version`,
        [guildId, input.name, input.enabled, input.mode, input.parentId, input.staffRoleIds,
          input.namePattern, input.maxOpenPerUser, JSON.stringify(input.messages), actorId],
      );
      return { ok: true, id: Number(result.rows[0].id), version: result.rows[0].version };
    });
  } catch (error) {
    if (hasCode(error)) {
      if (error.code === QUOTA_CODE) return { ok: false, code: 'quota' };
      if (error.code === '23505') return { ok: false, code: 'duplicate' };
    }
    throw error;
  }
}

/** Substitui os dados do tipo, com concorrência otimista pela versão.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, id: number, expectedVersion: number, input: import('@kuruttina/message-templates/ticket-config').TicketTypeInput, actorId: string}} args
 * @returns {Promise<{ok: true, version: number}|{ok: false, code: 'conflict'|'duplicate'}>} */
export async function update(client, { guildId, id, expectedVersion, input, actorId }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const result = await tx.query(
        `UPDATE bot_private.ticket_types
            SET name = $4, enabled = $5, mode = $6, parent_id = $7, staff_role_ids = $8::text[],
                name_pattern = $9, max_open_per_user = $10, messages = $11::jsonb,
                updated_by = $3, version = version + 1
          WHERE guild_id = $1 AND id = $2 AND version = $12
          RETURNING version`,
        [guildId, id, actorId, input.name, input.enabled, input.mode, input.parentId, input.staffRoleIds,
          input.namePattern, input.maxOpenPerUser, JSON.stringify(input.messages), expectedVersion],
      );
      // Zero linhas: versão antiga ou tipo inexistente.
      if (result.rows.length === 0) return { ok: false, code: 'conflict' };
      return { ok: true, version: result.rows[0].version };
    });
  } catch (error) {
    if (hasCode(error) && error.code === '23505') {
      return { ok: false, code: 'duplicate' };
    }
    throw error;
  }
}

/** Apaga o tipo. Os tickets antigos ficam com `type_id` nulo e o nome guardado.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<boolean>} */
export async function remove(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query('DELETE FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2', [guildId, id]);
    return (result.rowCount ?? 0) > 0;
  });
}

/** Nomes ordenados e sem repetição dos botões e menus que abrem este tipo (função `open_ticket`).
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<string[]>} */
export async function usage(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT name FROM (
         SELECT buttons.name
           FROM bot_private.custom_button_functions AS functions
           JOIN bot_private.custom_buttons AS buttons ON buttons.id = functions.button_id AND buttons.guild_id = functions.guild_id
          WHERE functions.guild_id = $1 AND functions.type = 'open_ticket' AND functions.config->>'ticketTypeId' = $2
         UNION
         SELECT selects.name
           FROM bot_private.custom_select_option_functions AS functions
           JOIN bot_private.custom_select_options AS options ON options.id = functions.option_id AND options.guild_id = functions.guild_id
           JOIN bot_private.custom_selects AS selects ON selects.id = options.select_id AND selects.guild_id = options.guild_id
          WHERE functions.guild_id = $1 AND functions.type = 'open_ticket' AND functions.config->>'ticketTypeId' = $2
       ) AS usage ORDER BY name`,
      [guildId, String(id)],
    );
    return result.rows.map((row) => row.name);
  });
}
