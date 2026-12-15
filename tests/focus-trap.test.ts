import { describe, expect, it } from 'vitest';
import { wrapFocus } from '../apps/site/src/lib/focus-trap.js';

describe('wrapFocus', () => {
  const items = ['busca', 'radio', 'cancelar', 'clonar'];

  it('volta do último controle ao primeiro com Tab', () => {
    expect(wrapFocus(items, 'clonar', false)).toBe('busca');
  });

  it('vai do primeiro ao último com Shift+Tab', () => {
    expect(wrapFocus(items, 'busca', true)).toBe('clonar');
  });

  it('deixa o navegador seguir no meio da lista', () => {
    expect(wrapFocus(items, 'radio', false)).toBeNull();
    expect(wrapFocus(items, 'cancelar', true)).toBeNull();
  });

  it('traz de volta o foco que está fora do diálogo', () => {
    expect(wrapFocus(items, 'pagina', false)).toBe('busca');
    expect(wrapFocus(items, null, true)).toBe('clonar');
  });

  it('não faz nada sem controles', () => {
    expect(wrapFocus([], null, false)).toBeNull();
  });
});
