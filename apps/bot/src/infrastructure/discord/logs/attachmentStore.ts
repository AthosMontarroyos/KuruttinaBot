import type { Message, PartialMessage } from 'discord.js';
import type { LogFile } from '#bot/application/logs/types.js';

/** Maior imagem guardada ou recuperada; acima disso o log só descreve o arquivo. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Teto de memória das imagens guardadas, de todos os servidores. As mais antigas saem primeiro. */
const MAX_STORE_BYTES = 48 * 1024 * 1024;
/** Mesma ordem de grandeza do cache de mensagens (1 h): depois disso a mensagem já não está no cache. */
const TTL_MS = 60 * 60_000;
/** Um log do Discord aceita poucos MB; o total anexado fica bem abaixo do limite de upload. */
const MAX_SEND_BYTES = 8 * 1024 * 1024;
const MAX_SEND_FILES = 4;
const DOWNLOAD_TIMEOUT_MS = 8_000;
const MAX_PARALLEL = 3;
const MAX_WAITING = 50;

export type Download = (url: string) => Promise<Uint8Array | null>;

export interface AttachmentStore {
  /** Guarda as imagens de uma mensagem nova, se o servidor tem log de mensagem apagada ligado. Nunca lança. */
  remember(message: Message): void;
  /** Imagens que acompanham o log de uma mensagem apagada e o texto que descreve todos os anexos. Nunca lança. */
  collect(message: Message | PartialMessage): Promise<{ files: LogFile[]; description: string }>;
}

interface Stored {
  readonly name: string;
  readonly size: number;
  readonly data: Uint8Array;
}

interface Entry {
  readonly at: number;
  readonly bytes: number;
  readonly items: ReadonlyMap<string, Stored>;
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

/**
 * Guarda em memória as imagens enviadas ao servidor, por pouco tempo, para o log de mensagem apagada mostrar o que foi
 * enviado mesmo quando o Discord já removeu o arquivo. Nada vai para disco nem para o banco. Só imagens, até 8 MB cada.
 */
export function createAttachmentStore(wanted: (guildId: string) => Promise<boolean>, download: Download = downloadAttachment, now: () => number = Date.now): AttachmentStore {
  const messages = new Map<string, Entry>();
  let total = 0;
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

  function forget(id: string): void {
    const entry = messages.get(id);
    if (!entry) return;
    total -= entry.bytes;
    messages.delete(id);
  }

  function store(id: string, items: Map<string, Stored>): void {
    const bytes = [...items.values()].reduce((sum, item) => sum + item.data.byteLength, 0);
    if (bytes === 0) return;
    forget(id);
    messages.set(id, { at: now(), bytes, items });
    total += bytes;
    for (const [oldId, entry] of messages) {
      if (total <= MAX_STORE_BYTES && now() - entry.at < TTL_MS) break;
      forget(oldId);
    }
  }

  function stored(id: string): Entry | undefined {
    const entry = messages.get(id);
    if (entry && now() - entry.at >= TTL_MS) {
      forget(id);
      return undefined;
    }
    return entry;
  }

  return {
    remember(message) {
      if (!message.guildId || message.author.bot || message.attachments.size === 0) return;
      const images = [...message.attachments.values()].filter((file) => isImage(file.contentType) && file.size <= MAX_FILE_BYTES);
      if (images.length === 0) return;
      void (async () => {
        if (!(await wanted(message.guildId!))) return;
        const items = new Map<string, Stored>();
        for (const file of images) {
          const data = await limited(() => download(file.url));
          if (data) items.set(file.id, { name: file.name, size: file.size, data });
        }
        store(message.id, items);
      })().catch(() => undefined);
    },

    async collect(message) {
      try {
        const known = stored(message.id)?.items;
        const lines: string[] = [];
        const files: LogFile[] = [];
        let budget = MAX_SEND_BYTES;
        for (const file of message.attachments.values()) {
          const label = `${file.name} · ${formatSize(file.size)}`;
          if (!isImage(file.contentType)) {
            lines.push(`${label} · só imagens são guardadas`);
            continue;
          }
          if (file.size > MAX_FILE_BYTES) {
            lines.push(`${label} · grande demais para guardar`);
            continue;
          }
          const data = known?.get(file.id)?.data ?? await limited(() => download(file.url));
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
        // Mensagem fora do cache: o que foi guardado no envio ainda descreve as imagens.
        if (message.attachments.size === 0 && known) {
          for (const item of known.values()) {
            const label = `${item.name} · ${formatSize(item.size)}`;
            if (files.length >= MAX_SEND_FILES || item.data.byteLength > budget) { lines.push(`${label} · não anexada, o log já tem arquivos demais`); continue; }
            budget -= item.data.byteLength;
            files.push({ name: item.name, data: item.data });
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
