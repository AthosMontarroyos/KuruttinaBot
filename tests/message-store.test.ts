import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessageCipher, parseMessageKey } from '../apps/bot/src/infrastructure/discord/logs/messageCipher.js';
import {
  createMessageStore,
  RETENTION_MS,
  type CachedMessageRow,
  type CachedMessageTarget,
  type MessageCachePort,
} from '../apps/bot/src/infrastructure/discord/logs/messageStore.js';

const guildId = '1422623678205657160';
const otherGuild = '123456789012345678';
const channelId = '1422623678205657161';
const authorId = '666948364507545600';
const messageId = (n: number) => (1500000000000000000n + BigInt(n)).toString();
const where = (n: number, guild = guildId, channel = channelId) => ({ guildId: guild, channelId: channel, messageId: messageId(n) });

describe('cifra das mensagens guardadas', () => {
  const cipher = createMessageCipher(randomBytes(32));

  it('abre o que fechou, com a resposta, e o bloco não mostra o texto', () => {
    const message = { authorId, content: 'segredo do canal', replyTo: { channelId, messageId: messageId(9) } };
    const sealed = cipher.seal(where(1), message);
    expect(sealed.includes(Buffer.from('segredo'))).toBe(false);
    expect(sealed.length).toBeGreaterThanOrEqual(30);
    expect(cipher.open(where(1), sealed)).toEqual(message);
    expect(cipher.open(where(1), cipher.seal(where(1), { authorId, content: '' }))).toEqual({ authorId, content: '' });
  });

  it('não abre com outra linha, outra chave ou bloco alterado', () => {
    const sealed = cipher.seal(where(1), { authorId, content: 'oi' });
    expect(cipher.open(where(2), sealed)).toBeNull();
    expect(cipher.open(where(1, otherGuild), sealed)).toBeNull();
    expect(createMessageCipher(randomBytes(32)).open(where(1), sealed)).toBeNull();
    const changed = Buffer.from(sealed);
    changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
    expect(cipher.open(where(1), changed)).toBeNull();
    expect(cipher.open(where(1), Buffer.alloc(10))).toBeNull();
  });

  it('lê a chave só com 32 bytes em base64', () => {
    expect(parseMessageKey(randomBytes(32).toString('base64'))?.length).toBe(32);
    expect(parseMessageKey(randomBytes(16).toString('base64'))).toBeNull();
    expect(parseMessageKey('não é base64!')).toBeNull();
    expect(() => createMessageCipher(randomBytes(16))).toThrow(RangeError);
  });
});

function fakePort() {
  const rows = new Map<string, CachedMessageRow & { guildId: string }>();
  const id = (guild: string, message: string) => `${guild}:${message}`;
  const calls = { save: [] as { guildId: string; count: number }[], remove: [] as { guildId: string; target: CachedMessageTarget }[], prune: [] as (readonly string[] | null)[] };
  let failSave = false;
  let saveGate: Promise<void> | undefined;
  const port: MessageCachePort = {
    async save(guild, batch) {
      calls.save.push({ guildId: guild, count: batch.length });
      await saveGate;
      if (failSave) throw new Error('database down');
      for (const row of batch) rows.set(id(guild, row.messageId), { ...row, guildId: guild });
    },
    async take(guild, message) {
      const row = rows.get(id(guild, message)) ?? null;
      rows.delete(id(guild, message));
      return row;
    },
    async get(guild, message) { return rows.get(id(guild, message)) ?? null; },
    async remove(guild, target) {
      calls.remove.push({ guildId: guild, target });
      let removed = 0;
      for (const [key, row] of rows) {
        if (row.guildId !== guild) continue;
        if ('messageIds' in target && !target.messageIds.includes(row.messageId)) continue;
        if ('channelId' in target && row.channelId !== target.channelId) continue;
        rows.delete(key);
        removed++;
      }
      return removed;
    },
    async prune(keep) { calls.prune.push(keep); return 0; },
  };
  return {
    port, rows, calls,
    failSaves(value: boolean) { failSave = value; },
    holdSaves() { let release!: () => void; saveGate = new Promise((resolve) => { release = resolve; }); return () => { saveGate = undefined; release(); }; },
  };
}

