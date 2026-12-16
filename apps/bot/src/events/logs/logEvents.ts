import {
  AutoModerationActionType, AutoModerationRuleTriggerType, ChannelType, Events, escapeMarkdown, GuildScheduledEventEntityType, GuildScheduledEventStatus, PermissionFlagsBits,
  type AnyThreadChannel, type AutoModerationRule, type Channel, type Client, type Guild, type GuildBan, type GuildChannel, type GuildEmoji, type GuildMember, type GuildScheduledEvent, type GuildSoundboardSound, type GuildTextBasedChannel, type Invite,
  type Message, type NonThreadGuildBasedChannel, type PartialGuildMember, type PartialGuildScheduledEvent, type PartialMessage, type PartialSoundboardSound, type PartialUser, type ReadonlyCollection, type Role, type Sticker, type User, type VoiceState,
} from 'discord.js';
import type { LogConfig } from '#bot/application/logs/config.js';
import type { LogResolver } from '#bot/application/logs/resolver.js';
import { describeGuildSettings } from '#bot/application/logs/guildSettings.js';
import type { LogActor, LogCandidate, LogFile, LogImages } from '#bot/application/logs/types.js';
import type { AttachmentCopier } from '#bot/infrastructure/discord/logs/attachmentCopier.js';
import type { BeforeAfterImages, PictureShape } from '#bot/infrastructure/discord/logs/beforeAfterImage.js';
import type { MessageStore } from '#bot/infrastructure/discord/logs/messageStore.js';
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

/**
 * Texto escrito por membros (nomes, descrições, local de evento) entra no embed como texto, sem virar link
 * mascarado, título, lista ou formatação. Os embeds de command já escapam do mesmo jeito.
 */
const ESCAPE = { maskedLink: true, heading: true, bulletedList: true, numberedList: true } as const;
function text(value: string): string;
function text(value: string | null): string | null;
function text(value: string | null | undefined): string | null | undefined;
function text(value: string | null | undefined): string | null | undefined {
  return typeof value === 'string' ? escapeMarkdown(value, ESCAPE) : value;
}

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
/** Para o que os logs deixam agendado (fim de castigo, leitura de modelos). Chamado no desligamento. */
export interface LogEvents { stop(): void }

/** Logs cuja exclusão usa a cópia da mensagem (texto, autor e anexos guardados ao chegar). */
export const MESSAGE_COPY_KEYS = ['message.delete', 'message.delete_by_moderator'] as const;

/**
 * `messages`: cópia cifrada no banco (opcional, só com `MESSAGE_CACHE_KEY`). Sem ela, o texto vem só do cache de
 * memória do discord.js. `pictures`: monta a imagem de antes e depois dos logs de foto (opcional; sem ela, os
 * logs de foto saem com a nova grande e a antiga em miniatura, por endereço).
 */
