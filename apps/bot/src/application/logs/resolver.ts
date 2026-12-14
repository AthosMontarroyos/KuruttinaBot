import type { LogEvidence, AuditRecord } from './evidence.js';
import type { LogEventKey } from './events.js';
import type { OwnActions } from './ownActions.js';
import type { LogCandidate, LogDecision, LogEntry } from './types.js';

/** Entrada do audit log criada até este tempo antes do evento ainda conta como dele. */
const FRESH_MS = 5_000;
/** Quanto tempo o resolvedor lembra do que já emitiu, para casar eventos que chegam fora de ordem. */
const RECENT_TTL_MS = 10_000;
/**
 * Espera pelo audit log antes de decidir. O audit log costuma registrar a ação em menos de 1 s; esperar mais só
 * atrasa todo log que tem regra. Se a entrada chegar depois, o log sai sem autor, nunca com um autor errado.
 */
export const DEFAULT_WINDOW_MS = 1_000;
const MAX_PENDING = 500;
const MAX_SEEN = 500;

/**
 * Controla quais unidades de cada entrada do audit log já foram atribuídas a um evento.
 * Uma entrada com contagem 3 pode explicar três eventos; cada candidato consome uma unidade.
 */
export interface SeenCounts {
  /** `true` se a entrada explica este evento. Com `consume`, marca a unidade como usada. */
  check(record: AuditRecord, at: number, consume: boolean): boolean;
}

export function createSeenCounts(): SeenCounts {
  const used = new Map<string, number>();
  function remember(id: string, value: number): void {
    if (used.size >= MAX_SEEN && !used.has(id)) {
      const oldest = used.keys().next().value;
      if (oldest !== undefined) used.delete(oldest);
    }
    used.set(id, value);
  }
  return {
    check(record, at, consume) {
      const total = record.count ?? 1;
      const base = used.get(record.id);
      if (base === undefined) {
        // Entrada nunca vista: só é deste evento se for recente. Uma antiga fica registrada como já usada.
        if (record.createdAt < at - FRESH_MS) {
          if (consume) remember(record.id, total);
          return false;
        }
        if (consume) remember(record.id, 1);
        return true;
      }
      if (total - base >= 1) {
        if (consume) remember(record.id, base + 1);
        return true;
      }
      return false;
    },
  };
}

export interface RuleContext {
  readonly evidence: LogEvidence;
  readonly ownActions: OwnActions;
  readonly seen: SeenCounts;
  readonly botUserId: () => string | undefined;
  /**
   * Retira da fila outro candidato que ainda espera a janela, para a regra absorvê-lo e emitir
   * um log só. Quem chama passa a ser responsável por emitir o que o outro diria.
   */
  claim(guildId: string, match: (candidate: LogCandidate) => boolean): LogCandidate | undefined;
  /** Se há outro candidato do servidor esperando ou em decisão, sem tirá-lo da fila. */
  isPending(guildId: string, match: (candidate: LogCandidate) => boolean): boolean;
  /** Candidatos do servidor que ainda esperam a janela (ou decidem) e casam, sem tirá-los da fila. */
  pendingMatching(guildId: string, match: (candidate: LogCandidate) => boolean): readonly LogCandidate[];
  /** Se um log com esta chave e estes ids já foi emitido há pouco. */
  emittedRecently(guildId: string, key: LogEventKey, match: { subjectId?: string; channelId?: string; roleId?: string }): boolean;
}

export type LogRule = (candidate: LogCandidate, context: RuleContext) => Promise<LogDecision>;
export type LogRules = Partial<Record<LogEventKey, LogRule>>;

export interface LogResolver {
  /** Recebe um fato do Gateway. Sem regra para a chave, o log sai na hora; com regra, espera a janela e decide. */
  submit(candidate: LogCandidate): void;
  /** Cancela as decisões pendentes (desligamento): o que ainda esperava a janela não é entregue. */
  stop(): void;
  pendingCount(): number;
}

export interface LogResolverOptions {
  readonly rules: LogRules;
  readonly evidence: LogEvidence;
  readonly ownActions: OwnActions;
  readonly botUserId: () => string | undefined;
  readonly deliver: (entry: LogEntry) => void;
  /** Falha de uma regra: o log sai pelo procedimento padrão e o erro vai para o logger interno. */
  readonly onRuleError: (key: LogEventKey, error: unknown) => void;
  /** Quando um candidato é descartado por uma regra (para depuração, sem conteúdo). */
  readonly onSuppressed?: (key: LogEventKey, reason: string) => void;
  /** Tempo de espera pelo audit log antes de decidir. */
  readonly windowMs?: number;
  readonly now?: () => number;
  readonly seen?: SeenCounts;
}

