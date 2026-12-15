import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { createDatabase } from '@kuruttina/database';
import { isDiscordSnowflake } from './http-utils.js';

export type SessionGuild = { id: string; name: string; iconUrl: string | null; bannerUrl: string | null; members: number | null };
// `id` é o Discord ID canônico de quem logou: usado só no servidor (auditoria de quem criou/editou
// um template) e nunca devolvido ao cliente (exposição mínima).
export type SessionUser = { id: string; label: string; avatarUrl: string | null };
export type Session = { created: number; expires: number; user: SessionUser; guilds: SessionGuild[] };

/** Onde as sessões ficam guardadas além da memória do processo. A memória continua sendo a fonte das
 * leituras; o store só serve para recarregar as sessões quando o processo reinicia. */
export type SessionStore = {
  load(): Promise<Array<[string, Session]>>;
  save(key: string, session: Session, all: ReadonlyMap<string, Session>): Promise<void>;
  remove(key: string, all: ReadonlyMap<string, Session>): Promise<void>;
};

export const idleTtlSeconds = 7 * 24 * 60 * 60;
export const absoluteTtlSeconds = 14 * 24 * 60 * 60;
// Teto do site inteiro, só para limitar memória; quem divide o espaço de verdade é o teto por pessoa.
export const maxSessions = 1000;
// Logins abertos ao mesmo tempo por pessoa: o sexto derruba só o mais antigo dela, nunca o de outra pessoa.
export const maxSessionsPerUser = 5;
// O Discord devolve até 200 servidores por chamada em `/users/@me/guilds`.
export const maxGuilds = 200;

const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';

// Só aceita o que tem o formato esperado e ainda não expirou, venha do arquivo ou do banco.
export function validSessions(entries: Array<[string, unknown]>, now = Date.now()): Array<[string, Session]> {
  return entries.flatMap(([key, raw]) => {
    const value = (raw ?? {}) as Partial<Session>;
    const user = value.user;
    if (!/^[a-f0-9]{64}$/u.test(key) || typeof value.expires !== 'number' || typeof value.created !== 'number') return [];
    if (value.expires <= now || value.created + absoluteTtlSeconds * 1000 <= now) return [];
    if (!user || typeof user.id !== 'string' || !isDiscordSnowflake(user.id)) return [];
    if (typeof user.label !== 'string' || !nullableString(user.avatarUrl) || !Array.isArray(value.guilds)) return [];
    const guilds = value.guilds
      .filter((guild): guild is SessionGuild => typeof guild?.id === 'string' && isDiscordSnowflake(guild.id) && typeof guild.name === 'string')
      .map((guild) => ({
        id: guild.id,
        name: guild.name,
        iconUrl: nullableString(guild.iconUrl) ? guild.iconUrl : null,
        bannerUrl: nullableString(guild.bannerUrl) ? guild.bannerUrl : null,
        members: typeof guild.members === 'number' ? guild.members : null,
      }));
    const session: Session = {
      created: value.created,
      expires: Math.min(value.expires, value.created + absoluteTtlSeconds * 1000),
      user: { id: user.id, label: user.label, avatarUrl: user.avatarUrl },
      guilds: guilds.slice(0, maxGuilds),
    };
    return [[key, session] as [string, Session]];
  }).slice(0, maxSessions);
}

/** Só memória: um reinício derruba as sessões. Usado nos testes (`SESSION_FILE=` vazio). */
export const memorySessionStore: SessionStore = {
  load: async () => [],
  save: async () => {},
  remove: async () => {},
};

/** Arquivo JSON com todas as sessões, regravado de forma atômica logo depois da última mudança.
 * Opção de `SESSION_FILE`; falha de disco não derruba o login (as sessões ficam na memória). */
export function fileSessionStore(file: string): SessionStore {
  let saveTimer: NodeJS.Timeout | undefined;
  let latest: ReadonlyMap<string, Session> = new Map();
  const schedule = (all: ReadonlyMap<string, Session>): void => {
    latest = all;
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(latest)), { mode: 0o600 });
        renameSync(file + '.tmp', file);
      } catch { /* mantém as sessões em memória */ }
    }, 200);
    saveTimer.unref();
  };
  return {
    load: async () => {
      try {
        return validSessions(Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>));
      } catch {
        return [];
      }
    },
    save: async (_key, _session, all) => { schedule(all); },
    remove: async (_key, all) => { schedule(all); },
  };
}

type SiteSessionsRepository = ReturnType<typeof createDatabase>['siteSessions'];

/** PostgreSQL (`bot_private.site_sessions`): o padrão nos dois ambientes, porque o contêiner do site
 * é recriado a cada deploy e não tem volume. Guarda só o hash do token. */
export function databaseSessionStore(repository: SiteSessionsRepository): SessionStore {
  return {
    load: async () => validSessions((await repository.loadActive(maxSessions)).map((row) => [row.tokenHash, {
      created: row.createdAt.getTime(),
      expires: row.expiresAt.getTime(),
      user: { id: row.userId, label: row.userLabel, avatarUrl: row.avatarUrl },
      guilds: row.guilds,
    }])),
    save: (key, session) => repository.save({
      tokenHash: key,
      userId: session.user.id,
      userLabel: session.user.label,
      avatarUrl: session.user.avatarUrl,
      guilds: session.guilds,
      createdAt: new Date(session.created),
      expiresAt: new Date(session.expires),
    }),
    remove: (key) => repository.remove(key),
  };
}
