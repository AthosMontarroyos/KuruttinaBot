import { describe, expect, it } from 'vitest';
import { EMBED_COLORS, embedColor } from '../apps/bot/src/application/messages/embedColors.js';

describe('cores dos embeds', () => {
  it('usa inteiros válidos de cor do Discord', () => {
    for (const color of Object.values(EMBED_COLORS)) {
      expect(Number.isInteger(color)).toBe(true);
      expect(color).toBeGreaterThan(0);
      expect(color).toBeLessThanOrEqual(0xffffff);
    }
  });

  it('mantém os três níveis distintos', () => {
    expect(new Set(Object.values(EMBED_COLORS)).size).toBe(3);
  });

  it('devolve a cor do nível', () => {
    expect(embedColor('default')).toBe(0x010101);
    expect(embedColor('warning')).toBe(0xb8860b);
    expect(embedColor('danger')).toBe(0x722f37);
  });
});