export function registerLogEvents(client: Client, resolver: LogResolver, config: LogConfig, attachments: AttachmentCopier, messages?: MessageStore, pictures?: BeforeAfterImages): LogEvents {
  let stopped = false;
  function submit(candidate: LogCandidate): void {
    // Servidor sem nenhum log ligado não gasta janela de espera nem consulta ao audit log.
    void config.isActive(candidate.guildId).then((active) => { if (active) resolver.submit(candidate); }).catch(() => undefined);
  }

  /**
   * Troca de foto ou banner: com o log ligado em algum dos servidores, a imagem antiga é baixada agora (o link do CDN
   * pode parar de abrir depois da troca) e o log sai com a imagem de antes e depois, montada uma vez para todos. Se a
   * montagem falhar, sai como antes, com a nova grande e a antiga em miniatura por endereço.
   */
  function submitPictures(candidates: readonly LogCandidate[], before: string | null | undefined, after: string | null | undefined, shape: PictureShape): void {
    if (!pictures) {
      for (const candidate of candidates) submit(candidate);
      return;
    }
    void (async () => {
      const wanted = await Promise.all(candidates.map((candidate) => config.destination(candidate.guildId, candidate.key).then((channel) => channel !== null, () => false)));
      const combined: LogFile | null = wanted.some(Boolean) ? await pictures.compose(before, after, shape) : null;
      return candidates.map((candidate, index) => (combined && wanted[index] ? { ...candidate, images: { ...candidate.images, combined } } : candidate));
    })().catch(() => candidates).then((list) => { for (const candidate of list) submit(candidate); });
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

  // `at` só vem de fora quando o log sai depois de esperas (entrada de membro): o horário é o do evento, não o do envio.
  const base = (key: LogCandidate['key'], guildId: string, extra: Omit<LogCandidate, 'key' | 'guildId' | 'at'> & { at?: number }): LogCandidate => ({ key, guildId, at: Date.now(), ...extra });

  // O Discord não avisa quando um castigo termina sozinho: o bot guarda o fim de cada castigo que vê e avisa na hora.
  // Um só timer para todos, armado no fim mais próximo, em vez de um timer por membro.
  const timeoutEnds = new Map<string, { guildId: string; memberId: string; until: number }>();
  const expiredAt = new Map<string, number>();
  const timeoutKey = (guildId: string, memberId: string): string => `${guildId}:${memberId}`;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimerAt = Number.POSITIVE_INFINITY;

  function armTimeoutTimer(at: number): void {
    if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
    timeoutTimer = undefined;
    timeoutTimerAt = at;
    if (stopped || at === Number.POSITIVE_INFINITY) return;
    // setTimeout aceita no máximo ~24,8 dias; o castigo vai até 28, então espera em etapas.
    timeoutTimer = setTimeout(expireTimeouts, Math.min(Math.max(at - Date.now(), 0) + 500, 2_147_000_000));
    timeoutTimer.unref();
  }

  function expireTimeouts(): void {
    timeoutTimer = undefined;
    timeoutTimerAt = Number.POSITIVE_INFINITY;
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    for (const [key, { guildId, memberId, until }] of timeoutEnds) {
      if (now < until) { next = Math.min(next, until); continue; }
      timeoutEnds.delete(key);
      // O castigo foi trocado ou removido sem o bot ver: outro registro (ou nenhum) já cuida disso.
      const current = client.guilds.cache.get(guildId)?.members.cache.get(memberId)?.communicationDisabledUntilTimestamp;
      if (current !== undefined && current !== until) continue;
      expiredAt.set(key, now);
      submit(base('moderation.timeout_expired', guildId, { subjectId: memberId, actor: user(memberId), values: { member: mention(memberId) }, footer: `ID do membro: ${memberId}` }));
    }
    for (const [id, at] of expiredAt) if (now - at > 60_000) expiredAt.delete(id);
    armTimeoutTimer(next);
  }

  // Tirar um registro não mexe no timer: se ele acordar sem nada vencido, só se arma de novo no próximo fim.
  function unwatchTimeout(guildId: string, memberId: string): void {
    timeoutEnds.delete(timeoutKey(guildId, memberId));
  }

  function watchTimeout(guildId: string, memberId: string, until: number): void {
    unwatchTimeout(guildId, memberId);
    if (stopped || until <= Date.now()) return;
    timeoutEnds.set(timeoutKey(guildId, memberId), { guildId, memberId, until });
    if (until < timeoutTimerAt) armTimeoutTimer(until);
  }

  // Convites: o evento de exclusão não traz prazo nem limite de usos, então o bot guarda os dos convites que conhece.
  interface KnownInvite { expiresAt: number | null; maxUses: number | null; uses: number; inviterId: string | null }
  const knownInvites = new Map<string, KnownInvite>();
  // Convites que acabaram de sumir: o último uso de um convite com limite o apaga, e a entrada do membro chega junto.
  const goneInvites = new Map<string, { invite: KnownInvite; at: number }>();
  const inviteKey = (guildId: string, code: string): string => `${guildId}:${code}`;
  function rememberInvite(invite: Invite): void {
    const guildId = invite.guild?.id;
    if (!guildId) return;
    if (knownInvites.size >= 5_000) {
      const oldest = knownInvites.keys().next().value;
      if (oldest !== undefined) knownInvites.delete(oldest);
    }
    knownInvites.set(inviteKey(guildId, invite.code), { expiresAt: invite.expiresTimestamp ?? null, maxUses: invite.maxUses ? invite.maxUses : null, uses: invite.uses ?? 0, inviterId: invite.inviterId ?? null });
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
  const UNKNOWN_INVITE = 'Não foi possível identificar (vários convites possíveis ou link personalizado).';
  const MANY_JOINS = 'Não foi possível identificar (muitas entradas ao mesmo tempo).';
  /** Entradas que chegam juntas dividem uma só leitura de convites: a primeira espera esta janela e as outras pegam carona. */
  const INVITE_BATCH_MS = 1_000;
  /** Acima disso numa janela (onda de entradas), o bot não aponta convite para ninguém. */
  const INVITE_BATCH_MAX = 5;
  const inviteBatches = new Map<string, { joins: number; result: Promise<string | undefined> }>();

  /**
   * Por qual convite o membro entrou: o convite cujos usos subiram desde a última leitura. Sem Gerenciar servidor não há
   * como saber (devolve `undefined` e o campo some). Vários candidatos, link personalizado ou leitura que falhou viram
   * "não identificado", nunca um palpite. Entradas da mesma janela recebem a mesma resposta: só há convite quando um único
   * convite subiu exatamente o número de entradas.
   */
  function inviteForJoin(guild: Guild): Promise<string | undefined> {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) return Promise.resolve(undefined);
    const open = inviteBatches.get(guild.id);
    if (open) {
      open.joins += 1;
      return open.result;
    }
    const batch = { joins: 1, result: Promise.resolve<string | undefined>(undefined) };
    batch.result = new Promise<void>((resolve) => { setTimeout(resolve, INVITE_BATCH_MS); }).then(() => {
      inviteBatches.delete(guild.id);
      return inviteUsedBy(guild, batch.joins);
    });
    inviteBatches.set(guild.id, batch);
    return batch.result;
  }

  async function inviteUsedBy(guild: Guild, joins: number): Promise<string | undefined> {
    const prefix = `${guild.id}:`;
    const before = new Map([...knownInvites].filter(([key]) => key.startsWith(prefix)));
    const lookup = guild.invites.fetch().catch(() => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), 1_500); });
    const fetched = await Promise.race([lookup, timedOut]).finally(() => clearTimeout(timer));
    if (fetched === 'timeout') {
      // A leitura atrasada ainda atualiza a contagem, para a próxima entrada não herdar os usos desta.
      void lookup.then((late) => { if (late) for (const invite of late.values()) rememberInvite(invite); });
      return undefined;
    }
    if (!fetched) return undefined;
    const used: Array<{ code: string; invite: KnownInvite; delta: number }> = [];
    for (const invite of fetched.values()) {
      const was = before.get(inviteKey(guild.id, invite.code));
      rememberInvite(invite);
      const uses = invite.uses ?? 0;
      if (was && uses > was.uses) used.push({ code: invite.code, invite: { ...was, uses }, delta: uses - was.uses });
    }
    if (joins > INVITE_BATCH_MAX) return MANY_JOINS;
    const fetchedCodes = new Set([...fetched.values()].map((invite) => invite.code));
    const now = Date.now();
    const finished = [...before, ...[...goneInvites].filter(([, gone]) => now - gone.at < 15_000).map(([key, gone]) => [key, gone.invite] as const)]
      .filter(([key, invite]) => !fetchedCodes.has(key.slice(prefix.length)) && invite.maxUses !== null && invite.uses + 1 >= invite.maxUses && key.startsWith(prefix))
      .map(([key, invite]) => ({ code: key.slice(prefix.length), invite }));
    const describe = (only: { code: string; invite: KnownInvite }): string => `\`${only.code}\`${only.invite.inviterId ? ` · criado por ${mention(only.invite.inviterId)}` : ''}`;
    if (joins > 1) {
      const [only] = used;
      return used.length === 1 && finished.length === 0 && only && only.delta === joins ? describe(only) : UNKNOWN_INVITE;
    }
    const candidates = [...used, ...finished];
    if (candidates.length !== 1 || (used.length === 1 && finished.length > 0)) return UNKNOWN_INVITE;
    const [only] = candidates;
    return only ? describe(only) : undefined;
  }

  on(Events.GuildMemberAdd, (member: GuildMember) => {
    const at = Date.now();
    const app = member.user.bot;
    const send = (invite?: string): void => {
      submit(base(app ? 'app.add' : 'member.join', member.guild.id, {
        at,
        subjectId: member.id,
        ...(app ? {} : { actor: user(member.id) }),
        values: { member: mention(member.id), accountAge: relative(member.user.createdTimestamp), memberCount: String(member.guild.memberCount), ...(invite ? { invite } : {}) },
        footer: `ID do ${app ? 'aplicativo' : 'membro'}: ${member.id}`,
      }));
    };
    if (app) { send(); return; }
    void (async () => {
      // Só consulta os convites quando o log de entrada está ligado: é uma leitura a mais da API por janela de entradas.
      const wanted = await config.destination(member.guild.id, 'member.join').catch(() => null);
      send(wanted ? await inviteForJoin(member.guild).catch(() => undefined) : undefined);
    })().catch(() => log('error', 'log_event_failed', { event: Events.GuildMemberAdd, errorName: 'InviteLookupFailed' }));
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
        submit(base(key, guildId, { ...common, values: { member, ...(before.nickname ? { before: text(before.nickname) } : {}), ...(after.nickname ? { after: text(after.nickname) } : {}) } }));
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
        submitPictures([base('member.server_avatar_update', guildId, { ...common, actor: user(after.id), values: { member, before: picture(was, 'Nenhuma (usava a foto global)'), after: picture(now, 'Nenhuma (volta a usar a foto global)') }, images: imagesOf(was, now) })], was, now, 'square');
      }
      if (before.banner !== after.banner) {
        const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
        submitPictures([base('member.server_banner_update', guildId, { ...common, actor: user(after.id), values: { member, before: picture(was, 'Nenhum (usava o banner global)'), after: picture(now, 'Nenhum (volta a usar o banner global)') }, images: imagesOf(was, now) })], was, now, 'profileBanner');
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
    const forEachGuild = (key: LogCandidate['key'], extra: Omit<LogCandidate, 'key' | 'guildId' | 'at'>): LogCandidate[] => guilds.map((guild) => base(key, guild.id, extra));
    const emit = (key: LogCandidate['key'], extra: Omit<LogCandidate, 'key' | 'guildId' | 'at'>): void => {
      for (const candidate of forEachGuild(key, extra)) submit(candidate);
    };
    if (before.avatar !== after.avatar) {
      const [was, now] = [before.avatarURL(IMAGE_OPTIONS), after.avatarURL(IMAGE_OPTIONS)];
      submitPictures(forEachGuild('member.avatar_update', { ...common, values: { member, before: picture(was, 'Nenhuma (foto padrão)'), after: picture(now, 'Nenhuma (foto padrão)') }, images: imagesOf(was, now) }), was, now, 'square');
    }
    // O banner global só chega quando o Discord o inclui no evento; sem o dado dos dois lados não há como comparar.
    if (before.banner !== undefined && after.banner !== undefined && before.banner !== after.banner) {
      const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
      submitPictures(forEachGuild('member.banner_update', { ...common, values: { member, before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) }), was, now, 'profileBanner');
    }
    const changes = [
      ...(before.username !== after.username ? [`Nome de usuário: ${text(before.username)} → ${text(after.username)}`] : []),
      ...(before.globalName !== after.globalName ? [`Nome de exibição: ${text(before.globalName) ?? 'nenhum'} → ${text(after.globalName) ?? 'nenhum'}`] : []),
    ];
    if (changes.length > 0) emit('member.name_update', { ...common, values: { member, changes: changes.join('\n') } });
  });

  // Servidor: um log por assunto (nome, foto, banner...), cada um com antes e depois.
  on(Events.GuildUpdate, (before: Guild, after: Guild) => {
    const guildId = after.id;
    const common = { footer: `ID do servidor: ${guildId}` };
    if (before.name !== after.name) submit(base('server.name_update', guildId, { ...common, values: { before: text(before.name), after: text(after.name) } }));
    if (before.icon !== after.icon) {
      const [was, now] = [before.iconURL(IMAGE_OPTIONS), after.iconURL(IMAGE_OPTIONS)];
      submitPictures([base('server.icon_update', guildId, { ...common, values: { before: picture(was, 'Nenhuma'), after: picture(now, 'Nenhuma') }, images: imagesOf(was, now) })], was, now, 'square');
    }
    if (before.banner !== after.banner) {
      const [was, now] = [before.bannerURL(IMAGE_OPTIONS), after.bannerURL(IMAGE_OPTIONS)];
      submitPictures([base('server.banner_update', guildId, { ...common, values: { before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) })], was, now, 'wide');
    }
    if (before.splash !== after.splash) {
      const [was, now] = [before.splashURL(IMAGE_OPTIONS), after.splashURL(IMAGE_OPTIONS)];
      submitPictures([base('server.splash_update', guildId, { ...common, values: { before: picture(was, 'Nenhum'), after: picture(now, 'Nenhum') }, images: imagesOf(was, now) })], was, now, 'wide');
    }
    if (before.description !== after.description) {
      submit(base('server.description_update', guildId, { ...common, values: { before: text(before.description) || 'Sem descrição', after: text(after.description) || 'Sem descrição' } }));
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
  // Anexos são guardados ao chegar (só onde o log de mensagem apagada está ligado, fora dos canais de log): depois que a
  // mensagem some, o Discord apaga o arquivo e o log não teria o que reenviar.
  // O texto e o autor vão para a cópia cifrada no banco (`messages`), com a mesma condição.
  async function keepsMessagesIn(guildId: string, channelId: string): Promise<boolean> {
    const wanted = (await Promise.all(MESSAGE_COPY_KEYS.map((key) => config.destination(guildId, key)))).some(Boolean);
    return wanted && !await config.isLogChannel(guildId, channelId);
  }

  /** Guarda (ou regrava, depois de uma edição) texto, autor e resposta de uma mensagem completa. */
  function storeMessage(message: Message | PartialMessage): void {
    if (!messages || message.partial || !message.guildId || !message.author || message.author.id === client.user?.id || message.system) return;
    const reference = message.reference?.messageId ? { channelId: message.reference.channelId ?? message.channelId, messageId: message.reference.messageId } : undefined;
    messages.keep({ guildId: message.guildId, channelId: message.channelId, messageId: message.id }, message.createdTimestamp, {
      authorId: message.author.id,
      content: message.content,
      ...(reference ? { replyTo: reference } : {}),
    });
  }

  on(Events.MessageCreate, (message: Message) => {
    if (!message.guildId || message.author.id === client.user?.id) return;
    const keep = attachments.keep;
    const files = keep !== undefined && message.attachments.size > 0;
    const copy = messages !== undefined && !message.system;
    if (!files && !copy) return;
    const guildId = message.guildId;
    void (async () => {
      if (!await keepsMessagesIn(guildId, message.channelId)) return;
      if (copy) storeMessage(message);
      if (files) await keep.call(attachments, message);
    })().catch(() => log('error', 'log_event_failed', { event: Events.MessageCreate, errorName: 'AttachmentKeepFailed' }));
  });

  on(Events.MessageDelete, (message: Message | PartialMessage) => {
    if (!message.guildId || message.author?.id === client.user?.id) return;
    const guildId = message.guildId;
    const at = Date.now();
    const channelOfMessage = message.channelId;
    void (async () => {
      // Apagar um log do próprio bot não gera outro log. Mensagem do bot já é ignorada acima; num canal de log, a que
      // chega sem autor é um log que saiu do cache. A de outra pessoa continua sendo registrada.
      if (!message.author && await config.isLogChannel(guildId, channelOfMessage)) return;
      // A cópia do banco sai sempre (o log a leva); fora do cache de memória, é dela que vêm texto, autor e resposta.
      const stored = messages ? await messages.take(guildId, message.id) : null;
      const authorId = message.author?.id ?? stored?.authorId;
      const written = message.partial ? stored?.content : message.content;
      const content = written === undefined ? 'Conteúdo indisponível' : written === '' ? 'Sem texto' : written;
      const reference = message.reference?.messageId
        ? { channelId: message.reference.channelId ?? message.channelId, messageId: message.reference.messageId }
        : stored?.replyTo;
      // A cópia guardada quando a mensagem chegou (ou a imagem baixada agora) segue no log e é apagada do disco.
      const kept = await attachments.collect(message);
      const replyTo = reference ? await describeReply(message, reference) : undefined;
      submit({
        ...base('message.delete', guildId, {
          ...(authorId ? { subjectId: authorId, actor: user(authorId) } : {}),
          channelId: message.channelId,
          values: {
            ...(authorId ? { author: mention(authorId) } : {}),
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
  async function describeReply(message: Message | PartialMessage, reference: { channelId: string; messageId: string }): Promise<string> {
    const link = `[Ir para a mensagem](https://discord.com/channels/${message.guildId}/${reference.channelId}/${reference.messageId})`;
    try {
      const referenceId = reference.messageId;
      const cached = message.channel?.messages?.cache?.get(referenceId);
      // Sem `message.reference` (mensagem fora do cache, resposta vinda da cópia do banco), busca no próprio canal.
      const fetchOriginal = (): Promise<Message | null> => message.reference?.messageId
        ? message.fetchReference()
        : reference.channelId === message.channelId && message.channel?.messages ? message.channel.messages.fetch(referenceId) : Promise.resolve(null);
      const original = cached ?? await Promise.race([
        fetchOriginal(),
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
    // Fixar e desafixar: só dá para saber com a mensagem em cache (as duas pontas precisam trazer o estado).
    if (after.guildId && typeof before.pinned === 'boolean' && typeof after.pinned === 'boolean' && before.pinned !== after.pinned) {
      const text = after.partial ? 'Conteúdo indisponível' : after.content === '' ? 'Sem texto' : after.content;
      submit(base(after.pinned ? 'message.pin' : 'message.unpin', after.guildId, {
        channelId: after.channelId,
        // O audit log de fixar traz o autor da mensagem como alvo: a regra casa por canal e autor.
        ...(after.author ? { meta: { authorId: after.author.id } } : {}),
        values: { ...(after.author ? { author: mention(after.author.id) } : {}), channel: channelMention(after.channelId), content: text, link: `[Ir para a mensagem](${after.url})` },
        footer: `ID da mensagem: ${after.id}`,
      }));
    }
    if (!after.guildId || after.content === null) return;
    const guildId = after.guildId;
    const afterContent = after.content;
    const edited = (beforeContent: string): void => {
      if (after.author?.bot || beforeContent === afterContent) return;
      submit(base('message.edit', guildId, {
        ...(after.author ? { subjectId: after.author.id, actor: user(after.author.id) } : {}),
        channelId: after.channelId,
        values: { ...(after.author ? { author: mention(after.author.id) } : {}), channel: channelMention(after.channelId), before: beforeContent || 'Sem texto', after: afterContent || 'Sem texto', link: after.url },
        footer: `ID da mensagem: ${after.id}`,
      }));
    };
    // A cópia do banco passa a ter o texto novo, para uma exclusão depois da edição mostrar o que ficou.
    const refresh = (): void => {
      if (!messages) return;
      void keepsMessagesIn(guildId, after.channelId).then((keep) => { if (keep) storeMessage(after); }).catch(() => undefined);
    };
    if (before.content !== null) {
      edited(before.content);
      if (before.content !== afterContent) refresh();
      return;
    }
    // Fora do cache de memória: o "antes" vem da cópia do banco, se houver.
    if (!messages) return;
    void (async () => {
      const stored = await messages.peek(guildId, after.id);
      if (!stored || stored.content === afterContent) return;
      edited(stored.content);
      refresh();
    })().catch(() => log('error', 'log_event_failed', { event: Events.MessageUpdate, errorName: 'MessageCacheReadFailed' }));
  });

  on(Events.MessageBulkDelete, (deleted: ReadonlyCollection<string, Message | PartialMessage>, channel: GuildTextBasedChannel) => {
    // O log em massa só conta; as cópias dessas mensagens saem do banco.
    messages?.forget(channel.guildId, { messageIds: [...deleted.keys()] });
    // Num canal de log, limpar só logs do bot (ou de mensagens sem autor conhecido) não vira outro log.
    const onlyOwn = deleted.every((message) => !message.author || message.author.id === client.user?.id);
    if (!onlyOwn) { bulkDeleted(deleted, channel); return; }
    void config.isLogChannel(channel.guildId, channel.id).then((isLog) => { if (!isLog) bulkDeleted(deleted, channel); }).catch(() => undefined);
  });
  // Canal, tópico ou servidor que some leva as cópias junto.
  on(Events.ChannelDelete, (channel: Channel) => {
    if (!channel.isDMBased()) messages?.forget(channel.guildId, { channelId: channel.id });
  });
  on(Events.ThreadDelete, (thread: AnyThreadChannel) => {
    if (thread.guildId) messages?.forget(thread.guildId, { channelId: thread.id });
  });
  on(Events.GuildDelete, (guild: Guild) => {
    messages?.forget(guild.id, { all: true });
  });
  function bulkDeleted(messages: ReadonlyCollection<string, Message | PartialMessage>, channel: GuildTextBasedChannel): void {
    const cached = messages.filter((message) => !message.partial).size;
    submit(base('message.bulk_delete', channel.guildId, { channelId: channel.id, values: { channel: channelMention(channel.id), count: String(messages.size), cached: String(cached) }, footer: `ID do canal: ${channel.id}` }));
  }

  // Tópicos (threads) e posts de fórum
  const archiveText = (minutes: number | null | undefined): string => {
    if (!minutes) return 'padrão';
    if (minutes % 1440 === 0) return minutes === 1440 ? '24 horas' : `${minutes / 1440} dias`;
    return minutes === 60 ? '1 hora' : `${minutes} minutos`;
  };
  on(Events.ThreadCreate, (thread: AnyThreadChannel, newlyCreated: boolean) => {
    if (!newlyCreated || !thread.guildId) return;
    submit(base('thread.create', thread.guildId, {
      subjectId: thread.id,
      ...(thread.ownerId ? { actor: user(thread.ownerId) } : {}),
      ...(thread.parentId ? { channelId: thread.parentId } : {}),
      values: { thread: channelMention(thread.id), name: text(thread.name), ...(thread.parentId ? { channel: channelMention(thread.parentId) } : {}), autoArchive: archiveText(thread.autoArchiveDuration) },
      footer: `ID do tópico: ${thread.id}`,
    }));
  });
  on(Events.ThreadDelete, (thread: AnyThreadChannel) => {
    if (!thread.guildId) return;
    submit(base('thread.delete', thread.guildId, {
      subjectId: thread.id,
      ...(thread.parentId ? { channelId: thread.parentId } : {}),
      values: { name: text(thread.name) ?? 'Tópico', ...(thread.parentId ? { channel: channelMention(thread.parentId) } : {}) },
      footer: `ID do tópico: ${thread.id}`,
    }));
  });
  on(Events.ThreadUpdate, (before: AnyThreadChannel, after: AnyThreadChannel) => {
    if (!after.guildId) return;
    const changes = [
      change('Nome', text(before.name), text(after.name)),
      change('Arquivado', before.archived, after.archived),
      change('Trancado', before.locked, after.locked),
      before.autoArchiveDuration === after.autoArchiveDuration ? undefined : `Arquivamento automático: ${archiveText(before.autoArchiveDuration)} → ${archiveText(after.autoArchiveDuration)}`,
      change('Modo lento', before.rateLimitPerUser ? `${before.rateLimitPerUser} s` : null, after.rateLimitPerUser ? `${after.rateLimitPerUser} s` : null),
    ].filter((line): line is string => line !== undefined).join('\n');
    if (!changes) return;
    // O Discord arquiva e desarquiva tópicos sozinho (inatividade, mensagem nova): a regra só mantém essa mudança
    // quando o audit log mostra alguém fazendo.
    const archiveOnly = before.archived !== after.archived && changes.split('\n').length === 1;
    submit(base('thread.update', after.guildId, {
      ...(archiveOnly ? { meta: { archiveOnly: true } } : {}),
      subjectId: after.id,
      ...(after.parentId ? { channelId: after.parentId } : {}),
      values: { thread: channelMention(after.id), changes, ...(after.parentId ? { channel: channelMention(after.parentId) } : {}) },
      footer: `ID do tópico: ${after.id}`,
    }));
  });

  // Eventos agendados do servidor
  const eventWhere = (event: GuildScheduledEvent | PartialGuildScheduledEvent): string => {
    if (event.entityType === GuildScheduledEventEntityType.External) return text(event.entityMetadata?.location) || 'Fora do Discord';
    return event.channelId ? channelMention(event.channelId) : 'Indisponível';
  };
  const eventWhen = (event: GuildScheduledEvent | PartialGuildScheduledEvent): string => {
    const start = event.scheduledStartTimestamp;
    if (!start) return 'Indisponível';
    return event.scheduledEndTimestamp ? `${absolute(start)} até ${absolute(event.scheduledEndTimestamp)}` : `${absolute(start)} (${relative(start)})`;
  };
  const eventBase = (key: LogCandidate['key'], event: GuildScheduledEvent | PartialGuildScheduledEvent, extra: Record<string, string> = {}, actor?: LogActor): LogCandidate | undefined => {
    if (!event.guildId) return undefined;
    return base(key, event.guildId, {
      subjectId: event.id,
      ...(actor ? { actor } : {}),
      values: { name: text(event.name) ?? 'Evento', where: eventWhere(event), when: eventWhen(event), ...extra },
      footer: `ID do evento: ${event.id}`,
    });
  };
  on(Events.GuildScheduledEventCreate, (event: GuildScheduledEvent) => {
    const candidate = eventBase('scheduled_event.create', event, event.description ? { description: text(event.description) } : {}, event.creatorId ? user(event.creatorId) : undefined);
    if (candidate) submit(candidate);
  });
  on(Events.GuildScheduledEventDelete, (event: GuildScheduledEvent | PartialGuildScheduledEvent) => {
    const candidate = eventBase('scheduled_event.delete', event);
    if (candidate) submit(candidate);
  });
  on(Events.GuildScheduledEventUpdate, (before: GuildScheduledEvent | PartialGuildScheduledEvent | null, after: GuildScheduledEvent) => {
    if (before?.status === GuildScheduledEventStatus.Scheduled && after.status === GuildScheduledEventStatus.Active) {
      const candidate = eventBase('scheduled_event.start', after);
      if (candidate) submit(candidate);
      return;
    }
    if (before?.status === GuildScheduledEventStatus.Active && after.status === GuildScheduledEventStatus.Completed) {
      const candidate = eventBase('scheduled_event.end', after);
      if (candidate) submit(candidate);
      return;
    }
    const statusText = (status: GuildScheduledEventStatus | null | undefined): string => (status === GuildScheduledEventStatus.Canceled ? 'cancelado' : status === GuildScheduledEventStatus.Active ? 'em andamento' : status === GuildScheduledEventStatus.Completed ? 'encerrado' : 'agendado');
    const changes = before === null
      ? ['Valores anteriores indisponíveis.']
      : [
        change('Nome', text(before.name), text(after.name)),
        change('Descrição', text(before.description ?? null), text(after.description ?? null)),
        before.scheduledStartTimestamp !== after.scheduledStartTimestamp ? `Início: ${before.scheduledStartTimestamp ? absolute(before.scheduledStartTimestamp) : 'nenhum'} → ${after.scheduledStartTimestamp ? absolute(after.scheduledStartTimestamp) : 'nenhum'}` : undefined,
        before.scheduledEndTimestamp !== after.scheduledEndTimestamp ? `Fim: ${before.scheduledEndTimestamp ? absolute(before.scheduledEndTimestamp) : 'nenhum'} → ${after.scheduledEndTimestamp ? absolute(after.scheduledEndTimestamp) : 'nenhum'}` : undefined,
        change('Onde', eventWhere(before), eventWhere(after)),
        before.status === after.status ? undefined : `Estado: ${statusText(before.status)} → ${statusText(after.status)}`,
      ].filter((line): line is string => line !== undefined);
    if (changes.length === 0) return;
    const candidate = eventBase('scheduled_event.update', after, { changes: changes.join('\n') });
    if (candidate) submit(candidate);
  });

  // AutoMod: só as regras (criar, alterar, apagar). Mensagens bloqueadas pelo AutoMod ficam de fora.
  const TRIGGERS: Readonly<Record<number, string>> = {
    [AutoModerationRuleTriggerType.Keyword]: 'Palavras-chave', [AutoModerationRuleTriggerType.Spam]: 'Spam suspeito',
    [AutoModerationRuleTriggerType.KeywordPreset]: 'Listas prontas de palavras', [AutoModerationRuleTriggerType.MentionSpam]: 'Excesso de menções',
    [AutoModerationRuleTriggerType.MemberProfile]: 'Perfil de membro',
  };
  const ACTIONS: Readonly<Record<number, string>> = {
    [AutoModerationActionType.BlockMessage]: 'bloquear a mensagem', [AutoModerationActionType.SendAlertMessage]: 'enviar alerta',
    [AutoModerationActionType.Timeout]: 'castigar o membro', [AutoModerationActionType.BlockMemberInteraction]: 'impedir interações do membro',
  };
  const actionsText = (rule: AutoModerationRule): string => rule.actions.map((action) => ACTIONS[action.type] ?? 'ação desconhecida').join(', ') || 'nenhuma';
  const ruleCandidate = (key: LogCandidate['key'], rule: AutoModerationRule, extra: Record<string, string> = {}, actor?: LogActor): LogCandidate => base(key, rule.guild.id, {
    subjectId: rule.id,
    ...(actor ? { actor } : {}),
    values: { name: text(rule.name), trigger: TRIGGERS[rule.triggerType] ?? 'Outro', state: rule.enabled ? 'ligada' : 'desligada', actions: actionsText(rule), ...extra },
    footer: `ID da regra: ${rule.id}`,
  });
  on(Events.AutoModerationRuleCreate, (rule: AutoModerationRule) => submit(ruleCandidate('automod.create', rule, {}, rule.creatorId ? user(rule.creatorId) : undefined)));
  on(Events.AutoModerationRuleDelete, (rule: AutoModerationRule) => submit(ruleCandidate('automod.delete', rule)));
  on(Events.AutoModerationRuleUpdate, (before: AutoModerationRule | null, after: AutoModerationRule) => {
    const changes = before === null
      ? ['Valores anteriores indisponíveis.']
      : [
        change('Nome', text(before.name), text(after.name)),
        change('Estado', before.enabled ? 'ligada' : 'desligada', after.enabled ? 'ligada' : 'desligada'),
        change('Ações', actionsText(before), actionsText(after)),
        JSON.stringify(before.triggerMetadata) === JSON.stringify(after.triggerMetadata) ? undefined : 'Critérios da regra (palavras, limites ou listas) foram alterados.',
        JSON.stringify([...before.exemptRoles.keys(), ...before.exemptChannels.keys()]) === JSON.stringify([...after.exemptRoles.keys(), ...after.exemptChannels.keys()]) ? undefined : 'Exceções (cargos ou canais) foram alteradas.',
      ].filter((line): line is string => line !== undefined);
    if (changes.length === 0) return;
    submit(ruleCandidate('automod.update', after, { changes: changes.join('\n') }));
  });

  // Webhooks: o Gateway só avisa que os do canal mudaram; a regra descobre o que foi pelo audit log.
  on(Events.WebhooksUpdate, (channel: GuildChannel) => {
    submit(base('webhook.update', channel.guild.id, { channelId: channel.id, values: { channel: channelMention(channel.id) }, footer: `ID do canal: ${channel.id}` }));
  });

  // Modelo do servidor: o Discord não avisa por Gateway nem pelo audit log. O bot lê o modelo de tempos em tempos
  // (só dos servidores que ligaram esses logs) e compara com a leitura anterior.
  // Uma consulta ao banco por leitura, para todos os servidores, em vez de uma por servidor.
  interface TemplateSnapshot { code: string; name: string; description: string | null; updatedAt: number; creatorId: string }
  const TEMPLATE_KEYS = ['server.template_create', 'server.template_update', 'server.template_delete'] as const;
  const templates = new Map<string, TemplateSnapshot | null>();
  let polling = false;
  async function pollTemplates(): Promise<void> {
    // Uma leitura por vez: com muitos servidores, uma volta pode passar do intervalo.
    if (stopped || polling) return;
    polling = true;
    try {
      await pollTemplatesOnce();
    } finally {
      polling = false;
    }
  }
  async function pollTemplatesOnce(): Promise<void> {
    const wanted = await config.guildsWith(TEMPLATE_KEYS);
    // Banco fora: não lê nada agora e mantém a leitura anterior, para não perder uma mudança na próxima.
    if (wanted === null) return;
    for (const guildId of [...templates.keys()]) if (!wanted.has(guildId)) templates.delete(guildId);
    for (const guildId of wanted) {
      if (stopped) return;
      const guild = client.guilds.cache.get(guildId);
      if (!guild) { templates.delete(guildId); continue; }
      try {
        if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) { templates.delete(guild.id); continue; }
        const first = (await guild.fetchTemplates()).first();
        const now: TemplateSnapshot | null = first ? { code: first.code, name: first.name, description: first.description, updatedAt: first.updatedTimestamp, creatorId: first.creatorId } : null;
        if (!templates.has(guild.id)) { templates.set(guild.id, now); continue; }
        const was = templates.get(guild.id) ?? null;
        templates.set(guild.id, now);
        const link = (code: string): string => `https://discord.new/${code}`;
        const footer = `ID do servidor: ${guild.id}`;
        if (!was && now) {
          submit(base('server.template_create', guild.id, { actor: user(now.creatorId), values: { name: text(now.name), link: link(now.code), description: text(now.description) || 'Sem descrição', creator: mention(now.creatorId) }, footer }));
        } else if (was && !now) {
          submit(base('server.template_delete', guild.id, { values: { name: text(was.name), link: link(was.code) }, footer }));
        } else if (was && now) {
          const changes = [
            change('Nome', text(was.name), text(now.name)),
            change('Descrição', text(was.description), text(now.description)),
            was.code !== now.code ? 'Foi substituído por um modelo novo (link diferente).' : undefined,
            was.updatedAt !== now.updatedAt && was.name === now.name && was.description === now.description && was.code === now.code ? 'Sincronizado com a estrutura atual do servidor.' : undefined,
          ].filter((line): line is string => line !== undefined);
          if (changes.length > 0) submit(base('server.template_update', guild.id, { values: { name: text(now.name), link: link(now.code), changes: changes.join('\n') }, footer }));
        }
      } catch {
        // Sem permissão ou falha da API: tenta de novo na próxima leitura.
      }
    }
  }
  let templateStart: ReturnType<typeof setTimeout> | undefined;
  let templateTimer: ReturnType<typeof setInterval> | undefined;
  client.once(Events.ClientReady, () => {
    if (stopped) return;
    templateStart = setTimeout(() => void pollTemplates(), 15_000);
    templateStart.unref?.();
    templateTimer = setInterval(() => void pollTemplates(), 5 * 60_000);
    templateTimer.unref?.();
  });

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
  const parentName = (channel: GuildChannel | NonThreadGuildBasedChannel): string => ('parent' in channel && channel.parent ? text(channel.parent.name) : '');
  on(Events.ChannelCreate, (channel: GuildChannel) => {
    submit(base('channel.create', channel.guildId, { channelId: channel.id, values: { channel: channelMention(channel.id), name: text(channel.name), type: channelType(channel), parent: parentName(channel) }, footer: `ID do canal: ${channel.id}` }));
  });
  on(Events.ChannelDelete, (channel: Channel) => {
    if (channel.isDMBased() || channel.isThread()) return;
    submit(base('channel.delete', channel.guildId, { channelId: channel.id, values: { name: text(channel.name), type: channelType(channel), parent: parentName(channel) }, footer: `ID do canal: ${channel.id}` }));
  });
  on(Events.ChannelUpdate, (before: Channel, after: Channel) => {
    if (before.isDMBased() || after.isDMBased() || before.isThread() || after.isThread()) return;
    const guildId = after.guildId;
    const hasTopic = before.isTextBased() && after.isTextBased() && 'topic' in before && 'topic' in after;
    const lines = present([
      change('Nome', text(before.name), text(after.name)),
      hasTopic ? change('Tópico', text(before.topic), text(after.topic)) : undefined,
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
  // Cor principal do cargo; `Role.color` está obsoleto no discord.js 14.27 em favor de `colors`.
  const roleColor = (role: Role): number => role.colors.primaryColor;
  const roleValues = (role: Role): Record<string, string> => ({ role: roleMention(role.id), name: text(role.name), color: hex(roleColor(role)) });
  const roleMeta = (role: Role): Record<string, unknown> => ({ managed: role.managed, ...(role.tags?.botId ? { botId: role.tags.botId } : {}) });
  on(Events.GuildRoleCreate, (role: Role) => {
    submit(base('role.create', role.guild.id, { roleId: role.id, values: roleValues(role), meta: roleMeta(role), footer: `ID do cargo: ${role.id}`, ...(role.tags?.botId ? { subjectId: role.tags.botId } : {}) }));
  });
  on(Events.GuildRoleDelete, (role: Role) => {
    submit(base('role.delete', role.guild.id, { roleId: role.id, values: roleValues(role), meta: roleMeta(role), footer: `ID do cargo: ${role.id}`, ...(role.tags?.botId ? { subjectId: role.tags.botId } : {}) }));
  });
  on(Events.GuildRoleUpdate, (before: Role, after: Role) => {
    const lines = [
      ...present([change('Nome', text(before.name), text(after.name)), roleColor(before) !== roleColor(after) ? `Cor: ${hex(roleColor(before))} → ${hex(roleColor(after))}` : undefined,
        change('Separado na lista', before.hoist, after.hoist), change('Mencionável', before.mentionable, after.mentionable)]),
      ...rolePermissionChanges(before.permissions.bitfield, after.permissions.bitfield),
    ];
    if (lines.length === 0) return;
    submit(base('role.update', after.guild.id, { roleId: after.id, values: { role: roleMention(after.id), changes: lines.join('\n') }, footer: `ID do cargo: ${after.id}` }));
  });

  // Servidor: emojis, figurinhas, efeitos sonoros e convites
  on(Events.GuildEmojiCreate, (emoji: GuildEmoji) => {
    submit(base('emoji.create', emoji.guild.id, { subjectId: emoji.id, values: { name: text(emoji.name) ?? '', emoji: emoji.toString() }, footer: `ID do emoji: ${emoji.id}` }));
  });
  on(Events.GuildEmojiDelete, (emoji: GuildEmoji) => {
    submit(base('emoji.delete', emoji.guild.id, { subjectId: emoji.id, values: { name: text(emoji.name) ?? '' }, footer: `ID do emoji: ${emoji.id}` }));
  });
  on(Events.GuildEmojiUpdate, (before: GuildEmoji, after: GuildEmoji) => {
    if (before.name === after.name) return;
    submit(base('emoji.update', after.guild.id, { subjectId: after.id, values: { emoji: after.toString(), before: text(before.name) ?? '', after: text(after.name) ?? '' }, footer: `ID do emoji: ${after.id}` }));
  });
  on(Events.GuildStickerCreate, (sticker: Sticker) => {
    if (!sticker.guildId) return;
    submit(base('sticker.create', sticker.guildId, { subjectId: sticker.id, values: { name: text(sticker.name) }, footer: `ID da figurinha: ${sticker.id}` }));
  });
  on(Events.GuildStickerUpdate, (before: Sticker, after: Sticker) => {
    if (!after.guildId) return;
    // O Discord guarda o emoji relacionado da figurinha como o nome dele (`tags`).
    const related = (sticker: Sticker): string | undefined => (sticker.tags ? `:${sticker.tags}:` : undefined);
    const lines = present([change('Nome', text(before.name), text(after.name)), change('Emoji relacionado', related(before), related(after)), change('Descrição', text(before.description), text(after.description))]);
    if (lines.length === 0) return;
    submit(base('sticker.update', after.guildId, { subjectId: after.id, values: { name: text(after.name), changes: lines.join('\n') }, footer: `ID da figurinha: ${after.id}` }));
  });
  on(Events.GuildStickerDelete, (sticker: Sticker) => {
    if (!sticker.guildId) return;
    submit(base('sticker.delete', sticker.guildId, { subjectId: sticker.id, values: { name: text(sticker.name) }, footer: `ID da figurinha: ${sticker.id}` }));
  });
  on(Events.GuildSoundboardSoundCreate, (sound: GuildSoundboardSound) => {
    submit(base('soundboard.create', sound.guildId, { subjectId: sound.soundId, ...(sound.user ? { actor: user(sound.user.id) } : {}), values: { name: text(sound.name), ...(sound.emoji ? { emoji: sound.emoji.toString() } : {}) }, footer: `ID do efeito: ${sound.soundId}` }));
  });
  on(Events.GuildSoundboardSoundDelete, (sound: GuildSoundboardSound | PartialSoundboardSound) => {
    if (!sound.guildId) return;
    submit(base('soundboard.delete', sound.guildId, { subjectId: sound.soundId, values: { name: text(sound.name) ?? 'indisponível' }, footer: `ID do efeito: ${sound.soundId}` }));
  });
  on(Events.GuildSoundboardSoundUpdate, (before: GuildSoundboardSound | null, after: GuildSoundboardSound) => {
    const lines = present([change('Nome', text(before?.name), text(after.name)), change('Volume', before?.volume, after.volume), change('Emoji', before?.emoji?.toString(), after.emoji?.toString())]);
    if (lines.length === 0) return;
    submit(base('soundboard.update', after.guildId, { subjectId: after.soundId, values: { name: text(after.name), changes: lines.join('\n') }, footer: `ID do efeito: ${after.soundId}` }));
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
    if (known) {
      goneInvites.set(inviteKey(guildId, invite.code), { invite: known, at: Date.now() });
      if (goneInvites.size > 200) goneInvites.delete(goneInvites.keys().next().value ?? '');
    }
    submit(base('invite.delete', guildId, {
      ...(invite.channelId ? { channelId: invite.channelId } : {}),
      values: { code: invite.code, ...(invite.channelId ? { channel: channelMention(invite.channelId) } : {}) },
      ...(known ? { meta: { ...(known.expiresAt !== null ? { expiresAt: known.expiresAt } : {}), ...(known.maxUses !== null ? { maxUses: known.maxUses } : {}) } } : {}),
      footer: `Código: ${invite.code}`,
    }));
  });

  return {
    stop(): void {
      stopped = true;
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      timeoutTimer = undefined;
      timeoutEnds.clear();
      if (templateStart !== undefined) clearTimeout(templateStart);
      if (templateTimer !== undefined) clearInterval(templateTimer);
    },
  };
}
