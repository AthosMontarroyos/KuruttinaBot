import { Client, Events, GatewayIntentBits, Options, Partials } from 'discord.js';
import { createDatabase } from '@kuruttina/database';
import { readStoredTemplate, type ComponentAction } from '@kuruttina/message-templates';
import { createEmojiImportService } from '#bot/application/emojis/importEmoji.js';
import { createLogConfig } from '#bot/application/logs/config.js';
import { ownActions } from '#bot/application/logs/ownActions.js';
import { createLogResolver } from '#bot/application/logs/resolver.js';
import { LOG_RULES } from '#bot/application/logs/rules.js';
import { loadCommands } from '#bot/command-system/loadCommands.js';
import { loadConfig } from '#bot/config.js';
import { createCentralDeployment } from '#bot/deployments/central.js';
import { createGuildDeployment } from '#bot/deployments/guild.js';
import { handleClientReady } from '#bot/events/client/clientReady.js';
import { handleInteractionCreate } from '#bot/events/interactions/interactionCreate.js';
import { createAttachmentCopier } from '#bot/infrastructure/discord/logs/attachmentCopier.js';
import { createAttachmentStore } from '#bot/infrastructure/discord/logs/attachmentStore.js';
import { MESSAGE_COPY_KEYS, registerLogEvents } from '#bot/events/logs/logEvents.js';
import { createMessageCipher } from '#bot/infrastructure/discord/logs/messageCipher.js';
import { createMessageStore } from '#bot/infrastructure/discord/logs/messageStore.js';
import { handleMemberEvent } from '#bot/events/members/memberEvents.js';
import { handleAutoRoleJoin, handleAutoRoleRules } from '#bot/events/members/autoRole.js';
import { handleMessageCreate } from '#bot/events/messages/messageCreate.js';
import { handleTicketChannelDelete } from '#bot/events/tickets/ticketChannelEvents.js';
import type { LogCandidate } from '#bot/application/logs/types.js';
import { createEmojiResolver } from '#bot/infrastructure/discord/commands/commandContext.js';
import { createTicketService } from '#bot/infrastructure/discord/tickets/ticketService.js';
import { createTicketCommandPort } from '#bot/infrastructure/discord/tickets/ticketCommands.js';
import { CommandsHandler } from '#bot/command-system/CommandsHandler.js';
import { DeploymentsHandler } from '#bot/handlers/DeploymentsHandler.js';
import { verifyBotIdentity } from '#bot/infrastructure/discord/identity.js';
import { createDiscordEmojiAdapter } from '#bot/infrastructure/discord/emojis/emojiAdapter.js';
import { createEmojiLookup } from '#bot/infrastructure/discord/emojis/emojiLookup.js';
import { createAuditEvidence } from '#bot/infrastructure/discord/logs/auditEvidence.js';
import { createBeforeAfterImages } from '#bot/infrastructure/discord/logs/beforeAfterImage.js';
import { createLogSender } from '#bot/infrastructure/discord/logs/logSender.js';
import type { ComponentActionPort } from '#bot/infrastructure/discord/messages/componentRouter.js';
import { watchSentDeletions } from '#bot/infrastructure/discord/messages/sentDeletions.js';
import { createDeliveryPoller, type DeliveryDatabasePort } from '#bot/infrastructure/discord/messages/deliveryPoller.js';
import { createRolePresetImporter } from '#bot/infrastructure/discord/roles/rolePresetImporter.js';
import { createProductionEmojiDispatch } from '#bot/infrastructure/github/dispatchProductionEmoji.js';
import { createDiscordImageDownloader } from '#bot/infrastructure/images/downloadDiscordImage.js';
import { createSharpEmojiProcessor } from '#bot/infrastructure/images/sharpEmojiProcessor.js';
import { configureLogger, log } from '#bot/infrastructure/logging/logger.js';

/** Mensagens guardadas por canal para o log de apagadas e editadas. */
const MESSAGE_CACHE_PER_CHANNEL = 50;

