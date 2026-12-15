import type { LogEventKey } from './events.js';

/** Porta mínima da configuração: só leitura (a lista do servidor e os servidores com certos eventos ligados). */
export interface LogConfigPort {
  readonly guildLogs: {
    list(guildId: string): Promise<ReadonlyArray<{ readonly eventKey: string; readonly enabled: boolean; readonly channelId: string | null }>>;
    enabledGuilds(eventKeys: readonly string[]): Promise<readonly string[]>;
  };
}

export interface LogConfig {
  /** Canal de destino do evento, ou `null` quando está desligado, sem canal ou a leitura falhou. */
  destination(guildId: string, key: LogEventKey): Promise<string | null>;
  /** Se o servidor tem algum log ligado. Servidor sem log não gasta consulta ao audit log. */
  isActive(guildId: string): Promise<boolean>;
  /** Se o canal recebe algum log do servidor. Apagar mensagem nele nunca gera outro log. */
  isLogChannel(guildId: string, channelId: string): Promise<boolean>;
  /** Servidores com algum destes eventos ligado e com canal, numa consulta só; `null` quando a leitura falhou. */
  guildsWith(keys: readonly LogEventKey[]): Promise<ReadonlySet<string> | null>;
}

const TTL_MS = 30_000;
/** Falha de leitura: tenta de novo em pouco tempo, sem martelar o banco. */
const FAILURE_TTL_MS = 5_000;
const MAX_GUILDS = 500;

interface Snapshot {
  readonly at: number;
  readonly ttl: number;
  readonly byKey: ReadonlyMap<string, string>;
}

/** Cache curto da configuração por servidor. O site grava, o bot só lê; mudança vale em até 30 s. */
export function createLogConfig(port: LogConfigPort, onFailure: (error: unknown) => void, now: () => number = Date.now): LogConfig {
  const snapshots = new Map<string, Snapshot>();
  const loading = new Map<string, Promise<Snapshot>>();

  async function load(guildId: string): Promise<Snapshot> {
    const current = snapshots.get(guildId);
    if (current && now() - current.at < current.ttl) return current;
    const inFlight = loading.get(guildId);
    if (inFlight) return inFlight;
    const promise = (async (): Promise<Snapshot> => {
      let snapshot: Snapshot;
      try {
        const rows = await port.guildLogs.list(guildId);
        snapshot = { at: now(), ttl: TTL_MS, byKey: new Map(rows.flatMap((row) => (row.enabled && row.channelId ? [[row.eventKey, row.channelId] as const] : []))) };
      } catch (error: unknown) {
        onFailure(error);
        snapshot = { at: now(), ttl: FAILURE_TTL_MS, byKey: new Map() };
      }
      if (snapshots.size >= MAX_GUILDS) {
        const oldest = snapshots.keys().next().value;
        if (oldest !== undefined) snapshots.delete(oldest);
      }
      snapshots.set(guildId, snapshot);
      return snapshot;
    })().finally(() => loading.delete(guildId));
    loading.set(guildId, promise);
    return promise;
  }

  return {
    destination: async (guildId, key) => (await load(guildId)).byKey.get(key) ?? null,
    isActive: async (guildId) => (await load(guildId)).byKey.size > 0,
    isLogChannel: async (guildId, channelId) => [...(await load(guildId)).byKey.values()].includes(channelId),
    guildsWith: async (keys) => {
      try {
        return new Set(await port.guildLogs.enabledGuilds(keys));
      } catch (error: unknown) {
        onFailure(error);
        return null;
      }
    },
  };
}
