/**
 * Leituras do Discord feitas pelo servidor do site com o token do bot (nunca com o do usuário).
 * Decisão: docs/decisions/site-holds-bot-token.md. O token fica só aqui, no servidor: nada dele vai ao
 * navegador, a respostas de erro ou a logs. Só existem leituras (GET) de caminhos fixos, montados
 * com IDs já validados; qualquer novo uso do token entra neste arquivo.
 */
import type { readSiteConfig } from './config.js';
import { isDiscordSnowflake } from './http-utils.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;

export type GuildChannel = { id: string; name: string; type: 'text' | 'announcement'; category: string | null };
/** Canal de voz (`voice`) ou de palco (`stage`). */
export type GuildVoiceChannel = { id: string; name: string; type: 'voice' | 'stage'; category: string | null };
export type GuildCategory = { id: string; name: string };
/** `iconUrl` e `unicodeEmoji` são os ícones que o Discord dá ao cargo (ambos podem faltar). */
export type GuildRole = { id: string; name: string; color: string | null; managed: boolean; iconUrl: string | null; unicodeEmoji: string | null; dangerous: boolean };
/** Cargo que o bot reaproveita na importação de cores em vez de criar outro (cor em `#rrggbb`). */
export type ReusableRole = { name: string; color: string };
/** Emoji personalizado do servidor; `url` é a imagem no CDN do Discord (PNG, ou GIF se animado). */
export type GuildEmoji = { id: string; name: string; animated: boolean; url: string };

export type DiscordListResult<T> =
  | { readonly ok: true; readonly items: T[] }
  | { readonly ok: false; readonly reason: 'unavailable' | 'bot_not_in_guild' };

type RawChannel = { id?: unknown; name?: unknown; type?: unknown; parent_id?: unknown; position?: unknown };
type RawRole = { id?: unknown; name?: unknown; color?: unknown; position?: unknown; managed?: unknown; icon?: unknown; unicode_emoji?: unknown; permissions?: unknown };
type RawEmoji = { id?: unknown; name?: unknown; animated?: unknown; available?: unknown };

const discordApi = 'https://discord.com/api/v10';
const CATEGORY = 4;
const channelTypes: Record<number, GuildChannel['type']> = { 0: 'text', 5: 'announcement' };
const voiceChannelTypes: Record<number, GuildVoiceChannel['type']> = { 2: 'voice', 13: 'stage' };
const cacheMs = 30_000;
/** 403/404 também ficam em cache: sem isso, quem repete a chamada num servidor sem o bot gasta o token do bot a cada vez. */
const deniedCacheMs = 60_000;
/** Espera mínima depois de um 429 sem Retry-After legível. */
const minRetryMs = 1_000;
const maxCachedPaths = 300;
const maxItems = 500;
/** Idade mínima de uma lista de cargos para ser lida de novo a pedido do painel: segura rajadas no Discord. */
const freshRolesMinAgeMs = 2_000;

/**
 * Permissões que um cargo entregue automaticamente nunca pode ter: quem entra ficaria com poder de administração ou
 * de moderação. Administrador, Expulsar, Banir, Gerenciar canais, Gerenciar servidor, Gerenciar cargos, Gerenciar
 * webhooks e Castigar membros. O bot aplica a mesma lista na hora de entregar (`apps/bot/.../autoRole.ts`); o teste
 * `tests/autoRoleApi.test.ts` falha se as duas divergirem.
 */
export const DANGEROUS_ROLE_PERMISSIONS: bigint = 0x8n | 0x2n | 0x4n | 0x10n | 0x20n | 0x10000000n | 0x20000000n | (1n << 40n);

/** `permissions` chega do Discord como texto decimal; qualquer coisa diferente disso não é tratada como perigosa. */
function isDangerous(permissions: unknown): boolean {
  if (typeof permissions !== 'string' || !/^[0-9]{1,20}$/u.test(permissions)) return false;
  return (BigInt(permissions) & DANGEROUS_ROLE_PERMISSIONS) !== 0n;
}

