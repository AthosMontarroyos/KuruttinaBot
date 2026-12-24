import pg from 'pg';
import { databaseDiagnostic, DatabaseSettingsError } from './diagnostics.js';
import * as templates from './templates.js';
import * as deliveries from './deliveries.js';
import * as folders from './folders.js';
import * as roleGroupCategories from './role-group-categories.js';
import * as rolePresetImports from './role-preset-imports.js';
import * as roleGroups from './role-groups.js';
import * as memberEvents from './member-events.js';
import * as autoRoles from './auto-roles.js';
import * as guildLogs from './guild-logs.js';
import * as messageLogCache from './message-log-cache.js';
import * as customActions from './custom-actions.js';
import * as customActionsConfig from './custom-actions-config.js';
import * as templateImport from './template-import.js';
import * as siteSessions from './site-sessions.js';
import * as ticketTypes from './ticket-types.js';
import * as ticketPanels from './ticket-panels.js';
import * as tickets from './tickets.js';
export { readDatabaseConfig } from './config.js';
/** @typedef {'creator'|'dev'} StaffRole */
/** @typedef {{devGuildIds: readonly string[], environment: 'development'|'production'}} BotSettings */
const snowflake = /^[1-9]\d{16,19}$/u;
/** @param {unknown} value @returns {value is string} */
export function isDiscordId(value) {
  return typeof value === 'string' && snowflake.test(value) && BigInt(value) <= 18446744073709551615n;
}
/** Empty is valid. Duplicates and any non-snowflake are not.
 * @param {unknown} value @returns {readonly string[]|null} */
