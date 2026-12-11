/**
 * Estado da tela de logs, sem React. O painel edita um canal por categoria e, opcionalmente, um canal próprio por
 * evento; o banco guarda só o canal de cada evento. Aqui ficam a leitura do que foi salvo, o cálculo do canal
 * efetivo e a lista de alterações que vão ao servidor.
 */
import { LOG_CATEGORIES, LOG_EVENTS, type LogCategoryId } from './log-catalog.js';
import type { LogChange, LogConfig } from './logs-api.js';

/** `channelId` vazio no evento significa "segue a categoria". */
export type EventDraft = { enabled: boolean; channelId: string };
export type LogsDraft = { categories: Record<LogCategoryId, string>; events: Record<string, EventDraft> };
export type SavedState = Record<string, { enabled: boolean; channelId: string | null; version: number | null }>;

export function savedFromConfigs(items: readonly LogConfig[]): SavedState {
  const saved: SavedState = {};
  for (const event of LOG_EVENTS) saved[event.key] = { enabled: false, channelId: null, version: null };
  for (const item of items) if (item.eventKey in saved) saved[item.eventKey] = { enabled: item.enabled, channelId: item.channelId, version: item.version };
  return saved;
}

/** Canal da categoria = o mais usado entre seus eventos; os eventos com o mesmo canal passam a seguir a categoria. */
export function draftFromSaved(saved: SavedState): LogsDraft {
  const categories = {} as Record<LogCategoryId, string>;
  const events: Record<string, EventDraft> = {};
  for (const category of LOG_CATEGORIES) {
    const counts = new Map<string, number>();
    for (const event of LOG_EVENTS) {
      const channel = saved[event.key]?.channelId;
      if (event.category === category.id && channel) counts.set(channel, (counts.get(channel) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    categories[category.id] = top ? top[0] : '';
  }
  for (const event of LOG_EVENTS) {
    const current = saved[event.key];
    const channel = current?.channelId ?? '';
    events[event.key] = { enabled: current?.enabled ?? false, channelId: channel === categories[event.category] ? '' : channel };
  }
  return { categories, events };
}

/** Canal que o bot vai usar para o evento; vazio quando nenhum foi escolhido. */
export function effectiveChannel(draft: LogsDraft, key: string, category: LogCategoryId): string {
  return draft.events[key]?.channelId || draft.categories[category];
}

/** Alterações a gravar: eventos cujo estado efetivo difere do salvo. Evento desligado e sem registro não grava nada. */
export function pendingChanges(draft: LogsDraft, saved: SavedState): LogChange[] {
  const changes: LogChange[] = [];
  for (const event of LOG_EVENTS) {
    const current = saved[event.key];
    const wanted = draft.events[event.key];
    if (!current || !wanted) continue;
    const channel = effectiveChannel(draft, event.key, event.category);
    const channelId = channel === '' ? null : channel;
    if (current.version === null && !wanted.enabled) continue;
    if (current.enabled === wanted.enabled && current.channelId === channelId) continue;
    changes.push({ eventKey: event.key, expectedVersion: current.version, enabled: wanted.enabled, channelId });
  }
  return changes;
}

/** Eventos ligados sem canal efetivo: impedem salvar. */
export function eventsMissingChannel(draft: LogsDraft): string[] {
  return LOG_EVENTS.filter((event) => draft.events[event.key]?.enabled && effectiveChannel(draft, event.key, event.category) === '').map((event) => event.key);
}
