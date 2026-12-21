import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { readSiteConfig } from './config.js';
import { isDiscordSnowflake, requestIdOf, requireSameOrigin, sendJson, type GuildAuthorization } from './http-utils.js';
import { errorNameOf, siteLog } from './log.js';
import { absoluteTtlSeconds, idleTtlSeconds, maxGuilds, maxSessions, maxSessionsPerUser, memorySessionStore, type Session, type SessionGuild, type SessionStore, type SessionUser } from './session-store.js';

type SiteConfig = ReturnType<typeof readSiteConfig>;
/** Perfil do bot (nome, ID e foto) que o preview das mensagens usa no lugar do usuário que dispara a ação. */
type BotProfile = { id: string; name: string; avatarUrl: string | null };
type PublicSessionUser = { label: string; avatarUrl: string | null };
type DiscordGuild = { id?: unknown; name?: unknown; icon?: unknown; banner?: unknown; owner?: unknown; permissions?: unknown; approximate_member_count?: unknown };

const discordApi = 'https://discord.com/api/v10';
/**
 * Nomes dos cookies. Em https usam o prefixo `__Host-`, que o navegador só aceita com Secure,
 * Path=/ e sem Domain: nenhum subdomínio consegue plantar ou trocar o cookie.
 */
export function cookieNames(siteUrl: string): { readonly session: string; readonly oauth: string } {
  const prefix = siteUrl.startsWith('https:') ? '__Host-' : '';
  return { session: `${prefix}kuruttina_session`, oauth: `${prefix}kuruttina_oauth` };
}
const renewStepMs = 60 * 60 * 1000;
const oauthTtlSeconds = 10 * 60;
// Logins começados e ainda não terminados (10 minutos cada); o limitador por IP segura quem repete.
const maxPending = 1000;
// Se o store não responder no boot (banco fora do ar), tenta recarregar as sessões a cada 30 segundos.
const reloadRetryMs = 30_000;
const botGuildsTtlMs = 15_000;
const maxBotGuildPages = 10;
const iconHash = /^(?:a_)?[a-f0-9]{1,64}$/u;
// Permissões pedidas no convite: ver e escrever em canais, embeds, anexos, histórico, emojis e reações,
// mais banir, expulsar e castigar membros (os comandos de moderação) e gerenciar cargos (cargos pré-prontos e
// auto role).
const invitePermissions = [10n, 11n, 14n, 15n, 16n, 18n, 6n, 38n, 2n, 1n, 40n, 28n].reduce((bits, bit) => bits | (1n << bit), 0n);
// ADMINISTRATOR (0x8) ou MANAGE_GUILD (0x20): quem pode configurar um servidor.
const manageBits = 0x28n;

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const randomToken = (): string => randomBytes(32).toString('base64url');

