/** Fila de entrega de mensagens (etapa 1D), isolada em `bot_private.message_deliveries`.
 * O site só insere e lê o próprio servidor; o bot lê a fila inteira (sem
 * `app.guild_id`, pela policy `message_deliveries_bot_poll`) e atualiza o
 * status. Cada operação abre e fecha sua própria transação.
 * @typedef {{id: number, guildId: string, channelId: string, templateName: string|null, content: unknown|null, requestedBy: string, tracked: boolean, webhook: {name: string, avatarUrl: string|null}|null}} PendingDelivery */

import { withGuildTransaction, withTransaction } from './transaction.js';

/** Pede o envio a um canal: um template salvo (`templateName`) ou um conteúdo avulso (`content`), nunca os dois.
 * `webhook` (opcional, já validado por `validateWebhookIdentity`) pede o envio por webhook com esse nome e foto.
 * Respeita a cota de 20 pendências por servidor.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, channelId: string, templateName?: string, content?: unknown, requestedBy: string, webhook?: {name: string, avatarUrl?: string|null}}} input
 * @returns {Promise<{ok: true}|{ok: false, code: 'quota'}>} */
export async function create(client, { guildId, channelId, templateName, content, requestedBy, webhook }) {
  const hasTemplate = templateName != null;
  const hasContent = content != null;
  if (hasTemplate === hasContent) throw new Error('Entrega exige exatamente um entre templateName e content.');
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      // O conteúdo vai como texto JSON e é convertido para jsonb pelo próprio parâmetro.
      await tx.query(
        `INSERT INTO bot_private.message_deliveries (guild_id, channel_id, template_name, content, requested_by, webhook_name, webhook_avatar_url, tracked)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
        // Só o envio de template salvo (aba Enviar) entra na aba Enviadas; o teste avulso de Entrada e saída não.
        [guildId, channelId, templateName ?? null, hasContent ? JSON.stringify(content) : null, requestedBy, webhook?.name ?? null, webhook?.avatarUrl ?? null, hasTemplate],
      );
      return { ok: true };
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'KT002') return { ok: false, code: 'quota' };
    throw error;
  }
}

/** Tempo depois do qual um pedido reivindicado e não concluído é dado como de resultado desconhecido. */
const STALE_CLAIM = '5 minutes';

/** Reivindica os próximos pedidos pendentes, de todos os servidores (o poller
 * é um processo único e confiável; sem filtro por servidor). A reivindicação muda o status para `sending`
 * na mesma operação, então um pedido só é entregue uma vez, mesmo que o markSent falhe ou o bot reinicie.
 * Antes, um `sending` mais antigo que STALE_CLAIM vira falha `unknown_outcome`: pode ter saído, e por isso
 * não é reenviado.
 * @param {import('pg').PoolClient} client @param {number} [limit] @returns {Promise<PendingDelivery[]>} */
export async function claimPending(client, limit = 10) {
  return withTransaction(client, async (tx) => {
    await tx.query(
      `UPDATE bot_private.message_deliveries SET status = 'failed', delivered_at = now(), error = 'unknown_outcome'
         WHERE status = 'sending' AND claimed_at < now() - $1::interval`,
      [STALE_CLAIM],
    );
    const result = await tx.query(
      `UPDATE bot_private.message_deliveries SET status = 'sending', claimed_at = now()
         WHERE id IN (
           SELECT id FROM bot_private.message_deliveries WHERE status = 'pending' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
         )
         RETURNING id, guild_id, channel_id, template_name, content, requested_by, webhook_name, webhook_avatar_url, tracked`,
      [limit],
    );
    return result.rows.map((row) => ({
      // `id` é bigint (string no driver pg); convertido para o tipo declarado, mesmo sem bug ativo hoje
      // (só volta ao banco via query parametrizada), para não surpreender quem usar aritmética nele depois.
      id: Number(row.id), guildId: row.guild_id, channelId: row.channel_id, templateName: row.template_name,
      content: row.content, requestedBy: row.requested_by, tracked: row.tracked,
      webhook: row.webhook_name === null ? null : { name: row.webhook_name, avatarUrl: row.webhook_avatar_url },
    })).sort((a, b) => a.id - b.id);
  });
}

/** Marca o pedido como enviado. `result` (só nos pedidos `tracked`) guarda o que a aba Enviadas precisa para listar e
 * editar: o ID da mensagem, o do webhook que enviou (nunca o token) e o template como foi enviado.
 * @param {import('pg').PoolClient} client @param {number} id
 * @param {{messageId: string, webhookId: string|null, sentContent: unknown}} [result] @returns {Promise<boolean>} */
export async function markSent(client, id, result) {
  return withTransaction(client, async (tx) => {
    const updated = await tx.query(
      `UPDATE bot_private.message_deliveries
          SET status = 'sent', delivered_at = now(), message_id = $2, webhook_id = $3, sent_content = $4::jsonb
        WHERE id = $1 AND status = 'sending'`,
      [id, result?.messageId ?? null, result?.webhookId ?? null, result === undefined ? null : JSON.stringify(result.sentContent)],
    );
    return (updated.rowCount ?? 0) > 0;
  });
}

/** @param {import('pg').PoolClient} client @param {number} id @param {string} errorCode Código estável, nunca a mensagem crua do Discord.
 * @returns {Promise<boolean>} */
export async function markFailed(client, id, errorCode) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      "UPDATE bot_private.message_deliveries SET status = 'failed', delivered_at = now(), error = $2 WHERE id = $1 AND status = 'sending'",
      [id, errorCode],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** Linha da aba Enviadas.
 * @typedef {{id: number, channelId: string, templateName: string, requestedBy: string, status: 'pending'|'sending'|'sent'|'failed', error: string|null, messageId: string|null,
 *   webhook: {name: string, avatarUrl: string|null}|null, createdAt: Date, deliveredAt: Date|null, editedAt: Date|null}} SentMessage */

/** @param {Record<string, any>} row @returns {SentMessage} */
function toSentMessage(row) {
  return {
    id: Number(row.id), channelId: row.channel_id, templateName: row.template_name, requestedBy: row.requested_by,
    status: row.status, error: row.error, messageId: row.message_id,
    webhook: row.webhook_name === null ? null : { name: row.webhook_name, avatarUrl: row.webhook_avatar_url },
    createdAt: row.created_at, deliveredAt: row.delivered_at, editedAt: row.edited_at,
  };
}

const SENT_COLUMNS = `id, channel_id, template_name, requested_by, status, error, message_id, webhook_name, webhook_avatar_url,
  created_at, delivered_at, edited_at`;

/** Lista, do mais novo ao mais antigo, os envios de template salvo do servidor feitos depois do registro começar.
 * Paginação por cursor (`before` = menor id da página anterior). Devolve até `limit` itens e `nextBefore`.
 * @param {import('pg').PoolClient} client @param {string} guildId
 * @param {{limit?: number, before?: number, templateName?: string, channelId?: string, kind?: 'bot'|'webhook'}} [options]
 * @returns {Promise<{items: SentMessage[], nextBefore: number|null}>} */
export async function listTracked(client, guildId, { limit = 25, before, templateName, channelId, kind } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('limit deve ficar entre 1 e 50');
  return withGuildTransaction(client, guildId, async (tx) => {
    /** @type {unknown[]} */ const params = [guildId];
    const where = ['guild_id = $1', 'tracked'];
    if (before !== undefined) { params.push(before); where.push(`id < $${params.length}`); }
    if (templateName !== undefined) { params.push(templateName); where.push(`template_name = $${params.length}`); }
    if (channelId !== undefined) { params.push(channelId); where.push(`channel_id = $${params.length}`); }
    if (kind === 'webhook') where.push('webhook_name IS NOT NULL');
    if (kind === 'bot') where.push('webhook_name IS NULL');
    params.push(limit + 1);
    const result = await tx.query(
      `SELECT ${SENT_COLUMNS} FROM bot_private.message_deliveries WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    const rows = result.rows.slice(0, limit).map(toSentMessage);
    return { items: rows, nextBefore: result.rows.length > limit ? (rows.at(-1)?.id ?? null) : null };
  });
}