export async function startBot(correlationId: string): Promise<void> {
  const config = loadConfig();
  configureLogger(config.target);
  log('success', 'config_loaded', { target: config.target });
  const database = createDatabase(config.database, config.target, (diagnostic) => log('error', 'database_connection_failed', { correlationId, ...diagnostic }));
  let client: Client | undefined;
  let shutdownListener: ((signal: string) => void) | undefined;
  // Trabalho de fundo já iniciado; se o startup falhar (login recusado, por exemplo), para tudo antes de fechar
  // o banco, senão os timers mantêm o processo vivo e o contêiner nunca reinicia.
  const stopOnFailure: Array<() => unknown> = [];
  try {
    await database.getSettings();
    const commands = await loadCommands(undefined, correlationId);
    client = new Client({
      intents: [
        GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent,
        // Logs do servidor: moderação (banimentos), voz, convites e emojis, figurinhas e efeitos sonoros.
        GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildExpressions,
        // Eventos agendados, regras do AutoMod e webhooks (não são privilegiados: não precisam de chave no portal).
        GatewayIntentBits.GuildScheduledEvents, GatewayIntentBits.AutoModerationConfiguration, GatewayIntentBits.GuildWebhooks,
      ],
      // Message: apagar e editar mensagens que não estão em cache ainda chegam ao log (sem o conteúdo).
      partials: [Partials.Channel, Partials.Message],
      // O log de mensagens apagadas e editadas mostra o texto só enquanto a mensagem está em cache:
      // poucas por canal e varridas depois de uma hora, para a memória não crescer.
      makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: MESSAGE_CACHE_PER_CHANNEL }),
      sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 600, lifetime: 3600 } },
      allowedMentions: { parse: [], repliedUser: false },
    });
    // Uma única fila. Emojis de servidor usam o client ativo e as mesmas
    // fábricas de download e processamento do workflow de produção. Application
    // Emojis do bot de produção continuam nesse workflow: o comando só dispara
    // a execução quando o PAT opcional está presente, e não usa o token do bot.
    const emojiImport = createEmojiImportService({
      download: createDiscordImageDownloader(),
      processor: createSharpEmojiProcessor(),
      create: createDiscordEmojiAdapter(client),
    });
    const productionEmojiDispatch = config.githubWorkflowToken === undefined
      ? undefined
      : createProductionEmojiDispatch({ token: config.githubWorkflowToken });
    // Adapta `database.templates` ao formato que o roteador de componentes e o
    // poller de entregas esperam. O conteúdo salvo é validado de novo ao ler.
    const getTemplate = async (guildId: string, name: string) => {
      const record = await database.templates.getContent(guildId, name);
      if (!record) return null;
      // O conteúdo do banco é entrada não confiável: um template que não passa na validação conta como ausente.
      const content = readStoredTemplate(record.content);
      if (!content) {
        log('warn', 'stored_template_invalid', { guildId, source: 'template' });
        return null;
      }
      return { content };
    };
    // Tickets: o serviço nasce antes do Gateway (a função `open_ticket` e os botões precisam dele). Os logs de ticket
    // saem pelo resolvedor, criado mais abaixo; o login só acontece depois, então nenhum evento chega antes disso.
    let submitTicketLog: ((candidate: LogCandidate) => void) | undefined;
    const ticketService = createTicketService({
      db: database,
      logs: { submit: (candidate) => submitTicketLog?.(candidate) },
      // A aplicação do Discord só existe depois do login; o serviço só roda com o bot conectado.
      emoji: async (name) => {
        const application = client?.application;
        if (!application) throw new Error('aplicação do Discord ainda não carregada');
        return createEmojiResolver(application)(name);
      },
      getTemplate,
    });
    // Comandos de ticket (`/abrir-ticket`, `/ticket`): o mesmo serviço dos botões, por ids. Entra no despacho junto
    // com os demais adapters, por isso o handler é montado depois do serviço.
    const ticketCommands = createTicketCommandPort({ client, db: database, service: ticketService });
    const commandsHandler = new CommandsHandler(
      commands,
      database,
      emojiImport,
      createEmojiLookup(client),
      productionEmojiDispatch,
      ticketCommands,
    );
    const componentPort: ComponentActionPort = {
      findComponent: async (guildId, customId) => {
        const component = await database.templates.findComponent(guildId, customId);
        return component ? { kind: component.kind, action: component.action as ComponentAction } : null;
      },
      getTemplate,
      openTicket: ({ guild, member, typeId }) => ticketService.open({ guild, opener: member, typeId, actorId: member.id }),
      getRoleGroups: (guildId) => database.roleGroups.list(guildId),
      getButtonConfig: (guildId, id) => database.customActionsConfig.getButton(guildId, id),
      getSelectConfig: (guildId, id) => database.customActionsConfig.getSelect(guildId, id),
    };
    const deliveryDatabasePort: DeliveryDatabasePort = {
      deliveries: database.deliveries,
      templates: { getTemplate: componentPort.getTemplate },
    };
    const deploymentsHandler = new DeploymentsHandler([
      createCentralDeployment(commandsHandler), createGuildDeployment(commandsHandler, database.getSettings),
    ]);
    log('info', 'identity_validation_started', { correlationId, target: config.target });
    const applicationId = await verifyBotIdentity(config.activeCredential.token, config.activeCredential.expectedBotId);
    log('success', 'identity_validated', { applicationId, correlationId });
    // Obrigatório a cada startup: publica só o que foi adicionado, editado ou removido (docs/decisions/command-sync-on-startup.md).
    await deploymentsHandler.run({ config, applicationId, correlationId });

    client.once(Events.ClientReady, (readyClient) => handleClientReady(readyClient, config.target, correlationId));
    // Erro do cliente do Discord sem listener derrubaria o processo; registra só o nome.
    client.on(Events.Error, (error) => log('error', 'discord_client_error', { correlationId, errorName: error.name }));
    client.on(Events.InteractionCreate, (interaction) => { void handleInteractionCreate(interaction, commandsHandler, componentPort, ticketService, ticketCommands); });
    client.on(Events.MessageCreate, (message) => { void handleMessageCreate(message, commandsHandler); });
    // Canal ou tópico de ticket apagado no Discord sai do banco, para o limite e o monitoramento não contarem um canal que não existe.
    client.on(Events.ChannelDelete, (channel) => { void handleTicketChannelDelete(channel, database.tickets); });
    client.on(Events.ThreadDelete, (thread) => { void handleTicketChannelDelete(thread, database.tickets); });
    client.on(Events.GuildMemberAdd, (member) => { void handleMemberEvent('join', member, database); });
    client.on(Events.GuildMemberRemove, (member) => { void handleMemberEvent('leave', member, database); });
    client.on(Events.GuildMemberAdd, (member) => { void handleAutoRoleJoin(member, database); });
    client.on(Events.GuildMemberUpdate, (before, after) => { void handleAutoRoleRules(before, after, database); });
    // Logs do servidor: o Gateway só descreve os fatos; o resolvedor decide qual log é o certo e o remetente o entrega.
    const logConfig = createLogConfig(database, (error) => log('error', 'log_config_failed', { correlationId, errorName: error instanceof Error ? error.name : 'UnknownError' }));
    const logSender = createLogSender(client, logConfig);
    const logResolver = createLogResolver({
      rules: LOG_RULES,
      evidence: createAuditEvidence(client),
      ownActions,
      botUserId: () => client?.user?.id,
      deliver: (entry) => logSender.send(entry),
      onRuleError: (key, error) => log('error', 'log_rule_failed', { correlationId, eventKey: key, errorName: error instanceof Error ? error.name : 'UnknownError' }),
      onSuppressed: (key, reason) => log('info', 'log_suppressed', { correlationId, eventKey: key, reason }),
    });
    submitTicketLog = (candidate) => logResolver.submit(candidate);
    // Com LOG_FILES_DIR, os anexos são guardados ao chegar (24 h, até 2 GB) para o log de mensagem apagada reenviar.
    const attachmentStore = config.logFilesDir
      ? await createAttachmentStore({ dir: config.logFilesDir, onError: (error) => log('error', 'log_files_failed', { correlationId, errorName: error instanceof Error ? error.name : 'UnknownError' }) })
        .catch((error: unknown) => {
          log('error', 'log_files_unavailable', { correlationId, errorName: error instanceof Error ? error.name : 'UnknownError' });
          return undefined;
        })
      : undefined;
    const attachmentCopier = createAttachmentCopier(undefined, attachmentStore);
    // Com MESSAGE_CACHE_KEY, texto e autor ficam cifrados no banco (28 dias, até 2000 por canal) para o log de
    // mensagem apagada e editada funcionar depois de um reinício. Sem a chave, só o cache de memória.
    const messageStore = config.messageCacheKey
      ? createMessageStore({
        port: database.messageLogCache,
        cipher: createMessageCipher(config.messageCacheKey),
        // Fica a cópia só de quem ainda tem o log de mensagem apagada ligado e ainda tem o bot. Antes do Gateway
        // pronto a lista de servidores está vazia: a limpeza então só vence o que passou de 28 dias.
        keepGuilds: async () => {
          const enabled = await logConfig.guildsWith(MESSAGE_COPY_KEYS);
          if (!enabled || !client?.isReady()) return null;
          const present = client.guilds.cache;
          return new Set([...enabled].filter((guildId) => present.has(guildId)));
        },
        onError: (error, operation) => log('error', 'message_cache_failed', { correlationId, operation, errorName: error instanceof Error ? error.name : 'UnknownError' }),
      })
      : undefined;
    // Sem a chave, o log de mensagem apagada só tem o cache de memória (50 por canal, 1 h, perdido a cada reinício) e sai
    // com "Conteúdo indisponível" em servidores movimentados: por isso é aviso, não informação.
    if (!messageStore) log('warn', 'message_cache_disabled', { correlationId, reason: 'MESSAGE_CACHE_KEY ausente' });
    const logEvents = registerLogEvents(client, logResolver, logConfig, attachmentCopier, messageStore, createBeforeAfterImages());
    stopOnFailure.push(() => logEvents.stop(), () => messageStore?.stop(), () => attachmentStore?.stop(), () => logResolver.stop(), () => logSender.stop());
    // Lido do próprio client, para a contagem incluir os eventos de log registrados acima.
    const listened = client.eventNames().map(String);
    log('info', 'events_loaded', { count: listened.length, events: listened.join(', '), correlationId });
    // Poller da fila de entrega (etapa 1D): publica nos canais pedidos pelo site.
    const deliveryPoller = createDeliveryPoller(client, deliveryDatabasePort);
    // Mensagem ou canal apagados no Discord saem da aba Enviadas.
    const stopSentDeletions = watchSentDeletions(client, database);
    // Importação de cargos pré-prontos: cria no servidor os cargos pedidos pelo painel e fecha o pedido no banco.
    const rolePresetImporter = createRolePresetImporter(client, database);
    stopOnFailure.push(() => deliveryPoller.stop(), () => rolePresetImporter.stop(), stopSentDeletions);

    let stopping = false;
    shutdownListener = (signal: string): void => {
      if (stopping) return;
      stopping = true;
      log('info', 'shutdown_started', { correlationId, signal });
      const deadline = setTimeout(() => process.exit(1), 5000);
      void (async () => {
        try {
          // Stop admission first, let accepted commands finish while Discord remains connected.
          // Para de pegar trabalho novo e espera o ciclo em andamento (envio ou criação de cargos) antes de fechar o banco.
          logEvents.stop();
          stopSentDeletions();
          // Grava o que ainda está na fila da cópia de mensagens antes de fechar o banco.
          await Promise.all([deliveryPoller.stop(), rolePresetImporter.stop(), messageStore?.stop()]);
          attachmentStore?.stop();
          logResolver.stop();
          logSender.stop();
          await commandsHandler.stop();
          await client?.destroy();
          await database.close();
          clearTimeout(deadline);
          log('success', 'shutdown_completed', { correlationId, signal });
        } catch {
          log('error', 'shutdown_failed', { correlationId });
          process.exitCode = 1;
        }
      })();
    };
    process.once('SIGTERM', shutdownListener);
    process.once('SIGINT', shutdownListener);
    log('info', 'gateway_connecting', { correlationId });
    await client.login(config.activeCredential.token);
  } catch (error) {
    if (shutdownListener) {
      process.off('SIGTERM', shutdownListener);
      process.off('SIGINT', shutdownListener);
    }
    await Promise.allSettled(stopOnFailure.map(async (stop) => stop()));
    try { await client?.destroy(); } finally { await database.close(); }
    throw error;
  }
}
