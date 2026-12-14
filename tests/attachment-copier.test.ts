import { describe, expect, it, vi } from 'vitest';
import { createAttachmentCopier } from '../apps/bot/src/infrastructure/discord/logs/attachmentCopier.js';

const png = { id: 'a1', name: 'foto.png', size: 3, contentType: 'image/png', url: 'https://cdn.discordapp.com/a1/foto.png', proxyURL: 'https://media.discordapp.net/a1/foto.png' };
const video = { id: 'a2', name: 'filme.mp4', size: 5_000_000, contentType: 'video/mp4', url: 'https://cdn.discordapp.com/a2/filme.mp4', proxyURL: '' };

const message = (files: Array<typeof png>) => ({ id: 'm', attachments: new Map(files.map((file) => [file.id, file])) }) as never;

describe('cópia das imagens de uma mensagem apagada', () => {
  it('baixa a imagem na hora e devolve o arquivo com a descrição', async () => {
    const download = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const kept = await createAttachmentCopier(download).collect(message([png]));
    expect(kept.files).toEqual([{ name: 'foto.png', data: new Uint8Array([1, 2, 3]) }]);
    expect(kept.description).toBe('foto.png · 3 B · imagem anexada abaixo, oculta');
    expect(download).toHaveBeenCalledWith(png.url);
  });

  it('se o endereço do anexo não responde, tenta o alternativo; se nenhum responde, descreve e segue', async () => {
    const download = vi.fn(async (url: string) => (url === png.proxyURL ? new Uint8Array([5]) : null));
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
    const many = Array.from({ length: 6 }, (_, index) => ({ ...png, id: `p${index}`, name: `f${index}.png` }));
    const download = vi.fn(async () => new Uint8Array([1]));
    const copier = createAttachmentCopier(download);
    const kept = await copier.collect(message(many));
    expect(kept.files).toHaveLength(4);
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
});
