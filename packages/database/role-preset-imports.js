/** Fila de importação de cargos pré-prontos, isolada em `bot_private.role_preset_imports` e
 * `bot_private.role_preset_import_items`. O site pede e acompanha o próprio servidor; o bot lê a fila inteira
 * (sem `app.guild_id`), cria os cargos no Discord, anota o andamento e fecha o pedido com
 * `finish_role_preset_import`, a única forma de o bot criar categoria e grupos. Cada operação abre e fecha
 * sua própria transação, e o bot nunca chama o Discord dentro dela.
 * @typedef {{key: string, familyKey: string, familyName: string, name: string, color: number}} ImportItemInput
 * @typedef {{key: string, familyKey: string, familyName: string, name: string, color: number, status: 'pending'|'created'|'failed', roleId: string|null, grouped: boolean, error: string|null}} ImportItem
 * @typedef {{id: number, guildId: string, categoryKey: string, categoryName: string, status: 'pending'|'processing'|'done'|'partial'|'failed', error: string|null, createdAt: Date, finishedAt: Date|null, items: ImportItem[]}} RoleImport
 * @typedef {{id: number, guildId: string, categoryName: string, items: ImportItem[]}} ClaimedImport */

import { withGuildTransaction, withTransaction } from './transaction.js';

/** Um pedido sem resposta do bot por tanto tempo volta para a fila (o bot caiu no meio). */
const STALE_PROCESSING_MINUTES = 5;
/** Vezes que um pedido pode ser reivindicado; depois disso fecha com `retry_exhausted` em vez de voltar à fila. */
const MAX_ATTEMPTS = 3;
const RETRY_EXHAUSTED = 'retry_exhausted';
const MAX_ITEMS = 100;

/** @param {unknown} error @returns {error is {code: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/** @param {Record<string, any>} row @returns {ImportItem} */
function toItem(row) {
  return {
    key: row.role_key, familyKey: row.family_key, familyName: row.family_name, name: row.name, color: row.color,
    status: row.status, roleId: row.discord_role_id, grouped: row.grouped, error: row.error,
  };
}

/** @param {Record<string, any>} row @param {ImportItem[]} items @returns {RoleImport} */
function toImport(row, items) {
  return {
    id: Number(row.id), guildId: row.guild_id, categoryKey: row.category_key, categoryName: row.category_name,
    status: row.status, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at, items,
  };
}

/** Pede a criação de cargos. A ordem de `items` é a ordem dos cargos dentro de cada grupo.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, categoryKey: string, categoryName: string, requestedBy: string, items: readonly ImportItemInput[]}} input
 * @returns {Promise<{ok: true, id: number}|{ok: false, code: 'empty'|'too_many'|'quota'}>} */