function readDevGuildIds(value) {
  if (!Array.isArray(value)) return null;
  /** @type {string[]} */
  const ids = [];
  for (const id of value) {
    if (!isDiscordId(id) || ids.includes(id)) return null;
    ids.push(id);
  }
  ids.sort();
  return ids;
}
/** @param {import('pg').PoolConfig} config @param {'development'|'production'} environment @param {(diagnostic: import('./diagnostics.js').DatabaseDiagnostic) => void} [onError] */
export function createDatabase(config, environment, onError = () => {}) {
  const pool = new pg.Pool({ ...config, password: config.password, max: 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 });
  pool.on('error', (error) => onError(databaseDiagnostic(error, 'pool', 'idle')));
  let closing = false;
  // Bound admitted work as well as connections, so an outage cannot grow the queue indefinitely.
  let pending = 0;
  /** @template T @param {(client: import('pg').PoolClient) => Promise<T>} work @param {import('./diagnostics.js').DatabaseOperation} operation */
  async function connection(work, operation) {
    if (closing || pending >= 12) throw new Error('Database unavailable');
    pending++;
    let client;
    try {
      client = await pool.connect();
      return await work(client);
    } catch (error) {
      onError(databaseDiagnostic(error, operation, client ? 'query' : 'connect'));
      client?.release(true);
      client = undefined;
      throw error;
    } finally {
      client?.release();
      pending--;
    }
  }
  /** @param {import('pg').PoolClient} client @returns {Promise<BotSettings>} */
  async function settings(client) {
    const result = await client.query(
      `SELECT settings.environment,
              COALESCE(array_agg(dev_guilds.guild_id ORDER BY dev_guilds.guild_id)
                FILTER (WHERE dev_guilds.guild_id IS NOT NULL), ARRAY[]::text[]) AS dev_guild_ids
       FROM bot_private.bot_settings AS settings
       LEFT JOIN bot_private.bot_dev_guilds AS dev_guilds ON true
       WHERE settings.singleton = true
       GROUP BY settings.singleton, settings.environment`,
    );
    const row = result.rows[0];
    const devGuildIds = readDevGuildIds(row?.dev_guild_ids);
    if (result.rows.length === 0) throw new DatabaseSettingsError('SETTINGS_MISSING');
    if (result.rows.length !== 1 || devGuildIds === null) throw new DatabaseSettingsError('SETTINGS_INVALID');
    if (row.environment !== environment) throw new DatabaseSettingsError('ENVIRONMENT_MISMATCH');
    return { devGuildIds, environment };
  }
  return {
    getSettings: () => connection(settings, 'get_settings'),
    /** @param {string} userId @param {string} guildId @returns {Promise<StaffRole|null>} */
    getStaffRole: async (userId, guildId) => {
      if (!isDiscordId(userId) || !isDiscordId(guildId)) return null;
      return connection(async (client) => {
        await client.query('BEGIN READ ONLY');
        try {
          await client.query("SELECT set_config('app.discord_user_id', $1, true), set_config('app.guild_id', $2, true)", [userId, guildId]);
          const result = await client.query(
            `SELECT staff.role FROM bot_private.bot_staff AS staff
             JOIN bot_private.bot_settings AS settings ON settings.singleton = true
             WHERE staff.user_id = $1 AND staff.active = true
               AND settings.environment = $3
               AND EXISTS (
                 SELECT 1 FROM bot_private.bot_dev_guilds AS dev_guilds
                 WHERE dev_guilds.guild_id = $2
               )`,
            [userId, guildId, environment],
          );
          const role = result.rows[0]?.role;
          if (result.rows.length > 1 || (role !== undefined && role !== 'creator' && role !== 'dev')) {
            throw new Error('Invalid staff role');
          }
          await client.query('COMMIT');
          return role ?? null;
        } catch (error) {
          try { await client.query('ROLLBACK'); } catch { /* connection() destroys the failed connection. */ }
          throw error;
        }
      }, 'get_staff_role');
    },
    // Única leitura de bot_staff concedida a kuruttina_site: a função devolve só o user_id do dev ativo.
    /** @returns {Promise<string|null>} */
    getActiveDevUserId: () => connection(async (client) => {
      const result = await client.query('SELECT bot_private.active_dev_user_id() AS user_id');
      const userId = result.rows[0]?.user_id;
      if (userId == null) return null;
      if (!isDiscordId(userId)) throw new Error('Invalid dev user id');
      return userId;
    }, 'get_active_dev'),
    close: async () => { closing = true; await pool.end(); },
    // Persistência de templates de mensagem (etapa 1C); cada chamada abre e fecha sua própria transação.
    templates: {
      /** @param {string} guildId @param {{limit?: number, after?: string}} [options] */
      list: (guildId, options) => connection((client) => templates.list(client, guildId, options), 'list_templates'),
      /** @param {string} guildId @param {string} name */
      get: (guildId, name) => connection((client) => templates.get(client, guildId, name), 'get_template'),
      /** Leitura do bot: só `message_templates`, sem o join de pastas do site.
       * @param {string} guildId @param {string} name */
      getContent: (guildId, name) => connection((client) => templates.getContent(client, guildId, name), 'get_template'),
      /** Webhook (nome e foto) salvo no template; `null` em `webhook` = envia como o bot. `null` no retorno = template não existe.
       * @param {string} guildId @param {string} name */
      getWebhook: (guildId, name) => connection((client) => templates.getWebhook(client, guildId, name), 'get_template_webhook'),
      /** @param {string} guildId @param {string} name @param {{name: string, avatarUrl: string|null}|null} webhook */
      setWebhook: (guildId, name, webhook) => connection((client) => templates.setWebhook(client, guildId, name, webhook), 'set_template_webhook'),
      /** @param {string} guildId */
      usage: (guildId) => connection((client) => templates.usage(client, guildId), 'template_usage'),
      /** @param {{guildId: string, name: string, content: unknown, buttonCount: number, menuCount: number, components?: readonly import('./templates.js').ComponentInput[], actorId: string, folderId?: number|null|undefined}} input */
      create: (input) => connection((client) => templates.create(client, input), 'create_template'),
      /** @param {{guildId: string, name: string, expectedVersion: number, content: unknown, buttonCount: number, menuCount: number, components?: readonly import('./templates.js').ComponentInput[], actorId: string, folderId?: number|null|undefined}} input */
      update: (input) => connection((client) => templates.update(client, input), 'update_template'),
      /** @param {string} guildId @param {string} name */
      remove: (guildId, name) => connection((client) => templates.remove(client, guildId, name), 'remove_template'),
      /** @param {string} guildId @param {string} customId */
      findComponent: (guildId, customId) => connection((client) => templates.findComponent(client, guildId, customId), 'find_component'),
      /** @param {string} guildId @param {string} name @param {number|null} folderId */
      move: (guildId, name, folderId) => connection((client) => templates.move(client, guildId, name, folderId), 'move_template'),
    },
    // Pastas de templates de mensagem; só o site administra.
    folders: {
      /** @param {{guildId: string, name: string}} input */
      create: (input) => connection((client) => folders.create(client, input), 'create_folder'),
      /** @param {string} guildId */
      list: (guildId) => connection((client) => folders.list(client, guildId), 'list_folders'),
      /** @param {{guildId: string, id: number, name: string}} input */
      rename: (input) => connection((client) => folders.rename(client, input), 'rename_folder'),
      /** @param {string} guildId @param {number} id */
      remove: (guildId, id) => connection((client) => folders.remove(client, guildId, id), 'remove_folder'),
    },
    // Grupos de cargos: o site administra; o bot lê com `list` (RLS por servidor, sem escrita).
    roleGroups: {
      /** @param {string} guildId */
      list: (guildId) => connection((client) => roleGroups.list(client, guildId), 'list_role_groups'),
      /** @param {{guildId: string, name: string, categoryId?: number|null, roleIds: readonly string[], actorId: string}} input */
      create: (input) => connection((client) => roleGroups.create(client, input), 'create_role_group'),
      /** @param {{guildId: string, id: number, expectedVersion: number, name: string, categoryId?: number|null, roleIds: readonly string[], actorId: string}} input */
      update: (input) => connection((client) => roleGroups.update(client, input), 'update_role_group'),
      /** @param {string} guildId @param {number} id */
      remove: (guildId, id) => connection((client) => roleGroups.remove(client, guildId, id), 'remove_role_group'),
    },
    // Categorias dos grupos de cargos (pastas do painel); só o site administra e o bot não lê.
    roleGroupCategories: {
      /** @param {string} guildId */
      list: (guildId) => connection((client) => roleGroupCategories.list(client, guildId), 'list_role_group_categories'),
      /** @param {{guildId: string, name: string}} input */
      create: (input) => connection((client) => roleGroupCategories.create(client, input), 'create_role_group_category'),
      /** @param {{guildId: string, id: number, name: string}} input */
      rename: (input) => connection((client) => roleGroupCategories.rename(client, input), 'rename_role_group_category'),
      /** @param {{guildId: string, ids: readonly number[]}} input */
      reorder: (input) => connection((client) => roleGroupCategories.reorder(client, input), 'reorder_role_group_categories'),
      /** @param {string} guildId @param {number} id */
      remove: (guildId, id) => connection((client) => roleGroupCategories.remove(client, guildId, id), 'remove_role_group_category'),
    },
    // Importação de cargos pré-prontos: o site pede (`create`, `get`, `listRecent`); o bot reivindica, anota e fecha.
    rolePresetImports: {
      /** @param {{guildId: string, categoryKey: string, categoryName: string, requestedBy: string, items: readonly rolePresetImports.ImportItemInput[]}} input */
      create: (input) => connection((client) => rolePresetImports.create(client, input), 'create_role_preset_import'),
      /** @param {string} guildId @param {number} id */
      get: (guildId, id) => connection((client) => rolePresetImports.get(client, guildId, id), 'get_role_preset_import'),
      /** @param {string} guildId @param {number} [limit] */
      listRecent: (guildId, limit) => connection((client) => rolePresetImports.listRecent(client, guildId, limit), 'list_role_preset_imports'),
      /** @param {number} [limit] */
      claimPending: (limit) => connection((client) => rolePresetImports.claimPending(client, limit), 'claim_role_preset_imports'),
      /** @param {number} importId @param {string} key @param {string} roleId */
      markItemCreated: (importId, key, roleId) => connection((client) => rolePresetImports.markItemCreated(client, importId, key, roleId), 'mark_role_preset_item'),
      /** @param {number} importId @param {string} key @param {string} errorCode */
      markItemFailed: (importId, key, errorCode) => connection((client) => rolePresetImports.markItemFailed(client, importId, key, errorCode), 'mark_role_preset_item'),
      /** @param {number} importId */
      finish: (importId) => connection((client) => rolePresetImports.finish(client, importId), 'finish_role_preset_import'),
      /** @param {number} importId @param {string} errorCode */
      markFailed: (importId, errorCode) => connection((client) => rolePresetImports.markFailed(client, importId, errorCode), 'fail_role_preset_import'),
    },
    // Mensagens de entrada e saída de membros, uma por evento e servidor; o site grava e o bot só lê (RLS por servidor).
    memberEvents: {
      /** @param {string} guildId @param {'join'|'leave'} event */
      get: (guildId, event) => connection((client) => memberEvents.get(client, guildId, event), 'get_member_event'),
      /** @param {string} guildId */
      list: (guildId) => connection((client) => memberEvents.list(client, guildId), 'list_member_events'),
      /** @param {{guildId: string, event: 'join'|'leave', expectedVersion: number|null, enabled: boolean, channelId: string|null, ignoreBots: boolean, content: unknown, actorId: string}} input */
      save: (input) => connection((client) => memberEvents.save(client, input), 'save_member_event'),
    },
    // Cargos entregues a quem entra, uma configuração por alvo (membro ou bot) e servidor; o site grava e o bot só lê (RLS por servidor).
    autoRoles: {
      /** @param {string} guildId @param {'member'|'bot'} target */
      get: (guildId, target) => connection((client) => autoRoles.get(client, guildId, target), 'get_auto_role'),
      /** @param {string} guildId */
      list: (guildId) => connection((client) => autoRoles.list(client, guildId), 'list_auto_roles'),
      /** @param {{guildId: string, target: 'member'|'bot', expectedVersion: number|null, enabled: boolean, roleIds: readonly string[], waitForRules: boolean, actorId: string}} input */
      save: (input) => connection((client) => autoRoles.save(client, input), 'save_auto_role'),
    },
    // Configuração dos logs do servidor, um registro por evento e servidor; o site grava e o bot só lê (RLS por servidor).
    guildLogs: {
      /** @param {string} guildId */
      list: (guildId) => connection((client) => guildLogs.list(client, guildId), 'list_guild_logs'),
      /** Servidores com algum destes eventos ligado e com canal, numa consulta só. @param {readonly string[]} eventKeys */
      enabledGuilds: (eventKeys) => connection((client) => guildLogs.enabledGuilds(client, eventKeys), 'list_guilds_with_logs'),
      /** @param {string} guildId @param {string} eventKey */
      get: (guildId, eventKey) => connection((client) => guildLogs.get(client, guildId, eventKey), 'get_guild_log'),
      /** @param {{guildId: string, eventKey: string, expectedVersion: number|null, enabled: boolean, channelId: string|null, actorId: string}} input */
      save: (input) => connection((client) => guildLogs.save(client, input), 'save_guild_log'),
    },
    // Cópia cifrada das mensagens para o log de mensagem apagada (28 dias, até 2000 por canal). Só o bot.
    messageLogCache: {
      /** @param {string} guildId @param {readonly import('./message-log-cache.js').CachedMessageRow[]} rows */
      save: (guildId, rows) => connection((client) => messageLogCache.save(client, guildId, rows), 'save_cached_messages'),
      /** Lê e apaga. @param {string} guildId @param {string} messageId */
      take: (guildId, messageId) => connection((client) => messageLogCache.take(client, guildId, messageId), 'take_cached_message'),
      /** @param {string} guildId @param {string} messageId */
      get: (guildId, messageId) => connection((client) => messageLogCache.get(client, guildId, messageId), 'get_cached_message'),
      /** @param {string} guildId @param {{messageIds: readonly string[]}|{channelId: string}|{all: true}} target */
      remove: (guildId, target) => connection((client) => messageLogCache.remove(client, guildId, target), 'remove_cached_messages'),
      /** @param {readonly string[]|null} keepGuildIds */
      prune: (keepGuildIds) => connection((client) => messageLogCache.prune(client, keepGuildIds), 'prune_cached_messages'),
    },
    // Ações personalizadas (botões e menus de seleção); o site administra e o bot só lê (RLS por servidor).
    customActions: {
      /** @param {import('./custom-actions.js').CustomActionKind} kind @param {string} guildId */
      list: (kind, guildId) => connection((client) => customActions.list(client, kind, guildId), 'list_custom_actions'),
      /** @param {{kind: import('./custom-actions.js').CustomActionKind, guildId: string, name: string, actorId: string}} input */
      create: (input) => connection((client) => customActions.create(client, input), 'create_custom_action'),
      /** Apaga a ação; com `rewriteTemplate` e `actorId`, desvincula os templates do servidor na mesma transação. @param {import('./custom-actions.js').CustomActionKind} kind @param {string} guildId @param {number} id @param {import('./custom-actions.js').RewriteTemplate} [rewriteTemplate] @param {string} [actorId] */
      remove: (kind, guildId, id, rewriteTemplate, actorId) =>
        connection((client) => customActions.remove(client, kind, guildId, id, rewriteTemplate, actorId), 'remove_custom_action'),
    },
    // Configuração das ações personalizadas (funções dos botões, opções dos menus); o site grava e o bot só lê.
    customActionsConfig: {
      /** @param {string} guildId @param {number} id */
      getButton: (guildId, id) => connection((client) => customActionsConfig.getButton(client, guildId, id), 'get_custom_button_config'),
      /** @param {{guildId: string, id: number, expectedVersion: number, functions: readonly import('./custom-actions-config.js').ConfiguredFunction[], actorId: string}} input */
      saveButton: (input) => connection((client) => customActionsConfig.saveButton(client, input), 'save_custom_button_config'),
      /** @param {string} guildId @param {number} id */
      getSelect: (guildId, id) => connection((client) => customActionsConfig.getSelect(client, guildId, id), 'get_custom_select_config'),
      /** @param {{guildId: string, id: number, expectedVersion: number, keepSelection: boolean, options: readonly import('./custom-actions-config.js').SelectOptionConfig[], actorId: string}} input */
      saveSelect: (input) => connection((client) => customActionsConfig.saveSelect(client, input), 'save_custom_select_config'),
    },
    // Importação de um pacote de modelos com seus Components, numa transação só (o site grava; veja template-import.js).
    templateImport: {
      /** @param {Parameters<typeof templateImport.importBundle>[1]} input */
      importBundle: (input) => connection((client) => templateImport.importBundle(client, input), 'import_template_bundle'),
    },
    // Sessões de login do site (só o hash do token); sobrevivem a reinícios do contêiner. Só o site usa.
    siteSessions: {
      /** @param {number} limit */
      loadActive: (limit) => connection((client) => siteSessions.loadActive(client, limit), 'load_site_sessions'),
      /** @param {import('./site-sessions.js').SiteSession} session */
      save: (session) => connection((client) => siteSessions.save(client, session), 'save_site_session'),
      /** @param {string} tokenHash */
      remove: (tokenHash) => connection((client) => siteSessions.remove(client, tokenHash), 'remove_site_session'),
    },
    // Fila de entrega de mensagens (etapa 1D); o bot consome sem filtro de servidor.
    deliveries: {
      /** Informe `templateName` (template salvo) ou `content` (mensagem avulsa de teste do painel), nunca os dois.
       * @param {{guildId: string, channelId: string, templateName?: string, content?: unknown, requestedBy: string, webhook?: {name: string, avatarUrl?: string|null}}} input */
      create: (input) => connection((client) => deliveries.create(client, input), 'create_delivery'),
      /** @param {number} [limit] */
      claimPending: (limit) => connection((client) => deliveries.claimPending(client, limit), 'claim_deliveries'),
      /** @param {number} id @param {{messageId: string, webhookId: string|null, sentContent: unknown}} [result] */
      markSent: (id, result) => connection((client) => deliveries.markSent(client, id, result), 'mark_delivery_sent'),
      /** @param {number} id @param {string} errorCode */
      markFailed: (id, errorCode) => connection((client) => deliveries.markFailed(client, id, errorCode), 'mark_delivery_failed'),
      // Aba Enviadas: o site lista e pede edições; o bot aplica as edições no Discord.
      /** @param {string} guildId @param {{limit?: number, before?: number, templateName?: string, channelId?: string, kind?: 'bot'|'webhook'}} [options] */
      listTracked: (guildId, options) => connection((client) => deliveries.listTracked(client, guildId, options), 'list_sent_messages'),
      /** @param {string} guildId @param {number} id */
      getTracked: (guildId, id) => connection((client) => deliveries.getTracked(client, guildId, id), 'get_sent_message'),
      /** @param {{guildId: string, deliveryId: number, content: unknown, requestedBy: string}} input */
      requestEdit: (input) => connection((client) => deliveries.requestEdit(client, input), 'request_message_edit'),
      /** @param {{guildId: string, deliveryId: number, action: 'delete'|'forget', requestedBy: string}} input */
      requestRemoval: (input) => connection((client) => deliveries.requestRemoval(client, input), 'request_message_removal'),
      /** @param {string} guildId @param {string} messageId */
      forgetMessage: (guildId, messageId) => connection((client) => deliveries.forgetMessage(client, guildId, messageId), 'forget_sent_message'),
      /** @param {string} guildId @param {string} channelId */
      forgetChannel: (guildId, channelId) => connection((client) => deliveries.forgetChannel(client, guildId, channelId), 'forget_sent_channel'),
      /** @param {string} guildId @param {number} id */
      getEdit: (guildId, id) => connection((client) => deliveries.getEdit(client, guildId, id), 'get_message_edit'),
      /** @param {number} [limit] */
      claimPendingEdits: (limit) => connection((client) => deliveries.claimPendingEdits(client, limit), 'claim_message_edits'),
      /** @param {number} id */
      markEditApplied: (id) => connection((client) => deliveries.markEditApplied(client, id), 'mark_message_edit_applied'),
      /** @param {number} id @param {string} errorCode */
      markEditFailed: (id, errorCode) => connection((client) => deliveries.markEditFailed(client, id, errorCode), 'mark_message_edit_failed'),
    },
    // Tipos de ticket (aba Tipos); o site administra e o bot só lê (RLS por servidor).
    ticketTypes: {
      /** @param {string} guildId */
      list: (guildId) => connection((client) => ticketTypes.list(client, guildId), 'list_ticket_types'),
      /** @param {string} guildId @param {number} id */
      get: (guildId, id) => connection((client) => ticketTypes.get(client, guildId, id), 'get_ticket_type'),
      /** @param {{guildId: string, input: import('@kuruttina/message-templates/ticket-config').TicketTypeInput, actorId: string}} input */
      create: (input) => connection((client) => ticketTypes.create(client, input), 'create_ticket_type'),
      /** @param {{guildId: string, id: number, expectedVersion: number, input: import('@kuruttina/message-templates/ticket-config').TicketTypeInput, actorId: string}} input */
      update: (input) => connection((client) => ticketTypes.update(client, input), 'update_ticket_type'),
      /** @param {string} guildId @param {number} id */
      remove: (guildId, id) => connection((client) => ticketTypes.remove(client, guildId, id), 'remove_ticket_type'),
      /** Botões e menus que abrem este tipo. @param {string} guildId @param {number} id */
      usage: (guildId, id) => connection((client) => ticketTypes.usage(client, guildId, id), 'ticket_type_usage'),
    },
    // Mensagens marcadas como painel de ticket (aba Painel); só o site administra.
    ticketPanels: {
      /** @param {string} guildId */
      list: (guildId) => connection((client) => ticketPanels.list(client, guildId), 'list_ticket_panels'),
      /** @param {{guildId: string, templateName: string, actorId: string}} input */
      add: (input) => connection((client) => ticketPanels.add(client, input), 'add_ticket_panel'),
      /** @param {string} guildId @param {string} templateName */
      remove: (guildId, templateName) => connection((client) => ticketPanels.remove(client, guildId, templateName), 'remove_ticket_panel'),
    },
    // Tickets: o bot abre, assume, fecha e apaga; o site só lê (monitoramento). Cada chamada tem sua transação.
    tickets: {
      /** @param {{guildId: string, typeId: number, typeName: string, mode: 'channel'|'thread', openerId: string, maxOpen: number}} input */
      reserve: (input) => connection((client) => tickets.reserve(client, input), 'reserve_ticket'),
      /** @param {string} guildId @param {number} id @param {string} channelId @param {string} channelName */
      markOpen: (guildId, id, channelId, channelName) => connection((client) => tickets.markOpen(client, guildId, id, channelId, channelName), 'mark_ticket_open'),
      /** @param {string} guildId @param {number} id */
      discard: (guildId, id) => connection((client) => tickets.discard(client, guildId, id), 'discard_ticket'),
      /** @param {string} guildId @param {string} channelId */
      findByChannel: (guildId, channelId) => connection((client) => tickets.findByChannel(client, guildId, channelId), 'find_ticket_by_channel'),
      /** @param {string} guildId @param {number} id */
      get: (guildId, id) => connection((client) => tickets.get(client, guildId, id), 'get_ticket'),
      /** @param {string} guildId @param {number} id @param {string} closedBy */
      close: (guildId, id, closedBy) => connection((client) => tickets.close(client, guildId, id, closedBy), 'close_ticket'),
      /** @param {string} guildId @param {number} id */
      reopen: (guildId, id) => connection((client) => tickets.reopen(client, guildId, id), 'reopen_ticket'),
      /** @param {string} guildId @param {number} id @param {string} userId */
      claim: (guildId, id, userId) => connection((client) => tickets.claim(client, guildId, id, userId), 'claim_ticket'),
      /** @param {string} guildId @param {number} id @param {string} channelName */
      rename: (guildId, id, channelName) => connection((client) => tickets.rename(client, guildId, id, channelName), 'rename_ticket'),
      /** @param {string} guildId @param {number} id */
      remove: (guildId, id) => connection((client) => tickets.remove(client, guildId, id), 'remove_ticket'),
      /** @param {string} guildId @param {string} channelId */
      removeByChannel: (guildId, channelId) => connection((client) => tickets.removeByChannel(client, guildId, channelId), 'remove_ticket'),
      /** Monitoramento: paginação por cursor (created_at, id), do mais novo para o mais antigo.
       * @param {string} guildId @param {{status?: 'open'|'closed', typeId?: number, limit?: number, before?: {createdAt: string, id: number}}} [options] */
      list: (guildId, options) => connection((client) => tickets.list(client, guildId, options), 'list_tickets'),
      /** @param {string} guildId */
      counts: (guildId) => connection((client) => tickets.counts(client, guildId), 'count_tickets'),
    },
  };
}
