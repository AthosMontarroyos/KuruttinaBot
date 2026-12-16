import { card, field, outlineButton, SaveButton } from '../app/dashboard/ui';
import { ErrorMessage } from './ErrorMessage';

type NameFormProps = {
  /** `id` do campo; o erro e a dica usam `${fieldId}-error` e `${fieldId}-hint`. */
  fieldId: string;
  /** Rótulo visível do campo ("Nome da pasta", "Nome da categoria", "Nome da ação"). */
  label: string;
  value: string;
  error: string | null;
  submitting: boolean;
  /** Texto do botão de enviar ("Criar pasta", "Salvar", "Criar"). */
  submitLabel: string;
  /** Texto do botão enquanto grava; padrão "Salvando…". */
  savingLabel?: string;
  /** Texto de apoio sob o campo (some quando há erro). */
  hint?: string;
  maxLength?: number;
  /** Cartão com fundo (criar uma pasta ou categoria) ou linha solta (renomear no lugar do cabeçalho, criar uma ação). */
  boxed?: boolean;
  /** Desativa o botão de enviar sem desativar o campo (ex.: nome vazio, limite atingido). */
  submitDisabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Sem `onCancel`, o formulário fica sempre à vista e não mostra Cancelar. */
  onCancel?: () => void;
};

/**
 * Formulário de um nome só: rótulo visível, campo de 44px, dica ou erro embaixo, enviar e Cancelar. Usado para criar e
 * renomear pastas de modelos e categorias de grupos, e para criar ações personalizadas.
 */
function NameForm({
  fieldId, label, value, error, submitting, submitLabel, savingLabel = 'Salvando…', hint, maxLength, boxed = false, submitDisabled = false,
  autoFocus = false, className = '', onChange, onSubmit, onCancel,
}: NameFormProps) {
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;
  return (
    <form
      className={`${boxed ? `${card} flex max-w-[520px] flex-col gap-4 p-5` : 'flex flex-wrap items-end gap-3'} ${className}`}
      onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
    >
      <div className={`flex flex-col gap-2 ${boxed ? '' : 'min-w-[240px] max-w-[360px] flex-1'}`}>
        <label className="text-sm font-medium" htmlFor={fieldId}>{label}</label>
        <input
          id={fieldId}
          className={error ? field.replace('border-control', 'border-danger') : field}
          type="text"
          maxLength={maxLength}
          value={value}
          disabled={submitting}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
        />
        {error ? <div id={`${fieldId}-error`}><ErrorMessage message={error} /></div> : null}
        {!error && hint ? <p id={`${fieldId}-hint`} className="text-[13px] text-muted">{hint}</p> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <SaveButton type="submit" saving={submitting} savingLabel={savingLabel} disabled={submitDisabled}>{submitLabel}</SaveButton>
        {onCancel ? <button className={outlineButton} type="button" disabled={submitting} onClick={onCancel}>Cancelar</button> : null}
      </div>
    </form>
  );
}

export { NameForm };
