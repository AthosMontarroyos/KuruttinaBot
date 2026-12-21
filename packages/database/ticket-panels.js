/** Painéis de ticket, isolados em `bot_private.ticket_panels`: mensagens normais de Mensagens marcadas para a aba Painel.
 * Só o site administra. Marcar não copia a mensagem: apagar o modelo tira a marca (ON DELETE CASCADE).
 * Cada operação abre sua própria transação e nunca concatena identificadores.
 * @typedef {{templateId: number, name: string, createdAt: Date}} TicketPanelRecord */

import { withGuildTransaction } from './transaction.js';

/** @param {import('pg').PoolClient} client @param {string} guildId @returns {Promise<TicketPanelRecord[]>} */
export async function list(client, guildId) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `SELECT panels.template_id, templates.name, panels.created_at
         FROM bot_private.ticket_panels AS panels
         JOIN bot_private.message_templates AS templates
           ON templates.id = panels.template_id AND templates.guild_id = panels.guild_id
        WHERE panels.guild_id = $1
        ORDER BY templates.name`,
      [guildId],
    );
    return result.rows.map((row) => ({
      templateId: Number(row.template_id),
      name: row.name,
      createdAt: row.created_at,
    }));
  });
}

/** Marca a mensagem como painel. Marcar de novo não dá erro.
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, templateName: string, actorId: string}} input
 * @returns {Promise<{ok: true}|{ok: false, code: 'not_found'}>} */
export async function add(client, { guildId, templateName, actorId }) {
  return withGuildTransaction(client, guildId, async (tx) => {
    await tx.query(
      `INSERT INTO bot_private.ticket_panels (guild_id, template_id, created_by)
       SELECT $1, id, $3 FROM bot_private.message_templates WHERE guild_id = $1 AND name = $2
       ON CONFLICT DO NOTHING`,
      [guildId, templateName, actorId],
    );
    // Zero linhas inseridas pode ser "já era painel" ou "mensagem não existe": a consulta separa os dois casos.
    const template = await tx.query(
      'SELECT 1 FROM bot_private.message_templates WHERE guild_id = $1 AND name = $2',
      [guildId, templateName],
    );
    return template.rows.length === 0 ? { ok: false, code: 'not_found' } : { ok: true };
  });
}

/** Desmarca o painel. Não apaga a mensagem.
 * @param {import('pg').PoolClient} client @param {string} guildId @param {string} templateName @returns {Promise<boolean>} */
export async function remove(client, guildId, templateName) {
  return withGuildTransaction(client, guildId, async (tx) => {
    const result = await tx.query(
      `DELETE FROM bot_private.ticket_panels
        WHERE guild_id = $1
          AND template_id = (SELECT id FROM bot_private.message_templates WHERE guild_id = $1 AND name = $2)`,
      [guildId, templateName],
    );
    return (result.rowCount ?? 0) > 0;
  });
}
