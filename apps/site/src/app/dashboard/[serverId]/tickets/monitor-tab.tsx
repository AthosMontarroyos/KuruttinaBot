'use client';

import { useCallback, useEffect, useState } from 'react';
import { SegmentedControl } from '../../../../components/SegmentedControl';
import { errorText } from '../../../../lib/error-messages';
import { card, field, outlineButton, primaryButton, StatusSkeleton } from '../../ui';
import { listTickets, listTicketTypes, type TicketCounts, type TicketErrorCode, type TicketRecord, type TicketStatus, type TicketTypeRecord } from './tickets-api';

type StatusFilter = 'all' | TicketStatus;

const PAGE_SIZE = 50;

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'open', label: 'Abertos' },
  { value: 'closed', label: 'Fechados' },
];

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const formatDate = (value: string | null) => (value === null ? '—' : dateTime.format(new Date(value)));

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; items: TicketRecord[]; next: string | null; counts: TicketCounts }
  | { status: 'failed'; error: TicketErrorCode };

/** Membro em fonte monoespaçada; um toque copia para a área de transferência (o painel não guarda nomes de membros). */
function MemberId({ id, label }: { id: string | null; label: string }) {
  if (id === null) return <span className="text-muted">Ninguém</span>;
  return (
    <button
      type="button"
      className="font-mono text-[13px] text-text hover:underline"
      title="Copiar"
      aria-label={`Copiar ${label}: ${id}`}
      onClick={() => { void navigator.clipboard?.writeText(id).catch(() => undefined); }}
    >
      {id}
    </button>
  );
}

function StatusBadge({ status }: { status: TicketRecord['status'] }) {
  return (
    <span className="inline-flex items-center rounded-full border border-control px-2.5 py-0.5 text-xs font-semibold text-text">
      {status === 'open' ? 'Aberto' : status === 'closed' ? 'Fechado' : 'Abrindo'}
    </span>
  );
}

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className={`${card} flex min-w-[140px] flex-1 flex-col gap-1 px-5 py-4`}>
      <span className="text-[13px] text-muted">{label}</span>
      <span className="text-[26px] font-semibold tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Aba Monitoramento: só leitura. Lista os tickets do servidor (canal, tipo, status, quem abriu, quem assumiu e datas),
 * sem conteúdo de mensagens nem motivo de fechamento. Paginação por "Carregar mais" (cursor do servidor).
 */
