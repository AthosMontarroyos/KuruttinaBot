import { describe, expect, it, vi } from 'vitest';
import { createAttachmentStore } from '../apps/bot/src/infrastructure/discord/logs/attachmentStore.js';

const png = { id: 'a1', name: 'foto.png', size: 3, contentType: 'image/png', url: 'https://cdn.discordapp.com/a1/foto.png' };
const video = { id: 'a2', name: 'filme.mp4', size: 5_000_000, contentType: 'video/mp4', url: 'https://cdn.discordapp.com/a2/filme.mp4' };

function message(id: string, files: Array<typeof png>, extra: Record<string, unknown> = {}) {
  return { id, guildId: 'g', author: { bot: false }, attachments: new Map(files.map((file) => [file.id, file])), ...extra } as never;
}
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };

describe('guarda de imagens para o log de mensagem apagada', () => {
  it('guarda a imagem na chegada e a devolve depois, mesmo que o Discord já não a sirva', async () => {
    const download = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const store = createAttachmentStore(async () => true, download);
    store.remember(message('m1', [png]));
    await settle();
    download.mockResolvedValue(null as never);
    const kept = await store.collect(message('m1', [png]));
    expect(kept.files).toEqual([{ name: 'foto.png', data: new Uint8Array([1, 2, 3]) }]);
    expect(kept.description).toBe('foto.png · 3 B · imagem anexada abaixo, oculta');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('sem guarda anterior tenta baixar na hora; se falhar, diz que a imagem não pôde ser recuperada', async () => {
    const store = createAttachmentStore(async () => true, async () => null);
    const kept = await store.collect(message('m2', [png]));
    expect(kept.files).toEqual([]);
    expect(kept.description).toBe('foto.png · 3 B · imagem não pôde ser recuperada');
  });

  it('só guarda imagens, e só quando o servidor tem o log ligado', async () => {
    const download = vi.fn(async () => new Uint8Array([9]));
    const off = createAttachmentStore(async () => false, download);
    off.remember(message('m3', [png]));
    const on = createAttachmentStore(async () => true, download);
    on.remember(message('m4', [video]));
    await settle();
    expect(download).not.toHaveBeenCalled();
    const kept = await on.collect(message('m4', [video]));
    expect(kept.files).toEqual([]);
    expect(kept.description).toContain('só imagens são guardadas');
  });

  it('mensagem fora do cache ainda mostra o que foi guardado no envio', async () => {
    const store = createAttachmentStore(async () => true, async () => new Uint8Array([7]));
    store.remember(message('m5', [png]));
    await settle();
    const kept = await store.collect({ id: 'm5', attachments: new Map() } as never);
    expect(kept.files).toHaveLength(1);
  });

  it('esquece depois do prazo e respeita o teto de arquivos anexados', async () => {
    let clock = 0;
    const store = createAttachmentStore(async () => true, async () => new Uint8Array([1]), () => clock);
    store.remember(message('m6', [png]));
    await settle();
    clock = 61 * 60_000;
    expect((await store.collect({ id: 'm6', attachments: new Map() } as never)).files).toEqual([]);
    const many = Array.from({ length: 6 }, (_, index) => ({ ...png, id: `p${index}`, name: `f${index}.png` }));
    const kept = await createAttachmentStore(async () => true, async () => new Uint8Array([1])).collect(message('m7', many));
    expect(kept.files).toHaveLength(4);
    expect(kept.description.split('\n').filter((line) => line.includes('arquivos demais'))).toHaveLength(2);
  });
});