describe('loja de mensagens para o log de mensagem apagada', () => {
  const cipher = createMessageCipher(randomBytes(32));
  const stores: { stop(): Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(stores.splice(0).map((store) => store.stop()));
    vi.useRealTimers();
  });
  function setup(overrides: { keepGuilds?: () => Promise<ReadonlySet<string> | null>; now?: () => number } = {}) {
    const fake = fakePort();
    const errors: string[] = [];
    const store = createMessageStore({
      port: fake.port,
      cipher,
      keepGuilds: overrides.keepGuilds ?? (async () => null),
      onError: (_error, operation) => { errors.push(operation); },
      flushMs: 5,
      ...(overrides.now ? { now: overrides.now } : {}),
    });
    stores.push(store);
    return { ...fake, store, errors };
  }

  it('grava em lote por servidor e o banco guarda só o bloco cifrado', async () => {
    const { store, rows, calls } = setup();
    store.keep(where(1), Date.now(), { authorId, content: 'primeira' });
    store.keep(where(2), Date.now(), { authorId, content: 'segunda' });
    store.keep(where(3, otherGuild), Date.now(), { authorId, content: 'outra' });
    await vi.waitFor(() => expect(rows.size).toBe(3));
    expect(calls.save.map((call) => call.count).sort()).toEqual([1, 2]);
    expect([...rows.values()].some((row) => Buffer.from(row.payload).includes(Buffer.from('primeira')))).toBe(false);
  });

  it('entrega a cópia e apaga do banco; uma edição ainda na fila vence a versão do banco', async () => {
    const { store, rows } = setup();
    store.keep(where(1), Date.now(), { authorId, content: 'antes' });
    await store.stop();
    const reopened = setup();
    for (const [key, row] of rows) reopened.rows.set(key, row);
    reopened.store.keep(where(1), Date.now(), { authorId, content: 'depois' });
    expect(await reopened.store.take(guildId, messageId(1))).toEqual({ authorId, content: 'depois', channelId });
    expect(reopened.rows.size).toBe(0);
    expect(await reopened.store.take(guildId, messageId(1))).toBeNull();
  });

  it('espera o lote em gravação antes de apagar, para a linha não voltar', async () => {
    const { store, rows, holdSaves } = setup();
    const release = holdSaves();
    store.keep(where(1), Date.now(), { authorId, content: 'em gravação' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const taken = store.take(guildId, messageId(1));
    release();
    expect(await taken).toEqual({ authorId, content: 'em gravação', channelId });
    expect(rows.size).toBe(0);
  });

  it('lê o "antes" sem apagar', async () => {
    const { store, rows } = setup();
    store.keep(where(1), Date.now(), { authorId, content: 'original' });
    await vi.waitFor(() => expect(rows.size).toBe(1));
    expect(await store.peek(guildId, messageId(1))).toEqual({ authorId, content: 'original', channelId });
    expect(rows.size).toBe(1);
    expect(await store.peek(guildId, messageId(2))).toBeNull();
  });

  it('esquece por mensagens, por canal e o servidor, na fila e no banco', async () => {
    const { store, rows, calls } = setup();
    const otherChannel = '1422623678205657162';
    store.keep(where(1), Date.now(), { authorId, content: 'a' });
    store.keep(where(2, guildId, otherChannel), Date.now(), { authorId, content: 'b' });
    await vi.waitFor(() => expect(rows.size).toBe(2));
    store.keep(where(3), Date.now(), { authorId, content: 'c' });
    store.forget(guildId, { messageIds: [messageId(1), messageId(3)] });
    store.forget(guildId, { channelId: otherChannel });
    await vi.waitFor(() => expect(calls.remove).toHaveLength(2));
    await store.stop();
    expect(rows.size).toBe(0);
    store.forget(guildId, { all: true });
    await vi.waitFor(() => expect(calls.remove.at(-1)).toEqual({ guildId, target: { all: true } }));
  });

  it('não guarda mensagem vencida, texto acima do limite do Discord nem depois de parar', async () => {
    const now = Date.now();
    const { store, rows } = setup({ now: () => now });
    store.keep(where(1), now - RETENTION_MS, { authorId, content: 'velha' });
    store.keep(where(2), now, { authorId, content: 'x'.repeat(4001) });
    await store.stop();
    store.keep(where(3), now, { authorId, content: 'tarde' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rows.size).toBe(0);
  });

  it('com o banco fora, descarta o lote, avisa e volta a gravar depois', async () => {
    const { store, rows, errors, failSaves } = setup();
    failSaves(true);
    store.keep(where(1), Date.now(), { authorId, content: 'perdida' });
    await vi.waitFor(() => expect(errors).toContain('save'));
    failSaves(false);
    store.keep(where(2), Date.now(), { authorId, content: 'gravada' });
    await vi.waitFor(() => expect(rows.size).toBe(1));
    expect(await store.take(guildId, messageId(1))).toBeNull();
  });

  it('limpa 1 minuto depois de ligar e de hora em hora, com a lista ordenada de servidores', async () => {
    vi.useFakeTimers();
    let keep: ReadonlySet<string> | null = new Set([otherGuild, guildId]);
    const { calls } = setup({ keepGuilds: async () => keep });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(calls.prune).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls.prune).toEqual([[otherGuild, guildId].sort()]);
    keep = null;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(calls.prune).toEqual([[otherGuild, guildId].sort(), null]);
  });
});
