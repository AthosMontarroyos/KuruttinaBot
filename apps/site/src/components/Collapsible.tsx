import type { ReactNode } from 'react';
import { ChevronDownIcon } from './icons';

type CollapsibleToggleProps = {
  open: boolean;
  /** `id` do conteúdo que abre e fecha (`aria-controls`). */
  contentId: string;
  onToggle: () => void;
  /** Nome da seção (pasta, categoria, família). */
  name: ReactNode;
  /** Resumo curto ao lado do nome, como "3 grupos" ou "2 modelos". */
  detail?: ReactNode;
  /** Ícone opcional entre a seta e o nome (a pasta, nos modelos). */
  icon?: ReactNode;
  /** Algo a mais no fim do botão, como as amostras de cor quando a seção está fechada. */
  children?: ReactNode;
  className?: string;
};

/**
 * Cabeçalho que abre e fecha uma seção de uma lista: seta à esquerda (para baixo aberta, para o lado fechada), nome e
 * resumo. Fica dentro do título da seção (`<h3>`), e o estado vem de `useCollapsedSet`.
 */
function CollapsibleToggle({ open, contentId, onToggle, name, detail, icon, children, className = 'min-h-11' }: CollapsibleToggleProps) {
  return (
    <button className={`group flex min-w-0 items-center gap-2 text-left ${className}`} type="button" aria-expanded={open} aria-controls={contentId} onClick={onToggle}>
      <ChevronDownIcon className={`size-5 shrink-0 transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
      {icon}
      <span className="truncate group-hover:underline group-hover:underline-offset-4">{name}</span>
      {detail === undefined ? null : <span className="shrink-0 text-sm font-normal text-muted">{detail}</span>}
      {children}
    </button>
  );
}

/** Link "Expandir todas" / "Recolher todas" do topo de uma lista que recolhe. */
function ToggleAllButton({ allCollapsed, onToggle }: { allCollapsed: boolean; onToggle: () => void }) {
  return (
    <button className="min-h-11 px-0.5 text-[15px] font-semibold text-muted hover:text-text" type="button" onClick={onToggle}>
      {allCollapsed ? 'Expandir todas' : 'Recolher todas'}
    </button>
  );
}

export { CollapsibleToggle, ToggleAllButton };
