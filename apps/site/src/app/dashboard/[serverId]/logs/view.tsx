'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDownIcon } from '../../../../components/icons';
import { FloatingNotice } from '../../../../components/FloatingNotice';
import { Switch } from '../../../../components/Switch';
import { renderChannels } from '../../../../components/selectors/ChannelSelect';
import { errorText, serverUnavailable, sessionExpired } from '../../../../lib/error-messages';
import { listChannels, type Channel } from '../../../../lib/guild-api';
import { card, Message, outlineButton, primaryButton, SaveButton, StatusSkeleton } from '../../ui';
import { fillSample, LOG_CATEGORIES, LOG_EVENTS, type LogCategory, type LogEvent, type LogLevel } from './log-catalog';
import { listLogs, saveLogs, type LogsErrorCode } from './logs-api';
import { draftFromSaved, eventsMissingChannel, pendingChanges, savedFromConfigs, type LogsDraft, type SavedState } from './logs-state';

type Loaded = { saved: SavedState; draft: LogsDraft; channels: Channel[] };
type LoadError = 'unauthenticated' | 'unavailable';
type Notice = { id: number; leaving: boolean; text: string };

const SAVE_ERRORS: Partial<Record<LogsErrorCode, string>> = {
  channel_required: 'Escolha um canal para cada evento ligado.',
  invalid_channel: 'Um dos canais escolhidos não existe mais. Escolha outro e salve de novo.',
  bot_not_in_guild: 'O bot não está neste servidor.',
  too_large: 'Há alterações demais de uma vez. Salve em partes.',
  unknown: 'Não foi possível salvar agora. Tente de novo.',
};

/** Cor da barra do embed de exemplo, a mesma do embed real: preto, amarelo escuro ou vinho. */
const LEVEL_BAR: Record<LogLevel, string> = { default: 'bg-text', warning: 'bg-warning', danger: 'bg-danger' };

function ChannelField({ label, value, channels, followLabel, onChange, removed }: { label: string; value: string; channels: Channel[]; followLabel?: string; onChange: (id: string) => void; removed: boolean }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="sr-only">{label}</label>
      <select id={id} className={`min-h-10 w-full rounded-[10px] border bg-transparent px-3 text-sm text-text ${removed ? 'border-danger' : 'border-control'}`} value={value} onChange={(event) => onChange(event.target.value)}>
        <option className="bg-surface text-text" value="">{followLabel ?? 'Escolha um canal'}</option>
        {removed ? <option className="bg-surface text-text" value={value}>Canal removido</option> : null}
        {renderChannels(channels)}
      </select>
      {removed ? <p className="text-[13px] text-danger">Este canal foi removido. Escolha outro.</p> : null}
    </div>
  );
}

