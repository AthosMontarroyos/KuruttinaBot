import { describe, expect, it } from 'vitest';
import type { RefObject } from 'react';
import { pointerIsOutside } from '../apps/site/src/lib/dismiss.js';

// Elementos falsos: só o `contains` importa para a regra.
function fakeNode(children: object[] = []): Element {
  return { contains: (node: unknown) => node === undefined ? false : children.includes(node as object) } as unknown as Element;
}

function ref(element: Element | null): RefObject<Element | null> {
  return { current: element };
}

describe('pointerIsOutside', () => {
  const insideTarget = {} as Node;
  const outsideTarget = {} as Node;

  it('treats a touch inside the element as inside', () => {
    expect(pointerIsOutside(ref(fakeNode([insideTarget])), insideTarget)).toBe(false);
    expect(pointerIsOutside(ref(fakeNode([insideTarget])), outsideTarget)).toBe(true);
  });

  it('is inside when any of several elements holds the target', () => {
    const refs = [ref(fakeNode()), ref(fakeNode([insideTarget]))];
    expect(pointerIsOutside(refs, insideTarget)).toBe(false);
    expect(pointerIsOutside(refs, outsideTarget)).toBe(true);
  });

  it('counts everything as outside while the element is not mounted', () => {
    expect(pointerIsOutside(ref(null), insideTarget)).toBe(true);
  });

  it('follows a custom rule', () => {
    expect(pointerIsOutside((target) => target === insideTarget, insideTarget)).toBe(false);
    expect(pointerIsOutside((target) => target === insideTarget, outsideTarget)).toBe(true);
  });
});
