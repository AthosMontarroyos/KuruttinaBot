import { useEffect, useRef } from 'react';
import { card, outlineButton, primaryButton } from '../app/dashboard/ui';

type ConfirmDialogProps = {
  titleId: string;
  title: string;
  description: string;
  error?: string | null;
  busy?: boolean;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

function ConfirmDialog({
  titleId,
  title,
  description,
  error = null,
  busy = false,
  confirmLabel = 'Apagar',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Foco no Cancelar ao abrir: Enter sem querer não apaga nada.
  useEffect(() => { cancelRef.current?.focus(); }, []);

  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={`${titleId}-description`}
      className={`${card} flex flex-col gap-3 p-5`}
      onKeyDown={(event) => { if (event.key === 'Escape' && !busy) onCancel(); }}
    >
      <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
      <p id={`${titleId}-description`} className="text-sm text-muted">{description}</p>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-3">
        <button className={primaryButton} type="button" disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        <button ref={cancelRef} className={outlineButton} type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}

export { ConfirmDialog };