/** Um envio, com o template como foi enviado (o que o editor abre).
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id
 * @returns {Promise<(SentMessage & {sentContent: unknown})|null>} */
export async function getTracked(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT ${SENT_COLUMNS}, sent_content FROM bot_private.message_deliveries WHERE guild_id = $1 AND id = $2 AND tracked`,
      [guildId, id],
    );
    const row = result.rows[0];
    return row ? { ...toSentMessage(row), sentContent: row.sent_content } : null;
  });
}

// Sem `FOR SHARE`: o site só tem SELECT e INSERT em message_deliveries, e travar linha exige UPDATE. Não é preciso: `sent` é
// terminal, o site nunca apaga entregas e a FK composta de message_edits recusa o pedido se a entrega sumir.
/** Pede a edição de uma mensagem já enviada. O bot aplica no Discord; o site acompanha pelo `id` devolvido.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, deliveryId: number, content: unknown, requestedBy: string}} input
 * @returns {Promise<{ok: true, id: number}|{ok: false, code: 'not_found'|'not_editable'|'quota'}>} */
export async function requestEdit(client, { guildId, deliveryId, content, requestedBy }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const found = await tx.query(
        'SELECT status, message_id FROM bot_private.message_deliveries WHERE guild_id = $1 AND id = $2 AND tracked',
        [guildId, deliveryId],
      );
      const row = found.rows[0];
      if (!row) return { ok: false, code: 'not_found' };
      if (row.status !== 'sent' || row.message_id === null) return { ok: false, code: 'not_editable' };
      const inserted = await tx.query(
        `INSERT INTO bot_private.message_edits (guild_id, delivery_id, content, requested_by) VALUES ($1, $2, $3::jsonb, $4) RETURNING id`,
        [guildId, deliveryId, JSON.stringify(content), requestedBy],
      );
      return { ok: true, id: Number(inserted.rows[0].id) };
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'KT014') return { ok: false, code: 'quota' };
    throw error;
  }
}

/** Pede para apagar a mensagem no Discord (`delete`) ou para esquecê-la depois que o site viu que ela não existe mais
 * (`forget`; o bot confere de novo). As duas tiram a entrega da aba Enviadas quando concluídas. Se já há um pedido desses
 * em andamento para a entrega, devolve o dele.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, deliveryId: number, action: 'delete'|'forget', requestedBy: string}} input
 * @returns {Promise<{ok: true, id: number}|{ok: false, code: 'not_found'|'not_editable'|'quota'}>} */
export async function requestRemoval(client, { guildId, deliveryId, action, requestedBy }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      const found = await tx.query(
        'SELECT status, message_id FROM bot_private.message_deliveries WHERE guild_id = $1 AND id = $2 AND tracked',
        [guildId, deliveryId],
      );
      const row = found.rows[0];
      if (!row) return { ok: false, code: 'not_found' };
      if (row.status !== 'sent' || row.message_id === null) return { ok: false, code: 'not_editable' };
      // Já em andamento: devolve o pedido existente antes de inserir (o gatilho de cota roda antes do ON CONFLICT).
      const pending = await tx.query(
        `SELECT id FROM bot_private.message_edits WHERE guild_id = $1 AND delivery_id = $2 AND action <> 'edit' AND status IN ('pending', 'sending') LIMIT 1`,
        [guildId, deliveryId],
      );
      if (pending.rows[0]) return { ok: true, id: Number(pending.rows[0].id) };
      const inserted = await tx.query(
        `INSERT INTO bot_private.message_edits (guild_id, delivery_id, action, requested_by) VALUES ($1, $2, $3, $4)
           ON CONFLICT (delivery_id) WHERE action <> 'edit' AND status IN ('pending', 'sending') DO NOTHING RETURNING id`,
        [guildId, deliveryId, action, requestedBy],
      );
      return inserted.rows[0] ? { ok: true, id: Number(inserted.rows[0].id) } : { ok: false, code: 'not_found' };
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'KT014') return { ok: false, code: 'quota' };
    throw error;
  }
}

/** Andamento de uma edição pedida, para o site acompanhar.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {number} id
 * @returns {Promise<{status: 'pending'|'sending'|'applied'|'failed', error: string|null}|null>} */
export async function getEdit(client, guildId, id) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query('SELECT status, error FROM bot_private.message_edits WHERE guild_id = $1 AND id = $2', [guildId, id]);
    const row = result.rows[0];
    return row ? { status: row.status, error: row.error } : null;
  });
}

/** @typedef {{id: number, action: 'edit'|'delete'|'forget', deliveryId: number, guildId: string, channelId: string, messageId: string|null, webhookId: string|null, webhookName: string|null, content: unknown, requestedBy: string}} PendingEdit */

/** Reivindica as próximas edições pendentes (bot, de todos os servidores), como `claimPending`: a reivindicação muda
 * o status para `sending`, e um `sending` antigo vira falha `unknown_outcome` em vez de ser reaplicado.
 * @param {import('pg').PoolClient} client @param {number} [limit] @returns {Promise<PendingEdit[]>} */
export async function claimPendingEdits(client, limit = 10) {
  return withTransaction(client, async (tx) => {
    await tx.query(
      `UPDATE bot_private.message_edits SET status = 'failed', finished_at = now(), error = 'unknown_outcome'
         WHERE status = 'sending' AND claimed_at < now() - $1::interval`,
      [STALE_CLAIM],
    );
    const result = await tx.query(
      `WITH claimed AS (
         UPDATE bot_private.message_edits SET status = 'sending', claimed_at = now()
          WHERE id IN (SELECT id FROM bot_private.message_edits WHERE status = 'pending' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
          RETURNING id, action, delivery_id, guild_id, content, requested_by
       )
       SELECT claimed.id, claimed.action, claimed.delivery_id, claimed.guild_id, claimed.content, claimed.requested_by,
              delivery.channel_id, delivery.message_id, delivery.webhook_id, delivery.webhook_name
         FROM claimed JOIN bot_private.message_deliveries AS delivery ON delivery.id = claimed.delivery_id AND delivery.guild_id = claimed.guild_id`,
      [limit],
    );
    return result.rows.map((row) => ({
      id: Number(row.id), action: row.action, deliveryId: Number(row.delivery_id), guildId: row.guild_id, channelId: row.channel_id,
      messageId: row.message_id, webhookId: row.webhook_id, webhookName: row.webhook_name, content: row.content, requestedBy: row.requested_by,
    })).sort((a, b) => a.id - b.id);
  });
}

/** A edição foi aplicada no Discord: o conteúdo dela passa a ser o da mensagem enviada.
 * @param {import('pg').PoolClient} client @param {number} id @returns {Promise<boolean>} */
export async function markEditApplied(client, id) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.message_edits SET status = 'applied', finished_at = now()
        WHERE id = $1 AND status = 'sending' RETURNING delivery_id, action, content`,
      [id],
    );
    const row = result.rows[0];
    if (!row) return false;
    if (row.action === 'edit') {
      await tx.query(
        'UPDATE bot_private.message_deliveries SET sent_content = $2::jsonb, edited_at = now() WHERE id = $1',
        [row.delivery_id, JSON.stringify(row.content)],
      );
    } else {
      await tx.query(`UPDATE bot_private.message_deliveries SET ${UNTRACK} WHERE id = $1`, [row.delivery_id]);
    }
    return true;
  });
}

