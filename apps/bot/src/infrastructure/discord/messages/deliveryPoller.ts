import { PermissionFlagsBits, type Channel, type Client, type GuildMember, type GuildTextBasedChannel } from 'discord.js';
import { ACTION_VARIABLES, readStoredTemplate, renderTemplate, validateWebhookIdentity, type MessageTemplate } from '@kuruttina/message-templates';
import { log } from '#bot/infrastructure/logging/logger.js';
import { actionValuesFor } from './actionValues.js';
import { loadRoleMenuGroups, type RoleMenuGroup } from './roleMenu.js';
import { toCommandReply } from './toCommandReply.js';
import { createWebhookSender, WebhookSendError } from './webhookSender.js';

/** Pedido de entrega pendente, como devolvido por `database.deliveries.claimPending`. */
interface PendingDelivery {
  readonly id: number;
  readonly guildId: string;
  readonly channelId: string;
  readonly templateName: string | null;
  // Conteúdo avulso (teste do painel). Quando preenchido, substitui o template salvo.
  readonly content: unknown;
  readonly requestedBy: string;
  // Envio por webhook (nome e foto só deste pedido); `null` envia como o próprio bot.
  readonly webhook?: { readonly name: string; readonly avatarUrl: string | null } | null;
}

/** Porta mínima consumida pelo poller: a fila de entregas e a leitura de templates. */
export interface DeliveryDatabasePort {
  readonly deliveries: {
    claimPending(limit?: number): Promise<readonly PendingDelivery[]>;
    markSent(id: number): Promise<boolean>;
    markFailed(id: number, errorCode: string): Promise<boolean>;
  };
  readonly templates: {
    getTemplate(guildId: string, name: string): Promise<{ content: MessageTemplate } | null>;
  };
  /** Grupos de cargos do servidor, para os menus de cargos (`role_menu`). Sem ela, esses menus ficam de fora. */
  readonly roleGroups?: {
    list(guildId: string): Promise<readonly RoleMenuGroup[]>;
  };
}

/** Códigos de falha de entrega gravados na fila: estáveis, minúsculos, com `_`. */
const CHANNEL_NOT_FOUND = 'channel_not_found';
const WRONG_GUILD = 'wrong_guild';
const NOT_TEXT_CHANNEL = 'not_text_channel';
const TEMPLATE_NOT_FOUND = 'template_not_found';
const MISSING_PERMISSION = 'missing_permission';
const SEND_FAILED = 'send_failed';
const RENDER_FAILED = 'render_failed';
const REQUESTER_NOT_FOUND = 'requester_not_found';
const REQUESTER_MISSING_PERMISSION = 'requester_missing_permission';
const INVALID_WEBHOOK = 'invalid_webhook';
const INVALID_TEMPLATE = 'invalid_template';

/** Discord reporta permissão insuficiente com esses códigos de erro de API. */
const MISSING_PERMISSION_API_CODES = new Set([50001, 50013]);

function missingPermissionCode(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    MISSING_PERMISSION_API_CODES.has((error as { code: unknown }).code as number)
  );
}

/**
 * Quem pediu precisa ver o canal e poder falar nele: o bot não posta (nem por webhook,
 * com nome e foto de outra pessoa) onde o próprio pedinte não poderia escrever.
 */
function requesterCanSend(channel: GuildTextBasedChannel, member: GuildMember): boolean {
  const permissions = channel.permissionsFor(member);
  const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  return permissions?.has([PermissionFlagsBits.ViewChannel, send]) ?? false;
}

/** Canal de servidor com `send`: exclui DM e grupo de DM, que não pertencem a nenhum servidor. */
function isGuildSendableChannel(channel: Channel): channel is GuildTextBasedChannel {
  return 'guildId' in channel && typeof channel.guildId === 'string' && 'send' in channel;
}

/**
 * Consome periodicamente a fila de entrega (etapa 1D): reivindica pendências,
 * renderiza o template pedido e publica no canal do servidor que pediu.
 * Uma falha em um item nunca impede os demais do mesmo ciclo.
 */
