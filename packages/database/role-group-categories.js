/** Persistência das categorias de grupos de cargos, isoladas em
 * `bot_private.role_group_categories`. Uma categoria é só uma pasta do painel: o site
 * administra (criar, renomear, reordenar, apagar) e o bot não lê esta tabela.
 * Cada operação abre e fecha sua própria transação, no mesmo padrão de `folders.js`.
 * @typedef {{id: number, name: string, position: number, createdAt: Date}} RoleGroupCategory */

import { withGuildTransaction } from './transaction.js';

/** @param {unknown} error @returns {error is {code: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/** @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<RoleGroupCategory[]>} */
export async function list(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      // A RLS já escopa por servidor; o filtro explícito segue o padrão do resto do projeto.
      'SELECT id, name, position, created_at FROM bot_private.role_group_categories WHERE guild_id = $1 ORDER BY position, id',
      [guildId],
    );
    return result.rows.map((row) => ({ id: Number(row.id), name: row.name, position: row.position, createdAt: row.created_at }));
  });
}

/** A categoria nova entra no fim da ordem (a posição é definida pelo trigger de cota).
 * @param {import('pg').PoolClient} client @param {{guildId: string, name: string}} input
 * @returns {Promise<{ok: true, id: number}|{ok: false, code: 'quota'|'duplicate'}>} */
export async function create(client, { guildId, name }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      // `position` é NOT NULL; o trigger BEFORE INSERT sobrescreve este valor com a posição real.
      const result = await tx.query(
        'INSERT INTO bot_private.role_group_categories (guild_id, name, position) VALUES ($1, $2, 0) RETURNING id',
        [guildId, name],
      );
      return { ok: true, id: Number(result.rows[0].id) };
    });
  } catch (error) {
    if (hasCode(error)) {
      if (error.code === 'KT009') return { ok: false, code: 'quota' };
      if (error.code === '23505') return { ok: false, code: 'duplicate' };
    }
    throw error;
  }
}

/** @param {import('pg').PoolClient} client @param {{guildId: string, id: number, name: string}} input
 * @returns {Promise<{ok: true}|{ok: false, code: 'not_found'|'duplicate'}>} */
export async function rename(client, { guildId, id, name }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const result = await tx.query(
        'UPDATE bot_private.role_group_categories SET name = $3 WHERE guild_id = $1 AND id = $2',
        [guildId, id, name],
      );
      return (result.rowCount ?? 0) > 0 ? { ok: true } : { ok: false, code: 'not_found' };
    });
  } catch (error) {
    if (hasCode(error) && error.code === '23505') return { ok: false, code: 'duplicate' };
    throw error;
  }
}

/** Define a ordem manual. `ids` precisa conter exatamente as categorias do servidor, sem repetição;
 * senão nada muda (outra aba pode ter criado ou apagado categorias).
 * @param {import('pg').PoolClient} client @param {{guildId: string, ids: readonly number[]}} input
 * @returns {Promise<{ok: true}|{ok: false, code: 'mismatch'}>} */
export async function reorder(client, { guildId, ids }) {
  return withGuildTransaction(client, guildId, async (tx) => {
    // FOR UPDATE serializa duas reordenações concorrentes do mesmo servidor.
    const current = await tx.query(
      'SELECT id FROM bot_private.role_group_categories WHERE guild_id = $1 ORDER BY id FOR UPDATE',
      [guildId],
    );
    const currentIds = current.rows.map((row) => Number(row.id));
    const requested = new Set(ids);
    if (requested.size !== ids.length || currentIds.length !== ids.length || currentIds.some((id) => !requested.has(id))) {
      return { ok: false, code: 'mismatch' };
    }
    await tx.query(
      // WITH ORDINALITY começa em 1; a posição guardada começa em 0.
      `UPDATE bot_private.role_group_categories AS category SET position = (ordered.ordinal - 1)::smallint
         FROM unnest($2::bigint[]) WITH ORDINALITY AS ordered(id, ordinal)
        WHERE category.guild_id = $1 AND category.id = ordered.id`,
      [guildId, ids.map(String)],
    );
    return { ok: true };
  });
}

/** Apaga a categoria: os grupos dela ficam sem categoria (ON DELETE SET NULL) e as posições restantes são recompactadas.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<boolean>} */
export async function remove(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      'DELETE FROM bot_private.role_group_categories WHERE guild_id = $1 AND id = $2',
      [guildId, id],
    );
    if ((result.rowCount ?? 0) === 0) return false;
    await tx.query(
      `UPDATE bot_private.role_group_categories AS category SET position = ordered.position
         FROM (SELECT id, (row_number() OVER (ORDER BY position, id) - 1)::smallint AS position
                 FROM bot_private.role_group_categories WHERE guild_id = $1) AS ordered
        WHERE category.id = ordered.id`,
      [guildId],
    );
    return true;
  });
}
