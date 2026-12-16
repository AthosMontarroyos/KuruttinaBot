import type { CachedMessageContent, MessageCipher, MessageLocation } from './messageCipher.js';

/**
 * Cópia das mensagens no banco para o log de mensagem apagada (e editada) ter texto e autor depois de um reinício
 * ou fora do cache de memória do discord.js. Decisão de 16 de dezembro de 2026 em docs/decisions/server-logs.md.
 *
 * - Só o bloco cifrado vai ao banco (ver `messageCipher.ts`); servidor, canal, ID e horário ficam em claro.
 * - Gravação em lote: as mensagens esperam até `FLUSH_MS` na memória e vão numa transação por servidor, que também
 *   corta o canal em 2000. Assim, um canal movimentado não pede uma conexão por mensagem.
 * - Retenção: 28 dias desde a mensagem (limpeza ao ligar e de hora em hora) e 2000 por canal. A cópia some quando o
 *   log da exclusão a usa, quando o canal ou o tópico é apagado, quando o bot sai do servidor e, na limpeza, quando o
 *   servidor desliga o log de mensagem apagada.
 * - Banco fora do ar: o lote é descartado e a fila na memória tem teto; o log volta a sair sem texto, como antes.
 */

/** Uma linha do banco, como `@kuruttina/database` devolve. */
export interface CachedMessageRow {
  readonly channelId: string;
  readonly messageId: string;
  readonly createdAt: Date;
  readonly payload: Uint8Array;
}

export type CachedMessageTarget = { readonly messageIds: readonly string[] } | { readonly channelId: string } | { readonly all: true };

/** Porta mínima do banco (`database.messageLogCache`). */
export interface MessageCachePort {
  save(guildId: string, rows: readonly { channelId: string; messageId: string; createdAt: Date; payload: Buffer }[]): Promise<void>;
  take(guildId: string, messageId: string): Promise<CachedMessageRow | null>;
  get(guildId: string, messageId: string): Promise<CachedMessageRow | null>;
  remove(guildId: string, target: CachedMessageTarget): Promise<number>;
  prune(keepGuildIds: readonly string[] | null): Promise<number>;
}

export interface StoredMessage extends CachedMessageContent {
  readonly channelId: string;
}

export interface MessageStore {
  /** Guarda (ou regrava, depois de uma edição) uma mensagem. Nunca lança. */
  keep(where: MessageLocation, createdAt: number, message: CachedMessageContent): void;
  /** Lê e apaga a cópia (o log da exclusão a leva). `null` sem cópia ou com o banco fora. Nunca lança. */
  take(guildId: string, messageId: string): Promise<StoredMessage | null>;
  /** Lê sem apagar (o "antes" de uma edição). Nunca lança. */
  peek(guildId: string, messageId: string): Promise<StoredMessage | null>;
  /** Apaga cópias por ID, por canal ou do servidor inteiro. Nunca lança. */
  forget(guildId: string, target: CachedMessageTarget): void;
  /** Para a gravação e a limpeza periódica, gravando o que ainda está na fila. */
  stop(): Promise<void>;
}

export const RETENTION_MS = 28 * 24 * 60 * 60_000;
/** Texto máximo de uma mensagem no Discord (com Nitro). Acima disso não é mensagem de verdade. */
const MAX_CONTENT_LENGTH = 4000;
const FLUSH_MS = 2_000;
/** Lote por transação (o banco aceita até 500). */
const BATCH = 200;
/** Fila máxima na memória com o banco lento ou fora: a mais antiga sai primeiro. */
const MAX_PENDING = 2_000;
const PRUNE_FIRST_MS = 60_000;
const PRUNE_EVERY_MS = 60 * 60_000;

interface Pending {
  readonly where: MessageLocation;
  readonly createdAt: number;
  readonly payload: Buffer;
}

export interface MessageStoreOptions {
  readonly port: MessageCachePort;
  readonly cipher: MessageCipher;
  /** Servidores que ainda querem a cópia (log de mensagem apagada ligado, bot presente); `null` = não se sabe agora. */
  readonly keepGuilds: () => Promise<ReadonlySet<string> | null>;
  readonly onError: (error: unknown, operation: 'save' | 'take' | 'get' | 'remove' | 'prune' | 'queue_full') => void;
  readonly now?: () => number;
  readonly flushMs?: number;
}

