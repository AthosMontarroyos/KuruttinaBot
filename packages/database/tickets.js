/** Tickets, isolados em `bot_private.tickets` e na numeração `bot_private.ticket_counters`.
 * O bot abre, assume, fecha, reabre e apaga; o site só lê (aba Monitoramento).
 * Ciclo: `reserve` (status opening, sem canal) → `markOpen` (canal criado) → `close`/`reopen` → `remove`.
 * Cada operação abre sua própria transação e nunca concatena identificadores.
 * @typedef {'opening'|'open'|'closed'} TicketStatus
 * @typedef {{id: number, typeId: number|null, typeName: string, number: number, mode: 'channel'|'thread', channelId: string|null, channelName: string|null, openerId: string, claimedBy: string|null, status: TicketStatus, createdAt: Date, closedAt: Date|null, closedBy: string|null}} TicketRecord */

import { withGuildTransaction } from './transaction.js';

/** Limite de tickets abertos ou em abertura por servidor (guild_limit). */
const GUILD_TICKET_LIMIT = 200;
const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

/** @param {Record<string, any>} row @returns {TicketRecord} */
function toRecord(row) {
  return {
    id: Number(row.id),
    typeId: row.type_id === null ? null : Number(row.type_id),
    typeName: row.type_name,
    number: row.number,
    mode: row.mode,
    channelId: row.channel_id,
    channelName: row.channel_name,
    openerId: row.opener_id,
    claimedBy: row.claimed_by,
    status: row.status,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    closedBy: row.closed_by,
  };
}

const COLUMNS = `id, type_id, type_name, number, mode, channel_id, channel_name, opener_id, claimed_by, status, created_at, closed_at, closed_by`;

/** Reserva o número e cria o ticket em `opening`, antes do canal existir. Retorna `limit` se o autor já
 * tem `maxOpen` tickets abertos ou em abertura desse tipo (com os canais dos abertos), e `guild_limit` se o servidor
 * chegou a 200 tickets.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, typeId: number, typeName: string, mode: 'channel'|'thread', openerId: string, maxOpen: number}} input
 * @returns {Promise<{ok: true, ticket: TicketRecord}|{ok: false, code: 'limit', openChannelIds: string[]}|{ok: false, code: 'guild_limit'}>} */
export async function reserve(client, { guildId, typeId, typeName, mode, openerId, maxOpen }) {
  return withGuildTransaction(client, guildId, async (tx) => {
    // Serializa as aberturas do mesmo autor, para o limite por pessoa valer.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1 || \':tickets:\' || $2))', [guildId, openerId]);
    const active = await tx.query(
      `SELECT channel_id FROM bot_private.tickets
        WHERE guild_id = $1 AND opener_id = $2 AND type_id = $3 AND status IN ('opening', 'open')`,
      [guildId, openerId, typeId],
    );
    if (active.rows.length >= maxOpen) {
      const openChannelIds = active.rows.map((row) => row.channel_id).filter((id) => typeof id === 'string');
      return { ok: false, code: 'limit', openChannelIds };
    }
    const total = await tx.query('SELECT count(*)::int AS total FROM bot_private.tickets WHERE guild_id = $1', [guildId]);
    if (total.rows[0].total >= GUILD_TICKET_LIMIT) return { ok: false, code: 'guild_limit' };

    // Número por tipo: o UPSERT é atômico e a linha do contador fica travada até o fim da transação.
    const counter = await tx.query(
      `INSERT INTO bot_private.ticket_counters (guild_id, type_id, last_number) VALUES ($1, $2, 1)
       ON CONFLICT (guild_id, type_id) DO UPDATE SET last_number = bot_private.ticket_counters.last_number + 1
       RETURNING last_number`,
      [guildId, typeId],
    );
    const inserted = await tx.query(
      `INSERT INTO bot_private.tickets (guild_id, type_id, type_name, number, mode, opener_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'opening')
       RETURNING ${COLUMNS}`,
      [guildId, typeId, typeName, counter.rows[0].last_number, mode, openerId],
    );
    return { ok: true, ticket: toRecord(inserted.rows[0]) };
  });
}

/** Marca o ticket como aberto, com o canal criado. Só vale para `opening`.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @param {string} channelId @param {string} channelName @returns {Promise<TicketRecord|null>} */
export async function markOpen(client, guildId, id, channelId, channelName) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET status = 'open', channel_id = $3, channel_name = $4
        WHERE guild_id = $1 AND id = $2 AND status = 'opening'
        RETURNING ${COLUMNS}`,
      [guildId, id, channelId, channelName],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** Apaga um ticket que ainda está em `opening` (a criação do canal falhou).
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<void>} */
export async function discard(client, guildId, id) {
  await withGuildTransaction(client, guildId, async (tx) => {
    await tx.query("DELETE FROM bot_private.tickets WHERE guild_id = $1 AND id = $2 AND status = 'opening'", [guildId, id]);
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {string} channelId @returns {Promise<TicketRecord|null>} */
export async function findByChannel(client, guildId, channelId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT ${COLUMNS} FROM bot_private.tickets WHERE guild_id = $1 AND channel_id = $2`,
      [guildId, channelId],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<TicketRecord|null>} */