function readCookie(header: string | undefined, name: string): string {
  for (const part of (header ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}

async function discordRequest(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(discordApi + path, { ...init, signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Discord respondeu ${response.status}.`);
  return response.json();
}

function toSessionGuild(raw: DiscordGuild): SessionGuild | null {
  if (typeof raw.id !== 'string' || !isDiscordSnowflake(raw.id) || typeof raw.name !== 'string') return null;
  const icon = typeof raw.icon === 'string' && iconHash.test(raw.icon) ? raw.icon : null;
  const banner = typeof raw.banner === 'string' && iconHash.test(raw.banner) ? raw.banner : null;
  return {
    id: raw.id,
    name: raw.name.slice(0, 100),
    iconUrl: icon ? `https://cdn.discordapp.com/icons/${raw.id}/${icon}.png?size=64` : null,
    bannerUrl: banner ? `https://cdn.discordapp.com/banners/${raw.id}/${banner}.png?size=1024` : null,
    members: typeof raw.approximate_member_count === 'number' ? raw.approximate_member_count : null,
  };
}

function canManage(raw: DiscordGuild): boolean {
  if (raw.owner === true) return true;
  try { return (BigInt(typeof raw.permissions === 'string' ? raw.permissions : '0') & manageBits) !== 0n; } catch { return false; }
}

// As sessões vivem na memória do processo e são copiadas para o `store` (banco, por padrão), que as devolve
// quando o site reinicia: deploy ou queda não derrubam o login. Falha do store nunca derruba o login.
export async function createAuth(config: SiteConfig, loadActiveDevId: () => Promise<string | null>, store: SessionStore = memorySessionStore) {
  const sessions = new Map<string, Session>();
  // Enquanto o store não carregou, guarda o que saiu (logout, vencimento) para a carga atrasada não ressuscitar.
  const dropped = new Set<string>();
  let loaded = false;
  const load = async (): Promise<void> => {
    const now = Date.now();
    const merged = new Map(sessions);
    for (const [key, session] of await store.load()) {
      if (!dropped.has(key) && !merged.has(key) && session.expires > now) merged.set(key, session);
    }
    // Do login mais antigo para o mais novo: quando passa do limite, sai sempre a sessão mais antiga.
    const ordered = [...merged].sort(([, a], [, b]) => a.created - b.created).slice(-maxSessions);
    sessions.clear();
    for (const [key, session] of ordered) sessions.set(key, session);
    // Do mais novo para o mais antigo: cada pessoa fica com os seus `maxSessionsPerUser` logins mais recentes.
    const perUser = new Map<string, number>();
    for (const [key, session] of [...sessions].reverse()) {
      const count = (perUser.get(session.user.id) ?? 0) + 1;
      perUser.set(session.user.id, count);
      if (count > maxSessionsPerUser) { sessions.delete(key); void store.remove(key, sessions).catch(() => {}); }
    }
    loaded = true;
    dropped.clear();
  };
  const retryLoad = (): void => {
    setTimeout(() => { load().catch(retryLoad); }, reloadRetryMs).unref();
  };
  await load().catch(retryLoad);
  const save = (key: string, session: Session): Promise<void> => store.save(key, session, sessions).catch(() => {});
  const drop = (key: string): Promise<void> => {
    if (!loaded) dropped.add(key);
    return store.remove(key, sessions).catch(() => {});
  };
  // `replaces`: hash da sessão aberta quando o login começou ("Atualizar lista"); sai quando a nova abre.
  const pending = new Map<string, { verifier: string; expires: number; replaces?: string }>();
  const { session: sessionCookie, oauth: oauthCookie } = cookieNames(config.siteUrl);
  const cookieAttributes = (maxAge: number, sameSite: 'Strict' | 'Lax'): string => `HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${maxAge}${config.siteUrl.startsWith('https:') ? '; Secure' : ''}`;

  const prune = (): void => {
    const now = Date.now();
    for (const [key, value] of sessions) if (value.expires <= now || value.created + absoluteTtlSeconds * 1000 <= now) { sessions.delete(key); void drop(key); }
    for (const [key, value] of pending) if (value.expires <= now) pending.delete(key);
  };
  const currentSession = (req: IncomingMessage): Session | undefined => {
    prune();
    const key = hashToken(readCookie(req.headers.cookie, sessionCookie));
    const session = sessions.get(key);
    if (session) {
      // Cada acesso renova por mais 7 dias, sem passar de 14 dias desde o login; grava só se mudou mais de 1 hora.
      const renewed = Math.min(Date.now() + idleTtlSeconds * 1000, session.created + absoluteTtlSeconds * 1000);
      if (renewed - session.expires > renewStepMs) { session.expires = renewed; void save(key, session); }
    }
    return session;
  };
  // Devolve o cookie depois de gravar a sessão no store, para um reinício logo após o login não perdê-la.
  const openSession = async (user: SessionUser, guilds: SessionGuild[]): Promise<string> => {
    // As sessões estão em ordem de login: a primeira da pessoa é a mais antiga dela.
    const own = [...sessions].filter(([, session]) => session.user.id === user.id).map(([key]) => key);
    for (const key of own.slice(0, Math.max(0, own.length - maxSessionsPerUser + 1))) {
      sessions.delete(key);
      void drop(key);
    }
    if (sessions.size >= maxSessions) {
      const oldest = sessions.keys().next().value as string;
      sessions.delete(oldest);
      void drop(oldest);
    }
    const token = randomToken();
    const now = Date.now();
    const key = hashToken(token);
    const session = { created: now, expires: now + idleTtlSeconds * 1000, user, guilds: guilds.slice(0, maxGuilds) };
    sessions.set(key, session);
    await save(key, session);
    return `${sessionCookie}=${token}; ${cookieAttributes(absoluteTtlSeconds, 'Strict')}`;
  };
  // `id` do Discord nunca sai para o cliente: fica só para auditoria no servidor (ex.: quem criou um template).
  const toPublicUser = ({ label, avatarUrl }: SessionUser): PublicSessionUser => ({ label, avatarUrl });
  // Perfil do bot lido pelo token do bot e guardado por 10 minutos; sem token ou em falha, o preview usa o padrão.
  let botCache: { value: BotProfile | null; expires: number } | undefined;
  async function botProfile(): Promise<BotProfile | null> {
    if (!config.botToken) return null;
    if (botCache && botCache.expires > Date.now()) return botCache.value;
    let value: BotProfile | null = null;
    try {
      const raw = (await discordRequest('/users/@me', { headers: { Authorization: `Bot ${config.botToken}` } })) as { id?: unknown; username?: unknown; global_name?: unknown; avatar?: unknown };
      if (typeof raw.id === 'string' && isDiscordSnowflake(raw.id)) {
        const name = typeof raw.global_name === 'string' && raw.global_name ? raw.global_name : raw.username;
        const avatar = typeof raw.avatar === 'string' && iconHash.test(raw.avatar) ? raw.avatar : null;
        if (typeof name === 'string' && name !== '') value = { id: raw.id, name: name.slice(0, 32), avatarUrl: avatar ? `https://cdn.discordapp.com/avatars/${raw.id}/${avatar}.png?size=256` : null };
      }
    } catch {
      value = null;
    }
    botCache = { value, expires: Date.now() + (value ? 600_000 : 30_000) };
    return value;
  }
  // Ícone do app e foto do bot lidos pelo token do bot; cada imagem cai no R2 sozinha quando falta ou falha.
  let botImagesCache: { value: { avatarUrl: string; appIconUrl: string }; expires: number } | undefined;
  async function botImages(): Promise<{ avatarUrl: string; appIconUrl: string }> {
    const fallback = config.avatarUrl;
    if (!config.botToken) return { avatarUrl: fallback, appIconUrl: fallback };
    if (botImagesCache && botImagesCache.expires > Date.now()) return botImagesCache.value;
    const headers = { Authorization: `Bot ${config.botToken}` };
    const lookup = async (path: string, folder: string, field: string, size: number): Promise<{ url: string | null; failed: boolean }> => {
      try {
        const raw = (await discordRequest(path, { headers })) as Record<string, unknown> | null;
        const id = raw?.id;
        const hash = raw?.[field];
        if (!isDiscordSnowflake(id) || typeof hash !== 'string' || !iconHash.test(hash)) return { url: null, failed: false };
        return { url: `https://cdn.discordapp.com/${folder}/${id}/${hash}.png?size=${size}`, failed: false };
      } catch {
        return { url: null, failed: true };
      }
    };
    const [appIcon, avatar] = await Promise.all([
      lookup('/applications/@me', 'app-icons', 'icon', 128),
      lookup('/users/@me', 'avatars', 'avatar', 512),
    ]);
    const value = { avatarUrl: avatar.url ?? fallback, appIconUrl: appIcon.url ?? fallback };
    botImagesCache = { value, expires: Date.now() + (appIcon.failed || avatar.failed ? 30_000 : 600_000) };
    return value;
  }
  // IDs dos servidores em que o bot está, lidos pelo token do bot e guardados por pouco tempo (o usuário volta
  // do convite e a lista se atualiza). `null` quando não dá para saber: a tela então não mostra o convite.
  let botGuildsCache: { value: Set<string> | null; expires: number } | undefined;
  async function botGuildIds(): Promise<Set<string> | null> {
    if (!config.botToken) return null;
    if (botGuildsCache && botGuildsCache.expires > Date.now()) return botGuildsCache.value;
    let value: Set<string> | null = new Set<string>();
    try {
      const headers = { Authorization: `Bot ${config.botToken}` };
      let after = '';
      for (let page = 0; page < maxBotGuildPages; page += 1) {
        const batch = (await discordRequest(`/users/@me/guilds?limit=200${after}`, { headers })) as Array<{ id?: unknown }>;
        const ids = batch.flatMap((guild) => (typeof guild.id === 'string' && isDiscordSnowflake(guild.id) ? [guild.id] : []));
        for (const id of ids) value.add(id);
        if (batch.length < 200 || ids.length === 0) break;
        after = `&after=${ids[ids.length - 1]}`;
      }
    } catch {
      value = null;
    }
    botGuildsCache = { value, expires: Date.now() + (value ? botGuildsTtlMs : 5_000) };
    return value;
  }
  // Convite que já abre com o servidor escolhido; o Discord pede a confirmação de quem tem permissão.
  const inviteUrl = (botId: string, guildId: string): string => `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: botId,
    scope: 'bot applications.commands',
    permissions: invitePermissions.toString(),
    guild_id: guildId,
    disable_guild_select: 'true',
  })}`;
  const sessionBody = async (session: Session | undefined) => {
    const [bot, present] = session ? await Promise.all([botProfile(), botGuildIds()]) : [null, null];
    const botId = bot?.id ?? config.oauth?.clientId;
    // Servidores com o bot primeiro; dentro de cada grupo, por nome.
    const guilds = session?.guilds.map((guild) => {
      const botIn = present ? present.has(guild.id) : null;
      return { ...guild, botIn, inviteUrl: botIn === false && botId ? inviteUrl(botId, guild.id) : null };
    }).sort((a, b) => Number(b.botIn !== false) - Number(a.botIn !== false) || a.name.localeCompare(b.name, 'pt-BR'));
    return {
      mock: config.devMock,
      discord: config.oauth !== undefined,
      authenticated: session !== undefined,
      ...(session ? { user: toPublicUser(session.user), guilds, ...(bot ? { bot } : {}) } : {}),
    };
  };

  // Servidores do dev no mock: os do bot em que o user_id ativo de papel dev é membro.
  // Sem token do bot a sessão abre sem servidores. O mock não tem token OAuth do usuário.
  async function mockGuilds(devId: string): Promise<SessionGuild[]> {
    if (!config.botToken) return [];
    const headers = { Authorization: `Bot ${config.botToken}` };
    const botGuilds = (await discordRequest('/users/@me/guilds?limit=100', { headers })) as DiscordGuild[];
    const checked = await Promise.allSettled(botGuilds.slice(0, 25).map(async (guild) => {
      if (typeof guild.id !== 'string' || !isDiscordSnowflake(guild.id)) return null;
      await discordRequest(`/guilds/${guild.id}/members/${devId}`, { headers });
      return toSessionGuild((await discordRequest(`/guilds/${guild.id}?with_counts=true`, { headers })) as DiscordGuild);
    }));
    return checked.flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : []));
  }

  // Nome e foto do dev no mock, lidos pelo token do bot; sem token ou em falha, cai para "Dev" sem foto.
  async function mockProfile(devId: string): Promise<SessionUser> {
    const fallback = { id: devId, label: 'Dev', avatarUrl: null };
    if (!config.botToken) return fallback;
    try {
      const profile = (await discordRequest(`/users/${devId}`, { headers: { Authorization: `Bot ${config.botToken}` } })) as { username?: unknown; global_name?: unknown; avatar?: unknown };
      const name = typeof profile.global_name === 'string' && profile.global_name ? profile.global_name : typeof profile.username === 'string' ? profile.username : 'Dev';
      const avatar = typeof profile.avatar === 'string' && iconHash.test(profile.avatar) ? profile.avatar : null;
      return { id: devId, label: name.slice(0, 64), avatarUrl: avatar ? `https://cdn.discordapp.com/avatars/${devId}/${avatar}.png?size=64` : null };
    } catch {
      return fallback;
    }
  }

  // `?atualizar=1` (botão "Atualizar lista" do painel) relê os servidores: `prompt=none` dispensa a tela de
  // autorização para quem já autorizou o app. O cookie da sessão é Strict e não volta no callback, que vem do
  // Discord; por isso a sessão atual é anotada aqui e encerrada só quando a nova abrir.
  function startLogin(req: IncomingMessage, res: ServerResponse, search: string): void {
    if (!config.oauth) { res.writeHead(302, { Location: '/login?erro=indisponivel' }).end(); return; }
    prune();
    if (pending.size >= maxPending) pending.delete(pending.keys().next().value as string);
    const state = randomToken();
    const verifier = randomToken();
    const refresh = new URLSearchParams(search).get('atualizar') === '1';
    const currentKey = hashToken(readCookie(req.headers.cookie, sessionCookie));
    const replaces = sessions.has(currentKey) ? currentKey : undefined;
    pending.set(hashToken(state), { verifier, expires: Date.now() + oauthTtlSeconds * 1000, ...(replaces ? { replaces } : {}) });
    const query = new URLSearchParams({
      client_id: config.oauth.clientId,
      response_type: 'code',
      redirect_uri: config.oauth.redirectUri,
      scope: 'identify guilds',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...(refresh ? { prompt: 'none' } : {}),
    });
    res.writeHead(302, {
      Location: `https://discord.com/oauth2/authorize?${query}`,
      'Set-Cookie': `${oauthCookie}=${state}; ${cookieAttributes(oauthTtlSeconds, 'Lax')}`,
      'Cache-Control': 'no-store',
    }).end();
  }

  async function finishLogin(req: IncomingMessage, res: ServerResponse, query: URLSearchParams): Promise<void> {
    const clearOauth = `${oauthCookie}=; ${cookieAttributes(0, 'Lax')}`;
    const fail = (): void => { res.writeHead(302, { Location: '/login?erro=login', 'Set-Cookie': clearOauth, 'Cache-Control': 'no-store' }).end(); };
    const state = query.get('state') ?? '';
    const code = query.get('code') ?? '';
    prune();
    const entry = pending.get(hashToken(state));
    pending.delete(hashToken(state));
    if (!config.oauth || !entry || !code || state !== readCookie(req.headers.cookie, oauthCookie)) { fail(); return; }
    try {
      const token = (await discordRequest('/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.oauth.clientId,
          client_secret: config.oauth.clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: config.oauth.redirectUri,
          code_verifier: entry.verifier,
        }),
      })) as { access_token?: unknown };
      if (typeof token.access_token !== 'string') throw new Error('Resposta de token inválida.');
      const headers = { Authorization: `Bearer ${token.access_token}` };
      const profile = (await discordRequest('/users/@me', { headers })) as { id?: unknown; username?: unknown; global_name?: unknown; avatar?: unknown };
      if (typeof profile.id !== 'string' || !isDiscordSnowflake(profile.id)) throw new Error('Identidade inválida.');
      const name = typeof profile.global_name === 'string' && profile.global_name ? profile.global_name : typeof profile.username === 'string' ? profile.username : 'Usuário';
      const avatar = typeof profile.avatar === 'string' && iconHash.test(profile.avatar) ? profile.avatar : null;
      const rawGuilds = (await discordRequest('/users/@me/guilds?with_counts=true', { headers })) as DiscordGuild[];
      const guilds = rawGuilds.filter(canManage).flatMap((guild) => { const item = toSessionGuild(guild); return item ? [item] : []; });
      // O access token não é guardado: a lista de servidores vale pela sessão e o login seguinte a renova.
      if (entry.replaces && sessions.delete(entry.replaces)) await drop(entry.replaces);
      res.writeHead(302, {
        Location: '/dashboard',
        'Set-Cookie': [await openSession({ id: profile.id, label: name.slice(0, 64), avatarUrl: avatar ? `https://cdn.discordapp.com/avatars/${profile.id}/${avatar}.png?size=64` : null }, guilds), clearOauth],
        'Cache-Control': 'no-store',
      }).end();
    } catch (error: unknown) {
      siteLog('warn', 'site_oauth_failed', { requestId: requestIdOf(res) ?? null, errorName: errorNameOf(error) });
      fail();
    }
  }

  async function mockLogin(res: ServerResponse): Promise<void> {
    if (!config.devMock) { sendJson(res, 404, { error: 'not_found' }); return; }
    let devId: string | null;
    try {
      devId = await loadActiveDevId();
    } catch {
      sendJson(res, 503, { error: 'dev_indisponivel' });
      return;
    }
    if (devId == null) { sendJson(res, 409, { error: 'dev_ausente' }); return; }
    if (!isDiscordSnowflake(devId)) { sendJson(res, 503, { error: 'dev_indisponivel' }); return; }
    try {
      const [guilds, user] = await Promise.all([mockGuilds(devId), mockProfile(devId)]);
      const cookie = await openSession(user, guilds);
      sendJson(res, 200, await sessionBody({ created: 0, expires: 0, user, guilds }), { 'Set-Cookie': cookie });
    } catch {
      sendJson(res, 502, { error: 'discord_indisponivel' });
    }
  }

  // Para outros módulos de API (ex.: templates): confirma sessão e que o servidor está entre os que o usuário administra.
  // Devolve o Discord ID só para auditoria no servidor; nunca o reenvie ao cliente.
  // Distingue "sem sessão" (401, peça login) de "sessão sem acesso a este servidor" (404, sem revelar o motivo).
  function getAuthorizedGuild(req: IncomingMessage, guildId: string): GuildAuthorization {
    const session = currentSession(req);
    if (!session) return { status: 'unauthenticated' };
    if (!session.guilds.some((guild) => guild.id === guildId)) return { status: 'forbidden' };
    return { status: 'ok', discordId: session.user.id };
  }

  // Servidores que a pessoa administra e em que o bot também está (os "em comum"), na ordem da sessão. Sem sessão,
  // ou sem como saber onde o bot está, devolve vazio.
  async function getCommonGuilds(req: IncomingMessage): Promise<SessionGuild[]> {
    const session = currentSession(req);
    if (!session) return [];
    const present = await botGuildIds();
    return present ? session.guilds.filter((guild) => present.has(guild.id)) : [];
  }

  // Devolve true quando a rota é de autenticação e já foi respondida.
  const handle = function handle(req: IncomingMessage, res: ServerResponse, path: string, search: string): boolean {
    if (path === '/auth/discord' && (req.method === 'GET' || req.method === 'HEAD')) { startLogin(req, res, search); return true; }
    if (path === '/auth/callback' && (req.method === 'GET' || req.method === 'HEAD')) { void finishLogin(req, res, new URLSearchParams(search)); return true; }
    if (!path.startsWith('/api/')) return false;
    if (path === '/api/session') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true; }
      void sessionBody(currentSession(req)).then((body) => sendJson(res, 200, body));
      return true;
    }
    // Outras rotas de API (ex.: templates de mensagem) são de outro módulo; não decide 404 por elas.
    if (path !== '/api/mock-login' && path !== '/api/logout') return false;
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return true; }
    req.resume();
    if (!requireSameOrigin(req, res, config.siteUrl)) return true;
    const key = hashToken(readCookie(req.headers.cookie, sessionCookie));
    // O logout só responde depois de apagar a sessão no store: um reinício logo depois não a traz de volta.
    const revoked = sessions.delete(key) ? drop(key) : Promise.resolve();
    if (path === '/api/logout') {
      void revoked.then(() => sessionBody(undefined)).then((body) => sendJson(res, 200, body, { 'Set-Cookie': `${sessionCookie}=; ${cookieAttributes(0, 'Strict')}` }));
    } else {
      void revoked.then(() => mockLogin(res));
    }
    return true;
  };

  return { handle, getAuthorizedGuild, getCommonGuilds, botImages };
}
