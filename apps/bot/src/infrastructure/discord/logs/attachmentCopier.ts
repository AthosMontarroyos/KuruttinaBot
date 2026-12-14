import { StickerFormatType, type Message, type PartialMessage } from 'discord.js';
import type { LogFile } from '#bot/application/logs/types.js';

/** Maior imagem copiada; acima disso o log só descreve o arquivo. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Um log do Discord aceita poucos MB; o total anexado fica bem abaixo do limite de upload. */
const MAX_SEND_BYTES = 8 * 1024 * 1024;
const MAX_SEND_FILES = 4;
const DOWNLOAD_TIMEOUT_MS = 8_000;
const MAX_PARALLEL = 3;
const MAX_WAITING = 50;

export type Download = (url: string) => Promise<Uint8Array | null>;

export interface AttachmentCopier {
  /**
   * Copia as imagens de uma mensagem que acabou de ser apagada e descreve todos os anexos. A cópia vive só na memória,
   * o tempo de o log ser montado e enviado; nada é guardado. Nunca lança.
   */
  collect(message: Message | PartialMessage): Promise<{ files: LogFile[]; description: string }>;
}

const isImage = (contentType: string | null | undefined): boolean => contentType?.startsWith('image/') === true;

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

export function createAttachmentCopier(download: Download = downloadAttachment): AttachmentCopier {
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
    async collect(message) {
      try {
        const lines: string[] = [];
        const files: LogFile[] = [];
        let budget = MAX_SEND_BYTES;
        for (const file of message.attachments.values()) {
          const label = `${file.name} · ${formatSize(file.size)}`;
          if (!isImage(file.contentType)) {
            lines.push(`${label} · só imagens são copiadas`);
            continue;
          }
          if (file.size > MAX_FILE_BYTES) {
            lines.push(`${label} · grande demais para copiar`);
            continue;
          }
          const data = await fetchImage(file);
          if (!data) {
            lines.push(`${label} · imagem não pôde ser recuperada`);
          } else if (files.length >= MAX_SEND_FILES || data.byteLength > budget) {
            lines.push(`${label} · não anexada, o log já tem arquivos demais`);
          } else {
            budget -= data.byteLength;
            files.push({ name: file.name, data });
            lines.push(`${label} · imagem anexada abaixo, oculta`);
          }
        }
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