export function createMessageStore(options: MessageStoreOptions): MessageStore {
  const { port, cipher, keepGuilds, onError } = options;
  const now = options.now ?? Date.now;
  const flushMs = options.flushMs ?? FLUSH_MS;
  const key = (guildId: string, messageId: string): string => `${guildId}:${messageId}`;
  let pending = new Map<string, Pending>();
  /** Lote sendo gravado agora: uma leitura espera por ele para não perder (ou ressuscitar) a linha. */
  let inFlight = new Map<string, Pending>();
  let flushing: Promise<void> = Promise.resolve();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let pruneTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let queueFullReported = false;

  function decode(guildId: string, messageId: string, channelId: string, payload: Uint8Array): StoredMessage | null {
    const message = cipher.open({ guildId, channelId, messageId }, payload);
    return message ? { ...message, channelId } : null;
  }

  function armFlush(): void {
    if (flushTimer !== undefined || stopped) return;
    flushTimer = setTimeout(() => { flushTimer = undefined; void flush(); }, flushMs);
    flushTimer.unref?.();
  }

  /** Grava a fila atual. Uma gravação por vez; o que chega durante ela vai na próxima. */
  function flush(): Promise<void> {
    flushing = flushing.then(async () => {
      if (pending.size === 0) return;
      inFlight = pending;
      pending = new Map();
      const byGuild = new Map<string, Pending[]>();
      for (const item of inFlight.values()) {
        const list = byGuild.get(item.where.guildId);
        if (list) list.push(item); else byGuild.set(item.where.guildId, [item]);
      }
      for (const [guildId, items] of byGuild) {
        for (let start = 0; start < items.length; start += BATCH) {
          const rows = items.slice(start, start + BATCH).map((item) => ({
            channelId: item.where.channelId, messageId: item.where.messageId, createdAt: new Date(item.createdAt), payload: item.payload,
          }));
          try {
            await port.save(guildId, rows);
          } catch (error: unknown) {
            onError(error, 'save');
          }
        }
      }
      inFlight = new Map();
      if (pending.size > 0) armFlush();
    }).catch((error: unknown) => {
      // Só por segurança: a corrente de gravações nunca fica presa num erro.
      inFlight = new Map();
      onError(error, 'save');
    });
    return flushing;
  }

  /** Espera o lote em gravação quando ele contém a mensagem, para ler (ou apagar) depois que ela chegou ao banco. */
  async function settled(id: string): Promise<void> {
    if (inFlight.has(id)) await flushing;
  }

  async function prune(): Promise<void> {
    try {
      const keep = await keepGuilds().catch(() => null);
      await port.prune(keep === null ? null : [...keep].sort());
    } catch (error: unknown) {
      onError(error, 'prune');
    }
  }

  function schedulePrune(delay: number): void {
    if (stopped) return;
    pruneTimer = setTimeout(() => { void prune().finally(() => schedulePrune(PRUNE_EVERY_MS)); }, delay);
    pruneTimer.unref?.();
  }
  schedulePrune(PRUNE_FIRST_MS);

  return {
    keep(where, createdAt, message) {
      try {
        if (stopped || message.content.length > MAX_CONTENT_LENGTH || now() - createdAt >= RETENTION_MS) return;
        const id = key(where.guildId, where.messageId);
        pending.delete(id);
        pending.set(id, { where, createdAt, payload: cipher.seal(where, message) });
        if (pending.size > MAX_PENDING) {
          const oldest = pending.keys().next().value;
          if (oldest !== undefined) pending.delete(oldest);
          if (!queueFullReported) { queueFullReported = true; onError(new Error('Message cache queue is full'), 'queue_full'); }
        } else if (pending.size < MAX_PENDING / 2) {
          queueFullReported = false;
        }
        if (pending.size >= BATCH) void flush(); else armFlush();
      } catch (error: unknown) {
        onError(error, 'save');
      }
    },

    async take(guildId, messageId) {
      const id = key(guildId, messageId);
      const local = pending.get(id) ?? inFlight.get(id);
      pending.delete(id);
      let row: CachedMessageRow | null = null;
      try {
        await settled(id);
        row = await port.take(guildId, messageId);
      } catch (error: unknown) {
        onError(error, 'take');
      }
      // A versão da fila é a mais nova (uma edição ainda não gravada); a do banco serve quando não há fila.
      if (local) return decode(guildId, messageId, local.where.channelId, local.payload);
      return row ? decode(guildId, messageId, row.channelId, row.payload) : null;
    },

    async peek(guildId, messageId) {
      const id = key(guildId, messageId);
      const local = pending.get(id) ?? inFlight.get(id);
      if (local) return decode(guildId, messageId, local.where.channelId, local.payload);
      try {
        const row = await port.get(guildId, messageId);
        return row ? decode(guildId, messageId, row.channelId, row.payload) : null;
      } catch (error: unknown) {
        onError(error, 'get');
        return null;
      }
    },

    forget(guildId, target) {
      if ('messageIds' in target) {
        if (target.messageIds.length === 0) return;
        for (const messageId of target.messageIds) pending.delete(key(guildId, messageId));
      } else {
        for (const [id, item] of pending) {
          if (item.where.guildId !== guildId) continue;
          if ('channelId' in target && item.where.channelId !== target.channelId) continue;
          pending.delete(id);
        }
      }
      // Depois do lote em gravação, para não apagar antes de a linha chegar.
      void flushing.then(() => port.remove(guildId, target)).catch((error: unknown) => onError(error, 'remove'));
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      if (flushTimer !== undefined) clearTimeout(flushTimer);
      if (pruneTimer !== undefined) clearTimeout(pruneTimer);
      flushTimer = undefined;
      pruneTimer = undefined;
      await flush();
    },
  };
}
