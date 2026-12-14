/** Persistência do sistema de tickets (docs/decisions/tickets.md), isolada em `bot_private.ticket_types`,
 * `bot_private.tickets` e `bot_private.ticket_counters`.
 * Os tipos são administrados pelo site (o bot só lê). Os tickets são gravados pelo bot, que muda o estado por
 * UPDATE condicional (compare-and-set): dois cliques no mesmo botão nunca aplicam a mesma transição duas vezes.
 * Abrir um ticket tem duas etapas porque a criação do canal no Discord fica fora da transação:
 * `reserveTicket` guarda a vaga (estado `opening`) e `attachChannel` a confirma; `abandonReservation` a desfaz.
 * Cada operação abre sua própria transação e nunca concatena identificadores nem entrada no SQL.
 * @typedef {'channel'|'thread'} TicketMode
 * @typedef {'txt'|'html'} TranscriptFormat
 * @typedef {{
 *   id: number, name: string, mode: TicketMode, destinationId: string, namePattern: string,
 *   staffRoleIds: string[], pingRoleIds: string[], maxOpenPerUser: number,
 *   openTemplate: string|null, closedTemplate: string|null, deletingTemplate: string|null,
 *   transcriptEnabled: boolean, transcriptChannelId: string|null, transcriptFormat: TranscriptFormat,
 *   logChannelId: string|null, version: number, createdAt: Date, updatedAt: Date
 * }} TicketType
 * @typedef {{
 *   name: string, mode: TicketMode, destinationId: string, namePattern: string,
 *   staffRoleIds: readonly string[], pingRoleIds: readonly string[], maxOpenPerUser: number,
 *   openTemplate: string|null, closedTemplate: string|null, deletingTemplate: string|null,
 *   transcriptEnabled: boolean, transcriptChannelId: string|null, transcriptFormat: TranscriptFormat,
 *   logChannelId: string|null, actorId: string
 * }} TicketTypeFields
 * @typedef {'opening'|'open'|'closed'|'deleted'} TicketState
 * @typedef {{
 *   id: number, typeId: number, number: number, channelId: string|null, openerId: string, state: TicketState,
 *   closedBy: string|null, closedAt: Date|null, createdAt: Date, updatedAt: Date
 * }} Ticket */

import { withGuildTransaction } from './transaction.js';

/** Chave da configuração de `ticket_open` que guarda o id do tipo (ver `custom-functions.js`). */
const TICKET_TYPE_CONFIG_KEY = 'ticketType';
/** Quanto tempo uma reserva sem canal vale antes de ser tratada como abandonada (bot caiu entre reservar e criar o canal). */
const RESERVATION_TTL = '2 minutes';
const QUOTA_CODE = 'KT009';
const NAME_CONSTRAINT = 'ticket_types_guild_id_name_key';

