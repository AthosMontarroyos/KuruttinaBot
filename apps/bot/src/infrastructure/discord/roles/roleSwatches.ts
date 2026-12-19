import sharp from 'sharp';

/**
 * Prévia das cores de um grupo de cargos: uma amostra arredondada por cargo, na ordem do grupo, em linhas de até
 * `COLUMNS`. O menu do Discord não mostra cor, então a embed do grupo leva esta imagem. Sem texto na imagem: o contêiner
 * do bot não tem fontes, e a ordem das amostras é a mesma da lista da embed. Cargo sem cor (0) vira uma amostra
 * vazada, só com o contorno.
 */

/** Nome do arquivo anexado; a embed aponta para ele com `attachment://`. */
export const SWATCHES_FILE_NAME = 'cores.png';

const COLUMNS = 5;
const SWATCH_WIDTH = 96;
const SWATCH_HEIGHT = 48;
const GAP = 10;
const RADIUS = 10;
const EMPTY_STROKE = '#949ba4';
const SHARP_TIMEOUT = { seconds: 5 } as const;
/** O grupo tem no máximo 25 cargos; mais do que isso não vira imagem. */
const MAX_SWATCHES = 25;
const CACHE_SIZE = 64;

const cache = new Map<string, Uint8Array>();

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** SVG das amostras. As cores são inteiros já conferidos, nunca texto de fora. */
export function swatchesSvg(colors: readonly number[]): string {
  const columns = Math.min(COLUMNS, colors.length);
  const rows = Math.ceil(colors.length / COLUMNS);
  const width = columns * SWATCH_WIDTH + (columns - 1) * GAP;
  const height = rows * SWATCH_HEIGHT + (rows - 1) * GAP;
  const shapes = colors.map((color, index) => {
    const x = (index % COLUMNS) * (SWATCH_WIDTH + GAP);
    const y = Math.floor(index / COLUMNS) * (SWATCH_HEIGHT + GAP);
    const box = `x="${x + 1}" y="${y + 1}" width="${SWATCH_WIDTH - 2}" height="${SWATCH_HEIGHT - 2}" rx="${RADIUS}"`;
    return color === 0
      ? `<rect ${box} fill="none" stroke="${EMPTY_STROKE}" stroke-width="2" stroke-dasharray="6 5"/>`
      : `<rect ${box} fill="${hex(color)}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes.join('')}</svg>`;
}

/** PNG das amostras, ou `null` quando não há cor válida ou a geração falha. Nunca lança. */
export async function renderSwatches(colors: readonly number[]): Promise<Uint8Array | null> {
  const valid = colors.filter((color) => Number.isInteger(color) && color >= 0 && color <= 0xffffff).slice(0, MAX_SWATCHES);
  if (valid.length === 0) return null;
  const key = valid.join(',');
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const data = new Uint8Array(await sharp(Buffer.from(swatchesSvg(valid))).png({ compressionLevel: 9 }).timeout(SHARP_TIMEOUT).toBuffer());
    if (cache.size >= CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, data);
    return data;
  } catch {
    return null;
  }
}
