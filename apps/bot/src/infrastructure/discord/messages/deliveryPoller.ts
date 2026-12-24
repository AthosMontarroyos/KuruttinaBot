import { PermissionFlagsBits, type Channel, type Client, type GuildMember, type GuildTextBasedChannel } from 'discord.js';
import { ACTION_VARIABLES, readStoredTemplate, renderTemplate, validateWebhookIdentity, type MessageTemplate } from '@kuruttina/message-templates';
import { log } from '#bot/infrastructure/logging/logger.js';
import { actionValuesFor } from './actionValues.js';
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
  // Envio de template salvo pela aba Enviar: o resultado (ID da mensagem e conteúdo enviado) vai para a aba Enviadas.
  readonly tracked?: boolean;
}

/** Edição pedida pela aba Enviadas, como devolvida por `database.deliveries.claimPendingEdits`. */
interface PendingEdit {
  readonly id: number;
  // `edit` troca o conteúdo; `delete` apaga a mensagem; `forget` só confere que ela sumiu e tira da aba Enviadas.
  readonly action: 'edit' | 'delete' | 'forget';
  readonly guildId: string;
  readonly channelId: string;
  // `null` quando a entrega já saiu da aba Enviadas (a mensagem não existe mais).
  readonly messageId: string | null;
  // ID do webhook que enviou a mensagem; `null` quando quem enviou foi o próprio bot.
  readonly webhookId: string | null;
  readonly content: unknown;
  readonly requestedBy: string;
}