/** @param {unknown} error @returns {error is {code: string, constraint?: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

const TYPE_COLUMNS = `id, name, mode, destination_id, name_pattern, staff_role_ids, ping_role_ids, max_open_per_user,
  open_template, closed_template, deleting_template, transcript_enabled, transcript_channel_id, transcript_format,
  log_channel_id, version, created_at, updated_at`;

/** @param {Record<string, any>} row @returns {TicketType} */
function toType(row) {
  return {
    id: Number(row.id),
    name: row.name,
    mode: row.mode,
    destinationId: row.destination_id,
    namePattern: row.name_pattern,
    staffRoleIds: row.staff_role_ids,
    pingRoleIds: row.ping_role_ids,
    maxOpenPerUser: row.max_open_per_user,
    openTemplate: row.open_template,
    closedTemplate: row.closed_template,
    deletingTemplate: row.deleting_template,
    transcriptEnabled: row.transcript_enabled,
    transcriptChannelId: row.transcript_channel_id,
    transcriptFormat: row.transcript_format,
    logChannelId: row.log_channel_id,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const TICKET_COLUMNS = 'id, type_id, number, channel_id, opener_id, state, closed_by, closed_at, created_at, updated_at';

/** @param {Record<string, any>} row @returns {Ticket} */
function toTicket(row) {
  return {
    id: Number(row.id),
    typeId: Number(row.type_id),
    number: row.number,
    channelId: row.channel_id,
    openerId: row.opener_id,
    state: row.state,
    closedBy: row.closed_by,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Valores dos campos do tipo, na ordem das colunas usadas por `createType` e `updateType`.
 * @param {TicketTypeFields} fields */
function typeValues(fields) {
  return [
    fields.name, fields.mode, fields.destinationId, fields.namePattern, fields.staffRoleIds, fields.pingRoleIds,
    fields.maxOpenPerUser, fields.openTemplate, fields.closedTemplate, fields.deletingTemplate,
    fields.transcriptEnabled, fields.transcriptChannelId, fields.transcriptFormat, fields.logChannelId,
  ];
}

// ---------- Tipos (o site administra; o bot lê) ----------

/** @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<TicketType[]>} */
export async function listTypes(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    // A RLS já escopa por servidor; o filtro explícito segue o padrão do resto do projeto.
    const result = await tx.query(`SELECT ${TYPE_COLUMNS} FROM bot_private.ticket_types WHERE guild_id = $1 ORDER BY name`, [guildId]);
    return result.rows.map(toType);
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<TicketType|null>} */
export async function getType(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(`SELECT ${TYPE_COLUMNS} FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2`, [guildId, id]);
    return result.rows[0] ? toType(result.rows[0]) : null;
  });
}

/** @param {import('pg').PoolClient} client
 * @param {{guildId: string} & TicketTypeFields} input
 * @returns {Promise<{ok: true, id: number, version: number}|{ok: false, code: 'quota'|'duplicate'}>} */
export async function createType(client, input) {
  try {
    return await withGuildTransaction(client, input.guildId, async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO bot_private.ticket_types
           (guild_id, name, mode, destination_id, name_pattern, staff_role_ids, ping_role_ids, max_open_per_user,
            open_template, closed_template, deleting_template, transcript_enabled, transcript_channel_id,
            transcript_format, log_channel_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text[], $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)
         RETURNING id, version`,
        [input.guildId, ...typeValues(input), input.actorId],
      );
      const row = inserted.rows[0];
      return { ok: true, id: Number(row.id), version: row.version };
    });
  } catch (error) {
    if (hasCode(error)) {
      if (error.code === QUOTA_CODE) return { ok: false, code: 'quota' };
      if (error.code === '23505' && error.constraint === NAME_CONSTRAINT) return { ok: false, code: 'duplicate' };
    }
    throw error;
  }
}

/** Atualiza o tipo com concorrência otimista pela versão.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, id: number, expectedVersion: number} & TicketTypeFields} input
 * @returns {Promise<{ok: true, version: number}|{ok: false, code: 'conflict'|'duplicate'}>} */
export async function updateType(client, input) {
  try {
    return await withGuildTransaction(client, input.guildId, async (tx) => {
      const result = await tx.query(
        `UPDATE bot_private.ticket_types
            SET name = $4, mode = $5, destination_id = $6, name_pattern = $7, staff_role_ids = $8::text[],
                ping_role_ids = $9::text[], max_open_per_user = $10, open_template = $11, closed_template = $12,
                deleting_template = $13, transcript_enabled = $14, transcript_channel_id = $15,
                transcript_format = $16, log_channel_id = $17, updated_by = $18, version = version + 1
          WHERE guild_id = $1 AND id = $2 AND version = $3
          RETURNING version`,
        [input.guildId, input.id, input.expectedVersion, ...typeValues(input), input.actorId],
      );
      // Zero linhas: versão antiga ou tipo inexistente.
      if (result.rows.length === 0) return { ok: false, code: 'conflict' };
      return { ok: true, version: result.rows[0].version };
    });
  } catch (error) {
    if (hasCode(error) && error.code === '23505' && error.constraint === NAME_CONSTRAINT) return { ok: false, code: 'duplicate' };
    throw error;
  }
}

/**
 * Apaga o tipo. Recusa se ainda há tickets em andamento (reservas recentes, abertos ou fechados). Na mesma transação,
 * apaga o histórico de tickets já apagados e as reservas abandonadas, e tira o tipo da configuração das funções
 * `ticket_open` dos botões e menus do servidor: elas ficam incompletas, como o painel avisa.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id
 * @returns {Promise<{removed: true, unlinked: number}|{removed: false, code: 'not_found'}|{removed: false, code: 'in_use', activeTickets: number}>} */
export async function removeType(client, guildId, id) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const found = await tx.query('SELECT 1 FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2 FOR UPDATE', [guildId, id]);
      if (found.rows.length === 0) return { removed: false, code: 'not_found' };
      const active = await tx.query(
        `SELECT count(*)::int AS total FROM bot_private.tickets
          WHERE guild_id = $1 AND type_id = $2 AND state <> 'deleted'
            AND NOT (state = 'opening' AND created_at < now() - interval '${RESERVATION_TTL}')`,
        [guildId, id],
      );
      if (active.rows[0].total > 0) return { removed: false, code: 'in_use', activeTickets: active.rows[0].total };
      await tx.query(
        `DELETE FROM bot_private.tickets
          WHERE guild_id = $1 AND type_id = $2
            AND (state = 'deleted' OR (state = 'opening' AND created_at < now() - interval '${RESERVATION_TTL}'))`,
        [guildId, id],
      );
      const unlinkedButtons = await tx.query(
        `UPDATE bot_private.custom_button_functions SET config = config - $3::text
          WHERE guild_id = $1 AND type = 'ticket_open' AND config ->> $3::text = $2::text`,
        [guildId, String(id), TICKET_TYPE_CONFIG_KEY],
      );
      const unlinkedOptions = await tx.query(
        `UPDATE bot_private.custom_select_option_functions SET config = config - $3::text
          WHERE guild_id = $1 AND type = 'ticket_open' AND config ->> $3::text = $2::text`,
        [guildId, String(id), TICKET_TYPE_CONFIG_KEY],
      );
      await tx.query('DELETE FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2', [guildId, id]);
      return { removed: true, unlinked: (unlinkedButtons.rowCount ?? 0) + (unlinkedOptions.rowCount ?? 0) };
    });
  } catch (error) {
    // Um ticket reservado entre a conferência e o DELETE: a FK recusa, o tipo continua em uso.
    if (hasCode(error) && error.code === '23503') return { removed: false, code: 'in_use', activeTickets: 1 };
    throw error;
  }
}

// ---------- Tickets (o bot grava) ----------

/**
 * Reserva a vaga de um ticket: confere o limite por pessoa e por tipo, toma o próximo número do servidor e grava a
 * linha em `opening`. Duas chamadas simultâneas da mesma pessoa se serializam por advisory lock, então o limite vale.
 * Reservas abandonadas há mais de 2 minutos da própria pessoa são descartadas antes da contagem.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, typeId: number, openerId: string}} input
 * @returns {Promise<{ok: true, id: number, number: number}|{ok: false, code: 'type_missing'}|{ok: false, code: 'limit', limit: number, channelId: string|null}>} */
export async function reserveTicket(client, { guildId, typeId, openerId }) {
  try {
    return await reserve(client, guildId, typeId, openerId);
  } catch (error) {
    // O tipo foi apagado entre a leitura e a inserção: a chave estrangeira recusa e a vaga não existe.
    if (hasCode(error) && error.code === '23503') return { ok: false, code: 'type_missing' };
    throw error;
  }
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} typeId @param {string} openerId
 * @returns {Promise<{ok: true, id: number, number: number}|{ok: false, code: 'type_missing'}|{ok: false, code: 'limit', limit: number, channelId: string|null}>} */
async function reserve(client, guildId, typeId, openerId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${guildId}:ticket_open:${openerId}`]);
    const type = await tx.query('SELECT max_open_per_user FROM bot_private.ticket_types WHERE guild_id = $1 AND id = $2', [guildId, typeId]);
    if (type.rows.length === 0) return { ok: false, code: 'type_missing' };
    const limit = type.rows[0].max_open_per_user;
    await tx.query(
      `DELETE FROM bot_private.tickets
        WHERE guild_id = $1 AND opener_id = $2 AND state = 'opening' AND created_at < now() - interval '${RESERVATION_TTL}'`,
      [guildId, openerId],
    );
    const active = await tx.query(
      `SELECT channel_id FROM bot_private.tickets
        WHERE guild_id = $1 AND opener_id = $2 AND type_id = $3 AND state IN ('opening', 'open')
        ORDER BY number`,
      [guildId, openerId, typeId],
    );
    if (active.rows.length >= limit) {
      const existing = active.rows.find((row) => row.channel_id !== null);
      return { ok: false, code: 'limit', limit, channelId: existing ? existing.channel_id : null };
    }
    const counter = await tx.query(
      `INSERT INTO bot_private.ticket_counters (guild_id, last_number) VALUES ($1, 1)
       ON CONFLICT (guild_id) DO UPDATE SET last_number = bot_private.ticket_counters.last_number + 1
       RETURNING last_number`,
      [guildId],
    );
    const number = counter.rows[0].last_number;
    const inserted = await tx.query(
      `INSERT INTO bot_private.tickets (guild_id, type_id, number, opener_id, state)
       VALUES ($1, $2, $3, $4, 'opening') RETURNING id`,
      [guildId, typeId, number, openerId],
    );
    return { ok: true, id: Number(inserted.rows[0].id), number };
  });
}

