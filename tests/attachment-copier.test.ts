import { describe, expect, it, vi } from 'vitest';
import { createAttachmentCopier, imageExtension } from '../apps/bot/src/infrastructure/discord/logs/attachmentCopier.js';
import type { AttachmentStore } from '../apps/bot/src/infrastructure/discord/logs/attachmentStore.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);

const png = { id: 'a1', name: 'foto.png', size: 3, contentType: 'image/png', url: 'https://cdn.discordapp.com/a1/foto.png', proxyURL: 'https://media.discordapp.net/a1/foto.png' };
const video = { id: 'a2', name: 'filme.mp4', size: 5_000_000, contentType: 'video/mp4', url: 'https://cdn.discordapp.com/a2/filme.mp4', proxyURL: '' };

const message = (files: Array<typeof png>) => ({ id: 'm', attachments: new Map(files.map((file) => [file.id, file])) }) as never;

describe('cópia das imagens de uma mensagem apagada', () => {
  it('baixa a imagem na hora e devolve o arquivo com a descrição', async () => {
    const download = vi.fn(async () => PNG);
    const kept = await createAttachmentCopier(download).collect(message([png]));
    expect(kept.files).toEqual([{ name: 'foto.png', data: PNG }]);
    expect(kept.description).toBe('foto.png · 3 B · imagem anexada abaixo, oculta');
    expect(download).toHaveBeenCalledWith(png.url);
  });

  it('se o endereço do anexo não responde, tenta o alternativo; se nenhum responde, descreve e segue', async () => {
    const download = vi.fn(async (url: string) => (url === png.proxyURL ? PNG : null));
    expect((await createAttachmentCopier(download).collect(message([png]))).files).toHaveLength(1);
    const none = await createAttachmentCopier(async () => null).collect(message([png]));
    expect(none.files).toEqual([]);
    expect(none.description).toBe('foto.png · 3 B · imagem não pôde ser recuperada');
  });

  it('só copia imagens, sem baixar o resto', async () => {
    const download = vi.fn(async () => new Uint8Array([9]));
    const kept = await createAttachmentCopier(download).collect(message([video as never]));
    expect(download).not.toHaveBeenCalled();
    expect(kept.files).toEqual([]);
    expect(kept.description).toContain('só imagens são copiadas');
  });

  it('respeita o teto de arquivos anexados e não guarda nada entre uma mensagem e outra', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ ...png, id: `p${index}`, name: `f${index}.png` }));
    const download = vi.fn(async () => PNG);
    const copier = createAttachmentCopier(download);
    const kept = await copier.collect(message(many));
    expect(kept.files).toHaveLength(10);
    expect(kept.description.split('\n').filter((line) => line.includes('arquivos demais'))).toHaveLength(2);
    await copier.collect(message([]));
    expect((await copier.collect({ id: 'm', attachments: new Map() } as never)).files).toEqual([]);
  });

  it('figurinha: copia a imagem; a animada em Lottie só aparece pelo nome', async () => {
    const download = vi.fn(async () => new Uint8Array([7]));
    const stickers = new Map([
      ['s1', { id: 's1', name: 'RT', format: 1, url: 'https://media.discordapp.net/stickers/s1.png' }],
      ['s2', { id: 's2', name: 'dança', format: 4, url: 'https://media.discordapp.net/stickers/s2.gif' }],
      ['s3', { id: 's3', name: 'lottie', format: 3, url: 'https://cdn.discordapp.com/stickers/s3.json' }],
    ]);
    const kept = await createAttachmentCopier(download).collect({ id: 'm', attachments: new Map(), stickers } as never);
    expect(kept.files.map((file) => file.name)).toEqual(['RT.png', 'dança.gif']);
    expect(download).not.toHaveBeenCalledWith('https://cdn.discordapp.com/stickers/s3.json');
    expect(kept.description).toBe('Figurinha: RT · imagem anexada abaixo, oculta\nFigurinha: dança · imagem anexada abaixo, oculta\nFigurinha: lottie · animada (Lottie), não dá para copiar a imagem');
  });

  it('o tipo de imagem vem dos bytes: um "PNG" que não é imagem volta como .bloqueado, com o SHA-256', async () => {
    const fake = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    const kept = await createAttachmentCopier(async () => fake).collect(message([{ ...png, name: 'nitro.png' }]));
    expect(kept.files).toEqual([{ name: 'nitro.png.bloqueado', data: fake }]);
    expect(kept.description.split('\n')[0]).toContain('não abra');
    expect(kept.description).toContain('nitro.png · 3 B · anexado abaixo como .bloqueado · SHA-256 ');
  });

  it('reconhece PNG, JPEG, GIF e WebP pelos primeiros bytes e nada mais', () => {
    expect(imageExtension(PNG)).toBe('png');
    expect(imageExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(imageExtension(new TextEncoder().encode('GIF89a'))).toBe('gif');
    expect(imageExtension(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(imageExtension(new TextEncoder().encode('<svg onload="x">'))).toBeNull();
    expect(imageExtension(new Uint8Array([]))).toBeNull();
  });

  it('com cópia guardada: reenvia qualquer tipo, sem baixar de novo, e pede a cópia uma vez só', async () => {
    const exe = { id: 'a3', name: 'jogo.exe', size: 4, contentType: 'application/octet-stream', url: 'https://cdn.discordapp.com/a3/jogo.exe', proxyURL: '' };
    const data = new Uint8Array([0x4d, 0x5a, 0, 0]);
    const store: AttachmentStore = {
      keep: vi.fn(async () => undefined),
      take: vi.fn(async () => [{ attachmentId: 'a3', data, sha256: 'ab'.repeat(32) }]),
      stop: vi.fn(),
    };
    const download = vi.fn(async () => null);
    const copier = createAttachmentCopier(download, store);
    const kept = await copier.collect(message([exe as never, video as never]));
    expect(store.take).toHaveBeenCalledWith('m');
    expect(download).not.toHaveBeenCalled();
    expect(kept.files).toEqual([{ name: 'jogo.exe.bloqueado', data }]);
    expect(kept.description).toContain(`jogo.exe · 4 B · anexado abaixo como .bloqueado · SHA-256 ${'ab'.repeat(32)}`);
    expect(kept.description).toContain('filme.mp4 · 4,8 MB · não foi guardado quando chegou');
  });

  it('keep entrega ao guardador só id, endereço e tamanho de cada anexo', async () => {
    const store: AttachmentStore = { keep: vi.fn(async () => undefined), take: vi.fn(async () => []), stop: vi.fn() };
    await createAttachmentCopier(async () => null, store).keep?.(message([png]));
    expect(store.keep).toHaveBeenCalledWith('m', [{ id: 'a1', url: png.url, size: 3 }]);
  });
});