const position = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function rawChannels(raw: unknown): RawChannel[] {
  if (!Array.isArray(raw)) return [];
  return (raw as RawChannel[]).slice(0, maxItems).filter((entry) => typeof entry?.id === 'string' && isDiscordSnowflake(entry.id));
}

function categoriesOf(entries: RawChannel[]): Map<string, { name: string; position: number }> {
  const categories = new Map<string, { name: string; position: number }>();
  for (const entry of entries) {
    if (entry.type === CATEGORY && typeof entry.name === 'string') categories.set(entry.id as string, { name: entry.name.slice(0, 100), position: position(entry.position) });
  }
  return categories;
}

/** Canais de texto e de anúncio, na ordem em que o Discord os mostra (sem categoria primeiro, depois por categoria). */
function toChannels(raw: unknown): GuildChannel[] {
  const entries = rawChannels(raw);
  const categories = categoriesOf(entries);
  return entries
    .flatMap((entry) => {
      const type = typeof entry.type === 'number' ? channelTypes[entry.type] : undefined;
      if (!type || typeof entry.name !== 'string') return [];
      const category = typeof entry.parent_id === 'string' ? categories.get(entry.parent_id) : undefined;
      return [{ channel: { id: entry.id as string, name: entry.name.slice(0, 100), type, category: category?.name ?? null }, order: [category ? category.position : -1, position(entry.position)] as const }];
    })
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    .map(({ channel }) => channel);
}

/** Canais de voz e de palco, na mesma ordem de `toChannels` (sem categoria primeiro, depois por categoria). */
function toVoiceChannels(raw: unknown): GuildVoiceChannel[] {
  const entries = rawChannels(raw);
  const categories = categoriesOf(entries);
  return entries
    .flatMap((entry) => {
      const type = typeof entry.type === 'number' ? voiceChannelTypes[entry.type] : undefined;
      if (!type || typeof entry.name !== 'string') return [];
      const category = typeof entry.parent_id === 'string' ? categories.get(entry.parent_id) : undefined;
      return [{ channel: { id: entry.id as string, name: entry.name.slice(0, 100), type, category: category?.name ?? null }, order: [category ? category.position : -1, position(entry.position)] as const }];
    })
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    .map(({ channel }) => channel);
}

function toCategories(raw: unknown): GuildCategory[] {
  const entries = rawChannels(raw);
  return [...categoriesOf(entries)]
    .sort((a, b) => a[1].position - b[1].position)
    .map(([id, category]) => ({ id, name: category.name }));
}

/** Cargos do servidor, do mais alto ao mais baixo como no Discord; o `@everyone` (mesmo id do servidor) fica de fora. */
function toRoles(raw: unknown, guildId: string): GuildRole[] {
  if (!Array.isArray(raw)) return [];
  return (raw as RawRole[])
    .slice(0, maxItems)
    .filter((entry) => typeof entry?.id === 'string' && isDiscordSnowflake(entry.id) && entry.id !== guildId && typeof entry.name === 'string')
    .sort((a, b) => position(b.position) - position(a.position))
    .map((entry) => ({
      id: entry.id as string,
      name: (entry.name as string).slice(0, 100),
      color: typeof entry.color === 'number' && entry.color > 0 && entry.color <= 0xffffff ? `#${entry.color.toString(16).padStart(6, '0')}` : null,
      managed: entry.managed === true,
      iconUrl: typeof entry.icon === 'string' && /^[A-Za-z0-9_]+$/u.test(entry.icon)
        ? `https://cdn.discordapp.com/role-icons/${entry.id as string}/${entry.icon}.png`
        : null,
      unicodeEmoji: typeof entry.unicode_emoji === 'string' && entry.unicode_emoji.length > 0 ? entry.unicode_emoji.slice(0, 32) : null,
      dangerous: isDangerous(entry.permissions),
    }));
}

/**
 * Cargos que o bot reaproveitaria ao importar cores, com a mesma regra dele (`rolePresetImporter.ts`): não gerenciado,
 * sem nenhuma permissão, com cor e abaixo do cargo mais alto do bot (o Discord só deixa o bot mexer nesses).
 */