export async function get(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(`SELECT ${COLUMNS} FROM bot_private.tickets WHERE guild_id = $1 AND id = $2`, [guildId, id]);
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** Fecha um ticket aberto. Só vale para `open`.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @param {string} closedBy @returns {Promise<TicketRecord|null>} */
export async function close(client, guildId, id, closedBy) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET status = 'closed', closed_at = now(), closed_by = $3
        WHERE guild_id = $1 AND id = $2 AND status = 'open'
        RETURNING ${COLUMNS}`,
      [guildId, id, closedBy],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** Reabre um ticket fechado. Só vale para `closed`.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<TicketRecord|null>} */
export async function reopen(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET status = 'open', closed_at = NULL, closed_by = NULL
        WHERE guild_id = $1 AND id = $2 AND status = 'closed'
        RETURNING ${COLUMNS}`,
      [guildId, id],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** Assume o ticket. Só o primeiro vence: a segunda tentativa recebe quem já assumiu.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @param {string} userId
 * @returns {Promise<{ok: true, ticket: TicketRecord}|{ok: false, claimedBy: string|null}>} */
export async function claim(client, guildId, id, userId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET claimed_by = $3
        WHERE guild_id = $1 AND id = $2 AND claimed_by IS NULL AND status = 'open'
        RETURNING ${COLUMNS}`,
      [guildId, id, userId],
    );
    if (result.rows[0]) return { ok: true, ticket: toRecord(result.rows[0]) };
    const current = await tx.query('SELECT claimed_by FROM bot_private.tickets WHERE guild_id = $1 AND id = $2', [guildId, id]);
    return { ok: false, claimedBy: current.rows[0]?.claimed_by ?? null };
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @param {string} channelName @returns {Promise<TicketRecord|null>} */
export async function rename(client, guildId, id, channelName) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.tickets SET channel_name = $3 WHERE guild_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [guildId, id, channelName],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<boolean>} */
export async function remove(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query('DELETE FROM bot_private.tickets WHERE guild_id = $1 AND id = $2', [guildId, id]);
    return (result.rowCount ?? 0) > 0;
  });
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {string} channelId @returns {Promise<boolean>} */
export async function removeByChannel(client, guildId, channelId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query('DELETE FROM bot_private.tickets WHERE guild_id = $1 AND channel_id = $2', [guildId, channelId]);
    return (result.rowCount ?? 0) > 0;
  });
}

/** Lista para o monitoramento, do mais novo para o mais antigo, com paginação por cursor (created_at, id).
 * @param {import('pg').PoolClient} client
 * @param {string} guildId
 * @param {{status?: 'open'|'closed', typeId?: number, limit?: number, before?: {createdAt: string, id: number}}} [options]
 * @returns {Promise<{items: TicketRecord[], next: {createdAt: string, id: number}|null}>} */
export async function list(client, guildId, options = {}) {
  const requested = Number.isFinite(options.limit) ? Math.trunc(/** @type {number} */ (options.limit)) : DEFAULT_PAGE;
  const limit = Math.min(MAX_PAGE, Math.max(1, requested));
  /** @type {unknown[]} */
  const params = [guildId];
  const conditions = ['guild_id = $1'];
  if (options.status !== undefined) {
    params.push(options.status);
    conditions.push(`status = $${params.length}`);
  }
  if (options.typeId !== undefined) {
    params.push(options.typeId);
    conditions.push(`type_id = $${params.length}`);
  }
  if (options.before !== undefined) {
    params.push(options.before.createdAt, options.before.id);
    conditions.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length})`);
  }
  params.push(limit + 1);
  const result = await withGuildTransaction(client, guildId, (tx) => tx.query(
    // cursor_at: ISO com microssegundos, para o próximo cursor não pular nem repetir linhas.
    `SELECT ${COLUMNS}, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM bot_private.tickets
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC
      LIMIT $${params.length}`,
    params,
  ));
  const hasMore = result.rows.length > limit;
  const page = result.rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toRecord),
    next: hasMore && last ? { createdAt: last.cursor_at, id: Number(last.id) } : null,
  };
}

/** Contagem para o cabeçalho do monitoramento. Tickets em `opening` não entram.
 * @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<{open: number, closed: number, unclaimed: number}>} */
export async function counts(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status = 'closed')::int AS closed,
              count(*) FILTER (WHERE status = 'open' AND claimed_by IS NULL)::int AS unclaimed
         FROM bot_private.tickets WHERE guild_id = $1`,
      [guildId],
    );
    const row = result.rows[0];
    return { open: row.open, closed: row.closed, unclaimed: row.unclaimed };
  });
}
