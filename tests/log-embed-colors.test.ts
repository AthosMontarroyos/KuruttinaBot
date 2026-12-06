import { describe, expect, it } from 'vitest';
import { LOG_EMBED_COLORS, logEmbedColor } from '../apps/bot/src/infrastructure/discord/messages/embedColors.js';

describe('cores dos embeds de log', () => {
  it('usa inteiros válidos de cor do Discord', () => {
    for (const color of Object.values(LOG_EMBED_COLORS)) {
      expect(Number.isInteger(color)).toBe(true);
      expect(color).toBeGreaterThan(0);
      expect(color).toBeLessThanOrEqual(0xffffff);
    }
  });

  it('mantém os três níveis distintos', () => {
    expect(new Set(Object.values(LOG_EMBED_COLORS)).size).toBe(3);
  });

  it('devolve a cor do nível', () => {
    expect(logEmbedColor('default')).toBe(0x010101);
    expect(logEmbedColor('warning')).toBe(0xb8860b);
    expect(logEmbedColor('danger')).toBe(0x722f37);
  });
});