function toReusableRoles(rawRoles: unknown, rawMember: unknown, guildId: string): ReusableRole[] {
  if (!Array.isArray(rawRoles)) return [];
  const memberRoles = (rawMember as { roles?: unknown } | null)?.roles;
  const botRoles = new Set(Array.isArray(memberRoles) ? memberRoles.filter((id): id is string => typeof id === 'string') : []);
  const entries = (rawRoles as RawRole[]).slice(0, maxItems).filter((entry) => typeof entry?.id === 'string' && isDiscordSnowflake(entry.id));
  const top = Math.max(0, ...entries.filter((entry) => botRoles.has(entry.id as string)).map((entry) => position(entry.position)));
  return entries
    .filter((entry) => entry.id !== guildId && entry.managed !== true && entry.permissions === '0' && typeof entry.name === 'string'
      && typeof entry.color === 'number' && entry.color > 0 && entry.color <= 0xffffff && position(entry.position) < top)
    .map((entry) => ({ name: entry.name as string, color: `#${(entry.color as number).toString(16).padStart(6, '0')}` }));
}

/** Emojis personalizados do servidor, por nome (sem diferenciar maiúsculas). Emoji indisponível (`available: false`) fica de fora. */
function toEmojis(raw: unknown): GuildEmoji[] {
  if (!Array.isArray(raw)) return [];
  return (raw as RawEmoji[])
    .slice(0, maxItems)
    .filter((entry) => typeof entry?.id === 'string' && isDiscordSnowflake(entry.id) && typeof entry.name === 'string' && entry.available !== false)
    .map((entry) => {
      const id = entry.id as string;
      const animated = entry.animated === true;
      return {
        id,
        name: (entry.name as string).slice(0, 32),
        animated,
        url: `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}`,
      };
    })
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
}

/** ADMINISTRATOR (0x8) ou MANAGE_ROLES (bit 28): quem pode criar e editar cargos no servidor. */
const manageRolesBits = 0x8n | 0x10000000n;

/** ADMINISTRATOR (0x8) ou MANAGE_GUILD (0x20): quem entra no painel de um servidor. */
const manageGuildBits = 0x8n | 0x20n;

export type ManageRolesResult = { ok: true; allowed: boolean } | { ok: false; reason: 'unavailable' | 'bot_not_in_guild' };

function permissionBits(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,20}$/u.test(value)) return 0n;
  return BigInt(value);
}

