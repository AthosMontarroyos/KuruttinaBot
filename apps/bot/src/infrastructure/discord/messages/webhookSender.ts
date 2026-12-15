import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type GuildTextBasedChannel,
  type NewsChannel,
  type StageChannel,
  type TextChannel,
  type VoiceChannel,
  type Webhook,
  type WebhookMessageCreateOptions,
} from 'discord.js';
import type { WebhookIdentity } from '@kuruttina/message-templates';
import { ownActions as defaultOwnActions, type OwnActions } from '#bot/application/logs/ownActions.js';
import { log } from '#bot/infrastructure/logging/logger.js';

/** Nome do webhook que o bot cria no canal; o que aparece na mensagem vem do `username` de cada envio. */
const WEBHOOK_NAME = 'Kuruttina';
const WEBHOOK_REASON = 'Envio de mensagem pelo painel do site';
/** Erro de API "Unknown Webhook": o webhook em cache foi apagado no Discord. */
const UNKNOWN_WEBHOOK = 10015;
const CACHE_LIMIT = 200;

/** Códigos de falha gravados na fila (minúsculos, com `_`). */
export type WebhookFailure = 'webhook_unsupported_channel' | 'webhook_missing_permission' | 'webhook_failed';

/** Falha previsível do envio por webhook, com o código que vai para a fila. */
export class WebhookSendError extends Error {
  constructor(readonly code: WebhookFailure) {
    super(code);
    this.name = 'WebhookSendError';
  }
}

type WebhookHost = TextChannel | NewsChannel | VoiceChannel | StageChannel;

const HOST_TYPES = new Set<ChannelType>([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
]);

/** Canal dono do webhook: o próprio canal, ou o canal-pai quando o destino é uma thread. */
function hostOf(channel: GuildTextBasedChannel): { host: WebhookHost; threadId?: string } | null {
  const host = channel.isThread() ? channel.parent : channel;
  if (host === null || !HOST_TYPES.has(host.type)) return null;
  return channel.isThread() ? { host: host as WebhookHost, threadId: channel.id } : { host: host as WebhookHost };
}

function apiCode(error: unknown): unknown {
  return error !== null && typeof error === 'object' && 'code' in error ? (error as { code: unknown }).code : undefined;
}

/**
 * Envia mensagens por webhook. O bot cria (ou reaproveita) um webhook próprio no canal e guarda o objeto só em
 * memória: o token do webhook nunca vai para o banco, para log nem para resposta. Quem enviou por webhook não é
 * gerenciado como mensagem comum do bot; o painel avisa isso antes do envio.
 * O webhook criado fica no canal depois do envio (conta no limite de 15 por canal do Discord) e é reaproveitado
 * nos próximos; o log "Webhook criado" credita quem pediu o envio, não o bot.
 */
export function createWebhookSender(client: Client, own: Pick<OwnActions, 'recorderFor'> = defaultOwnActions): {
  send(channel: GuildTextBasedChannel, payload: WebhookMessageCreateOptions, identity: WebhookIdentity, requestedBy?: string): Promise<void>;
} {
  const cache = new Map<string, Webhook>();

  async function obtain(host: WebhookHost, fresh: boolean, requestedBy: string | undefined): Promise<Webhook> {
    const cached = fresh ? undefined : cache.get(host.id);
    if (cached) return cached;
    const me = host.guild.members.me;
    if (!me || !host.permissionsFor(me)?.has(PermissionFlagsBits.ManageWebhooks)) {
      throw new WebhookSendError('webhook_missing_permission');
    }
    const ownId = client.user?.id;
    const existing = (await host.fetchWebhooks()).find((hook) => hook.owner?.id === ownId && hook.token !== null);
    if (!existing && requestedBy !== undefined) own.recorderFor(host.guild.id, requestedBy).note('webhook_create', host.id);
    const webhook = existing ?? await host.createWebhook({ name: WEBHOOK_NAME, reason: WEBHOOK_REASON });
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(host.id, webhook);
    return webhook;
  }

  async function sendOnce(host: WebhookHost, fresh: boolean, options: WebhookMessageCreateOptions, requestedBy: string | undefined): Promise<void> {
    const webhook = await obtain(host, fresh, requestedBy);
    await webhook.send(options);
  }

  return {
    async send(channel, payload, identity, requestedBy) {
      const target = hostOf(channel);
      if (target === null) throw new WebhookSendError('webhook_unsupported_channel');
      const options: WebhookMessageCreateOptions = {
        ...payload,
        username: identity.name,
        ...(identity.avatarUrl === null ? {} : { avatarURL: identity.avatarUrl }),
        ...(target.threadId === undefined ? {} : { threadId: target.threadId }),
      };
      try {
        try {
          await sendOnce(target.host, false, options, requestedBy);
        } catch (error) {
          // Webhook apagado no Discord depois de guardado em cache: busca ou cria de novo, uma vez.
          if (apiCode(error) !== UNKNOWN_WEBHOOK) throw error;
          cache.delete(target.host.id);
          await sendOnce(target.host, true, options, requestedBy);
        }
      } catch (error) {
        if (error instanceof WebhookSendError) throw error;
        const code = apiCode(error);
        const failure: WebhookFailure = code === 50013 || code === 50001 ? 'webhook_missing_permission' : 'webhook_failed';
        // Só o código numérico da API e o nome do erro: a mensagem do Discord pode trazer a URL com o token.
        log('warn', 'webhook_send_failed', {
          guildId: target.host.guild.id,
          channelId: channel.id,
          failure,
          apiCode: typeof code === 'number' ? code : null,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
        throw new WebhookSendError(failure);
      }
    },
  };
}
