/**
 * Identidade de webhook (nome e foto) de um envio avulso. Módulo puro, usado pelo site
 * (que valida o pedido), pelo bot (que revalida o que vem da fila) e pela prévia do painel.
 *
 * Nada aqui busca a URL: quem baixa a imagem é o Discord. A validação só reduz a superfície
 * (https literal, sem credencial, porta padrão, host de nome, extensão de imagem); ela não
 * prova que o conteúdo do link é inofensivo.
 */

/** Tamanho do nome do webhook, em caracteres. A doc do Discord (Create Webhook) aceita de 1 a 80. */
export const WEBHOOK_NAME_MAX = 80;
/** Tamanho máximo da URL da foto, depois de normalizada. */
export const WEBHOOK_AVATAR_URL_MAX = 300;

/** A doc do Discord recusa nome de webhook que contenha `clyde` ou `discord`, sem diferenciar maiúsculas. */
const FORBIDDEN_NAME = /clyde|discord/iu;
const CONTROL_OR_BRACE = /[\p{Cc}{}]/u;
const UNSAFE_URL_CHARS = /[\s\p{Cc}\\{}]/u;
const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif)$/iu;
const IPV4_LIKE = /^\d{1,3}(?:\.\d{1,3}){3}$/u;
const TOP_LEVEL_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/iu;
const LOCAL_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home', '.corp'];

/**
 * @typedef {'invalid_webhook_name'|'invalid_webhook_avatar'} WebhookErrorCode
 * @typedef {{name: string, avatarUrl: string|null}} WebhookIdentity
 */

/** Nome do webhook: texto simples, de 1 a 80 caracteres depois do `trim`, sem variável nem caractere de controle.
 * @param {unknown} value @returns {string|null} Nome limpo, ou `null` quando é inválido. */
export function normalizeWebhookName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  const length = [...name].length;
  if (length < 1 || length > WEBHOOK_NAME_MAX) return null;
  if (CONTROL_OR_BRACE.test(name) || FORBIDDEN_NAME.test(name)) return null;
  return name;
}

/** Foto do webhook: URL https literal de imagem. Devolve a URL normalizada, ou `null` quando é inválida.
 * Recusa credencial embutida, porta, IP, host sem ponto ou local, fragmento, variável e extensão que não seja
 * png, jpg, jpeg, webp ou gif (a consulta, como `?size=256`, é aceita).
 * @param {unknown} value @returns {string|null} */
export function normalizeWebhookAvatarUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || text.length > WEBHOOK_AVATAR_URL_MAX || UNSAFE_URL_CHARS.test(text)) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '' || url.hash !== '') return null;
  const host = url.hostname.toLowerCase();
  // `[::1]` e `127.0.0.1` não são nomes de host públicos; o Discord também não os baixaria, mas não dependemos disso.
  if (host.includes(':') || host.startsWith('[') || IPV4_LIKE.test(host)) return null;
  if (!host.includes('.') || host.endsWith('.') || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  const topLevel = host.slice(host.lastIndexOf('.') + 1);
  if (!TOP_LEVEL_LABEL.test(topLevel)) return null;
  if (!IMAGE_EXTENSION.test(url.pathname)) return null;
  const href = url.href;
  return href.length <= WEBHOOK_AVATAR_URL_MAX ? href : null;
}

/**
 * Valida o par nome e foto. A foto é opcional (`null`, `undefined` ou texto vazio = sem foto); o nome é obrigatório.
 * @param {{name?: unknown, avatarUrl?: unknown}} input
 * @returns {{ok: true, value: WebhookIdentity}|{ok: false, code: WebhookErrorCode}}
 */
export function validateWebhookIdentity(input) {
  const name = normalizeWebhookName(input.name);
  if (name === null) return { ok: false, code: 'invalid_webhook_name' };
  const raw = input.avatarUrl;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return { ok: true, value: { name, avatarUrl: null } };
  }
  const avatarUrl = normalizeWebhookAvatarUrl(raw);
  if (avatarUrl === null) return { ok: false, code: 'invalid_webhook_avatar' };
  return { ok: true, value: { name, avatarUrl } };
}
