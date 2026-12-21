'use client';

import { useCallback, useEffect, useState } from 'react';
import { MAX_TICKET_TYPES } from '@kuruttina/message-templates/ticket-config';
import { ConfirmDialog } from '../../../../components/ConfirmDialog';
import { Modal } from '../../../../components/Modal';
import { listCategories, listChannels, listRoles } from '../../../../lib/guild-api';
import { useFreshRoles } from '../../../../lib/fresh-roles';
import { errorText } from '../../../../lib/error-messages';
import { card, dangerIconButton, Message, outlineButton, primaryButton, StatusSkeleton, TrashIcon } from '../../ui';
import { deleteTicketType, listTicketTypes, type TicketErrorCode, type TicketTypeRecord } from './tickets-api';
import { TypeForm } from './type-form';

type Names = { categories: Map<string, string>; channels: Map<string, string>; roles: Map<string, string> };

type TypesState = { status: 'loading' } | { status: 'ready'; types: TicketTypeRecord[] } | { status: 'failed'; error: TicketErrorCode };

const emptyNames: Names = { categories: new Map(), channels: new Map(), roles: new Map() };

/** Lê os nomes de categorias, canais e cargos para a lista mostrar nomes em vez de IDs. Falha aqui não derruba a lista. */
async function loadNames(guildId: string): Promise<Names> {
  const [categories, channels, roles] = await Promise.all([listCategories(guildId), listChannels(guildId), listRoles(guildId)]);
  return {
    categories: new Map(categories.ok ? categories.items.map((item) => [item.id, item.name]) : []),
    channels: new Map(channels.ok ? channels.items.map((item) => [item.id, item.name]) : []),
    roles: new Map(roles.ok ? roles.items.map((item) => [item.id, item.name]) : []),
  };
}

/** Linha de destino de um tipo: "Canal novo: categoria X" ou "Tópico privado: #canal". */
function destinationLine(type: TicketTypeRecord, names: Names): string {
  if (type.mode === 'channel') return `Canal novo: categoria ${names.categories.get(type.parentId) ?? '(não existe mais)'} · nome`;
  return `Tópico privado: #${names.channels.get(type.parentId) ?? '(não existe mais)'} · nome`;
}

