import { createHash } from 'node:crypto';
import { StickerFormatType, type Message, type PartialMessage } from 'discord.js';
import type { LogFile } from '#bot/application/logs/types.js';
import type { AttachmentStore, StoredFile } from './attachmentStore.js';

/** Maior arquivo copiado; acima disso o log só descreve o arquivo. */
const MAX_FILE_BYTES = 10_000_000;
/** Total anexado a um log: abaixo do limite de envio do Discord para bots (10 MiB). */
const MAX_SEND_BYTES = 10_000_000;
const MAX_SEND_FILES = 10;
/** Sufixo dos arquivos que não são imagem: dois cliques não abrem o arquivo com o programa do tipo original. */
export const BLOCKED_SUFFIX = '.bloqueado';
const BLOCKED_WARNING = 'Arquivo que não é imagem sai com .bloqueado no nome: não abra; confira o SHA-256 no VirusTotal.';
const DOWNLOAD_TIMEOUT_MS = 8_000;
const MAX_PARALLEL = 3;
const MAX_WAITING = 50;

export type Download = (url: string) => Promise<Uint8Array | null>;

export interface AttachmentCopier {
  /**
   * Reúne os anexos de uma mensagem que acabou de ser apagada: a cópia guardada quando ela chegou (qualquer tipo) ou,
   * sem cópia, a imagem baixada agora do Discord. Descreve todos. Nunca lança.
   */
  collect(message: Message | PartialMessage): Promise<{ files: LogFile[]; description: string }>;
  /** Guarda os anexos de uma mensagem que acabou de chegar, para o log reenviar se ela for apagada. Nunca lança. */
  keep?(message: Message): Promise<void>;
}

const isImage = (contentType: string | null | undefined): boolean => contentType?.startsWith('image/') === true;

/**
 * Tipo de imagem pelos primeiros bytes. Nome, extensão e tipo informados por quem mandou não decidem nada: só um PNG,
 * JPEG, GIF ou WebP de verdade volta como imagem (com a extensão certa); o resto vai com `.bloqueado`.
 */
export function imageExtension(data: Uint8Array): string | null {
  const starts = (...bytes: number[]): boolean => bytes.every((byte, index) => data[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'webp';
  return null;
}

const stem = (name: string): string => name.replace(/\.[^.]*$/u, '') || 'imagem';
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** Baixa o arquivo do CDN do Discord. Sem resposta, com erro ou grande demais devolve `null`. */
export const downloadAttachment: Download = async (url) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) return null;
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_FILE_BYTES) return null;
    const data = new Uint8Array(await response.arrayBuffer());
    return data.byteLength > MAX_FILE_BYTES ? null : data;
  } catch {
    return null;
  }
};

export function createAttachmentCopier(download: Download = downloadAttachment, store?: AttachmentStore): AttachmentCopier {
  let active = 0;
  const waiting: Array<() => void> = [];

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

  /** O endereço do anexo e, se ele já não responder, o alternativo (proxy) do Discord. */
  async function fetchImage(file: { url: string; proxyURL?: string }): Promise<Uint8Array | null> {
    const data = await limited(() => download(file.url));
    if (data || !file.proxyURL) return data;
    return limited(() => download(file.proxyURL!));
  }

  return {
    async keep(message) {
      if (!store) return;
      await store.keep(message.id, [...message.attachments.values()].map((file) => ({ id: file.id, url: file.url, size: file.size })));
    },
    async collect(message) {
      try {
        const lines: string[] = [];
        const files: LogFile[] = [];
        let budget = MAX_SEND_BYTES;
        let blocked = false;
        const stored = new Map<string, StoredFile>((store ? await store.take(message.id) : []).map((file) => [file.attachmentId, file]));
        for (const file of message.attachments.values()) {
          const label = `${file.name} · ${formatSize(file.size)}`;
          const saved = stored.get(file.id);
          let data: Uint8Array | null = saved?.data ?? null;
          if (!saved) {
            if (file.size > MAX_FILE_BYTES) {
              lines.push(`${label} · grande demais para copiar`);
              continue;
            }
            if (!isImage(file.contentType)) {
              lines.push(`${label} · ${store ? 'não foi guardado quando chegou' : 'só imagens são copiadas'}`);
              continue;
            }
            data = await fetchImage(file);
            if (!data) {
              lines.push(`${label} · imagem não pôde ser recuperada`);
              continue;
            }
          }
          if (!data) continue;
          const extension = imageExtension(data);
          if (files.length >= MAX_SEND_FILES || data.byteLength > budget) {
            lines.push(`${label} · não anexado, o log já tem arquivos demais`);
          } else if (extension) {
            budget -= data.byteLength;
            files.push({ name: `${stem(file.name)}.${extension}`, data });
            lines.push(`${label} · imagem anexada abaixo, oculta`);
          } else {
            budget -= data.byteLength;
            blocked = true;
            files.push({ name: `${file.name}${BLOCKED_SUFFIX}`, data });
            lines.push(`${label} · anexado abaixo como ${BLOCKED_SUFFIX} · SHA-256 ${saved?.sha256 ?? sha256(data)}`);
          }
        }
        if (blocked) lines.unshift(BLOCKED_WARNING);
        // Figurinhas: a imagem (PNG, APNG ou GIF) vem do CDN como qualquer anexo. A animada em Lottie é um JSON, sem
        // imagem para copiar, então só o nome aparece.
        for (const sticker of message.stickers?.values() ?? []) {
          const label = `Figurinha: ${sticker.name}`;
          if (sticker.format === StickerFormatType.Lottie) {
            lines.push(`${label} · animada (Lottie), não dá para copiar a imagem`);
            continue;
          }
          const data = await fetchImage({ url: sticker.url });
          if (!data) {
            lines.push(`${label} · imagem não pôde ser recuperada`);
          } else if (files.length >= MAX_SEND_FILES || data.byteLength > budget) {
            lines.push(`${label} · não anexada, o log já tem arquivos demais`);
          } else {
            budget -= data.byteLength;
            files.push({ name: `${sticker.name}.${sticker.format === StickerFormatType.GIF ? 'gif' : 'png'}`, data });
            lines.push(`${label} · imagem anexada abaixo, oculta`);
          }
        }
        return { files, description: lines.join('\n') };
      } catch {
        return { files: [], description: '' };
      }
    },
  };
}