/** Tira o envio da aba Enviadas: sem `tracked`, sem IDs e sem o conteúdo guardado (a mensagem não existe mais). */
const UNTRACK = 'tracked = false, message_id = NULL, webhook_id = NULL, sent_content = NULL';

/** O Discord avisou que a mensagem foi apagada: tira o envio da aba Enviadas. Idempotente.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} messageId @returns {Promise<boolean>} */
export async function forgetMessage(client, guildId, messageId) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.message_deliveries SET ${UNTRACK} WHERE guild_id = $1 AND message_id = $2 AND tracked`,
      [guildId, messageId],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** O canal foi apagado: as mensagens dele saem da aba Enviadas.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} channelId @returns {Promise<number>} */
export async function forgetChannel(client, guildId, channelId) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      `UPDATE bot_private.message_deliveries SET ${UNTRACK} WHERE guild_id = $1 AND channel_id = $2 AND tracked AND message_id IS NOT NULL`,
      [guildId, channelId],
    );
    return result.rowCount ?? 0;
  });
}

/** @param {import('pg').PoolClient} client @param {number} id @param {string} errorCode Código estável, nunca a mensagem do Discord.
 * @returns {Promise<boolean>} */
export async function markEditFailed(client, id, errorCode) {
  return withTransaction(client, async (tx) => {
    const result = await tx.query(
      "UPDATE bot_private.message_edits SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1 AND status = 'sending'",
      [id, errorCode],
    );
    return (result.rowCount ?? 0) > 0;
  });
}