/** Porta mínima consumida pelo poller: a fila de entregas e a leitura de templates. */
export interface DeliveryDatabasePort {
  readonly deliveries: {
    claimPending(limit?: number): Promise<readonly PendingDelivery[]>;
    markSent(id: number, result?: { messageId: string; webhookId: string | null; sentContent: unknown }): Promise<boolean>;
    markFailed(id: number, errorCode: string): Promise<boolean>;
    claimPendingEdits(limit?: number): Promise<readonly PendingEdit[]>;
    markEditApplied(id: number): Promise<boolean>;
    markEditFailed(id: number, errorCode: string): Promise<boolean>;
  };
  readonly templates: {
    getTemplate(guildId: string, name: string): Promise<{ content: MessageTemplate } | null>;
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
const MESSAGE_NOT_FOUND = 'message_not_found';
const NOT_EDITABLE = 'not_editable';
const EDIT_FAILED = 'edit_failed';
/** Erro de API "Unknown Message": a mensagem foi apagada no Discord. */
const UNKNOWN_MESSAGE_API_CODE = 10008;
/** Erro de API "Unknown Channel": o canal foi apagado. */
const UNKNOWN_CHANNEL_API_CODE = 10003;

/** Discord reporta permissão insuficiente com esses códigos de erro de API. */
const MISSING_PERMISSION_API_CODES = new Set([50001, 50013]);

function apiCodeOf(error: unknown): unknown {
  return error !== null && typeof error === 'object' && 'code' in error ? (error as { code: unknown }).code : undefined;
}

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
  webhooks: Pick<ReturnType<typeof createWebhookSender>, 'send' | 'edit' | 'remove'> = createWebhookSender(client),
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
      reply = toCommandReply(renderTemplate(template, ACTION_VARIABLES, values));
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

    let sent: { messageId: string | null; webhookId: string | null };
    try {
      if (identity === null) {
        const message = await channel.send(content);
        sent = { messageId: typeof message?.id === 'string' ? message.id : null, webhookId: null };
      } else {
        sent = await webhooks.send(channel, content, identity, delivery.requestedBy);
      }
    } catch (error) {
      if (error instanceof WebhookSendError) await fail(delivery, error.code);
      else await fail(delivery, missingPermissionCode(error) ? MISSING_PERMISSION : SEND_FAILED);
      return;
    }

    try {
      // Só o envio de template salvo é registrado para a aba Enviadas: guarda o template como foi enviado
      // (antes de trocar as variáveis), que é o que o editor abre ao editar a mensagem.
      if (delivery.tracked === true && sent.messageId !== null) {
        await database.deliveries.markSent(delivery.id, { messageId: sent.messageId, webhookId: sent.webhookId, sentContent: template });
      } else {
        await database.deliveries.markSent(delivery.id);
      }
    } catch (error) {
      log('error', 'delivery_mark_sent_failed', {
        id: delivery.id, errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  async function failEdit(edit: PendingEdit, errorCode: string): Promise<void> {
    log('error', 'message_edit_failed', { id: edit.id, guildId: edit.guildId, channelId: edit.channelId, errorCode });
    try {
      await database.deliveries.markEditFailed(edit.id, errorCode);
    } catch (error) {
      log('error', 'message_edit_mark_failed_failed', { id: edit.id, errorName: error instanceof Error ? error.name : 'UnknownError' });
    }
  }

  /**
   * Aplica no Discord uma edição pedida pela aba Enviadas. As mesmas regras do envio valem na hora de editar: quem pediu
   * precisa ver o canal e poder falar nele. Mensagem de webhook só é editada pelo webhook que a enviou (mesmo ID).
   */
  async function applyEdit(edit: PendingEdit): Promise<void> {
    if (edit.messageId === null) {
      // A entrega já saiu da aba (a mensagem ou o canal sumiu no Discord): apagar e esquecer têm o que queriam.
      if (edit.action === 'edit') await failEdit(edit, MESSAGE_NOT_FOUND);
      else await finishRemoval(edit);
      return;
    }
    if (edit.action === 'forget') {
      await forgetIfGone(edit, edit.messageId);
      return;
    }
    let channel;
    try {
      channel = await client.channels.fetch(edit.channelId);
    } catch {
      channel = null;
    }
    if (!channel || !channel.isTextBased() || !isGuildSendableChannel(channel)) {
      await failEdit(edit, !channel ? CHANNEL_NOT_FOUND : NOT_TEXT_CHANNEL);
      return;
    }
    if (channel.guildId !== edit.guildId) {
      await failEdit(edit, WRONG_GUILD);
      return;
    }
    let member: GuildMember;
    try {
      member = await channel.guild.members.fetch(edit.requestedBy);
    } catch {
      await failEdit(edit, REQUESTER_NOT_FOUND);
      return;
    }
    if (!requesterCanSend(channel, member)) {
      await failEdit(edit, REQUESTER_MISSING_PERMISSION);
      return;
    }
    if (edit.action === 'delete') {
      await removeMessage(edit, channel, edit.messageId);
      return;
    }
    // A fila é entrada não confiável: o conteúdo passa pelo motor de novo.
    const template = readStoredTemplate(edit.content);
    if (!template) {
      await failEdit(edit, INVALID_TEMPLATE);
      return;
    }
    let payload;
    try {
      const values = actionValuesFor(channel.guild, client.user ?? undefined);
      const reply = toCommandReply(renderTemplate(template, ACTION_VARIABLES, values));
      // Editar troca a mensagem inteira: o que saiu do modelo (texto, embeds, botões) precisa ser limpo de verdade.
      payload = typeof reply === 'string'
        ? { content: reply, embeds: [], components: [], allowedMentions: { parse: [] as const } }
        : { content: reply.content ?? '', embeds: reply.embeds, components: reply.components ?? [], allowedMentions: { parse: [] as const } };
    } catch (error) {
      log('error', 'message_edit_render_failed', { id: edit.id, guildId: edit.guildId, errorName: error instanceof Error ? error.name : 'UnknownError' });
      await failEdit(edit, RENDER_FAILED);
      return;
    }
    try {
      if (edit.webhookId !== null) {
        await webhooks.edit(channel, { webhookId: edit.webhookId, messageId: edit.messageId }, payload);
      } else {
        const message = await channel.messages.fetch(edit.messageId);
        // Só mensagens do próprio bot: o Discord nem deixaria editar as de outras pessoas.
        if (message.author.id !== client.user?.id) {
          await failEdit(edit, NOT_EDITABLE);
          return;
        }
        await message.edit(payload);
      }
    } catch (error) {
      if (error instanceof WebhookSendError) await failEdit(edit, error.code);
      else if (apiCodeOf(error) === UNKNOWN_MESSAGE_API_CODE) await failEdit(edit, MESSAGE_NOT_FOUND);
      else await failEdit(edit, missingPermissionCode(error) ? MISSING_PERMISSION : EDIT_FAILED);
      return;
    }
    try {
      await database.deliveries.markEditApplied(edit.id);
    } catch (error) {
      log('error', 'message_edit_mark_applied_failed', { id: edit.id, errorName: error instanceof Error ? error.name : 'UnknownError' });
    }
  }

  /** Mensagem que o Discord diz não existir mais (ou canal sumido). */
  function goneError(error: unknown): boolean {
    const code = apiCodeOf(error);
    return code === UNKNOWN_MESSAGE_API_CODE || code === UNKNOWN_CHANNEL_API_CODE;
  }

  async function finishRemoval(edit: PendingEdit): Promise<void> {
    try {
      await database.deliveries.markEditApplied(edit.id);
    } catch (error) {
      log('error', 'message_edit_mark_applied_failed', { id: edit.id, errorName: error instanceof Error ? error.name : 'UnknownError' });
    }
  }

  /** Apaga a mensagem no Discord. Já apagada conta como feito: o objetivo (sumir da lista) é o mesmo. */
  async function removeMessage(edit: PendingEdit, channel: GuildTextBasedChannel, messageId: string): Promise<void> {
    try {
      if (edit.webhookId !== null) {
        try {
          await webhooks.remove(channel, { webhookId: edit.webhookId, messageId });
        } catch (error) {
          if (!(error instanceof WebhookSendError && error.code === MESSAGE_NOT_FOUND)) throw error;
        }
      } else {
        const message = await channel.messages.fetch(messageId);
        if (message.author.id !== client.user?.id) {
          await failEdit(edit, NOT_EDITABLE);
          return;
        }
        await message.delete();
      }
    } catch (error) {
      if (error instanceof WebhookSendError) await failEdit(edit, error.code);
      else if (!goneError(error)) {
        await failEdit(edit, missingPermissionCode(error) ? MISSING_PERMISSION : EDIT_FAILED);
        return;
      }
      else { await finishRemoval(edit); return; }
      return;
    }
    await finishRemoval(edit);
  }

  /** O site viu a mensagem sumida: o bot confere de novo antes de tirá-la da lista. Qualquer dúvida mantém a entrega. */
  async function forgetIfGone(edit: PendingEdit, messageId: string): Promise<void> {
    let gone = false;
    try {
      const channel = await client.channels.fetch(edit.channelId);
      if (!channel) gone = true;
      else if (channel.isTextBased() && isGuildSendableChannel(channel) && channel.guildId === edit.guildId) {
        await channel.messages.fetch(messageId);
      }
    } catch (error) {
      gone = goneError(error);
    }
    if (!gone) {
      await failEdit(edit, 'still_exists');
      return;
    }
    await finishRemoval(edit);
  }

  async function editCycle(): Promise<void> {
    const edits = await database.deliveries.claimPendingEdits(10);
    for (const edit of edits) {
      try {
        await applyEdit(edit);
      } catch (error) {
        await failEdit(edit, EDIT_FAILED).catch(() => {});
        log('error', 'message_edit_item_failed', { id: edit.id, errorName: error instanceof Error ? error.name : 'UnknownError' });
      }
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
    }
    try {
      await editCycle();
    } catch (error) {
      log('error', 'message_edit_poll_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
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