/** Entrada padrão de um candidato, usada quando não há regra ou a regra falha. */
export function defaultEntry(candidate: LogCandidate): LogEntry {
  return {
    key: candidate.key,
    guildId: candidate.guildId,
    at: candidate.at,
    actor: candidate.actor ?? { kind: 'unknown' },
    values: candidate.values,
    ...(candidate.footer === undefined ? {} : { footer: candidate.footer }),
    ...(candidate.files === undefined ? {} : { files: candidate.files }),
    ...(candidate.images === undefined ? {} : { images: candidate.images }),
  };
}

interface Pending {
  readonly candidate: LogCandidate;
  readonly timer: ReturnType<typeof setTimeout>;
  /** A regra já está decidindo: ainda conta como pendente, mas não pode mais ser reivindicado. */
  deciding: boolean;
}

interface Emitted {
  readonly guildId: string;
  readonly key: LogEventKey;
  readonly subjectId: string | undefined;
  readonly channelId: string | undefined;
  readonly roleId: string | undefined;
  readonly at: number;
}

export function createLogResolver(options: LogResolverOptions): LogResolver {
  const { rules, deliver } = options;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const now = options.now ?? Date.now;
  const seen = options.seen ?? createSeenCounts();
  const pending = new Set<Pending>();
  let emitted: Emitted[] = [];
  let stopped = false;

  function remember(entry: LogEntry, candidate: LogCandidate): void {
    const cutoff = now() - RECENT_TTL_MS;
    emitted = emitted.filter((item) => item.at >= cutoff);
    emitted.push({ guildId: entry.guildId, key: entry.key, subjectId: candidate.subjectId, channelId: candidate.channelId, roleId: candidate.roleId, at: now() });
  }

  const context: RuleContext = {
    evidence: options.evidence,
    ownActions: options.ownActions,
    seen,
    botUserId: options.botUserId,
    claim(guildId, match) {
      for (const item of pending) {
        if (item.deciding || item.candidate.guildId !== guildId || !match(item.candidate)) continue;
        clearTimeout(item.timer);
        pending.delete(item);
        return item.candidate;
      }
      return undefined;
    },
    isPending(guildId, match) {
      for (const item of pending) {
        if (item.candidate.guildId === guildId && match(item.candidate)) return true;
      }
      return false;
    },
    pendingMatching(guildId, match) {
      const found: LogCandidate[] = [];
      for (const item of pending) {
        if (item.candidate.guildId === guildId && match(item.candidate)) found.push(item.candidate);
      }
      return found;
    },
    emittedRecently(guildId, key, wanted) {
      const cutoff = now() - RECENT_TTL_MS;
      return emitted.some((item) => item.at >= cutoff && item.guildId === guildId && item.key === key
        && (wanted.subjectId === undefined || item.subjectId === wanted.subjectId)
        && (wanted.channelId === undefined || item.channelId === wanted.channelId)
        && (wanted.roleId === undefined || item.roleId === wanted.roleId));
    },
  };

  async function decide(candidate: LogCandidate): Promise<void> {
    const rule = rules[candidate.key];
    let decision: LogDecision;
    try {
      decision = rule ? await rule(candidate, context) : { kind: 'emit', entry: defaultEntry(candidate) };
    } catch (error: unknown) {
      options.onRuleError(candidate.key, error);
      decision = { kind: 'emit', entry: defaultEntry(candidate) };
    }
    if (stopped) return;
    if (decision.kind === 'suppress') {
      options.onSuppressed?.(candidate.key, decision.reason);
      return;
    }
    remember(decision.entry, candidate);
    deliver(decision.entry);
  }

  return {
    submit(candidate) {
      if (stopped) return;
      // Sem regra: não há conflito possível, então não há por que esperar.
      if (!rules[candidate.key] || pending.size >= MAX_PENDING) {
        remember(defaultEntry(candidate), candidate);
        deliver(defaultEntry(candidate));
        return;
      }
      const item: Pending = {
        candidate,
        deciding: false,
        timer: setTimeout(() => {
          item.deciding = true;
          // Só sai da fila depois de decidido e lembrado: outro candidato pode consultá-lo até lá.
          void decide(candidate).finally(() => pending.delete(item));
        }, windowMs),
      };
      item.timer.unref?.();
      pending.add(item);
    },
    stop() {
      stopped = true;
      for (const item of pending) clearTimeout(item.timer);
      pending.clear();
    },
    pendingCount: () => pending.size,
  };
}