function MonitorTab({ guildId }: { guildId: string }) {
  const [status, setStatus] = useState<StatusFilter>('all');
  const [typeId, setTypeId] = useState<number | null>(null);
  const [types, setTypes] = useState<TicketTypeRecord[]>([]);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<TicketErrorCode | null>(null);

  const query = useCallback(
    (before?: string) => listTickets(guildId, {
      ...(status === 'all' ? {} : { status }),
      ...(typeId === null ? {} : { type: typeId }),
      limit: PAGE_SIZE,
      ...(before === undefined ? {} : { before }),
    }),
    [guildId, status, typeId],
  );

  useEffect(() => {
    void listTicketTypes(guildId).then((result) => { if (result.ok) setTypes(result.data.items); });
  }, [guildId]);

  useEffect(() => {
    let current = true;
    setList({ status: 'loading' });
    void query().then((result) => {
      if (!current) return;
      setList(result.ok ? { status: 'ready', items: result.data.items, next: result.data.next, counts: result.data.counts } : { status: 'failed', error: result.error });
    });
    return () => { current = false; };
  }, [query]);

  function reload() {
    setList({ status: 'loading' });
    void query().then((result) => {
      setList(result.ok ? { status: 'ready', items: result.data.items, next: result.data.next, counts: result.data.counts } : { status: 'failed', error: result.error });
    });
  }

  async function loadMore() {
    if (list.status !== 'ready' || list.next === null) return;
    setLoadingMore(true);
    setMoreError(null);
    const result = await query(list.next);
    setLoadingMore(false);
    if (!result.ok) {
      setMoreError(result.error);
      return;
    }
    setList((current) => (current.status === 'ready'
      ? { ...current, items: [...current.items, ...result.data.items], next: result.data.next, counts: result.data.counts }
      : current));
  }

  const filtered = status !== 'all' || typeId !== null;
  function clearFilters() {
    setStatus('all');
    setTypeId(null);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">Esta aba é só para acompanhar. As conversas e os motivos de fechamento ficam no Discord, dentro de cada ticket.</p>

      {list.status === 'ready' ? (
        <div className="flex flex-wrap gap-3">
          <Counter label="Abertos" value={list.counts.open} />
          <Counter label="Fechados" value={list.counts.closed} />
          <Counter label="Sem responsável" value={list.counts.unclaimed} />
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Status</span>
          <SegmentedControl label="Status dos tickets" size="sm" options={STATUS_OPTIONS} value={status} onChange={setStatus} />
        </div>
        <div className="flex min-w-[200px] flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor="ticket-monitor-type">Tipo</label>
          <select id="ticket-monitor-type" className={field} value={typeId === null ? '' : String(typeId)} onChange={(event) => setTypeId(event.target.value === '' ? null : Number(event.target.value))}>
            <option className="bg-surface text-text" value="">Todos os tipos</option>
            {types.map((type) => (
              <option key={type.id} className="bg-surface text-text" value={String(type.id)}>{type.enabled ? type.name : `${type.name} (inativo)`}</option>
            ))}
          </select>
        </div>
      </div>

      {list.status === 'loading' ? <StatusSkeleton label="Carregando tickets" rows={['h-10', 'h-12', 'h-12', 'h-12']} /> : null}

      {list.status === 'failed' ? (
        <div className={`${card} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
          <h2 className="text-lg font-semibold">Monitoramento indisponível</h2>
          <p className="max-w-[420px] text-sm leading-6 text-muted">{errorText(list.error, { unauthenticated: 'Sua sessão expirou. Entre de novo para continuar.' })}</p>
          <button className={primaryButton} type="button" onClick={reload}>Tentar de novo</button>
        </div>
      ) : null}

      {list.status === 'ready' && list.items.length === 0 ? (
        <div className={`${card} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
          {filtered ? (
            <>
              <h2 className="text-lg font-semibold">Nenhum ticket com esses filtros</h2>
              <p className="max-w-[420px] text-sm leading-6 text-muted">Mude o status ou o tipo para ver outros tickets.</p>
              <button className={outlineButton} type="button" onClick={clearFilters}>Limpar filtros</button>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold">Nenhum ticket ainda</h2>
              <p className="max-w-[420px] text-sm leading-6 text-muted">Quando alguém abrir um ticket, ele aparece aqui.</p>
            </>
          )}
        </div>
      ) : null}

      {list.status === 'ready' && list.items.length > 0 ? (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[860px] border-collapse text-left text-sm">
            <caption className="sr-only">Tickets do servidor</caption>
            <thead>
              <tr className="border-b border-border text-[13px] text-muted">
                <th scope="col" className="px-4 py-3 font-medium">Ticket</th>
                <th scope="col" className="px-4 py-3 font-medium">Tipo</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3 font-medium">Aberto por</th>
                <th scope="col" className="px-4 py-3 font-medium">Assumido por</th>
                <th scope="col" className="px-4 py-3 font-medium">Aberto em</th>
                <th scope="col" className="px-4 py-3 font-medium">Fechado em</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((ticket) => (
                <tr key={ticket.id} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-3 font-mono text-[13px]">{ticket.channelName ? `#${ticket.channelName}` : '—'}</td>
                  <td className="px-4 py-3">{ticket.typeName}</td>
                  <td className="px-4 py-3"><StatusBadge status={ticket.status} /></td>
                  <td className="px-4 py-3"><MemberId id={ticket.openerId} label="quem abriu" /></td>
                  <td className="px-4 py-3"><MemberId id={ticket.claimedBy} label="quem assumiu" /></td>
                  <td className="px-4 py-3 text-muted">{formatDate(ticket.createdAt)}</td>
                  <td className="px-4 py-3 text-muted">{formatDate(ticket.closedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {list.status === 'ready' && list.items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] text-muted">{`Mostrando ${list.items.length} tickets`}</span>
          {list.next ? (
            <button className={outlineButton} type="button" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? 'Carregando…' : 'Carregar mais'}
            </button>
          ) : null}
          {moreError ? <span role="alert" className="text-sm text-danger">{errorText(moreError)}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export { MonitorTab };