export function createDeliveryPoller(
  client: Client,
  database: DeliveryDatabasePort,
  intervalMs = 5000,
  webhooks: Pick<ReturnType<typeof createWebhookSender>, 'send'> = createWebhookSender(client),
): { stop(): Promise<void> } {
  let stopped = false;
  let cycleRunning = false;

  async function fail(delivery: PendingDelivery, errorCode: string): Promise<void> {
    log('error', 'delivery_failed', {
      id: delivery.id, guildId: delivery.guildId, channelId: delivery.channelId, errorCode,
    });
    try {
      await database.deliveries.markFailed(delivery.id, errorCode);
    } catch (error) {
      log('error', 'delivery_mark_failed_failed', {
        id: delivery.id, errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  async function deliverOne(delivery: PendingDelivery): Promise<void> {
    let channel;
    try {
      channel = await client.channels.fetch(delivery.channelId);
    } catch {
      channel = null;
    }
    if (!channel || !channel.isTextBased() || !isGuildSendableChannel(channel)) {
      await fail(delivery, !channel ? CHANNEL_NOT_FOUND : NOT_TEXT_CHANNEL);
      return;
    }
    if (channel.guildId !== delivery.guildId) {
      await fail(delivery, WRONG_GUILD);
      return;
    }

    // O site só confere a permissão de painel no login; o acesso ao canal é conferido aqui, na hora do envio.
    let member: GuildMember;
    try {
      member = await channel.guild.members.fetch(delivery.requestedBy);
    } catch {
      await fail(delivery, REQUESTER_NOT_FOUND);
      return;
    }
    if (!requesterCanSend(channel, member)) {
      await fail(delivery, REQUESTER_MISSING_PERMISSION);
      return;
    }

    // A fila é entrada não confiável: o nome e a foto do webhook são validados de novo aqui.
    const checked = delivery.webhook == null ? null : validateWebhookIdentity(delivery.webhook);
    if (checked !== null && !checked.ok) {
      await fail(delivery, INVALID_WEBHOOK);
      return;
    }
    const identity = checked?.ok ? checked.value : null;

    let template: MessageTemplate;
    if (delivery.content !== null) {
      // Entrega avulsa do painel: o conteúdo pedido é o template e as variáveis são do membro que pediu.
      // A fila é entrada não confiável: o conteúdo passa pelo motor de novo.
      const checkedContent = readStoredTemplate(delivery.content);
      if (!checkedContent) {
        await fail(delivery, INVALID_TEMPLATE);
        return;
      }
      template = checkedContent;
    } else {
      if (delivery.templateName === null) {
        await fail(delivery, TEMPLATE_NOT_FOUND);
        return;
      }
      const record = await database.templates.getTemplate(delivery.guildId, delivery.templateName);
      if (!record) {
        await fail(delivery, TEMPLATE_NOT_FOUND);
        return;
      }
      template = record.content;
    }

    let reply;
    try {
      // Sem usuário disparando, o bot faz esse papel, como no preview do site.
      const requester = delivery.content !== null ? member.user : client.user ?? undefined;
      const values = 'guild' in channel ? actionValuesFor(channel.guild, requester) : {};
      const roleGroups = database.roleGroups;
      const roleMenus = roleGroups ? await loadRoleMenuGroups(template, delivery.guildId, (guildId) => roleGroups.list(guildId)) : new Map();
      reply = toCommandReply(renderTemplate(template, ACTION_VARIABLES, values), roleMenus);
    } catch (error) {
      log('error', 'delivery_render_failed', {
        id: delivery.id,
        guildId: delivery.guildId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await fail(delivery, RENDER_FAILED);
      return;
    }
    // Teste avulso do painel notifica só quem pediu; template salvo não notifica ninguém.
    const allowedMentions = delivery.content !== null
      ? { parse: [] as const, users: [delivery.requestedBy] }
      : { parse: [] as const };
    const content = typeof reply === 'string'
      ? { content: reply, allowedMentions }
      : { ...reply, allowedMentions };

    try {
      if (identity === null) await channel.send(content);
      else await webhooks.send(channel, content, identity, delivery.requestedBy);
    } catch (error) {
      if (error instanceof WebhookSendError) await fail(delivery, error.code);
      else await fail(delivery, missingPermissionCode(error) ? MISSING_PERMISSION : SEND_FAILED);
      return;
    }

    try {
      await database.deliveries.markSent(delivery.id);
    } catch (error) {
      log('error', 'delivery_mark_sent_failed', {
        id: delivery.id, errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  // O ciclo em andamento, para o desligamento esperar ele terminar antes de fechar o banco.
  let current: Promise<void> | undefined;
  function tick(): Promise<void> {
    // Antes do READY (ou do login) os canais e servidores não estão em cache e o trabalho falharia à toa;
    // o próximo tick tenta de novo.
    if (stopped || cycleRunning || !client.isReady()) return Promise.resolve();
    current = cycle().finally(() => { current = undefined; });
    return current;
  }

  async function cycle(): Promise<void> {
    cycleRunning = true;
    try {
      const pending = await database.deliveries.claimPending(10);
      for (const delivery of pending) {
        // Uma entrega ruim não pode travar as demais do mesmo ciclo.
        try {
          await deliverOne(delivery);
        } catch (error) {
          await fail(delivery, SEND_FAILED).catch(() => {});
          log('error', 'delivery_cycle_item_failed', {
            id: delivery.id, errorName: error instanceof Error ? error.name : 'UnknownError',
          });
        }
      }
    } catch (error) {
      log('error', 'delivery_poll_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
    } finally {
      cycleRunning = false;
    }
  }

  // Primeiro ciclo imediato: não espera o bot ficar de braços cruzados até o primeiro intervalo.
  void tick();
  const timer = setInterval(() => { void tick(); }, intervalMs);

  return {
    async stop(): Promise<void> {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
}
