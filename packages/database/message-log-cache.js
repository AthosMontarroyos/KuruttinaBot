/** Cópia das mensagens para o log de mensagem apagada, isolada em `bot_private.message_log_cache`.
 * Só o bot usa. O conteúdo chega aqui já cifrado (`payload`); este módulo nunca vê o texto.
 * Retenção: 28 dias (função de limpeza) e até `MAX_PER_CHANNEL` por canal (corte a cada gravação).
 * Cada operação abre sua própria transação, com `app.guild_id` para a RLS por servidor.
 * @typedef {{channelId: string, messageId: string, createdAt: Date, payload: Buffer}} CachedMessageRow */

import { withGuildTransaction, withTransaction } from './transaction.js';

/** Mensagens guardadas por canal; as mais antigas saem primeiro. */
export const MAX_PER_CHANNEL = 2000;
/** Maior lote aceito numa gravação (o bot grava em lotes pequenos). */
const MAX_BATCH = 500;

/** @param {Record<string, any>} row @returns {CachedMessageRow} */
function toRow(row) {
  return { channelId: row.channel_id, messageId: row.message_id, createdAt: row.created_at, payload: row.payload };
}

/** Grava (ou regrava, numa edição) as mensagens de um servidor e corta cada canal tocado em `MAX_PER_CHANNEL`.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {readonly CachedMessageRow[]} rows @returns {Promise<void>} */
export async function save(client, guildId, rows) {
  if (rows.length === 0) return;
  if (rows.length > MAX_BATCH) throw new RangeError('Too many cached messages in one batch');
  await withGuildTransaction(client, guildId, async (tx) => {
    await tx.query(
      `INSERT INTO bot_private.message_log_cache (guild_id, channel_id, message_id, created_at, payload)
       SELECT $1, item.channel_id, item.message_id, item.created_at, item.payload
         FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::bytea[]) AS item(channel_id, message_id, created_at, payload)
       ON CONFLICT (guild_id, message_id) DO UPDATE SET payload = EXCLUDED.payload`,
      [guildId, rows.map((row) => row.channelId), rows.map((row) => row.messageId), rows.map((row) => row.createdAt), rows.map((row) => row.payload)],
    );
    const channels = [...new Set(rows.map((row) => row.channelId))];
    await tx.query(
      `DELETE FROM bot_private.message_log_cache AS cached
        USING (
          SELECT ranked.message_id FROM (
            SELECT message_id, row_number() OVER (PARTITION BY channel_id ORDER BY created_at DESC, message_id DESC) AS position
              FROM bot_private.message_log_cache
             WHERE guild_id = $1 AND channel_id = ANY ($2::text[])
          ) AS ranked
          WHERE ranked.position > $3
        ) AS extra
        WHERE cached.guild_id = $1 AND cached.message_id = extra.message_id`,
      [guildId, channels, MAX_PER_CHANNEL],
    );
  });
}

/** Lê e apaga numa operação (o log da exclusão leva a cópia). `null` quando não há.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} messageId @returns {Promise<CachedMessageRow|null>} */
export async function take(client, guildId, messageId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `DELETE FROM bot_private.message_log_cache
        WHERE guild_id = $1 AND message_id = $2
        RETURNING channel_id, message_id, created_at, payload`,
      [guildId, messageId],
    );
    const row = result.rows[0];
    return row ? toRow(row) : null;
  });
}

/** Lê sem apagar (o "antes" de uma edição). `null` quando não há.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} messageId @returns {Promise<CachedMessageRow|null>} */
export async function get(client, guildId, messageId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT channel_id, message_id, created_at, payload
         FROM bot_private.message_log_cache
        WHERE guild_id = $1 AND message_id = $2`,
      [guildId, messageId],
    );
    const row = result.rows[0];
    return row ? toRow(row) : null;
  });
}

/** Apaga mensagens do servidor por ID, por canal ou todas. Devolve quantas saíram.
 * @param {import('pg').PoolClient} client @param {string} guildId
 * @param {{messageIds: readonly string[]}|{channelId: string}|{all: true}} target @returns {Promise<number>} */
export async function remove(client, guildId, target) {
  return withGuildTransaction(client, guildId, async (tx) => {
    if ('messageIds' in target) {
      if (target.messageIds.length === 0) return 0;
      const result = await tx.query('DELETE FROM bot_private.message_log_cache WHERE guild_id = $1 AND message_id = ANY ($2::text[])', [guildId, [...target.messageIds]]);
      return result.rowCount ?? 0;
    }
    if ('channelId' in target) {
      const result = await tx.query('DELETE FROM bot_private.message_log_cache WHERE guild_id = $1 AND channel_id = $2', [guildId, target.channelId]);
      return result.rowCount ?? 0;
    }
    const result = await tx.query('DELETE FROM bot_private.message_log_cache WHERE guild_id = $1', [guildId]);
    return result.rowCount ?? 0;
  });
}

/** Limpeza de todos os servidores: o que passou de 28 dias e, com a lista, o que é de servidor fora dela.
 * Passa por uma função SECURITY DEFINER, porque a RLS do bot só alcança um servidor por vez.
 * @param {import('pg').PoolClient} client @param {readonly string[]|null} keepGuildIds @returns {Promise<number>} */
export async function prune(client, keepGuildIds) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query('SELECT bot_private.prune_message_log_cache($1::text[]) AS removed', [keepGuildIds === null ? null : [...keepGuildIds]]);
    return Number(result.rows[0]?.removed ?? 0);
  });
}
