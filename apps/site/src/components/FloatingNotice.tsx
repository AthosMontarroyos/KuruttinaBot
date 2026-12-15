import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Quanto o aviso fica parado antes de sair, e quando some depois da animação de saída. */
const NOTICE_LEAVE_MS = 2200;
const NOTICE_CLEAR_MS = 2520;

/** Aviso flutuante no topo da tela; `action` é um botão opcional ao lado do texto (por exemplo, "Salvar"). */
function FloatingNotice({ children, motionClass, action }: { children: ReactNode; motionClass: string; action?: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center px-4 pt-3">
      <div role="status" className={`pointer-events-auto ${motionClass} flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm motion-reduce:animate-none`}>
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}

type Notice = { id: number; leaving: boolean; text: string };

/**
 * Aviso curto que entra, fica alguns segundos e sai sozinho ("Alterações salvas."). Um aviso novo substitui o
 * anterior e reinicia o tempo.
 *
 *     const notice = useFloatingNotice();
 *     notice.show('Alterações salvas.');
 *     return <>{notice.element}...</>;
 */
function useFloatingNotice(): { show: (text: string) => void; element: ReactNode } {
  const [notice, setNotice] = useState<Notice | null>(null);
  const seq = useRef(0);
  const noticeId = notice?.id;

  useEffect(() => {
    if (noticeId === undefined) return undefined;
    const leaveAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? { ...current, leaving: true } : current)), NOTICE_LEAVE_MS);
    const clearAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? null : current)), NOTICE_CLEAR_MS);
    return () => {
      window.clearTimeout(leaveAt);
      window.clearTimeout(clearAt);
    };
  }, [noticeId]);

  function show(text: string) {
    seq.current += 1;
    setNotice({ id: seq.current, leaving: false, text });
  }

  const element = notice ? (
    <FloatingNotice key={notice.id} motionClass={notice.leaving ? 'animate-notice-out' : 'animate-notice-in'}>{notice.text}</FloatingNotice>
  ) : null;

  return { show, element };
}

export { FloatingNotice, NOTICE_CLEAR_MS, NOTICE_LEAVE_MS, useFloatingNotice };
