'use client';

import { CollapsibleToggle } from '../../../../components/Collapsible';
import { ChevronDownIcon, ChevronUpIcon } from '../../../../components/icons';
import { errorText } from '../../../../lib/error-messages';
import { dangerIconButton, TrashIcon } from '../../ui';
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
        <CollapsibleToggle name={name} detail={groupCount(count)} open={open} contentId={contentId} onToggle={onToggleOpen} />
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
      <CollapsibleToggle name="Sem categoria" detail={groupCount(count)} open={open} contentId={contentId} onToggle={onToggleOpen} />
    </h3>
  );
}

export { CategoryHeader, UncategorizedHeader, categoryError, MAX_CATEGORIES };