/** Confirma a reserva depois de o canal existir. @param {import('pg').PoolClient} client
 * @param {{guildId: string, id: number, channelId: string}} input
 * @returns {Promise<{ok: true}|{ok: false, code: 'not_found'}>} */
export async function attachChannel(client, { guildId, id, channelId }) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET channel_id = $3, state = 'open'
        WHERE guild_id = $1 AND id = $2 AND state = 'opening'`,
      [guildId, id, channelId],
    );
    return (result.rowCount ?? 0) === 0 ? { ok: false, code: 'not_found' } : { ok: true };
  });
}

/** Desfaz a reserva quando o canal não pôde ser criado. @param {import('pg').PoolClient} client @param {string} guildId @param {number} id
 * @returns {Promise<boolean>} */
export async function abandonReservation(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query("DELETE FROM bot_private.tickets WHERE guild_id = $1 AND id = $2 AND state = 'opening'", [guildId, id]);
    return (result.rowCount ?? 0) > 0;
  });
}

/** Ticket de um canal ou tópico; as ações de fechar, reabrir e apagar acham o ticket por aqui.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} channelId @returns {Promise<Ticket|null>} */
export async function getTicketByChannel(client, guildId, channelId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(`SELECT ${TICKET_COLUMNS} FROM bot_private.tickets WHERE guild_id = $1 AND channel_id = $2`, [guildId, channelId]);
    return result.rows[0] ? toTicket(result.rows[0]) : null;
  });
}

/**
 * Transição de estado condicional: só aplica se o ticket está em um dos estados `from`. Sem linha atualizada, devolve
 * `not_found` (canal sem ticket) ou `wrong_state` (o ticket já mudou: botão de mensagem antiga, clique duplo).
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, channelId: string, from: readonly TicketState[], to: TicketState, closedBy?: string|null}} input
 * @returns {Promise<{ok: true, ticket: Ticket}|{ok: false, code: 'not_found'}|{ok: false, code: 'wrong_state', state: TicketState}>} */
async function transition(client, { guildId, channelId, from, to, closedBy = null }) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const closing = to === 'closed';
    const reopening = to === 'open';
    const result = await tx.query(
      `UPDATE bot_private.tickets
          SET state = $4,
              closed_by = CASE WHEN $5::boolean THEN $7::text WHEN $6::boolean THEN NULL ELSE closed_by END,
              closed_at = CASE WHEN $5::boolean THEN now() WHEN $6::boolean THEN NULL ELSE closed_at END
        WHERE guild_id = $1 AND channel_id = $2 AND state = ANY($3::text[])
        RETURNING ${TICKET_COLUMNS}`,
      [guildId, channelId, from, to, closing, reopening, closedBy],
    );
    if (result.rows[0]) return { ok: true, ticket: toTicket(result.rows[0]) };
    const current = await tx.query('SELECT state FROM bot_private.tickets WHERE guild_id = $1 AND channel_id = $2', [guildId, channelId]);
    if (current.rows.length === 0) return { ok: false, code: 'not_found' };
    return { ok: false, code: 'wrong_state', state: current.rows[0].state };
  });
}

/** open → closed. @param {import('pg').PoolClient} client @param {{guildId: string, channelId: string, closedBy: string}} input */
export async function closeTicket(client, { guildId, channelId, closedBy }) {
  return transition(client, { guildId, channelId, from: ['open'], to: 'closed', closedBy });
}

/** closed → open. @param {import('pg').PoolClient} client @param {{guildId: string, channelId: string}} input */
export async function reopenTicket(client, { guildId, channelId }) {
  return transition(client, { guildId, channelId, from: ['closed'], to: 'open' });
}

/** open ou closed → deleted. O registro fica como histórico até o tipo ser removido.
 * @param {import('pg').PoolClient} client @param {{guildId: string, channelId: string}} input */
export async function markTicketDeleted(client, { guildId, channelId }) {
  return transition(client, { guildId, channelId, from: ['open', 'closed'], to: 'deleted' });
}