function Preview({ event }: { event: LogEvent }) {
  const fields = event.fields.map((field) => ({ ...field, text: fillSample(field.value) })).filter((field) => field.text !== '');
  return (
    <div className="flex overflow-hidden rounded-[10px] border border-border bg-background">
      <span aria-hidden="true" className={`w-1 shrink-0 ${LEVEL_BAR[event.level]}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 py-3 text-sm">
        <p className="font-semibold">{event.title}</p>
        <p className="text-muted">{fillSample(event.phrase)}</p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2">
          {fields.map((field) => (
            <div key={field.name} className={`min-w-0 ${field.inline ? '' : 'basis-full'}`}>
              <dt className="text-[13px] font-semibold">{field.name}</dt>
              <dd className="break-words text-muted">{field.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function EventRow({ event, draft, channels, categoryChannel, onChange }: {
  event: LogEvent;
  draft: { enabled: boolean; channelId: string };
  channels: Channel[];
  categoryChannel: string;
  onChange: (patch: Partial<{ enabled: boolean; channelId: string }>) => void;
}) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const exampleId = useId();
  const known = (id: string) => channels.some((channel) => channel.id === id);
  const effective = draft.channelId || categoryChannel;
  const removed = effective !== '' && !known(effective);
  const missing = draft.enabled && effective === '';
  const categoryName = categoryChannel === '' ? 'Seguir a categoria' : `Seguir a categoria (# ${channels.find((channel) => channel.id === categoryChannel)?.name ?? 'canal removido'})`;
  return (
    <li className="flex flex-col gap-3 border-t border-border px-4 py-4 first:border-t-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span id={labelId} className="text-sm font-medium">{event.title}</span>
          <span className="text-[13px] leading-5 text-muted">{event.description}</span>
          <button type="button" className="mt-1 w-fit text-[13px] font-medium text-accent-fg underline-offset-2 hover:underline" aria-expanded={open} aria-controls={exampleId} onClick={() => setOpen((current) => !current)}>
            {open ? 'Ocultar exemplo' : 'Ver exemplo'}
          </button>
        </div>
        <Switch checked={draft.enabled} onChange={(enabled) => onChange({ enabled })} labelledBy={labelId} />
      </div>
      <ChannelField label={`Canal de ${event.title}`} value={draft.channelId} channels={channels} followLabel={categoryName} removed={removed && draft.channelId !== ''} onChange={(channelId) => onChange({ channelId })} />
      {removed && draft.channelId === '' ? <p className="text-[13px] text-danger">O canal da categoria foi removido. Escolha outro.</p> : null}
      {missing && !removed ? <p role="alert" className="text-[13px] text-danger">Escolha um canal para este evento.</p> : null}
      {open ? <div id={exampleId}><Preview event={event} /></div> : null}
    </li>
  );
}

function CategoryCard({ category, draft, channels, onCategoryChannel, onEvent, onToggleAll }: {
  category: LogCategory;
  draft: LogsDraft;
  channels: Channel[];
  onCategoryChannel: (id: string) => void;
  onEvent: (key: string, patch: Partial<{ enabled: boolean; channelId: string }>) => void;
  onToggleAll: (enabled: boolean) => void;
}) {
  const events = LOG_EVENTS.filter((event) => event.category === category.id);
  const enabledCount = events.filter((event) => draft.events[event.key]?.enabled).length;
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const panelId = useId();
  const categoryChannel = draft.categories[category.id];
  return (
    <section className={card} aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center gap-4 px-4 py-4">
        <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-background">
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={category.icon} /></svg>
        </span>
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold">{category.label}</h2>
          <p className="text-[13px] leading-5 text-muted">{category.description}</p>
          <p className="text-[13px] text-subtle">{enabledCount} de {events.length} ligados</p>
        </div>
        <Switch checked={enabledCount === events.length} onChange={onToggleAll} labelledBy={titleId} />
        <button type="button" className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] border border-control" aria-expanded={open} aria-controls={panelId} aria-label={open ? `Recolher ${category.label}` : `Abrir ${category.label}`} onClick={() => setOpen((current) => !current)}>
          <ChevronDownIcon className={`size-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <div className="flex flex-col gap-1.5 border-t border-border px-4 py-3">
        <span className="text-[13px] font-medium">Canal da categoria</span>
        <ChannelField label={`Canal da categoria ${category.label}`} value={categoryChannel} channels={channels} removed={categoryChannel !== '' && !channels.some((channel) => channel.id === categoryChannel)} onChange={onCategoryChannel} />
      </div>
      {open ? (
        <ul id={panelId} className="border-t border-border">
          {events.map((event) => (
            <EventRow key={event.key} event={event} draft={draft.events[event.key] ?? { enabled: false, channelId: '' }} channels={channels} categoryChannel={categoryChannel} onChange={(patch) => onEvent(event.key, patch)} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Logs do servidor: uma categoria por cartão, com canal padrão e interruptor geral; cada evento pode ligar, desligar
 * e usar outro canal. As alterações ficam num rascunho e vão ao servidor juntas pela barra de salvar.
 */
function LogsView({ guildId }: { guildId: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [draftEdits, setDraft] = useState<LogsDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeSeq = useRef(0);
  const noticeId = notice?.id;

  async function load() {
    setLoadError(null);
    setConflict(false);
    const [logs, channels] = await Promise.all([listLogs(guildId), listChannels(guildId)]);
    if (!logs.ok || !channels.ok) {
      const code = !logs.ok ? logs.error : !channels.ok ? channels.error : 'unavailable';
      setLoadError(code === 'unauthenticated' ? 'unauthenticated' : 'unavailable');
      return;
    }
    const saved = savedFromConfigs(logs.data.items);
    setData({ saved, draft: draftFromSaved(saved), channels: channels.items });
    setDraft(null);
    setError(null);
  }

  useEffect(() => { void load(); }, [guildId]);

  useEffect(() => {
    if (noticeId === undefined) return undefined;
    const leaveAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? { ...current, leaving: true } : current)), 2200);
    const clearAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? null : current)), 2520);
    return () => { window.clearTimeout(leaveAt); window.clearTimeout(clearAt); };
  }, [noticeId]);

  const header = (
    <>
      <h1 className="text-[28px] font-semibold">Logs</h1>
      <p className="text-[15px] text-muted">Escolha o que o bot registra no servidor e em qual canal cada aviso chega.</p>
    </>
  );

  if (loadError) {
    return (
      <>
        {header}
        <Message
          title="Logs indisponíveis"
          action={loadError === 'unauthenticated' ? <a className={primaryButton} href="/login">Entrar de novo</a> : <button className={primaryButton} type="button" onClick={() => void load()}>Tentar de novo</button>}
        >
          {loadError === 'unauthenticated' ? sessionExpired : serverUnavailable}
        </Message>
      </>
    );
  }

  if (!data) {
    return (
      <>
        {header}
        <StatusSkeleton label="Carregando logs" rows={['h-20', 'h-24', 'h-24', 'h-24']} />
      </>
    );
  }

  const draft = draftEdits ?? data.draft;
  const changes = pendingChanges(draft, data.saved);
  const dirty = changes.length > 0;
  const enabledTotal = LOG_EVENTS.filter((event) => draft.events[event.key]?.enabled).length;
  const activeCategories = LOG_CATEGORIES.filter((category) => LOG_EVENTS.some((event) => event.category === category.id && draft.events[event.key]?.enabled)).length;

  function edit(update: (current: LogsDraft) => LogsDraft) {
    setDraft((current) => update(current ?? data!.draft));
    setError(null);
  }

  function showNotice(text: string) {
    noticeSeq.current += 1;
    setNotice({ id: noticeSeq.current, leaving: false, text });
  }

  async function save() {
    if (eventsMissingChannel(draft).length > 0) { setError(SAVE_ERRORS.channel_required ?? ''); return; }
    setSaving(true);
    setError(null);
    const result = await saveLogs(guildId, changes);
    setSaving(false);
    if (result.ok) {
      await load();
      showNotice('Alterações salvas.');
      return;
    }
    if (result.error === 'conflict') { setConflict(true); return; }
    setError(errorText(result.error, SAVE_ERRORS));
  }

  return (
    <>
      {header}
      {notice ? <FloatingNotice key={notice.id} motionClass={notice.leaving ? 'animate-notice-out' : 'animate-notice-in'}>{notice.text}</FloatingNotice> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={`${card} px-4 py-3`}><p className="text-[13px] text-muted">Eventos ligados</p><p className="text-2xl font-semibold">{enabledTotal} <span className="text-sm font-normal text-muted">de {LOG_EVENTS.length}</span></p></div>
        <div className={`${card} px-4 py-3`}><p className="text-[13px] text-muted">Categorias ativas</p><p className="text-2xl font-semibold">{activeCategories} <span className="text-sm font-normal text-muted">de {LOG_CATEGORIES.length}</span></p></div>
        <div className={`${card} px-4 py-3`}><p className="text-[13px] text-muted">Alterações por salvar</p><p className="text-2xl font-semibold">{changes.length}</p></div>
      </div>

      <p className="rounded-[12px] border border-border px-4 py-3 text-[13px] leading-5 text-muted">
        Para dizer quem fez cada ação (quem apagou uma mensagem, quem baniu), o bot precisa da permissão <strong className="font-semibold text-text">Ver registro de auditoria</strong>. Sem ela, os avisos saem sem o responsável.
      </p>

      <div className="flex flex-col gap-4">
        {LOG_CATEGORIES.map((category) => (
          <CategoryCard
            key={category.id}
            category={category}
            draft={draft}
            channels={data.channels}
            onCategoryChannel={(id) => edit((current) => ({ ...current, categories: { ...current.categories, [category.id]: id } }))}
            onEvent={(key, patch) => edit((current) => ({ ...current, events: { ...current.events, [key]: { enabled: false, channelId: '', ...current.events[key], ...patch } } }))}
            onToggleAll={(enabled) => edit((current) => ({
              ...current,
              events: { ...current.events, ...Object.fromEntries(LOG_EVENTS.filter((event) => event.category === category.id).map((event) => [event.key, { channelId: '', ...current.events[event.key], enabled }])) },
            }))}
          />
        ))}
      </div>

      {conflict ? (
        <div role="alert" className={`${card} flex flex-col gap-3 px-4 py-4`}>
          <h2 className="text-base font-semibold">Alguém mudou os logs antes de você</h2>
          <p className="text-sm text-muted">Outra pessoa salvou alterações enquanto você editava. Recarregue para ver a versão atual ou continue editando e salve de novo.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButton} onClick={() => void load()}>Recarregar</button>
            <button type="button" className={outlineButton} onClick={() => setConflict(false)}>Continuar editando</button>
          </div>
        </div>
      ) : null}

      {dirty || error ? (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3">
          <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-danger' : 'text-muted'}`}>{error ?? `${changes.length} ${changes.length === 1 ? 'alteração por salvar' : 'alterações por salvar'}`}</p>
          <div className="flex gap-2">
            <button type="button" className={outlineButton} disabled={saving} onClick={() => { setDraft(null); setError(null); }}>Descartar</button>
            <SaveButton saving={saving} attention={dirty} onClick={() => void save()}>Salvar alterações</SaveButton>
          </div>
        </div>
      ) : null}
    </>
  );
}

export { LogsView };
