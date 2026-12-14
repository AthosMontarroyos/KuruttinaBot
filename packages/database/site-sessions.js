/** Sessões de login do site em `bot_private.site_sessions`, para o login sobreviver a reinícios.
 * A chave é o hash SHA-256 do token do cookie; o token em si nunca chega ao banco.
 * Só o site usa (role `kuruttina_site`); o bot não tem grant na tabela.
 * @typedef {{id: string, name: string, iconUrl: string|null, bannerUrl: string|null, members: number|null}} SiteSessionGuild
 * @typedef {{tokenHash: string, userId: string, userLabel: string, avatarUrl: string|null, guilds: SiteSessionGuild[], createdAt: Date, expiresAt: Date}} SiteSession */

import { withTransaction } from './transaction.js';

/** @param {Record<string, any>} row @returns {SiteSession} */
function toSession(row) {
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    userLabel: row.user_label,
    avatarUrl: row.avatar_url,
    guilds: Array.isArray(row.guilds) ? row.guilds : [],
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/** Apaga as vencidas e devolve as válidas, das mais novas para as mais antigas, até `limit`.
 * @param {import('pg').PoolClient} client @param {number} limit @returns {Promise<SiteSession[]>} */
export async function loadActive(client, limit) {
  return withTransaction(client, async (tx) => {
    await tx.query('DELETE FROM bot_private.site_sessions WHERE expires_at <= now()');
    const result = await tx.query(
      `SELECT token_hash, user_id, user_label, avatar_url, guilds, created_at, expires_at
         FROM bot_private.site_sessions
        ORDER BY created_at DESC
        LIMIT $1`,
      [limit],
    );
    return result.rows.map(toSession);
  });
}

/** Cria ou atualiza a sessão (login ou renovação do prazo).
 * @param {import('pg').PoolClient} client @param {SiteSession} session */
export async function save(client, session) {
  await withTransaction(client, async (tx) => {
    await tx.query(
      `INSERT INTO bot_private.site_sessions (token_hash, user_id, user_label, avatar_url, guilds, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (token_hash) DO UPDATE
         SET user_id = EXCLUDED.user_id, user_label = EXCLUDED.user_label, avatar_url = EXCLUDED.avatar_url,
             guilds = EXCLUDED.guilds, expires_at = EXCLUDED.expires_at`,
      [session.tokenHash, session.userId, session.userLabel, session.avatarUrl, JSON.stringify(session.guilds), session.createdAt, session.expiresAt],
    );
  });
}

/** Apaga a sessão (logout, vencimento ou sessão mais antiga descartada pelo limite).
 * @param {import('pg').PoolClient} client @param {string} tokenHash */
export async function remove(client, tokenHash) {
  await withTransaction(client, async (tx) => {
    await tx.query('DELETE FROM bot_private.site_sessions WHERE token_hash = $1', [tokenHash]);
  });
}
