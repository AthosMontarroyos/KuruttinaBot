import { useEffect, useRef, type RefObject } from 'react';

/** O que conta como "dentro": um elemento, vários, ou uma regra própria (popover identificado por atributo, por exemplo). */
type DismissInside = RefObject<Element | null> | readonly RefObject<Element | null>[] | ((target: Node) => boolean);

type DismissOptions = {
  /** Esc em qualquer lugar da página também fecha. Deixe desligado quando o Esc é tratado no próprio componente. */
  escape?: boolean;
  /** Ao fechar por um toque fora com o foco dentro, devolve o foco a este elemento (o botão que abriu). */
  returnFocusTo?: RefObject<HTMLElement | null>;
};

/** `true` quando o toque foi fora de tudo o que conta como dentro. */
function pointerIsOutside(inside: DismissInside, target: Node): boolean {
  if (typeof inside === 'function') return !inside(target);
  const refs: readonly RefObject<Element | null>[] = Array.isArray(inside) ? inside : [inside as RefObject<Element | null>];
  return refs.every((ref) => !ref.current?.contains(target));
}

function focusIsInside(inside: DismissInside): boolean {
  const active = document.activeElement;
  if (active === null) return false;
  return !pointerIsOutside(inside, active);
}

/**
 * Fecha um menu, popover ou lista aberta com um toque fora dela (`pointerdown`, igual no mouse e no toque) e,
 * com `escape`, com o Esc.
 *
 *     useDismiss(open, rootRef, () => setOpen(false), { escape: true });
 */
function useDismiss(open: boolean, inside: DismissInside, onDismiss: () => void, options: DismissOptions = {}): void {
  const latest = useRef({ inside, onDismiss, options });
  latest.current = { inside, onDismiss, options };

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event: PointerEvent) {
      const { inside: current, onDismiss: dismiss, options: opts } = latest.current;
      if (!(event.target instanceof Node) || !pointerIsOutside(current, event.target)) return;
      const restore = opts.returnFocusTo !== undefined && focusIsInside(current);
      dismiss();
      if (restore) opts.returnFocusTo?.current?.focus();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && latest.current.options.escape) latest.current.onDismiss();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
}

export { pointerIsOutside, useDismiss };
export type { DismissInside, DismissOptions };
