'use client';

import { useCallback, useEffect, useState } from 'react';
import { ErrorMessage } from '../../../../components/ErrorMessage';
import { Modal } from '../../../../components/Modal';
import { SegmentedControl } from '../../../../components/SegmentedControl';
import { TemplateSelect } from '../../../../components/selectors/TemplateSelect';
import { errorText } from '../../../../lib/error-messages';
import { card, field, Message, outlineButton, primaryButton, SaveButton, StatusSkeleton } from '../../ui';
import { TemplatesView } from '../embeds/templates/view';
import { createTicketPanel, listTicketPanels, type TicketErrorCode, type TicketPanelRecord } from './tickets-api';

type Start = 'default' | 'copy';

const START_OPTIONS: { value: Start; label: string }[] = [
  { value: 'default', label: 'Começar do modelo pronto' },
  { value: 'copy', label: 'Copiar de uma mensagem existente' },
];

const panelErrors: Partial<Record<TicketErrorCode, string>> = {
  invalid_name: 'Esse nome não é válido. Use letras minúsculas, números, _ e -, até 32 caracteres.',
  duplicate: 'Já existe um modelo de mensagem com esse nome.',
  quota: 'Este servidor atingiu o limite de modelos de mensagem.',
  not_found: 'Essa mensagem não existe mais. Escolha outra.',
};

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });

type NewPanelForm = { name: string; start: Start; source: string; error: string | null; submitting: boolean };

const emptyForm: NewPanelForm = { name: '', start: 'default', source: '', error: null, submitting: false };

/**
 * Aba Painel: as mensagens que os membros usam para abrir tickets. Cada painel é um modelo de Mensagens marcado aqui,
 * então abre no mesmo editor de Mensagens (Visual, JSON, Variáveis e Enviar) e também aparece lá.
 */
function PanelTab({ guildId }: { guildId: string }) {
  const [panels, setPanels] = useState<TicketPanelRecord[] | null>(null);
  const [loadError, setLoadError] = useState<TicketErrorCode | null>(null);
  const [editing, setEditing] = useState<{ name: string; key: number } | null>(null);
  const [creating, setCreating] = useState<NewPanelForm | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const result = await listTicketPanels(guildId);
    if (result.ok) setPanels(result.data.items);
    else setLoadError(result.error);
  }, [guildId]);

  useEffect(() => { void load(); }, [load]);

  function openCreate(start: Start) {
    setCreating({ ...emptyForm, start });
  }

  async function submitCreate() {
    if (!creating) return;
    if (creating.name.trim() === '') {
      setCreating({ ...creating, error: 'Dê um nome ao painel.' });
      return;
    }
    if (creating.start === 'copy' && creating.source === '') {
      setCreating({ ...creating, error: 'Escolha a mensagem que será copiada.' });
      return;
    }
    setCreating({ ...creating, submitting: true, error: null });
    const body = creating.start === 'copy'
      ? { name: creating.name, from: 'copy' as const, source: creating.source }
      : { name: creating.name, from: 'default' as const };
    const result = await createTicketPanel(guildId, body);
    if (result.ok) {
      setCreating(null);
      setEditing({ name: result.data.name, key: Date.now() });
      return;
    }
    setCreating((current) => (current ? { ...current, submitting: false, error: panelErrors[result.error] ?? errorText(result.error) } : current));
  }

  if (editing) {
    return (
      <TemplatesView
        key={editing.key}
        guildId={guildId}
        editName={editing.name}
        onClose={() => { setEditing(null); void load(); }}
      />
    );
  }

  if (loadError) {
    return (
      <Message title="Não foi possível carregar os painéis" action={<button className={primaryButton} type="button" onClick={() => void load()}>Tentar de novo</button>}>
        {errorText(loadError)}
      </Message>
    );
  }

  if (panels === null) {
    return <StatusSkeleton label="Carregando painéis" rows={['h-11 w-48', 'h-16', 'h-16']} />;
  }

  const newPanelDialog = creating ? (
    <Modal
      labelledBy="new-ticket-panel-title"
      panelClassName={`${card} flex w-full max-w-[480px] flex-col gap-4 p-5`}
      onEscape={() => setCreating(null)}
      onBackdropClick={() => setCreating(null)}
    >
      <h2 id="new-ticket-panel-title" className="text-lg font-semibold">Novo painel</h2>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor="ticket-panel-name">Nome</label>
        <input
          id="ticket-panel-name"
          className={field}
          type="text"
          autoFocus
          maxLength={32}
          aria-describedby="ticket-panel-name-hint"
          value={creating.name}
          onChange={(event) => setCreating({ ...creating, name: event.target.value.toLowerCase().replace(/\s+/gu, '-').replace(/[^a-z0-9_-]/gu, ''), error: null })}
        />
        <p id="ticket-panel-name-hint" className="text-[13px] text-muted">Use letras minúsculas, números, _ e -, até 32 caracteres.</p>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Como começar</span>
        <SegmentedControl label="Como começar" size="sm" options={START_OPTIONS} value={creating.start} onChange={(start) => setCreating({ ...creating, start, error: null })} />
        {creating.start === 'default' ? (
          <p className="text-[13px] text-muted">O painel abre com a Central de atendimento pronta, para você ajustar.</p>
        ) : (
          <>
            <TemplateSelect guildId={guildId} label="Mensagem de Mensagens" value={creating.source} onChange={(source) => setCreating({ ...creating, source, error: null })} />
            <p className="text-[13px] text-muted">O painel começa como cópia dessa mensagem e depois é independente dela.</p>
          </>
        )}
      </div>
      {creating.error ? <ErrorMessage message={creating.error} /> : null}
      <div className="flex flex-wrap gap-3">
        <SaveButton saving={creating.submitting} savingLabel="Criando…" onClick={() => void submitCreate()}>Criar painel</SaveButton>
        <button className={outlineButton} type="button" onClick={() => setCreating(null)}>Cancelar</button>
      </div>
    </Modal>
  ) : null;

  if (panels.length === 0) {
    return (
      <>
        <div className={`${card} flex flex-col items-center gap-4 px-6 py-12 text-center`}>
          <h2 className="text-lg font-semibold">Nenhum painel ainda</h2>
          <p className="max-w-[420px] text-sm leading-6 text-muted">O painel é a mensagem que seus membros usam para abrir tickets. Comece pelo modelo pronto ou copie uma mensagem que você já tem.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <button className={primaryButton} type="button" onClick={() => openCreate('default')}>Começar do modelo pronto</button>
            <button className={outlineButton} type="button" onClick={() => openCreate('copy')}>Copiar de uma mensagem existente</button>
          </div>
        </div>
        {newPanelDialog}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-semibold">Painéis</h2>
          <span className="text-sm text-muted">{panels.length}</span>
        </div>
        <button className={primaryButton} type="button" onClick={() => openCreate('default')}>Novo painel</button>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {panels.map((panel) => (
          <li key={panel.name} className={`${card} flex flex-wrap items-center justify-between gap-3 px-5 py-3`}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-mono text-sm font-medium">{panel.name}</span>
              <span className="text-[13px] text-muted">{`Criado em ${dateFormat.format(new Date(panel.createdAt))}`}</span>
            </div>
            <button className={outlineButton} type="button" onClick={() => setEditing({ name: panel.name, key: Date.now() })}>Editar</button>
          </li>
        ))}
      </ul>
      {newPanelDialog}
    </div>
  );
}

export { PanelTab };
