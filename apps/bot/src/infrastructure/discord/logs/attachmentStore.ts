import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Cópia dos anexos guardada no momento em que a mensagem chega, para o log de mensagem apagada reenviar o arquivo
 * mesmo depois que o Discord o apaga.
 *
 * Proteções (o conteúdo é de quem mandou, possivelmente malicioso):
 * - o bot só grava bytes: nunca executa, descompacta, abre ou interpreta o arquivo;
 * - o nome no disco é um UUID gerado aqui; o nome original não entra no caminho;
 * - pasta 0700 e arquivos 0600 do usuário do bot, sem bit de execução;
 * - tamanho conferido antes (anexo e Content-Length) e durante o download, que é interrompido ao passar do limite;
 * - cada cópia some em 24 h, ao ir para o log ou quando o total passa do teto (a mais antiga sai primeiro);
 * - ao ligar, as cópias de antes são apagadas (o índice vive só na memória); só arquivos com nome de UUID são tocados.
 */

/** Maior arquivo guardado; é também o máximo que um log consegue reenviar. */
export const MAX_STORED_FILE_BYTES = 10_000_000;
/** Por mensagem, guarda até caber num log: o resto não teria como sair. */
const MAX_MESSAGE_BYTES = 10_000_000;
const DEFAULT_TTL_MS = 24 * 60 * 60_000;
const DEFAULT_MAX_TOTAL_BYTES = 2_000_000_000;
const SWEEP_MS = 10 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const MAX_PARALLEL = 3;
const MAX_WAITING = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export interface StoredFile {
  /** Id do anexo no Discord. */
  readonly attachmentId: string;
  readonly data: Uint8Array;
  readonly sha256: string;
}

export interface AttachmentInput {
  readonly id: string;
  readonly url: string;
  readonly size: number;
}

export interface AttachmentStore {
  /** Guarda os anexos de uma mensagem que acabou de chegar. Nunca lança. */
  keep(messageId: string, attachments: readonly AttachmentInput[]): Promise<void>;
  /** Entrega e apaga as cópias de uma mensagem (espera o download em andamento). Nunca lança. */
  take(messageId: string): Promise<StoredFile[]>;
  /** Para a limpeza periódica. As cópias ficam no disco e são apagadas ao ligar. */
  stop(): void;
}

/** Baixa `url` em `path`, parando ao passar de `maxBytes`. Devolve o SHA-256 e o tamanho, ou `null` se não deu. */
export type StreamDownload = (url: string, path: string, maxBytes: number) => Promise<{ sha256: string; bytes: number } | null>;

export const streamToFile: StreamDownload = async (url, path, maxBytes) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok || !response.body) return null;
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > maxBytes) return null;
    // `wx`: nunca sobrescreve; 0o600: só o usuário do bot lê, ninguém executa.
    handle = await open(path, 'wx', 0o600);
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        controller.abort();
        throw new Error('too_large');
      }
      hash.update(chunk);
      await handle.write(chunk);
    }
    await handle.close();
    handle = undefined;
    return { sha256: hash.digest('hex'), bytes };
  } catch {
    await handle?.close().catch(() => undefined);
    await unlink(path).catch(() => undefined);
    return null;
  } finally {
    clearTimeout(timer);
  }
};

interface Entry {
  readonly attachmentId: string;
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface Kept {
  readonly at: number;
  readonly entries: Entry[];
}

export interface AttachmentStoreOptions {
  readonly dir: string;
  readonly ttlMs?: number;
  readonly maxTotalBytes?: number;
  readonly download?: StreamDownload;
  readonly now?: () => number;
  readonly onError?: (error: unknown) => void;
}

export async function createAttachmentStore(options: AttachmentStoreOptions): Promise<AttachmentStore> {
  const { dir } = options;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const download = options.download ?? streamToFile;
  const now = options.now ?? Date.now;

  await mkdir(dir, { recursive: true, mode: 0o700 });
  // O índice não sobrevive a um reinício: as cópias que ficaram de antes não têm dono e são apagadas. Só arquivos com
  // nome de UUID (os que o próprio bot cria) saem; nada mais na pasta é tocado.
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && UUID.test(entry.name)) await unlink(join(dir, entry.name)).catch(() => undefined);
  }

  const kept = new Map<string, Kept>();
  const pending = new Map<string, Promise<void>>();
  let total = 0;
  let active = 0;
  const waiting: Array<() => void> = [];

  async function remove(entries: readonly Entry[]): Promise<void> {
    for (const entry of entries) {
      total -= entry.bytes;
      await unlink(entry.path).catch(() => undefined);
    }
  }

  /** Abre espaço tirando as cópias mais antigas (o Map guarda a ordem de chegada). */
  async function makeRoom(bytes: number): Promise<void> {
    for (const [messageId, item] of kept) {
      if (total + bytes <= maxTotalBytes) return;
      kept.delete(messageId);
      await remove(item.entries);
    }
  }

  async function sweep(): Promise<void> {
    const limit = now() - ttlMs;
    for (const [messageId, item] of kept) {
      if (item.at > limit) break;
      kept.delete(messageId);
      await remove(item.entries);
    }
  }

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

  async function keepNow(messageId: string, attachments: readonly AttachmentInput[]): Promise<void> {
    const entries: Entry[] = [];
    let budget = MAX_MESSAGE_BYTES;
    for (const attachment of attachments) {
      // O tamanho informado pelo Discord é conferido antes de baixar; o download confere de novo byte a byte.
      if (attachment.size > MAX_STORED_FILE_BYTES || attachment.size > budget) continue;
      await makeRoom(attachment.size);
      const path = join(dir, randomUUID());
      const result = await limited(() => download(attachment.url, path, Math.min(MAX_STORED_FILE_BYTES, budget)));
      if (!result) continue;
      budget -= result.bytes;
      total += result.bytes;
      entries.push({ attachmentId: attachment.id, path, bytes: result.bytes, sha256: result.sha256 });
    }
    if (entries.length > 0) kept.set(messageId, { at: now(), entries });
    // O teto vale também para o que acabou de entrar (o tamanho real pode diferir do informado).
    await makeRoom(0);
  }

  const timer = setInterval(() => { void sweep().catch(options.onError); }, SWEEP_MS);
  timer.unref?.();

  return {
    async keep(messageId, attachments) {
      if (attachments.length === 0 || kept.has(messageId) || pending.has(messageId)) return;
      const work = keepNow(messageId, attachments).catch((error: unknown) => options.onError?.(error)).finally(() => pending.delete(messageId));
      pending.set(messageId, work);
      await work;
    },
    async take(messageId) {
      try {
        await pending.get(messageId);
        const item = kept.get(messageId);
        if (!item) return [];
        kept.delete(messageId);
        const files: StoredFile[] = [];
        if (item.at > now() - ttlMs) {
          for (const entry of item.entries) {
            const data = await readFile(entry.path).catch(() => null);
            if (data) files.push({ attachmentId: entry.attachmentId, data: new Uint8Array(data), sha256: entry.sha256 });
          }
        }
        await remove(item.entries);
        return files;
      } catch (error: unknown) {
        options.onError?.(error);
        return [];
      }
    },
    stop() {
      clearInterval(timer);
    },
  };
}