export function createDiscordBot(config: SiteConfig) {
  const cache = new Map<string, { expires: number; json: unknown } | { expires: number; denied: true }>();
  // Depois de um 429, nenhuma chamada sai até este instante (global) ou até o instante guardado para o caminho.
  let globalRetryAt = 0;
  // Idem para a conferência de mensagens da aba Enviadas (um 429 não global pausa as próximas conferências).
  let messageRetryAt = 0;
  const pathRetryAt = new Map<string, number>();

  function remember(path: string, entry: { expires: number; json: unknown } | { expires: number; denied: true }): void {
    if (cache.size >= maxCachedPaths) cache.delete(cache.keys().next().value as string);
    cache.set(path, entry);
  }

  /** Segundos de espera do 429, pelo cabeçalho Retry-After ou pelo `retry_after` do corpo. */
  async function retryAfterMs(response: Response): Promise<number> {
    const header = Number(response.headers.get('retry-after'));
    if (Number.isFinite(header) && header > 0) return Math.max(minRetryMs, Math.ceil(header * 1000));
    try {
      const body = (await response.json()) as { retry_after?: unknown } | null;
      if (typeof body?.retry_after === 'number' && body.retry_after > 0) return Math.max(minRetryMs, Math.ceil(body.retry_after * 1000));
    } catch { /* corpo ilegível: usa o mínimo */ }
    return minRetryMs;
  }

  /** Lê um caminho do Discord com o token do bot. Sem token, sem o bot no servidor ou com o Discord fora do ar, devolve só o motivo. */
  async function read(guildId: string, path: string): Promise<{ ok: true; json: unknown } | { ok: false; reason: 'unavailable' | 'bot_not_in_guild' }> {
    if (!config.botToken || !isDiscordSnowflake(guildId)) return { ok: false, reason: 'unavailable' };
    const now = Date.now();
    const cached = cache.get(path);
    if (cached && cached.expires > now) return 'denied' in cached ? { ok: false, reason: 'bot_not_in_guild' } : { ok: true, json: cached.json };
    if (globalRetryAt > now || (pathRetryAt.get(path) ?? 0) > now) return { ok: false, reason: 'unavailable' };
    let response: Response;
    try {
      response = await fetch(discordApi + path, { headers: { Authorization: `Bot ${config.botToken}` }, signal: AbortSignal.timeout(5_000) });
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    // 403/404: o bot não está nesse servidor (ou perdeu o acesso).
    if (response.status === 403 || response.status === 404) {
      remember(path, { expires: Date.now() + deniedCacheMs, denied: true });
      return { ok: false, reason: 'bot_not_in_guild' };
    }
    if (response.status === 429) {
      const retryAt = Date.now() + await retryAfterMs(response);
      if (response.headers.get('x-ratelimit-global') === 'true' || response.headers.get('x-ratelimit-scope') === 'global') globalRetryAt = retryAt;
      else {
        if (pathRetryAt.size >= maxCachedPaths) pathRetryAt.delete(pathRetryAt.keys().next().value as string);
        pathRetryAt.set(path, retryAt);
      }
      return { ok: false, reason: 'unavailable' };
    }
    if (!response.ok) return { ok: false, reason: 'unavailable' };
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    remember(path, { expires: Date.now() + cacheMs, json });
    return { ok: true, json };
  }

  async function list<T>(guildId: string, path: string, parse: (json: unknown) => T[]): Promise<DiscordListResult<T>> {
    const result = await read(guildId, path);
    return result.ok ? { ok: true, items: parse(result.json) } : result;
  }

  /** O bot se descobre por `/users/@me` e lê o próprio membro no servidor para saber a altura dos cargos dele. */
  async function listReusableRoles(guildId: string): Promise<DiscordListResult<ReusableRole>> {
    const me = await read(guildId, '/users/@me');
    if (!me.ok) return me;
    const botId = (me.json as { id?: unknown } | null)?.id;
    if (typeof botId !== 'string' || !isDiscordSnowflake(botId)) return { ok: false, reason: 'unavailable' };
    const [member, roles] = await Promise.all([read(guildId, `/guilds/${guildId}/members/${botId}`), read(guildId, `/guilds/${guildId}/roles`)]);
    if (!member.ok) return member;
    if (!roles.ok) return roles;
    return { ok: true, items: toReusableRoles(roles.json, member.json, guildId) };
  }

  /**
   * Se a pessoa tem agora, no servidor, alguma das permissões em `bits`: dona, ou com uma delas em algum cargo dela
   * (o @everyone conta). Lê pelo bot, não pela sessão, para valer a permissão atual. Quem não está mais no servidor não tem.
   */
  async function memberHasPermission(guildId: string, userId: string, bits: bigint): Promise<ManageRolesResult> {
    if (!isDiscordSnowflake(userId)) return { ok: true, allowed: false };
    const guild = await read(guildId, `/guilds/${guildId}`);
    if (!guild.ok) return guild;
    if ((guild.json as { owner_id?: unknown } | null)?.owner_id === userId) return { ok: true, allowed: true };
    const roles = await read(guildId, `/guilds/${guildId}/roles`);
    if (!roles.ok) return roles;
    const member = await read(guildId, `/guilds/${guildId}/members/${userId}`);
    // Com o servidor já lido, 403/404 aqui quer dizer que a pessoa não está nele.
    if (!member.ok) return member.reason === 'bot_not_in_guild' ? { ok: true, allowed: false } : member;
    const memberRoles = (member.json as { roles?: unknown } | null)?.roles;
    const held = new Set([guildId, ...(Array.isArray(memberRoles) ? memberRoles.filter((id): id is string => typeof id === 'string') : [])]);
    let granted = 0n;
    for (const entry of Array.isArray(roles.json) ? (roles.json as RawRole[]) : []) {
      if (typeof entry?.id === 'string' && held.has(entry.id)) granted |= permissionBits(entry.permissions);
    }
    return { ok: true, allowed: (granted & bits) !== 0n };
  }

  /**
   * Esquece a lista de cargos guardada, para a próxima leitura ir ao Discord. Serve quando um cargo acabou de ser criado.
   * Lista lida há menos de `minAgeMs` continua valendo.
   */
  function forgetRoles(guildId: string, minAgeMs = freshRolesMinAgeMs): void {
    const path = `/guilds/${guildId}/roles`;
    const cached = cache.get(path);
    if (cached && !('denied' in cached) && Date.now() - (cached.expires - cacheMs) >= minAgeMs) cache.delete(path);
  }

  /** Como a pessoa aparece no servidor (apelido, nome de exibição ou usuário), ou `null` se saiu ou não dá para ler agora. */
  async function memberName(guildId: string, userId: string): Promise<string | null> {
    if (!isDiscordSnowflake(userId)) return null;
    const member = await read(guildId, `/guilds/${guildId}/members/${userId}`);
    if (!member.ok) return null;
    const record = member.json as { nick?: unknown; user?: { global_name?: unknown; username?: unknown } } | null;
    const name = [record?.nick, record?.user?.global_name, record?.user?.username].find((value): value is string => typeof value === 'string' && value !== '');
    return name ?? null;
  }

  /**
   * A mensagem ainda existe? Só `gone` quando o Discord diz que a mensagem (10008) ou o canal (10003) não existem; permissão
   * negada, limite de chamadas ou Discord fora do ar dão `unknown`, e a lista mantém a mensagem. Sem cache: é a conferência
   * feita a cada abertura da aba Enviadas.
   */
  async function messageState(channelId: string, messageId: string): Promise<'exists' | 'gone' | 'unknown'> {
    if (!config.botToken || !isDiscordSnowflake(channelId) || !isDiscordSnowflake(messageId)) return 'unknown';
    if (globalRetryAt > Date.now() || messageRetryAt > Date.now()) return 'unknown';
    try {
      const response = await fetch(`${discordApi}/channels/${channelId}/messages/${messageId}`, {
        headers: { Authorization: `Bot ${config.botToken}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) return 'exists';
      if (response.status === 429) {
        const retryAt = Date.now() + await retryAfterMs(response);
        if (response.headers.get('x-ratelimit-global') === 'true' || response.headers.get('x-ratelimit-scope') === 'global') globalRetryAt = retryAt;
        else messageRetryAt = retryAt;
        return 'unknown';
      }
      if (response.status !== 404) return 'unknown';
      const code = ((await response.json().catch(() => null)) as { code?: unknown } | null)?.code;
      return code === 10008 || code === 10003 ? 'gone' : 'unknown';
    } catch {
      return 'unknown';
    }
  }

  return {
    forgetRoles,
    memberName,
    messageState,
    /** Quem pode criar e editar cargos no servidor. */
    canManageRoles: (guildId: string, userId: string) => memberHasPermission(guildId, userId, manageRolesBits),
    /** Quem pode administrar o servidor no painel: a mesma regra do login (Administrador ou Gerenciar servidor). */
    canManageGuild: (guildId: string, userId: string) => memberHasPermission(guildId, userId, manageGuildBits),
    listChannels: (guildId: string) => list(guildId, `/guilds/${guildId}/channels`, toChannels),
    // Categorias e canais (de texto ou de voz) vêm da mesma chamada ao Discord, que o cache compartilha.
    listCategories: (guildId: string) => list(guildId, `/guilds/${guildId}/channels`, toCategories),
    listVoiceChannels: (guildId: string) => list(guildId, `/guilds/${guildId}/channels`, toVoiceChannels),
    listRoles: (guildId: string) => list(guildId, `/guilds/${guildId}/roles`, (json) => toRoles(json, guildId)),
    listEmojis: (guildId: string) => list(guildId, `/guilds/${guildId}/emojis`, toEmojis),
    listReusableRoles,
  };
}

export type DiscordBot = ReturnType<typeof createDiscordBot>;
