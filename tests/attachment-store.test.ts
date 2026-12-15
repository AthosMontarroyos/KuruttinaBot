import { createServer, type Server } from 'node:http';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAttachmentStore, streamToFile, type StreamDownload } from '../apps/bot/src/infrastructure/discord/logs/attachmentStore.js';

let dir = '';
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'kuruttina-log-files-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** Download falso: grava os bytes pedidos no caminho que o guardador escolheu. */
function fakeDownload(contents: Record<string, Uint8Array>): StreamDownload {
  return vi.fn(async (url: string, path: string, maxBytes: number) => {
    const data = contents[url];
    if (!data || data.byteLength > maxBytes) return null;
    await writeFile(path, data, { mode: 0o600 });
    return { sha256: `sha-${url}`, bytes: data.byteLength };
  }) as unknown as StreamDownload;
}

const attachment = (id: string, size: number) => ({ id, url: `https://cdn.discordapp.com/${id}`, size });

describe('guardador de anexos do log de mensagem apagada', () => {
  it('guarda ao chegar e entrega na exclusão, apagando a cópia do disco', async () => {
    const download = fakeDownload({ 'https://cdn.discordapp.com/a1': new Uint8Array([1, 2, 3]) });
    const store = await createAttachmentStore({ dir, download });
    await store.keep('m1', [attachment('a1', 3)]);
    const [saved] = await readdir(dir);
    expect(saved).toMatch(/^[0-9a-f-]{36}$/u);
    expect((await stat(join(dir, saved!))).mode & 0o777).toBe(0o600);
    expect(await store.take('m1')).toEqual([{ attachmentId: 'a1', data: new Uint8Array([1, 2, 3]), sha256: 'sha-https://cdn.discordapp.com/a1' }]);
    expect(await readdir(dir)).toEqual([]);
    expect(await store.take('m1')).toEqual([]);
    store.stop();
  });

  it('não baixa anexo maior que 10 MB e para de guardar quando a mensagem passa do que cabe num log', async () => {
    const download = fakeDownload({
      'https://cdn.discordapp.com/a1': new Uint8Array(6_000_000),
      'https://cdn.discordapp.com/a2': new Uint8Array(6_000_000),
    });
    const store = await createAttachmentStore({ dir, download });
    await store.keep('m1', [attachment('big', 10_000_001), attachment('a1', 6_000_000), attachment('a2', 6_000_000)]);
    expect(download).toHaveBeenCalledTimes(1);
    expect((await store.take('m1')).map((file) => file.attachmentId)).toEqual(['a1']);
    store.stop();
  });

  it('a cópia vence em 24 h', async () => {
    let clock = 1_000;
    const store = await createAttachmentStore({ dir, download: fakeDownload({ 'https://cdn.discordapp.com/a1': new Uint8Array([1]) }), now: () => clock });
    await store.keep('m1', [attachment('a1', 1)]);
    clock += 24 * 60 * 60_000;
    expect(await store.take('m1')).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
    store.stop();
  });

  it('acima do teto, as cópias mais antigas saem primeiro', async () => {
    const contents = Object.fromEntries(['a1', 'a2', 'a3'].map((id) => [`https://cdn.discordapp.com/${id}`, new Uint8Array(40)]));
    const store = await createAttachmentStore({ dir, download: fakeDownload(contents), maxTotalBytes: 100 });
    await store.keep('m1', [attachment('a1', 40)]);
    await store.keep('m2', [attachment('a2', 40)]);
    await store.keep('m3', [attachment('a3', 40)]);
    expect(await store.take('m1')).toEqual([]);
    expect(await store.take('m2')).toHaveLength(1);
    expect(await store.take('m3')).toHaveLength(1);
    store.stop();
  });

  it('a exclusão que chega durante o download espera a cópia terminar', async () => {
    let release: (() => void) | undefined;
    const download: StreamDownload = async (_url, path) => {
      await new Promise<void>((resolve) => { release = resolve; });
      await writeFile(path, new Uint8Array([9]));
      return { sha256: 'x', bytes: 1 };
    };
    const store = await createAttachmentStore({ dir, download });
    const keeping = store.keep('m1', [attachment('a1', 1)]);
    const taking = store.take('m1');
    await vi.waitFor(() => expect(release).toBeDefined());
    release?.();
    await keeping;
    expect(await taking).toEqual([{ attachmentId: 'a1', data: new Uint8Array([9]), sha256: 'x' }]);
    store.stop();
  });

  it('ao ligar, apaga só as cópias de antes (nomes de UUID) e não toca em mais nada da pasta', async () => {
    const old = join(dir, '0f8fad5b-d9cb-469f-a165-70867728950e');
    const other = join(dir, 'leia-me.txt');
    await writeFile(old, 'x');
    await writeFile(other, 'y');
    const store = await createAttachmentStore({ dir, download: fakeDownload({}) });
    expect(await readdir(dir)).toEqual(['leia-me.txt']);
    store.stop();
  });
});

describe('download direto para o disco', () => {
  let server: Server;
  let base = '';
  beforeEach(async () => {
    server = createServer((request, response) => {
      if (request.url === '/small') { response.end(Buffer.from([1, 2, 3])); return; }
      if (request.url === '/declared-big') { response.writeHead(200, { 'content-length': '50' }); response.end(Buffer.alloc(50)); return; }
      // Sem Content-Length: o tamanho só aparece durante o download.
      response.writeHead(200, { 'transfer-encoding': 'chunked' });
      response.write(Buffer.alloc(30));
      response.end(Buffer.alloc(30));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterEach(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

  it('grava os bytes com SHA-256, arquivo 0600', async () => {
    const path = join(dir, 'f');
    expect(await streamToFile(`${base}/small`, path, 10)).toEqual({ sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81', bytes: 3 });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it('recusa pelo Content-Length sem criar arquivo, e para no meio quando passa do limite, apagando o pedaço', async () => {
    expect(await streamToFile(`${base}/declared-big`, join(dir, 'a'), 10)).toBeNull();
    expect(await streamToFile(`${base}/chunked`, join(dir, 'b'), 40)).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });
});
