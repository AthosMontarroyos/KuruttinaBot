'use client';

import { ChevronDownIcon, ChevronUpIcon } from '../../../../components/icons';
import { errorText } from '../../../../lib/error-messages';
import { card, dangerIconButton, outlineButton, SaveButton, TrashIcon } from '../../ui';
import type { RoleGroupErrorCode } from '../../../../lib/role-groups-api';

const MAX_CATEGORIES = 25;

const iconButton = 'inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] border border-control bg-transparent text-text hover:border-accent-fg hover:text-accent-fg disabled:cursor-default disabled:opacity-40 disabled:hover:border-control disabled:hover:text-text';

/** Frases das categorias: `quota` e `duplicate` valem aqui para categorias, não para grupos. */
function categoryError(code: RoleGroupErrorCode, fallback: string): string {
  return errorText(code, {
    invalid_category_name: 'Dê um nome de 1 a 50 caracteres.',
    duplicate: 'Já existe uma categoria com esse nome.',
    quota: `Este servidor já tem o máximo de ${MAX_CATEGORIES} categorias.`,
    mismatch: 'As categorias foram alteradas em outro lugar. Recarregue antes de reordenar.',
    not_found: 'Esta categoria não existe mais.',
    too_large: fallback,
    invalid_json: fallback,
    unknown: fallback,
  });
}

function groupCount(count: number): string {
  return `${count} ${count === 1 ? 'grupo' : 'grupos'}`;
}

type ToggleButtonProps = { name: string; count: number; open: boolean; contentId: string; onToggleOpen: () => void };

/** Nome da categoria como botão que expande e recolhe a lista de grupos dela. */
function ToggleButton({ name, count, open, contentId, onToggleOpen }: ToggleButtonProps) {
  return (
    <button className="group flex min-h-11 min-w-0 items-center gap-2 text-left" type="button" aria-expanded={open} aria-controls={contentId} onClick={onToggleOpen}>
      <ChevronDownIcon className={`size-5 shrink-0 ${open ? '' : '-rotate-90'}`} />
      <span className="truncate group-hover:underline group-hover:underline-offset-4">{name}</span>
      <span className="shrink-0 text-sm font-normal text-muted">{groupCount(count)}</span>
    </button>
  );
}

type CategoryHeaderProps = {
  name: string;
  count: number;
  first: boolean;
  last: boolean;
  busy: boolean;
  /** Lista de grupos da categoria aberta ou recolhida; `contentId` é o `id` dessa lista. */
  open: boolean;
  contentId: string;
  onToggleOpen: () => void;
  onMove: (direction: -1 | 1) => void;
  onRename: () => void;
  onDelete: () => void;
};

/** Cabeçalho de uma categoria: nome, quantidade de grupos e as ações (subir, descer, renomear, apagar). */
function CategoryHeader({ name, count, first, last, busy, open, contentId, onToggleOpen, onMove, onRename, onDelete }: CategoryHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
      <h3 className="min-w-0 text-xl font-semibold">
        <ToggleButton name={name} count={count} open={open} contentId={contentId} onToggleOpen={onToggleOpen} />
      </h3>
      <div className="flex items-center gap-1">
        <button className={iconButton} type="button" aria-label={`Subir a categoria ${name}`} title="Subir" disabled={first || busy} onClick={() => onMove(-1)}>
          <ChevronUpIcon className="size-5" />
        </button>
        <button className={iconButton} type="button" aria-label={`Descer a categoria ${name}`} title="Descer" disabled={last || busy} onClick={() => onMove(1)}>
          <ChevronDownIcon className="size-5" />
        </button>
        <button className="min-h-11 px-2.5 text-[15px] font-semibold text-muted hover:text-text" type="button" onClick={onRename}>Renomear</button>
        <button className={dangerIconButton} type="button" aria-label={`Apagar categoria ${name}`} title="Apagar" onClick={onDelete}>
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

/** Cabeçalho da seção dos grupos soltos: só rótulo, contagem e o botão de recolher, sem outras ações. */
function UncategorizedHeader({ count, open, contentId, onToggleOpen }: { count: number; open: boolean; contentId: string; onToggleOpen: () => void }) {
  return (
    <h3 className="pb-2 text-xl font-semibold text-muted">
      <ToggleButton name="Sem categoria" count={count} open={open} contentId={contentId} onToggleOpen={onToggleOpen} />
    </h3>
  );
}

type CategoryNameFormProps = {
  /** Prefixo do `id` do campo, para o rótulo e a mensagem de erro. */
  fieldId: string;
  value: string;
  error: string | null;
  submitting: boolean;
  submitLabel: string;
  /** Texto de apoio sob o campo (some quando há erro). */
  hint?: string;
  /** Cartão com fundo (nova categoria) ou linha solta no lugar do cabeçalho (renomear). */
  boxed: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
};

/** Campo de nome com Salvar e Cancelar, usado para criar e para renomear uma categoria. */
function CategoryNameForm({ fieldId, value, error, submitting, submitLabel, hint, boxed, onChange, onSubmit, onCancel }: CategoryNameFormProps) {
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;
  return (
    <form
      className={boxed ? `${card} flex max-w-[520px] flex-col gap-4 p-5` : 'flex flex-wrap items-end gap-3 pb-2'}
      onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
    >
      <div className={`flex flex-col gap-2 ${boxed ? '' : 'min-w-[240px] max-w-[360px] flex-1'}`}>
        <label className="text-sm font-medium" htmlFor={fieldId}>Nome da categoria</label>
        <input
          id={fieldId}
          className={`min-h-11 rounded-[10px] border bg-transparent px-3 text-sm ${error ? 'border-danger' : 'border-control'}`}
          type="text"
          maxLength={50}
          value={value}
          disabled={submitting}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoFocus
          onChange={(event) => onChange(event.target.value)}
        />
        {error ? <p id={`${fieldId}-error`} role="alert" className="text-sm text-danger">{error}</p> : null}
        {!error && hint ? <p id={`${fieldId}-hint`} className="text-[13px] text-muted">{hint}</p> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <SaveButton type="submit" saving={submitting}>{submitLabel}</SaveButton>
        <button className={outlineButton} type="button" disabled={submitting} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

export { CategoryHeader, CategoryNameForm, UncategorizedHeader, categoryError, MAX_CATEGORIES };
