/** Importação de um pacote de modelos (modelos, botões e menus) num servidor, tudo ou nada: Components, opções, funções,
 * modelos e o mapa de ações dos componentes entram na mesma transação, então cota estourada ou nome repetido não deixa nada
 * gravado. O planejamento (nomes finais, referências de modelo, custom_id novos) é feito antes, em
 * `@kuruttina/message-templates/portable`; aqui só se grava. `prepare` é injetada pelo chamador (liga as referências de
 * Component aos ids recém-criados e extrai o que a linha do modelo guarda), no mesmo padrão de `custom-actions.js`, para o
 * banco não depender do pacote de modelos.
 * @typedef {{type: string, config: Record<string, unknown>}} ImportedFunction
 * @typedef {{ref: string, name: string, functions: ImportedFunction[]}} ImportedButton
 * @typedef {{ref: string, name: string, keepSelection: boolean, options: Array<{key: string, label: string, functions: ImportedFunction[]}>}} ImportedSelect
 * @typedef {{name: string, content: unknown}} ImportedTemplate
 * @typedef {{content: unknown, buttonCount: number, menuCount: number, components: ReadonlyArray<{customId: string, kind: 'button'|'select_option', action: unknown}>}} PreparedTemplate */

import { insertButtonFunctions, insertSelectOptions } from './custom-actions-config.js';
import { insertTemplate } from './templates.js';
import { withGuildTransaction } from './transaction.js';

const QUOTA_CODES = new Set(['KT001', 'KT007', 'KT008']);
/** Constraint de unicidade → motivo devolvido ao chamador. */
const UNIQUE_REASONS = Object.freeze({
  message_templates_guild_id_name_key: 'duplicate',
  custom_buttons_guild_id_name_key: 'duplicate_component_name',
  custom_selects_guild_id_name_key: 'duplicate_component_name',
  message_components_guild_id_custom_id_key: 'duplicate_custom_id',
});

/** @param {unknown} error @returns {error is {code: string, constraint?: string}} */
function hasCode(error) {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
}

/**
 * @param {import('pg').PoolClient} client
 * @param {{guildId: string, actorId: string, buttons: readonly ImportedButton[], selects: readonly ImportedSelect[], templates: readonly ImportedTemplate[],
 *   prepare: (content: unknown, ids: ReadonlyMap<string, number>) => PreparedTemplate}} input
 * @returns {Promise<{ok: true, buttons: number, selects: number, templates: number}|{ok: false, code: 'quota'|'duplicate'|'duplicate_component_name'|'duplicate_custom_id'}>}
 */
export async function importBundle(client, { guildId, actorId, buttons, selects, templates, prepare }) {
  try {
    return await withGuildTransaction(client, guildId, async (tx) => {
      /** @type {Map<string, number>} */
      const ids = new Map();
      for (const button of buttons) {
        const inserted = await tx.query(
          'INSERT INTO bot_private.custom_buttons (guild_id, name, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id',
          [guildId, button.name, actorId],
        );
        const id = Number(inserted.rows[0].id);
        ids.set(button.ref, id);
        await insertButtonFunctions(tx, guildId, id, button.functions);
      }
      for (const select of selects) {
        const inserted = await tx.query(
          'INSERT INTO bot_private.custom_selects (guild_id, name, keep_selection, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING id',
          [guildId, select.name, select.keepSelection, actorId],
        );
        const id = Number(inserted.rows[0].id);
        ids.set(select.ref, id);
        await insertSelectOptions(tx, guildId, id, select.options);
      }
      for (const template of templates) {
        const prepared = prepare(template.content, ids);
        await insertTemplate(tx, { guildId, name: template.name, actorId, folderId: null, ...prepared });
      }
      return { ok: true, buttons: buttons.length, selects: selects.length, templates: templates.length };
    });
  } catch (error) {
    if (hasCode(error)) {
      if (QUOTA_CODES.has(error.code)) return { ok: false, code: 'quota' };
      if (error.code === '23505' && error.constraint !== undefined && Object.hasOwn(UNIQUE_REASONS, error.constraint)) {
        return { ok: false, code: /** @type {'duplicate'|'duplicate_component_name'|'duplicate_custom_id'} */ (UNIQUE_REASONS[/** @type {keyof typeof UNIQUE_REASONS} */ (error.constraint)]) };
      }
    }
    throw error;
  }
}
