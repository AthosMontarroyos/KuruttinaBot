'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FOCUSABLE_SELECTOR, wrapFocus } from '../lib/focus-trap';

type ModalProps = {
  /** id do título que nomeia o diálogo (`aria-labelledby`). */
  labelledBy: string;
  /** Classes do cartão do diálogo; o fundo escuro e o posicionamento são do Modal. */
  panelClassName: string;
  /** Esc dentro do diálogo. Um controle interno que trata o próprio Esc deve parar a propagação. */
  onEscape: () => void;
  /** Clique no fundo escuro, fora do cartão. */
  onBackdropClick: () => void;
  children: ReactNode;
};

/**
 * Casca de modal do painel: fundo escuro, cartão com `role="dialog"`, Esc e clique fora. Cuida do foco: se nada
 * dentro do cartão recebeu foco ao abrir (por `autoFocus`, por exemplo), foca o primeiro controle; o Tab circula só
 * dentro do cartão; ao fechar, devolve o foco a quem abriu.
 */
function Modal({ labelledBy, panelClassName, onEscape, onBackdropClick, children }: ModalProps) {
  // Lido durante o primeiro render, antes de um `autoFocus` interno tirar o foco de quem abriu.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));
  const panelRef = useRef<HTMLDivElement>(null);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    const panel = panelRef.current;
    if (panel !== null && !panel.contains(document.activeElement)) {
      panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
    }
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [opener]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onEscapeRef.current();
        return;
      }
      const panel = panelRef.current;
      if (event.key !== 'Tab' || panel === null) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = wrapFocus(items, active, event.shiftKey);
      if (target === null) return;
      event.preventDefault();
      target.focus();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onBackdropClick();
      }}
    >
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={labelledBy} className={panelClassName}>
        {children}
      </div>
    </div>
  );
}

export { Modal };
