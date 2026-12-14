import {
  ChannelType, Events, PermissionFlagsBits,
  type Channel, type Client, type Guild, type GuildBan, type GuildChannel, type GuildEmoji, type GuildMember, type GuildSoundboardSound, type GuildTextBasedChannel, type Invite,
  type Message, type NonThreadGuildBasedChannel, type PartialGuildMember, type PartialMessage, type PartialSoundboardSound, type PartialUser, type ReadonlyCollection, type Role, type Sticker, type User, type VoiceState,
} from 'discord.js';
import type { LogConfig } from '#bot/application/logs/config.js';
import type { LogResolver } from '#bot/application/logs/resolver.js';
import { describeGuildSettings } from '#bot/application/logs/guildSettings.js';
import type { LogActor, LogCandidate, LogImages } from '#bot/application/logs/types.js';
import type { AttachmentCopier } from '#bot/infrastructure/discord/logs/attachmentCopier.js';
import { overwriteChanges, rolePermissionChanges } from '#bot/infrastructure/discord/logs/permissionNames.js';
import { log } from '#bot/infrastructure/logging/logger.js';

const user = (id: string): LogActor => ({ kind: 'user', id });
const mention = (id: string): string => `<@${id}>`;
const IMAGE_OPTIONS = { size: 512, extension: 'png' } as const;
/** Link para a imagem no texto do log, ou o que vale quando não há imagem. */
const picture = (url: string | null | undefined, none: string): string => (url ? `[Ver imagem](${url})` : none);
const imagesOf = (before: string | null | undefined, after: string | null | undefined): LogImages => ({ ...(after ? { image: after } : {}), ...(before ? { thumbnail: before } : {}) });
const channelMention = (id: string): string => `<#${id}>`;
const roleMention = (id: string): string => `<@&${id}>`;
const relative = (timestamp: number): string => `<t:${Math.floor(timestamp / 1000)}:R>`;
const absolute = (timestamp: number): string => `<t:${Math.floor(timestamp / 1000)}:f>`;
const hex = (color: number): string => (color === 0 ? 'Padrão' : `#${color.toString(16).padStart(6, '0')}`);

const CHANNEL_TYPES: Readonly<Partial<Record<ChannelType, string>>> = {
  [ChannelType.GuildText]: 'Texto', [ChannelType.GuildVoice]: 'Voz', [ChannelType.GuildCategory]: 'Categoria',
  [ChannelType.GuildAnnouncement]: 'Anúncios', [ChannelType.GuildStageVoice]: 'Palco', [ChannelType.GuildForum]: 'Fórum',
  [ChannelType.GuildMedia]: 'Mídia',
};
const channelType = (channel: { type: ChannelType }): string => CHANNEL_TYPES[channel.type] ?? 'Canal';

/** Linha "Campo: antes → depois" quando o valor mudou. */
function change(label: string, before: unknown, after: unknown): string | undefined {
  const show = (value: unknown): string => (value === null || value === undefined || value === '' ? 'nenhum' : typeof value === 'boolean' ? (value ? 'sim' : 'não') : String(value));
  return before === after ? undefined : `${label}: ${show(before)} → ${show(after)}`;
}
const present = (lines: ReadonlyArray<string | undefined>): string[] => lines.filter((line): line is string => line !== undefined);

/**
 * Registra no Gateway os eventos que viram logs do servidor. Cada tratador só descreve o fato
 * (candidato); quem decide qual log é o certo é o resolvedor. Nunca lança: falha vira linha no
 * logger interno, sem conteúdo nem nomes.
 */
