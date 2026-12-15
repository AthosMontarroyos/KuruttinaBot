'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CloseIcon, SearchIcon } from '../../../../components/icons';
import { ErrorMessage } from '../../../../components/ErrorMessage';
import { errorText } from '../../../../lib/error-messages';
import { FOCUSABLE_SELECTOR, wrapFocus } from '../../../../lib/focus-trap';
import { card, outlineButton, SaveButton } from '../../ui';
import { getTemplate, listTemplates, type TemplateErrorCode, type TemplateSummary } from '../embeds/templates/templates-api';
import { cloneTemplateContent } from './clone-template';

const MAX_TEMPLATE_PAGES = 20;

type TemplateList = { status: 'loading' } | { status: 'ready'; items: TemplateSummary[] } | { status: 'failed'; error: TemplateErrorCode };

/** Lê todas as páginas de templates (25 por página) até o cursor acabar. */
async function loadAllTemplates(guildId: string): Promise<TemplateList> {
  const items: TemplateSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_TEMPLATE_PAGES; page += 1) {
    const result = await listTemplates(guildId, cursor);
    if (!result.ok) return { status: 'failed', error: result.error };
    items.push(...result.data.items);
    const next = result.data.nextCursor;
    if (next === null || next === cursor) break;
    cursor = next;
  }
  return { status: 'ready', items };
}

function componentsNote(template: TemplateSummary): string | null {
  const parts: string[] = [];
  if (template.buttonCount > 0) parts.push(template.buttonCount === 1 ? '1 botão' : `${template.buttonCount} botões`);
  if (template.menuCount > 0) parts.push(template.menuCount === 1 ? '1 menu' : `${template.menuCount} menus`);
  if (parts.length === 0) return null;
  return `${parts.join(' e ')} ${template.buttonCount + template.menuCount > 1 ? 'não serão copiados' : 'não será copiado'}`;
}

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' });

/**
 * Diálogo de Entrada e saída para clonar um template de Mensagens: a cópia só preenche o editor,
 * nada é gravado até o administrador salvar.
 */
function CloneTemplateDialog({ guildId, onClone, onClose }: { guildId: string; onClone: (contentJson: string) => void; onClose: () => void }) {
  const titleId = useId();
  const searchId = useId();
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<TemplateList>({ status: 'loading' });
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Devolve o foco a quem abriu o diálogo quando ele fecha.
  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setList({ status: 'loading' });
    void loadAllTemplates(guildId).then((result) => {
      if (active) setList(result);
    });
    return () => {
      active = false;
    };
  }, [guildId, attempt]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !cloning) onClose();
      // Tab circula dentro do diálogo, sem ir para a página atrás dele.
      if (event.key !== 'Tab' || dialogRef.current === null) return;
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = wrapFocus(items, active, event.shiftKey);
      if (target === null) return;
      event.preventDefault();
      target.focus();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [cloning, onClose]);

  const visible = useMemo(() => {
    if (list.status !== 'ready') return [];
    const needle = query.trim().toLowerCase();
    return needle === '' ? list.items : list.items.filter((item) => item.name.toLowerCase().includes(needle));
  }, [list, query]);

  async function clone() {
    if (selected === null) return;
    setCloning(true);
    setError(null);
    const result = await getTemplate(guildId, selected);
    if (!result.ok) {
      setCloning(false);
      setError(errorText(result.error, { not_found: 'Esse template não existe mais. Escolha outro.' }));
      return;
    }
    onClone(cloneTemplateContent(result.data.content).contentJson);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !cloning) onClose();
      }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`${card} flex max-h-[85vh] w-full max-w-[560px] flex-col gap-4 overflow-y-auto p-7`}>
        <header className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <h2 id={titleId} className="text-[22px] font-semibold">Clonar de um template</h2>
            <p className="text-sm leading-6 text-muted">Escolha um template de Mensagens. A cópia vira a mensagem e você pode editá-la sem alterar o original.</p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            title="Fechar"
            disabled={cloning}
            onClick={onClose}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] border border-border bg-transparent text-muted hover:border-text hover:text-text disabled:opacity-50"
          >
            <CloseIcon className="size-5" />
          </button>
        </header>

        <div className="flex flex-col gap-2">
          <label htmlFor={searchId} className="text-sm font-semibold">Buscar template</label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
            <input
              id={searchId}
              type="search"
              autoFocus
              placeholder="Nome do template"
              className="min-h-12 w-full rounded-[10px] border border-control bg-transparent pl-10 pr-3.5 text-base"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        {list.status === 'loading' ? (
          <div role="status" aria-label="Carregando templates" className="h-40 animate-pulse rounded-[10px] bg-border motion-reduce:animate-none" />
        ) : null}
        {list.status === 'failed' ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm text-danger">{errorText(list.error)}</p>
            <button type="button" className={outlineButton} onClick={() => setAttempt((value) => value + 1)}>Tentar de novo</button>
          </div>
        ) : null}
        {list.status === 'ready' && list.items.length === 0 ? (
          <p className="text-sm text-muted">Nenhum template criado ainda. Crie um em Mensagens.</p>
        ) : null}
        {list.status === 'ready' && list.items.length > 0 && visible.length === 0 ? (
          <p className="text-sm text-muted">Nenhum template com esse nome.</p>
        ) : null}
        {visible.length > 0 ? (
          <div role="radiogroup" aria-label="Templates" className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {visible.map((template) => {
              const checked = selected === template.name;
              const note = componentsNote(template);
              return (
                <button
                  key={template.name}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={cloning}
                  onClick={() => setSelected(template.name)}
                  className={`flex min-h-16 items-center gap-3.5 rounded-[10px] px-3 text-left ${checked ? 'bg-border' : 'hover:bg-border/60'}`}
                >
                  <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${checked ? 'border-text' : 'border-control'}`}>
                    {checked ? <span className="size-2.5 rounded-full bg-text" /> : null}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-base font-semibold">{template.name}</span>
                    <span className="text-[13px] text-muted">Atualizado em {dateFormat.format(new Date(template.updatedAt))}</span>
                    {note ? <span className="text-[13px] text-muted">{note}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <p className="text-sm leading-6 text-muted">A mensagem atual será substituída. Botões e menus não são copiados.</p>
        {error ? <ErrorMessage message={error} /> : null}

        <footer className="flex flex-wrap justify-end gap-3">
          <button className={outlineButton} type="button" disabled={cloning} onClick={onClose}>Cancelar</button>
          <SaveButton saving={cloning} savingLabel="Clonando…" disabled={selected === null} onClick={() => void clone()}>Clonar</SaveButton>
        </footer>
      </div>
    </div>
  );
}

export { CloneTemplateDialog };