export async function create(client, { guildId, categoryKey, categoryName, requestedBy, items }) {
  if (items.length === 0) return { ok: false, code: 'empty' };
  if (items.length > MAX_ITEMS) return { ok: false, code: 'too_many' };
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO bot_private.role_preset_imports (guild_id, category_key, category_name, requested_by)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [guildId, categoryKey, categoryName, requestedBy],
      );
      const id = Number(inserted.rows[0].id);
      for (const [position, item] of items.entries()) {
        await tx.query(
          `INSERT INTO bot_private.role_preset_import_items (import_id, guild_id, position, role_key, family_key, family_name, name, color)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, guildId, position, item.key, item.familyKey, item.familyName, item.name, item.color],
        );
      }
      return { ok: true, id };
    });
  } catch (error) {
    if (hasCode(error) && error.code === 'KT011') return { ok: false, code: 'quota' };
    throw error;
  }
}

/** @param {import('pg').PoolClient} client @param {string} guildId @param {number} id @returns {Promise<RoleImport|null>} */
export async function get(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const found = await tx.query('SELECT * FROM bot_private.role_preset_imports WHERE guild_id = $1 AND id = $2', [guildId, id]);
    if (found.rows.length === 0) return null;
    const items = await tx.query(
      'SELECT * FROM bot_private.role_preset_import_items WHERE guild_id = $1 AND import_id = $2 ORDER BY position',
      [guildId, id],
    );
    return toImport(found.rows[0], items.rows.map(toItem));
  });
}

/** Pedidos mais recentes do servidor, com os itens. @param {import('pg').PoolClient} client @param {string} guildId @param {number} [limit] */
export async function listRecent(client, guildId, limit = 10) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const imports = await tx.query(
      'SELECT * FROM bot_private.role_preset_imports WHERE guild_id = $1 ORDER BY id DESC LIMIT $2',
      [guildId, Math.min(Math.max(limit, 1), 50)],
    );
    if (imports.rows.length === 0) return [];
    const items = await tx.query(
      'SELECT * FROM bot_private.role_preset_import_items WHERE guild_id = $1 AND import_id = ANY($2::bigint[]) ORDER BY import_id, position',
      [guildId, imports.rows.map((row) => row.id)],
    );
    const byImport = new Map();
    for (const row of items.rows) {
      const key = Number(row.import_id);
      byImport.set(key, [...(byImport.get(key) ?? []), toItem(row)]);
    }
    return imports.rows.map((row) => toImport(row, byImport.get(Number(row.id)) ?? []));
  });
}

/** Fecha um pedido em processamento com um código de erro. Os itens sem resposta falham com esse código; se algum
 * cargo já foi criado, `finish_role_preset_import` ainda o põe no grupo (o pedido fica `partial`), para nenhum
 * cargo criado ficar solto. Se fechar com grupos falhar, fecha sem eles, para o pedido não voltar à fila.
 * @param {import('pg').PoolClient} tx Dentro de uma transação. @param {number} importId @param {string} errorCode
 * @returns {Promise<boolean>} `false` se o pedido não estava em processamento. */
async function closeWithError(tx, importId, errorCode) {
  const open = await tx.query(
    "SELECT 1 FROM bot_private.role_preset_imports WHERE id = $1 AND status = 'processing' FOR UPDATE",
    [importId],
  );
  if (open.rows.length === 0) return false;
  await tx.query(
    "UPDATE bot_private.role_preset_import_items SET status = 'failed', error = $2 WHERE import_id = $1 AND status = 'pending'",
    [importId, errorCode],
  );
  const created = await tx.query(
    "SELECT 1 FROM bot_private.role_preset_import_items WHERE import_id = $1 AND status = 'created' LIMIT 1",
    [importId],
  );
  if (created.rows.length > 0) {
    await tx.query('SAVEPOINT close_role_preset_import');
    try {
      await tx.query('SELECT bot_private.finish_role_preset_import($1)', [importId]);
      await tx.query('RELEASE SAVEPOINT close_role_preset_import');
      await tx.query('UPDATE bot_private.role_preset_imports SET error = $2 WHERE id = $1', [importId, errorCode]);
      return true;
    } catch {
      await tx.query('ROLLBACK TO SAVEPOINT close_role_preset_import');
    }
  }
  await tx.query(
    `UPDATE bot_private.role_preset_imports
        SET status = CASE WHEN $3::boolean THEN 'partial' ELSE 'failed' END, error = $2, finished_at = now()
      WHERE id = $1`,
    [importId, errorCode, created.rows.length > 0],
  );
  return true;
}

/** Reivindica os próximos pedidos (de todos os servidores): pendentes, ou em processamento há mais de
 * {@link STALE_PROCESSING_MINUTES} minutos. Devolve só os itens ainda sem resposta. Cada reivindicação conta uma
 * tentativa; um pedido parado que já usou {@link MAX_ATTEMPTS} tentativas fecha com `retry_exhausted`.
 * @param {import('pg').PoolClient} client @param {number} [limit] @returns {Promise<ClaimedImport[]>} */
export async function claimPending(client, limit = 3) {
  return withTransaction(client, async (tx) => {
    const exhausted = await tx.query(
      `SELECT id FROM bot_private.role_preset_imports
        WHERE status = 'processing' AND started_at < now() - make_interval(mins => $1) AND attempts >= $2
        ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED`,
      [STALE_PROCESSING_MINUTES, MAX_ATTEMPTS],
    );
    for (const row of exhausted.rows) await closeWithError(tx, Number(row.id), RETRY_EXHAUSTED);

    const claimed = await tx.query(
      `UPDATE bot_private.role_preset_imports SET status = 'processing', started_at = now(), attempts = attempts + 1
        WHERE id IN (
          SELECT id FROM bot_private.role_preset_imports
            WHERE status = 'pending'
               OR (status = 'processing' AND started_at < now() - make_interval(mins => $2) AND attempts < $3)
            ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id, guild_id, category_name`,
      [limit, STALE_PROCESSING_MINUTES, MAX_ATTEMPTS],
    );
    if (claimed.rows.length === 0) return [];
    const items = await tx.query(
      `SELECT * FROM bot_private.role_preset_import_items
        WHERE import_id = ANY($1::bigint[]) AND status = 'pending' ORDER BY import_id, position`,
      [claimed.rows.map((row) => row.id)],
    );
    const byImport = new Map();
    for (const row of items.rows) {
      const key = Number(row.import_id);
      byImport.set(key, [...(byImport.get(key) ?? []), toItem(row)]);
    }
    return claimed.rows.map((row) => ({
      id: Number(row.id), guildId: row.guild_id, categoryName: row.category_name, items: byImport.get(Number(row.id)) ?? [],
    }));
  });
}

/** Anota que o cargo foi criado no Discord. @param {import('pg').PoolClient} client @param {number} importId @param {string} key @param {string} roleId @returns {Promise<boolean>} */
export async function markItemCreated(client, importId, key, roleId) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.role_preset_import_items SET status = 'created', discord_role_id = $3, error = NULL
        WHERE import_id = $1 AND role_key = $2 AND status = 'pending'`,
      [importId, key, roleId],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** @param {import('pg').PoolClient} client @param {number} importId @param {string} key @param {string} errorCode Código estável, nunca a mensagem crua do Discord. @returns {Promise<boolean>} */
export async function markItemFailed(client, importId, key, errorCode) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      "UPDATE bot_private.role_preset_import_items SET status = 'failed', error = $3 WHERE import_id = $1 AND role_key = $2 AND status = 'pending'",
      [importId, key, errorCode],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** Fecha o pedido: cria a categoria e os grupos (`finish_role_preset_import`). Só vale para um pedido em
 * processamento; se não for, devolve `not_processing`.
 * @param {import('pg').PoolClient} client @param {number} importId
 * @returns {Promise<{ok: true, summary: {status: 'done'|'partial'|'failed', created: number, failed: number, grouped: number, groupsCreated: number, groupsUpdated: number}}|{ok: false, code: 'not_processing'}>} */
export async function finish(client, importId) {
  try {
    return await withTransaction(client, async (tx) => {
      const result = await tx.query('SELECT bot_private.finish_role_preset_import($1) AS summary', [importId]);
      return { ok: true, summary: result.rows[0].summary };
    });
  } catch (error) {
    if (hasCode(error) && error.code === 'KT012') return { ok: false, code: 'not_processing' };
    throw error;
  }
}

/** O resto do pedido não pode seguir (sem permissão, bot fora do servidor): os itens sem resposta falham com o
 * código. Sem cargo criado, o pedido fecha como falho; com cargos já criados numa tentativa anterior, eles ainda
 * entram nos grupos e o pedido fica `partial`.
 * @param {import('pg').PoolClient} client @param {number} importId @param {string} errorCode @returns {Promise<boolean>} */
export async function markFailed(client, importId, errorCode) {
  return withTransaction(client, (tx) => closeWithError(tx, importId, errorCode));
}
