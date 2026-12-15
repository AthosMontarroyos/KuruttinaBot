/** `webhook_create` usa o ID do canal como alvo: o ID do webhook só existe depois de criado. */
export type OwnActionKind = 'ban' | 'unban' | 'kick' | 'timeout' | 'untimeout' | 'clear' | 'webhook_create';

export interface OwnActionRecorder {
  /** Avisa que o bot vai executar a ação a pedido de quem rodou o comando. */
  note(kind: OwnActionKind, targetId: string): void;
}

export interface OwnActions {
  recorderFor(guildId: string, executorId: string): OwnActionRecorder;
  /** Quem pediu a ação ao bot, consumindo o registro. */
  take(guildId: string, kind: OwnActionKind, targetId: string): string | undefined;
  /** Igual a `take`, sem consumir: para ações que geram vários eventos (limpeza de mensagens). */
  peek(guildId: string, kind: OwnActionKind, targetId: string): string | undefined;
}

const TTL_MS = 15_000;
const MAX_ENTRIES = 200;

/**
 * Ações executadas pelos próprios commands do bot. No audit log o executor delas é o bot;
 * este registro devolve quem rodou o comando, para o log mostrar a pessoa e não o bot.
 */
export function createOwnActions(now: () => number = Date.now): OwnActions {
  const entries = new Map<string, { executorId: string; at: number }>();
  const keyOf = (guildId: string, kind: OwnActionKind, targetId: string): string => `${guildId}:${kind}:${targetId}`;
  function read(key: string): string | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() - entry.at > TTL_MS) {
      entries.delete(key);
      return undefined;
    }
    return entry.executorId;
  }
  return {
    recorderFor: (guildId, executorId) => ({
      note(kind, targetId) {
        if (entries.size >= MAX_ENTRIES) {
          const oldest = entries.keys().next().value;
          if (oldest !== undefined) entries.delete(oldest);
        }
        entries.set(keyOf(guildId, kind, targetId), { executorId, at: now() });
      },
    }),
    take(guildId, kind, targetId) {
      const key = keyOf(guildId, kind, targetId);
      const executorId = read(key);
      entries.delete(key);
      return executorId;
    },
    peek: (guildId, kind, targetId) => read(keyOf(guildId, kind, targetId)),
  };
}

/** Instância única do processo, usada pelos commands e pelo resolvedor de logs. */
export const ownActions = createOwnActions();
