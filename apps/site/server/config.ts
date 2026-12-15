import { isIP } from 'node:net';
import { readDatabaseConfig } from '@kuruttina/database';

function readHost(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  if (!value) return '127.0.0.1';
  if (isIP(value) === 0) throw new Error('HOST inválido para o site.');
  return value;
}

function readSiteUrl(raw: string | undefined, production: boolean): string {
  let url: URL;
  try { url = new URL(raw?.trim() ?? ''); } catch { throw new Error('SITE_URL inválida para o site.'); }
  const https = url.protocol === 'https:';
  if ((production && !https) || (!https && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('SITE_URL inválida para o site.');
  }
  return url.origin;
}

// O login mock existe só com APP_ENV=development. O id do dev vem do banco, não de variável de ambiente.
// Production nunca liga o mock, mesmo que OWNER_ID ou o token do bot estejam no processo.
function readDevMock(env: NodeJS.ProcessEnv): boolean {
  return env.APP_ENV === 'development';
}

// Token do bot: o site o usa só no servidor (lista de canais, e no development a lista de servidores do DevMock).
// Em qualquer ambiente é opcional: sem ele essas leituras ficam indisponíveis, sem derrubar o site.
function readBotToken(env: NodeJS.ProcessEnv): string | undefined {
  const token = env.DISCORD_BOT_TOKEN?.trim() ?? '';
  return token || undefined;
}

// OAuth do Discord: o client id é o do próprio bot. Sem o par id/secret o login real fica indisponível, sem derrubar o site.
function readDiscordOAuth(env: NodeJS.ProcessEnv, siteUrl: string) {
  const clientId = env.DISCORD_BOT_ID?.trim() ?? '';
  const clientSecret = env.DISCORD_CLIENT_SECRET?.trim() ?? '';
  if (!/^[1-9][0-9]{16,19}$/u.test(clientId) || !clientSecret) return undefined;
  // O secret fica não enumerável, como o token do bot: o login o lê, mas a configuração serializada não o expõe.
  const oauth = { clientId, redirectUri: `${siteUrl}/auth/callback` };
  Object.defineProperty(oauth, 'clientSecret', { value: clientSecret, enumerable: false });
  return Object.freeze(oauth as typeof oauth & { readonly clientSecret: string });
}

// Onde as sessões do login ficam guardadas para sobreviver a reinícios e deploys.
// Padrão nos dois ambientes: o banco (`bot_private.site_sessions`), porque o contêiner do site é recriado a cada
// deploy e não tem volume. SESSION_FILE com um caminho usa um arquivo JSON; SESSION_FILE vazio deixa só na memória.
function readSessionStore(env: NodeJS.ProcessEnv): { sessionStore: 'database' | 'file' | 'memory'; sessionFile?: string } {
  if (env.SESSION_FILE === undefined) return { sessionStore: 'database' };
  const file = env.SESSION_FILE.trim();
  return file ? { sessionStore: 'file', sessionFile: file } : { sessionStore: 'memory' };
}

export function readSiteConfig(env: NodeJS.ProcessEnv) {
  if (env.APP_ENV !== 'development' && env.APP_ENV !== 'production') throw new Error('APP_ENV inválido para o site.');
  const devMock = readDevMock(env);
  const rawPort = env.PORT ?? '3666';
  if (!/^\d{1,5}$/u.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) throw new Error('PORT inválida para o site.');
  let base: URL;
  try { base = new URL(env.ASSETS_BASE_URL ?? ''); } catch { throw new Error('ASSETS_BASE_URL inválida para o site.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || (base.port && base.port !== '443')) throw new Error('ASSETS_BASE_URL deve ser uma URL HTTPS pública sem credenciais ou parâmetros.');
  // Only relative object keys are persisted; the browser loads media directly from R2.
  const avatarPath = 'icons/Icons/1.jpg';
  // Capa da Home: recorte transparente de uma garota em preto e branco, usado nos dois temas.
  const homeCoverPath = 'dashboard/LaddingPage/KuruttinaCard.webp';
  // Lua da Home: foto recortada (NASA), mesma nos dois temas; o CSS só ajusta brilho e contraste.
  const homeMoonPath = 'dashboard/LaddingPage/KuruttinaMoon.webp';
  // Brilho da lua: a imagem do design (branco com alfa, com raios e estrias), desenhada por cima da lua; gradiente CSS não reproduz.
  const homeMoonGlowPath = 'dashboard/LaddingPage/KuruttinaMoonGlow.webp';
  base.pathname = `${base.pathname.replace(/\/$/u, '')}/`;
  const siteUrl = readSiteUrl(env.SITE_URL ?? (env.APP_ENV === 'development' ? `http://localhost:${Number(rawPort)}` : undefined), env.APP_ENV === 'production');
  const oauth = readDiscordOAuth(env, siteUrl);
  const botToken = readBotToken(env);
  // Role própria do site (`kuruttina_site`), distinta da do bot: privilégios mínimos por capacidade.
  const database = readDatabaseConfig(env, env.APP_ENV, 'runtime', 'kuruttina_site');
  const target: 'development' | 'production' = env.APP_ENV;
  const settings = {
    target,
    port: Number(rawPort),
    host: readHost(env.HOST),
    siteUrl,
    assetsOrigin: base.origin,
    avatarUrl: new URL(avatarPath, base).href,
    homeCoverUrl: new URL(homeCoverPath, base).href,
    homeMoonUrl: new URL(homeMoonPath, base).href,
    homeMoonGlowUrl: new URL(homeMoonGlowPath, base).href,
    devMock,
    oauth,
    ...readSessionStore(env),
    database,
  };
  // O token fica não enumerável: o código do servidor o lê, mas JSON.stringify, spread e util.inspect da configuração não o expõem.
  Object.defineProperty(settings, 'botToken', { value: botToken, enumerable: false });
  return Object.freeze(settings as typeof settings & { readonly botToken: string | undefined });
}