function StatusPill({ enabled }: { enabled: boolean }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${enabled ? 'border-control text-text' : 'border-border text-muted'}`}>
      {enabled ? 'Ativo' : 'Inativo'}
    </span>
  );
}

type EditTarget = { type: TicketTypeRecord | null; key: number };

/**
 * Aba Tipos: a lista dos tipos do servidor (até 25), a criação e a edição pelo formulário, e o apagar com confirmação.
 * Um tipo que um Component ainda usa não é apagado: a tela lista os Components que o usam.
 */
function TypesTab({ guildId }: { guildId: string }) {
  const [state, setState] = useState<TypesState>({ status: 'loading' });
  const [names, setNames] = useState<Names>(emptyNames);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TicketTypeRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [inUse, setInUse] = useState<{ name: string; components: string[] } | null>(null);

  const fetchTypes = useCallback(async (): Promise<TicketTypeRecord[] | null> => {
    const result = await listTicketTypes(guildId);
    if (!result.ok) {
      setState({ status: 'failed', error: result.error });
      return null;
    }
    setState({ status: 'ready', types: result.data.items });
    return result.data.items;
  }, [guildId]);

  const reload = useCallback(async () => {
    setState({ status: 'loading' });
    await fetchTypes();
    setNames(await loadNames(guildId));
  }, [fetchTypes, guildId]);

  useEffect(() => { void reload(); }, [reload]);

  const shownRoleIds = state.status === 'ready' ? state.types.flatMap((type) => type.staffRoleIds) : [];
  // Mapa de nomes vazio é lista ainda não lida (ou que falhou): nesse caso não há o que repetir.
  useFreshRoles(guildId, shownRoleIds, names.roles.size === 0 ? null : names.roles, (roles) => setNames((current) => ({ ...current, roles: new Map(roles.map((role) => [role.id, role.name])) })));

  /** Depois de um conflito: busca o tipo de novo e abre o formulário com a versão atual. */
  async function reopenLatest(id: number) {
    const types = await fetchTypes();
    const fresh = types?.find((type) => type.id === id) ?? null;
    setEditing(fresh ? { type: fresh, key: Date.now() } : null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteTicketType(guildId, deleteTarget.id);
    setDeleting(false);
    if (result.ok) {
      setDeleteTarget(null);
      await fetchTypes();
      return;
    }
    if (result.error === 'in_use') {
      setInUse({ name: deleteTarget.name, components: result.components ?? [] });
      setDeleteTarget(null);
      return;
    }
    setDeleteError(errorText(result.error));
  }

  if (editing) {
    return (
      <TypeForm
        key={editing.key}
        guildId={guildId}
        type={editing.type}
        onSaved={() => { setEditing(null); void reload(); }}
        onCancel={() => setEditing(null)}
        onReload={() => { if (editing.type) void reopenLatest(editing.type.id); }}
      />
    );
  }

  if (state.status === 'loading') {
    return <StatusSkeleton label="Carregando tipos de ticket" rows={['h-11 w-48', 'h-20', 'h-20']} />;
  }

  if (state.status === 'failed') {
    return (
      <Message title="Não foi possível carregar os tipos" action={<button className={primaryButton} type="button" onClick={() => void reload()}>Tentar de novo</button>}>
        {errorText(state.error)}
      </Message>
    );
  }

  const types = state.types;
  const limitReached = types.length >= MAX_TICKET_TYPES;

  if (types.length === 0) {
    return (
      <div className={`${card} flex flex-col gap-5 px-6 py-10`}>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Nenhum tipo de ticket ainda</h2>
          <p className="text-sm text-muted">Em dois passos, seu servidor já abre tickets.</p>
        </div>
        <ol className="flex list-none flex-col gap-3 p-0">
          <li className="flex items-start gap-3 text-sm"><span className="font-semibold">1</span><span>Crie um tipo de ticket, com nome, staff e onde ele abre.</span></li>
          <li className="flex items-start gap-3 text-sm"><span className="font-semibold">2</span><span>Na aba Painel, monte a mensagem que seus membros usam para abrir tickets, com o Component “Abrir ticket”.</span></li>
        </ol>
        <div>
          <button className={primaryButton} type="button" onClick={() => setEditing({ type: null, key: Date.now() })}>Criar o primeiro tipo</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-semibold">Tipos de ticket</h2>
          <span className="text-sm text-muted">{`${types.length}/${MAX_TICKET_TYPES}`}</span>
        </div>
        <button className={primaryButton} type="button" disabled={limitReached} onClick={() => setEditing({ type: null, key: Date.now() })}>Novo tipo</button>
      </div>

      {limitReached ? (
        <p className="text-sm text-muted">{`Você chegou ao limite de ${MAX_TICKET_TYPES} tipos de ticket. Apague um tipo para criar outro.`}</p>
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          titleId="delete-ticket-type-title"
          title={`Apagar o tipo “${deleteTarget.name}”?`}
          description="Os tickets já abertos continuam no monitoramento. Essa ação não pode ser desfeita."
          error={deleteError}
          busy={deleting}
          confirmLabel="Apagar"
          onConfirm={() => void confirmDelete()}
          onCancel={() => { setDeleteTarget(null); setDeleteError(null); }}
        />
      ) : null}

      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {types.map((type) => (
          <li key={type.id} className={`${card} flex flex-wrap items-center justify-between gap-4 px-5 py-4`}>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-base font-semibold">{type.name}</span>
                <StatusPill enabled={type.enabled} />
              </div>
              <span className="text-[13px] text-muted">{destinationLine(type, names)}</span>
              <span className="font-mono text-[13px] text-text">{type.namePattern}</span>
              <ul className="flex list-none flex-wrap gap-1.5 p-0 text-[13px] text-muted">
                {type.staffRoleIds.map((roleId) => (
                  <li key={roleId} className="rounded-full border border-border px-2.5 py-0.5">{`@ ${names.roles.get(roleId) ?? 'Cargo removido'}`}</li>
                ))}
              </ul>
            </div>
            <div className="flex items-center gap-2">
              <button className={outlineButton} type="button" onClick={() => setEditing({ type, key: Date.now() })}>
                Editar
              </button>
              <button className={dangerIconButton} type="button" aria-label={`Apagar tipo ${type.name}`} title="Apagar" onClick={() => { setDeleteError(null); setDeleteTarget(type); }}>
                <TrashIcon />
              </button>
            </div>
          </li>
        ))}
      </ul>

      {inUse ? (
        <Modal
          labelledBy="ticket-type-in-use-title"
          panelClassName={`${card} flex w-full max-w-[480px] flex-col gap-4 p-5`}
          onEscape={() => setInUse(null)}
          onBackdropClick={() => setInUse(null)}
        >
          <h2 id="ticket-type-in-use-title" className="text-lg font-semibold">{`Não dá para apagar o tipo “${inUse.name}”`}</h2>
          <p className="text-sm text-muted">Estes Components “Abrir ticket” usam esse tipo:</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {inUse.components.map((component) => <li key={component} className="font-mono">{component}</li>)}
          </ul>
          <p className="text-sm text-muted">Troque o tipo deles ou apague esses Components e tente de novo.</p>
          <div className="flex justify-end">
            <button className={outlineButton} type="button" onClick={() => setInUse(null)}>Fechar</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export { TypesTab };
