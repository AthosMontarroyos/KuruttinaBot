import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { allowedPictureUrl, BEFORE_AFTER_FILE_NAME, createBeforeAfterImages } from '../apps/bot/src/infrastructure/discord/logs/beforeAfterImage.js';

const cdn = (path: string) => `https://cdn.discordapp.com${path}`;
const OLD = cdn('/avatars/666948364507545600/antiga.png?size=512');
const NEW = cdn('/avatars/666948364507545600/nova.png?size=512');

/** Imagem lisa de uma cor, no formato pedido. */
async function solid(r: number, g: number, b: number, width = 512, height = 512, format: 'png' | 'jpeg' = 'png'): Promise<Uint8Array> {
  const image = sharp({ create: { width, height, channels: 3, background: { r, g, b } } });
  return new Uint8Array(await (format === 'png' ? image.png() : image.jpeg()).toBuffer());
}

/** Cor do pixel em (x, y) da imagem montada. */
async function pixel(data: Uint8Array, x: number, y: number): Promise<number[]> {
  const { data: raw, info } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [...raw.subarray(offset, offset + info.channels)];
}

const near = (actual: number[], expected: number[]) => actual.slice(0, expected.length).every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= 3);

/** Grava as imagens em PREVIEW_DIR para conferir o visual à mão (não roda no CI). */
function preview(name: string, data: Uint8Array): void {
  if (process.env.PREVIEW_DIR) writeFileSync(`${process.env.PREVIEW_DIR}/${name}.png`, data);
}

describe('imagem de antes e depois', () => {
  it('põe a antiga à esquerda e a nova à direita, encostadas, com cantos transparentes', async () => {
    const files: Record<string, Uint8Array> = { [OLD]: await solid(200, 30, 30), [NEW]: await solid(30, 30, 200, 600, 400, 'jpeg') };
    const file = await createBeforeAfterImages(async (url) => files[url] ?? null).compose(OLD, NEW, 'square');
    expect(file?.name).toBe(BEFORE_AFTER_FILE_NAME);
    const data = file!.data;
    preview('ambas', data);
    expect(await sharp(data).metadata()).toMatchObject({ format: 'png', width: 512, height: 256 });
    expect(near(await pixel(data, 128, 128), [200, 30, 30, 255])).toBe(true);
    expect(near(await pixel(data, 384, 128), [30, 30, 200, 255])).toBe(true);
    expect((await pixel(data, 0, 0))[3]).toBe(0);
  });

  it('sem a imagem de um lado, mostra o espaço "sem foto"; com link que não abre, "indisponível"', async () => {
    const files: Record<string, Uint8Array> = { [NEW]: await solid(30, 30, 200) };
    const images = createBeforeAfterImages(async (url) => files[url] ?? null);
    const none = await images.compose(null, NEW, 'square');
    const gone = await images.compose(OLD, NEW, 'square');
    preview('sem-foto', none!.data);
    preview('indisponivel', gone!.data);
    // Fundo do espaço vazio no canto e a imagem nova no lado direito.
    expect(near(await pixel(none!.data, 40, 200), [0x2b, 0x2d, 0x31, 255])).toBe(true);
    expect(near(await pixel(none!.data, 384, 128), [30, 30, 200, 255])).toBe(true);
    expect(none!.data).not.toEqual(gone!.data);
  });

  it('banner usa metades largas', async () => {
    const banner = cdn('/banners/1/b.png?size=512');
    const file = await createBeforeAfterImages(async (url) => (url === banner ? solid(10, 120, 60, 960, 540) : null)).compose(null, banner, 'wide');
    preview('banner', file!.data);
    expect(await sharp(file!.data).metadata()).toMatchObject({ width: 768, height: 216 });
  });

  it('sem nenhuma das duas, ou com algo que não é imagem, não monta nada', async () => {
    const fake = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
    expect(await createBeforeAfterImages(async () => null).compose(OLD, NEW, 'square')).toBeNull();
    expect(await createBeforeAfterImages(async () => fake).compose(OLD, NEW, 'square')).toBeNull();
  });

  it('tenta o endereço alternativo do Discord quando o CDN já não entrega a antiga', async () => {
    const asked: string[] = [];
    const red = await solid(200, 30, 30);
    const file = await createBeforeAfterImages(async (url) => {
      asked.push(url);
      return url.startsWith('https://media.discordapp.net/') ? red : null;
    }).compose(OLD, null, 'square');
    expect(asked).toEqual([OLD, OLD.replace('cdn.discordapp.com', 'media.discordapp.net')]);
    expect(near(await pixel(file!.data, 128, 128), [200, 30, 30, 255])).toBe(true);
  });

  it('só aceita o CDN do Discord nos caminhos de foto, banner, ícone e fundo de convite', () => {
    for (const ok of [OLD, cdn('/banners/1/a.png'), cdn('/icons/1/a.png'), cdn('/splashes/1/a.png'), cdn('/embed/avatars/0.png'), cdn('/guilds/1/users/2/avatars/a.png'), 'https://media.discordapp.net/avatars/1/a.png']) {
      expect(allowedPictureUrl(ok), ok).not.toBeNull();
    }
    for (const blocked of ['http://cdn.discordapp.com/avatars/1/a.png', 'https://evil.example/avatars/1/a.png', cdn('/attachments/1/2/a.png'), 'https://user:pw@cdn.discordapp.com/avatars/1/a.png', 'https://cdn.discordapp.com:8443/avatars/1/a.png', 'nada']) {
      expect(allowedPictureUrl(blocked), blocked).toBeNull();
    }
  });
});
