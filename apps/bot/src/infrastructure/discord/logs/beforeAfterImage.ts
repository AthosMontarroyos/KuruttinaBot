import sharp from 'sharp';
import type { LogFile } from '#bot/application/logs/types.js';
import { imageExtension } from './attachmentCopier.js';
import { PLACEHOLDER_TEXT } from './placeholderText.js';

/**
 * Logs de troca de foto ou banner: uma imagem só, com a antiga à esquerda e a nova à direita, encostadas e com os cantos
 * arredondados (o embed do Discord só tem uma imagem grande e uma miniatura, que fica pequena no canto). A antiga é
 * baixada na hora do evento, porque o link do CDN pode parar de abrir depois da troca.
 *
 * Proteções (mesma linha da cópia de anexos): só endereços HTTPS do CDN do Discord, nos caminhos de foto, banner, ícone
 * e fundo de convite; sem redirecionamento; tempo e tamanho limitados; só PNG, JPEG, GIF ou WebP reconhecidos pelos
 * primeiros bytes viram imagem; o libvips lê no máximo 4096 × 4096 pixels e só o primeiro quadro. Nada é guardado em
 * disco nem executado.
 */

/** Formato de cada metade, pelo tipo de imagem trocada. */
export type PictureShape = 'square' | 'profileBanner' | 'wide';

export interface BeforeAfterImages {
  /** Monta a imagem de antes e depois. Sem nenhuma das duas imagens baixada, devolve `null`. Nunca lança. */
  compose(before: string | null | undefined, after: string | null | undefined, shape: PictureShape): Promise<LogFile | null>;
}

export type PictureDownload = (url: string) => Promise<Uint8Array | null>;

/** Nome do arquivo anexado; o embed aponta para ele com `attachment://`. */
export const BEFORE_AFTER_FILE_NAME = 'antes-e-depois.png';

/** Tamanho de cada metade: foto e ícone quadrados, banner de perfil 5:2, banner e fundo de convite do servidor 16:9. */
const PANEL: Readonly<Record<PictureShape, { width: number; height: number; label: 'photo' | 'image' }>> = {
  square: { width: 256, height: 256, label: 'photo' },
  profileBanner: { width: 400, height: 160, label: 'image' },
  wide: { width: 384, height: 216, label: 'image' },
};
const RADIUS = 14;
const PLACEHOLDER_BACKGROUND = '#2b2d31';
const PLACEHOLDER_INK = '#949ba4';

const DOWNLOAD_TIMEOUT_MS = 5_000;
const MAX_BYTES = 8_000_000;
const MAX_INPUT_PIXELS = 4096 * 4096;
const SHARP_TIMEOUT = { seconds: 5 } as const;
const MAX_PARALLEL = 2;
const MAX_WAITING = 20;

const CDN_HOSTS: ReadonlySet<string> = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
/** Foto e banner global, foto padrão, perfil do servidor, ícone, banner e fundo de convite do servidor. */
const PICTURE_PATH = /^\/(?:avatars|banners|icons|splashes|embed\/avatars|guilds\/\d+\/users\/\d+\/(?:avatars|banners))\/[\w./-]+$/u;

/** O endereço como `URL` se for do CDN do Discord num caminho de imagem de perfil ou servidor; senão `null`. */
export function allowedPictureUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const allowed = url.protocol === 'https:' && CDN_HOSTS.has(url.hostname) && url.username === '' && url.password === ''
    && (url.port === '' || url.port === '443') && PICTURE_PATH.test(url.pathname) && !url.pathname.includes('..');
  return allowed ? url : null;
}

/** Baixa a imagem do CDN do Discord. Fora da lista, sem resposta, com erro ou grande demais devolve `null`. */
export const downloadPicture: PictureDownload = async (raw) => {
  const url = allowedPictureUrl(raw);
  if (!url) return null;
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok || !response.body) return null;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
};

/** O mesmo caminho no endereço alternativo do Discord, que às vezes ainda tem a imagem que o CDN já apagou. */
function proxyOf(raw: string): string | null {
  const url = allowedPictureUrl(raw);
  if (!url || url.hostname !== 'cdn.discordapp.com') return null;
  url.hostname = 'media.discordapp.net';
  return url.toString();
}

/**
 * Metade sem imagem: fundo escuro com "sem foto" ou "sem imagem" no meio quando não havia imagem, ou "indisponível"
 * quando havia mas o Discord não a entregou (ou não era uma imagem aceita).
 */
function placeholder(width: number, height: number, label: keyof typeof PLACEHOLDER_TEXT): Buffer {
  const text = PLACEHOLDER_TEXT[label];
  const scale = Math.min((width * 0.62) / text.width, (height * 0.16) / text.top);
  const x = (width - text.width * scale) / 2;
  const y = (height + (text.top - text.bottom) * scale) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${PLACEHOLDER_BACKGROUND}"/>`
    + `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(5)})" fill="${PLACEHOLDER_INK}" d="${text.path}"/></svg>`);
}

/** A imagem baixada cortada no tamanho da metade, ou `null` se não for uma imagem que o bot aceita. */
async function panel(data: Uint8Array | null, width: number, height: number): Promise<Buffer | null> {
  if (!data || !imageExtension(data)) return null;
  try {
    return await sharp(data, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: 'error' })
      .resize(width, height, { fit: 'cover', position: 'centre' })
      .png()
      .timeout(SHARP_TIMEOUT)
      .toBuffer();
  } catch {
    return null;
  }
}

export function createBeforeAfterImages(download: PictureDownload = downloadPicture): BeforeAfterImages {
  let active = 0;
  const waiting: Array<() => void> = [];

  /** Poucas montagens ao mesmo tempo; numa rajada (muitas trocas juntas) o excesso fica sem imagem montada. */
  async function limited<T>(work: () => Promise<T>): Promise<T | null> {
    if (active >= MAX_PARALLEL) {
      if (waiting.length >= MAX_WAITING) return null;
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }

  async function fetchPicture(url: string | null | undefined): Promise<Uint8Array | null> {
    if (!url) return null;
    const data = await download(url);
    if (data) return data;
    const proxy = proxyOf(url);
    return proxy ? download(proxy) : null;
  }

  return {
    async compose(before, after, shape) {
      try {
        return await limited(async () => {
          const { width, height, label } = PANEL[shape];
          const [was, now] = await Promise.all([fetchPicture(before), fetchPicture(after)]);
          const [left, right] = await Promise.all([panel(was, width, height), panel(now, width, height)]);
          if (!left && !right) return null;
          const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="${height}"><rect width="100%" height="100%" rx="${RADIUS}" ry="${RADIUS}"/></svg>`);
          const data = await sharp({ create: { width: width * 2, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
            .composite([
              { input: left ?? placeholder(width, height, before ? 'unavailable' : label), left: 0, top: 0 },
              { input: right ?? placeholder(width, height, after ? 'unavailable' : label), left: width, top: 0 },
              { input: mask, blend: 'dest-in' },
            ])
            .png({ compressionLevel: 9 })
            .timeout(SHARP_TIMEOUT)
            .toBuffer();
          return { name: BEFORE_AFTER_FILE_NAME, data: new Uint8Array(data) };
        });
      } catch {
        return null;
      }
    },
  };
}