export function registerLogEvents(client: Client, resolver: LogResolver, config: LogConfig, attachments: AttachmentCopier): void {
  function submit(candidate: LogCandidate): void {
    // Servidor sem nenhum log ligado não gasta janela de espera nem consulta ao audit log.
    void config.isActive(candidate.guildId).then((active) => { if (active) resolver.submit(candidate); }).catch(() => undefined);
  }

  /** Executa o tratador de um evento, isolando falha para não derrubar os demais. */
  function on<Args extends unknown[]>(event: string, handler: (...args: Args) => void): void {
    client.on(event, (...args: unknown[]) => {
      try {
        handler(...(args as Args));
      } catch (error: unknown) {
        log('error', 'log_event_failed', { event, errorName: error instanceof Error ? error.name : 'UnknownError' });
      }
    });
  }

  const base = (key: LogCandidate['key'], guildId: string, extra: Omit<LogCandidate, 'key' | 'guildId' | 'at'>): LogCandidate => ({ key, guildId, at: Date.now(), ...extra });

  // O Discord não avisa quando um castigo termina sozinho: o bot marca o fim de cada castigo que vê e avisa na hora.
  const timeoutTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const expiredAt = new Map<string, number>();
  const timeoutKey = (guildId: string, memberId: string): string => `${guildId}:${memberId}`;

  function unwatchTimeout(guildId: string, memberId: string): void {
    const key = timeoutKey(guildId, memberId);
    const timer = timeoutTimers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    timeoutTimers.delete(key);
  }

  function watchTimeout(guildId: string, memberId: string, until: number): void {
    unwatchTimeout(guildId, memberId);
    const key = timeoutKey(guildId, memberId);
    const wait = until - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      timeoutTimers.delete(key);
      if (Date.now() < until) { watchTimeout(guildId, memberId, until); return; }
      // O castigo foi trocado ou removido sem o bot ver: outro agendamento (ou nenhum) já cuida disso.
      const current = client.guilds.cache.get(guildId)?.members.cache.get(memberId)?.communicationDisabledUntilTimestamp;
      if (current !== undefined && current !== until) return;
      expiredAt.set(key, Date.now());
      for (const [id, at] of expiredAt) if (Date.now() - at > 60_000) expiredAt.delete(id);
      submit(base('moderation.timeout_expired', guildId, { subjectId: memberId, actor: user(memberId), values: { member: mention(memberId) }, footer: `ID do membro: ${memberId}` }));
    // setTimeout aceita no máximo ~24,8 dias; o castigo vai até 28, então espera em etapas.
    }, Math.min(wait + 500, 2_147_000_000));
    timer.unref();
    timeoutTimers.set(key, timer);
  }

  // Convites: o evento de exclusão não traz prazo nem limite de usos, então o bot guarda os dos convites que conhece.
  const knownInvites = new Map<string, { expiresAt: number | null; maxUses: number | null }>();
  const inviteKey = (guildId: string, code: string): string => `${guildId}:${code}`;
  function rememberInvite(invite: Invite): void {
    const guildId = invite.guild?.id;
    if (!guildId) return;
    if (knownInvites.size >= 5_000) {
      const oldest = knownInvites.keys().next().value;
      if (oldest !== undefined) knownInvites.delete(oldest);
    }
    knownInvites.set(inviteKey(guildId, invite.code), { expiresAt: invite.expiresTimestamp ?? null, maxUses: invite.maxUses ? invite.maxUses : null });
  }
  // Convites que já existiam quando o bot ligou (só onde ele pode listá-los).
  client.once(Events.ClientReady, () => {
    for (const guild of client.guilds.cache.values()) {
      if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) continue;
      void guild.invites.fetch().then((invites) => { for (const invite of invites.values()) rememberInvite(invite); }).catch(() => undefined);
    }
  });

  // Castigos que já estavam em andamento quando o bot ligou (só os membros que o bot tem em memória).
  client.once(Events.ClientReady, () => {
    for (const guild of client.guilds.cache.values()) {
      for (const member of guild.members.cache.values()) {
        const until = member.communicationDisabledUntilTimestamp;
        if (until !== null && until > Date.now()) watchTimeout(guild.id, member.id, until);
      }
    }
  });

  // Membros e moderação
  on(Events.GuildMemberAdd, (member: GuildMember) => {
    const app = member.user.bot;
    submit(base(app ? 'app.add' : 'member.join', member.guild.id, {
      subjectId: member.id,
      ...(app ? {} : { actor: user(member.id) }),
      values: { member: mention(member.id), accountAge: relative(member.user.createdTimestamp), memberCount: String(member.guild.memberCount) },
      footer: `ID do ${app ? 'aplicativo' : 'membro'}: ${member.id}`,
    }));
  });

  on(Events.GuildMemberRemove, (member: GuildMember | PartialGuildMember) => {
    unwatchTimeout(member.guild.id, member.id);
    const app = member.user.bot;
    const roles = [...member.roles.cache.values()].filter((role) => role.id !== member.guild.id).map((role) => roleMention(role.id)).join(' ');
    submit(base(app ? 'app.remove' : 'member.leave', member.guild.id, {
      subjectId: member.id,
      ...(app ? {} : { actor: user(member.id) }),
      values: { member: mention(member.id), ...(member.joinedTimestamp ? { joinedAt: relative(member.joinedTimestamp) } : {}), ...(roles ? { roles } : {}) },
      footer: `ID do ${app ? 'aplicativo' : 'membro'}: ${member.id}`,
    }));
  });

  on(Events.GuildMemberUpdate, (before: GuildMember | PartialGuildMember, after: GuildMember) => {
    const guildId = after.guild.id;
    const common = { subjectId: after.id, footer: `ID do membro: ${after.id}` };
    const member = mention(after.id);
    if (!before.partial) {
      if (before.nickname !== after.nickname) {
        const key = before.nickname === null ? 'member.nickname_set' : after.nickname === null ? 'member.nickname_reset' : 'member.nickname_changed';
        submit(base(key, guildId, { ...common, values: { member, ...(before.nickname ? { before: before.nickname } : {}), ...(after.nickname ? { after: after.nickname } : {}) } }));
      }
      for (const role of after.roles.cache.values()) {
        if (before.roles.cache.has(role.id)) continue;
        submit(base('member.role_add', guildId, { ...common, roleId: role.id, values: { member, role: roleMention(role.id) }, meta: { managed: role.managed } }));
      }
      for (const role of before.roles.cache.values()) {
        if (after.roles.cache.has(role.id)) continue;
        submit(base('member.role_remove', guildId, { ...common, roleId: role.id, values: { member, role: roleMention(role.id) }, meta: { managed: role.managed } }));
      }
    }
    if (!before.partial) {
      // Perfil do servidor (Nitro): separado do perfil global, que o usuário muda em todos os servidores de uma vez.
      if (before.avatar !== after.avatar) {
        const [was, now] = [before.avatarURL(IMAGE_OPTIONS), after.avatarURL(IMAGE_OPTIONS)];
        submit(base('member.server_avatar_update', guildId, { ...common, actor: user(after.id), values: { member, before: picture(was, 'Nenhuma (usava a foto global)'), after: picture(now, 'Nenhuma (volta a usar a foto global)') }, images: imagesOf(was, now) }));
      }
      if (before.banner !== after.banner) {
        const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
        submit(base('member.server_banner_update', guildId, { ...common, actor: user(after.id), values: { member, before: picture(was, 'Nenhum (usava o banner global)'), after: picture(now, 'Nenhum (volta a usar o banner global)') }, images: imagesOf(was, now) }));
      }
      if (before.premiumSinceTimestamp === null && after.premiumSinceTimestamp !== null) {
        submit(base('member.boost_start', guildId, { ...common, actor: user(after.id), values: { member, boosts: String(after.guild.premiumSubscriptionCount ?? 0) } }));
      } else if (before.premiumSinceTimestamp !== null && after.premiumSinceTimestamp === null) {
        submit(base('member.boost_end', guildId, { ...common, actor: user(after.id), values: { member, boosts: String(after.guild.premiumSubscriptionCount ?? 0) } }));
      }
    }
    const was = before.communicationDisabledUntilTimestamp;
    const now = after.communicationDisabledUntilTimestamp;
    if (now !== null && now > Date.now() && now !== was) {
      watchTimeout(guildId, after.id, now);
      submit(base('moderation.timeout', guildId, { ...common, values: { member, until: `${absolute(now)} (${relative(now)})` } }));
    } else if (was !== null && now === null) {
      unwatchTimeout(guildId, after.id);
      // O aviso de fim já saiu pelo agendador: o evento do Gateway que confirma o fim não vira um segundo log.
      const alreadyExpired = Date.now() - (expiredAt.get(timeoutKey(guildId, after.id)) ?? 0) < 60_000 && was <= Date.now() + 2_000;
      if (!alreadyExpired) submit(base('moderation.untimeout', guildId, { ...common, actor: user(after.id), values: { member }, meta: { previousUntil: was } }));
    }
  });

  // Perfil global: muda para o usuário em todos os servidores, então o log sai em cada servidor onde ele está.
  on(Events.UserUpdate, (before: User | PartialUser, after: User) => {
    if (before.partial) return;
    const guilds = [...client.guilds.cache.values()].filter((guild) => guild.members.cache.has(after.id));
    if (guilds.length === 0) return;
    const common = { subjectId: after.id, actor: user(after.id), footer: `ID do usuário: ${after.id}` };
    const member = mention(after.id);
    const emit = (key: LogCandidate['key'], extra: Omit<LogCandidate, 'key' | 'guildId' | 'at'>): void => {
      for (const guild of guilds) submit(base(key, guild.id, extra));
    };
    if (before.avatar !== after.avatar) {
      const [was, now] = [before.avatarURL(IMAGE_OPTIONS), after.avatarURL(IMAGE_OPTIONS)];
      emit('member.avatar_update', { ...common, values: { member, before: picture(was, 'Nenhuma (foto padrão)'), after: picture(now, 'Nenhuma (foto padrão)') }, images: imagesOf(was, now) });
    }
    // O banner global só chega quando o Discord o inclui no evento; sem o dado dos dois lados não há como comparar.
    if (before.banner !== undefined && after.banner !== undefined && before.banner !== after.banner) {
      const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
      emit('member.banner_update', { ...common, values: { member, before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) });
    }
    const changes = [
      ...(before.username !== after.username ? [`Nome de usuário: ${before.username} → ${after.username}`] : []),
      ...(before.globalName !== after.globalName ? [`Nome de exibição: ${before.globalName ?? 'nenhum'} → ${after.globalName ?? 'nenhum'}`] : []),
    ];
    if (changes.length > 0) emit('member.name_update', { ...common, values: { member, changes: changes.join('\n') } });
  });

  // Servidor: um log por assunto (nome, foto, banner...), cada um com antes e depois.
  on(Events.GuildUpdate, (before: Guild, after: Guild) => {
    const guildId = after.id;
    const common = { footer: `ID do servidor: ${guildId}` };
    if (before.name !== after.name) submit(base('server.name_update', guildId, { ...common, values: { before: before.name, after: after.name } }));
    if (before.icon !== after.icon) {
      const [was, now] = [before.iconURL(IMAGE_OPTIONS), after.iconURL(IMAGE_OPTIONS)];
      submit(base('server.icon_update', guildId, { ...common, values: { before: picture(was, 'Nenhuma'), after: picture(now, 'Nenhuma') }, images: imagesOf(was, now) }));
    }
    if (before.banner !== after.banner) {
      const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
      submit(base('server.banner_update', guildId, { ...common, values: { before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) }));
    }
    if (before.splash !== after.splash) {
      const [was, now] = [before.splashURL(IMAGE_OPTIONS), after.splashURL(IMAGE_OPTIONS)];
      submit(base('server.splash_update', guildId, { ...common, values: { before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) }));
    }
    if (before.description !== after.description) {
      submit(base('server.description_update', guildId, { ...common, values: { before: before.description || 'Sem descrição', after: after.description || 'Sem descrição' } }));
    }
    const changes = describeGuildSettings(before, after);
    if (changes) submit(base('server.update', guildId, { ...common, values: { changes } }));
  });

  on(Events.GuildBanAdd, (ban: GuildBan) => {
    submit(base('moderation.ban', ban.guild.id, { subjectId: ban.user.id, values: { member: mention(ban.user.id), ...(ban.reason ? { reason: ban.reason } : {}) }, footer: `ID do usuário: ${ban.user.id}` }));
  });
  on(Events.GuildBanRemove, (ban: GuildBan) => {
    submit(base('moderation.unban', ban.guild.id, { subjectId: ban.user.id, values: { member: mention(ban.user.id) }, footer: `ID do usuário: ${ban.user.id}` }));
  });

  // Mensagens
  on(Events.MessageDelete, (message: Message | PartialMessage) => {
    if (!message.guildId || message.author?.id === client.user?.id) return;
    const guildId = message.guildId;
    const at = Date.now();
    const channelOfMessage = message.channelId;
    const content = message.partial ? 'Conteúdo indisponível' : message.content === '' ? 'Sem texto' : message.content;
    const reference = message.reference?.messageId;
    const replyLink = reference ? `[Ir para a mensagem](https://discord.com/channels/${guildId}/${message.reference?.channelId ?? message.channelId}/${reference})` : undefined;
    void (async () => {
      // Apagar um log do próprio bot não gera outro log. Mensagem do bot já é ignorada acima; num canal de log, a que
      // chega sem autor é um log que saiu do cache. A de outra pessoa continua sendo registrada.
      if (!message.author && await config.isLogChannel(guildId, channelOfMessage)) return;
      // As imagens são copiadas agora, antes que o arquivo suma, e seguem só no log; nada fica guardado.
      const kept = await attachments.collect(message);
      const replyTo = replyLink ? await describeReply(message, replyLink) : undefined;
      submit({
        ...base('message.delete', guildId, {
          ...(message.author ? { subjectId: message.author.id, actor: user(message.author.id) } : {}),
          channelId: message.channelId,
          values: {
            ...(message.author ? { author: mention(message.author.id) } : {}),
            channel: channelMention(message.channelId),
            content,
            ...(replyTo ? { replyTo } : {}),
            ...(kept.description ? { attachments: kept.description } : {}),
          },
          footer: `ID da mensagem: ${message.id}`,
          ...(kept.files.length > 0 ? { files: kept.files } : {}),
        }),
        at,
      });
    })().catch(() => log('error', 'log_event_failed', { event: Events.MessageDelete, errorName: 'AttachmentCollectFailed' }));
  });

  /**
   * "Em resposta a": autor e trecho da mensagem respondida, com o link. Vem do cache ou de uma busca curta; se a
   * mensagem original já sumiu ou o Discord demora, fica só o link. Nunca lança nem atrasa o log por mais de 1,5 s.
   */
  async function describeReply(message: Message | PartialMessage, link: string): Promise<string> {
    try {
      const referenceId = message.reference?.messageId;
      if (!referenceId) return link;
      const cached = message.channel?.messages?.cache?.get(referenceId);
      const original = cached ?? await Promise.race([
        message.fetchReference(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500)),
      ]);
      if (!original) return link;
      const text = original.content.replace(/\s+/gu, ' ').trim();
      const quoted = text ? (text.length > 200 ? `${text.slice(0, 199)}…` : text) : original.attachments.size > 0 || original.stickers.size > 0 ? '(sem texto, só anexo ou figurinha)' : '(sem texto)';
      return `${original.author ? `${mention(original.author.id)}: ` : ''}${quoted}\n${link}`;
    } catch {
      return link;
    }
  }

  on(Events.MessageUpdate, (before: Message | PartialMessage, after: Message | PartialMessage) => {
    if (!after.guildId || after.author?.bot || before.content === null || after.content === null || before.content === after.content) return;
    submit(base('message.edit', after.guildId, {
      ...(after.author ? { subjectId: after.author.id, actor: user(after.author.id) } : {}),
      channelId: after.channelId,
      values: { ...(after.author ? { author: mention(after.author.id) } : {}), channel: channelMention(after.channelId), before: before.content || 'Sem texto', after: after.content || 'Sem texto', link: after.url },
      footer: `ID da mensagem: ${after.id}`,
    }));
  });

  on(Events.MessageBulkDelete, (messages: ReadonlyCollection<string, Message | PartialMessage>, channel: GuildTextBasedChannel) => {
    // Num canal de log, limpar só logs do bot (ou de mensagens sem autor conhecido) não vira outro log.
    const onlyOwn = messages.every((message) => !message.author || message.author.id === client.user?.id);
    if (!onlyOwn) { bulkDeleted(messages, channel); return; }
    void config.isLogChannel(channel.guildId, channel.id).then((isLog) => { if (!isLog) bulkDeleted(messages, channel); }).catch(() => undefined);
  });
  function bulkDeleted(messages: ReadonlyCollection<string, Message | PartialMessage>, channel: GuildTextBasedChannel): void {
    const cached = messages.filter((message) => !message.partial).size;
    submit(base('message.bulk_delete', channel.guildId, { channelId: channel.id, values: { channel: channelMention(channel.id), count: String(messages.size), cached: String(cached) }, footer: `ID do canal: ${channel.id}` }));
  }

  // Voz
  on(Events.VoiceStateUpdate, (before: VoiceState, after: VoiceState) => {
    const guildId = after.guild.id;
    const memberId = after.id;
    const member = mention(memberId);
    const common = { subjectId: memberId, footer: `ID do membro: ${memberId}` };
    const self = { actor: user(memberId) };
    const channelId = after.channelId ?? before.channelId ?? undefined;
    if (before.channelId === null && after.channelId !== null) {
      submit(base('voice.join', guildId, { ...common, ...self, channelId: after.channelId, values: { member, channel: channelMention(after.channelId) } }));
    } else if (before.channelId !== null && after.channelId === null) {
      submit(base('voice.leave', guildId, { ...common, ...self, channelId: before.channelId, values: { member, channel: channelMention(before.channelId) } }));
    } else if (before.channelId !== after.channelId && before.channelId !== null && after.channelId !== null) {
      submit(base('voice.move', guildId, { ...common, ...self, channelId: after.channelId, values: { member, from: channelMention(before.channelId), to: channelMention(after.channelId) } }));
    }
    // Silêncio imposto por moderador. O silêncio que o próprio membro escolhe não gera log. Ao entrar ou sair da call o
    // estado anterior (ou o novo) vem vazio, e isso não é mudança de silêncio.
    const inCall = before.channelId !== null && after.channelId !== null;
    if (inCall && before.serverMute !== after.serverMute && channelId) {
      submit(base(after.serverMute ? 'voice.muted' : 'voice.unmuted', guildId, { ...common, channelId, values: { member, channel: channelMention(channelId) } }));
    }
    if (inCall && before.serverDeaf !== after.serverDeaf && channelId) {
      submit(base(after.serverDeaf ? 'voice.deafened' : 'voice.undeafened', guildId, { ...common, channelId, values: { member, channel: channelMention(channelId) } }));
    }
    // Silêncio que o próprio membro escolhe: serve para tirar dúvida de "eu estava mutado". Desativar o áudio já
    // silencia o microfone no cliente do Discord; o aviso do microfone na mesma mudança não vira um segundo log.
    const selfDeafChanged = inCall && Boolean(before.selfDeaf) !== Boolean(after.selfDeaf);
    if (selfDeafChanged && channelId) {
      submit(base(after.selfDeaf ? 'voice.self_deafened' : 'voice.self_undeafened', guildId, { ...common, ...self, channelId, values: { member, channel: channelMention(channelId) } }));
    }
    if (inCall && !selfDeafChanged && Boolean(before.selfMute) !== Boolean(after.selfMute) && channelId) {
      submit(base(after.selfMute ? 'voice.self_muted' : 'voice.self_unmuted', guildId, { ...common, ...self, channelId, values: { member, channel: channelMention(channelId) } }));
    }
    if (Boolean(before.streaming) !== Boolean(after.streaming) && channelId) {
      submit(base(after.streaming ? 'voice.stream_start' : 'voice.stream_stop', guildId, { ...common, ...self, channelId, values: { member, channel: channelMention(channelId) } }));
    }
    if (after.channel?.type === ChannelType.GuildStageVoice && before.channelId === after.channelId && before.suppress !== after.suppress) {
      const stage = channelMention(after.channelId ?? '');
      if (before.suppress && !after.suppress) {
        // Quem pediu a palavra e foi aceito foi autorizado; quem subiu sem pedir foi convidado ou é moderador.
        const authorized = before.requestToSpeakTimestamp !== null;
        submit(base(authorized ? 'voice.stage_authorized' : 'voice.stage_join', guildId, { ...common, ...(authorized ? {} : self), channelId: after.channelId ?? '', values: { member, channel: stage } }));
      } else if (!before.suppress && after.suppress) {
        submit(base('voice.stage_leave', guildId, { ...common, ...self, channelId: after.channelId ?? '', values: { member, channel: stage } }));
      }
    }
  });

  // Canais
  const parentName = (channel: GuildChannel | NonThreadGuildBasedChannel): string => ('parent' in channel && channel.parent ? channel.parent.name : '');
  on(Events.ChannelCreate, (channel: GuildChannel) => {
    submit(base('channel.create', channel.guildId, { channelId: channel.id, values: { channel: channelMention(channel.id), name: channel.name, type: channelType(channel), parent: parentName(channel) }, footer: `ID do canal: ${channel.id}` }));
  });
  on(Events.ChannelDelete, (channel: Channel) => {
    if (channel.isDMBased() || channel.isThread()) return;
    submit(base('channel.delete', channel.guildId, { channelId: channel.id, values: { name: channel.name, type: channelType(channel), parent: parentName(channel) }, footer: `ID do canal: ${channel.id}` }));
  });
  on(Events.ChannelUpdate, (before: Channel, after: Channel) => {
    if (before.isDMBased() || after.isDMBased() || before.isThread() || after.isThread()) return;
    const guildId = after.guildId;
    const text = before.isTextBased() && after.isTextBased() && 'topic' in before && 'topic' in after;
    const lines = present([
      change('Nome', before.name, after.name),
      text ? change('Tópico', before.topic, after.topic) : undefined,
      'nsfw' in before && 'nsfw' in after ? change('Conteúdo sensível', before.nsfw, after.nsfw) : undefined,
      'rateLimitPerUser' in before && 'rateLimitPerUser' in after ? change('Modo lento (s)', before.rateLimitPerUser, after.rateLimitPerUser) : undefined,
      'bitrate' in before && 'bitrate' in after ? change('Taxa de bits', before.bitrate, after.bitrate) : undefined,
      'userLimit' in before && 'userLimit' in after ? change('Limite de usuários', before.userLimit, after.userLimit) : undefined,
      change('Categoria', parentName(before), parentName(after)),
    ]);
    if (lines.length > 0) {
      submit(base('channel.update', guildId, { channelId: after.id, values: { channel: channelMention(after.id), changes: lines.join('\n') }, footer: `ID do canal: ${after.id}` }));
    }
    // Permissões: um log por cargo ou membro cujo par permitir/negar mudou.
    const ids = new Set([...before.permissionOverwrites.cache.keys(), ...after.permissionOverwrites.cache.keys()]);
    for (const id of ids) {
      const previous = before.permissionOverwrites.cache.get(id);
      const current = after.permissionOverwrites.cache.get(id);
      const changes = overwriteChanges(
        { allow: previous?.allow.bitfield ?? 0n, deny: previous?.deny.bitfield ?? 0n },
        { allow: current?.allow.bitfield ?? 0n, deny: current?.deny.bitfield ?? 0n },
      );
      if (changes.length === 0) continue;
      const target = (current ?? previous)?.type === 0 ? roleMention(id) : mention(id);
      submit(base('channel.permissions', guildId, { channelId: after.id, values: { channel: channelMention(after.id), target, changes: changes.join('\n') }, footer: `ID do canal: ${after.id}` }));
    }
  });

  // Cargos
  const roleValues = (role: Role): Record<string, string> => ({ role: roleMention(role.id), name: role.name, color: hex(role.color) });
  const roleMeta = (role: Role): Record<string, unknown> => ({ managed: role.managed, ...(role.tags?.botId ? { botId: role.tags.botId } : {}) });
  on(Events.GuildRoleCreate, (role: Role) => {
    submit(base('role.create', role.guild.id, { roleId: role.id, values: roleValues(role), meta: roleMeta(role), footer: `ID do cargo: ${role.id}`, ...(role.tags?.botId ? { subjectId: role.tags.botId } : {}) }));
  });
  on(Events.GuildRoleDelete, (role: Role) => {
    submit(base('role.delete', role.guild.id, { roleId: role.id, values: roleValues(role), meta: roleMeta(role), footer: `ID do cargo: ${role.id}`, ...(role.tags?.botId ? { subjectId: role.tags.botId } : {}) }));
  });
  on(Events.GuildRoleUpdate, (before: Role, after: Role) => {
    const lines = [
      ...present([change('Nome', before.name, after.name), before.color !== after.color ? `Cor: ${hex(before.color)} → ${hex(after.color)}` : undefined,
        change('Separado na lista', before.hoist, after.hoist), change('Mencionável', before.mentionable, after.mentionable)]),
      ...rolePermissionChanges(before.permissions.bitfield, after.permissions.bitfield),
    ];
    if (lines.length === 0) return;
    submit(base('role.update', after.guild.id, { roleId: after.id, values: { role: roleMention(after.id), changes: lines.join('\n') }, footer: `ID do cargo: ${after.id}` }));
  });

  // Servidor: emojis, figurinhas, efeitos sonoros e convites
  on(Events.GuildEmojiCreate, (emoji: GuildEmoji) => {
    submit(base('emoji.create', emoji.guild.id, { subjectId: emoji.id, values: { name: emoji.name ?? '', emoji: emoji.toString() }, footer: `ID do emoji: ${emoji.id}` }));
  });
  on(Events.GuildEmojiDelete, (emoji: GuildEmoji) => {
    submit(base('emoji.delete', emoji.guild.id, { subjectId: emoji.id, values: { name: emoji.name ?? '' }, footer: `ID do emoji: ${emoji.id}` }));
  });
  on(Events.GuildEmojiUpdate, (before: GuildEmoji, after: GuildEmoji) => {
    if (before.name === after.name) return;
    submit(base('emoji.update', after.guild.id, { subjectId: after.id, values: { emoji: after.toString(), before: before.name ?? '', after: after.name ?? '' }, footer: `ID do emoji: ${after.id}` }));
  });
  on(Events.GuildStickerCreate, (sticker: Sticker) => {
    if (!sticker.guildId) return;
    submit(base('sticker.create', sticker.guildId, { subjectId: sticker.id, values: { name: sticker.name }, footer: `ID da figurinha: ${sticker.id}` }));
  });
  on(Events.GuildStickerUpdate, (before: Sticker, after: Sticker) => {
    if (!after.guildId) return;
    // O Discord guarda o emoji relacionado da figurinha como o nome dele (`tags`).
    const related = (sticker: Sticker): string | undefined => (sticker.tags ? `:${sticker.tags}:` : undefined);
    const lines = present([change('Nome', before.name, after.name), change('Emoji relacionado', related(before), related(after)), change('Descrição', before.description, after.description)]);
    if (lines.length === 0) return;
    submit(base('sticker.update', after.guildId, { subjectId: after.id, values: { name: after.name, changes: lines.join('\n') }, footer: `ID da figurinha: ${after.id}` }));
  });
  on(Events.GuildStickerDelete, (sticker: Sticker) => {
    if (!sticker.guildId) return;
    submit(base('sticker.delete', sticker.guildId, { subjectId: sticker.id, values: { name: sticker.name }, footer: `ID da figurinha: ${sticker.id}` }));
  });
  on(Events.GuildSoundboardSoundCreate, (sound: GuildSoundboardSound) => {
    submit(base('soundboard.create', sound.guildId, { subjectId: sound.soundId, ...(sound.user ? { actor: user(sound.user.id) } : {}), values: { name: sound.name, ...(sound.emoji ? { emoji: sound.emoji.toString() } : {}) }, footer: `ID do efeito: ${sound.soundId}` }));
  });
  on(Events.GuildSoundboardSoundDelete, (sound: GuildSoundboardSound | PartialSoundboardSound) => {
    if (!sound.guildId) return;
    submit(base('soundboard.delete', sound.guildId, { subjectId: sound.soundId, values: { name: sound.name ?? 'indisponível' }, footer: `ID do efeito: ${sound.soundId}` }));
  });
  on(Events.GuildSoundboardSoundUpdate, (before: GuildSoundboardSound | null, after: GuildSoundboardSound) => {
    const lines = present([change('Nome', before?.name, after.name), change('Volume', before?.volume, after.volume), change('Emoji', before?.emoji?.toString(), after.emoji?.toString())]);
    if (lines.length === 0) return;
    submit(base('soundboard.update', after.guildId, { subjectId: after.soundId, values: { name: after.name, changes: lines.join('\n') }, footer: `ID do efeito: ${after.soundId}` }));
  });
  on(Events.InviteCreate, (invite: Invite) => {
    const guildId = invite.guild?.id;
    if (!guildId || !invite.channelId) return;
    rememberInvite(invite);
    submit(base('invite.create', guildId, {
      channelId: invite.channelId,
      ...(invite.inviter ? { actor: user(invite.inviter.id) } : {}),
      values: { code: invite.code, channel: channelMention(invite.channelId), expires: invite.expiresTimestamp ? relative(invite.expiresTimestamp) : 'Nunca', maxUses: invite.maxUses ? String(invite.maxUses) : 'Ilimitado' },
      footer: `Código: ${invite.code}`,
    }));
  });
  on(Events.InviteDelete, (invite: Invite) => {
    const guildId = invite.guild?.id;
    if (!guildId) return;
    // O Discord entrega só o código; prazo e limite de usos vêm do que o bot guardou na criação.
    const known = knownInvites.get(inviteKey(guildId, invite.code));
    knownInvites.delete(inviteKey(guildId, invite.code));
    submit(base('invite.delete', guildId, {
      ...(invite.channelId ? { channelId: invite.channelId } : {}),
      values: { code: invite.code, ...(invite.channelId ? { channel: channelMention(invite.channelId) } : {}) },
      ...(known ? { meta: { ...(known.expiresAt !== null ? { expiresAt: known.expiresAt } : {}), ...(known.maxUses !== null ? { maxUses: known.maxUses } : {}) } } : {}),
      footer: `Código: ${invite.code}`,
    }));
  });
}
