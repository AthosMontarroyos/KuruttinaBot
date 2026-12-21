'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Session } from '../../../lib/session';
import { GuildIdProvider } from '../../../lib/guild-context';
import { OverviewView } from './overview/view';
import { EmbedsView } from './embeds/view';
import { RoleGroupsView } from './role-groups/view';
import { LogsView } from './logs/view';
import { MemberEventsView } from './member-events/view';
import { AutoRoleView } from './auto-role/view';
import { TicketsView } from './tickets/view';
import { primaryButton, outlineButton, StatusSkeleton, Message } from '../ui';
import { sectionIcons, type SectionId } from '../../../components/dashboard/section-icons';
import { CheckIcon, ChevronDownIcon, ChevronsIcon } from '../../../components/icons';
import { serverColumnWidth, serverContentInset, serverHeaderHeight } from '../../../components/dashboard/shell';
import { SIDEBAR_COMPACT, SIDEBAR_MAX, SIDEBAR_SNAP, stepSidebarWidth, useSidebar } from '../../../lib/sidebar';
import { useDismiss } from '../../../lib/dismiss';

type Section = SectionId;

const sectionGroups: { label: string; items: { id: Section; label: string }[] }[] = [
  { label: 'Geral', items: [{ id: 'overview', label: 'Visão geral' }] },
  {
    label: 'Comunidade',
    items: [
      { id: 'embeds', label: 'Mensagens' },
      { id: 'member-events', label: 'Entrada e saída' },
      { id: 'auto-role', label: 'Auto role' },
      { id: 'roles', label: 'Cargos' },
      { id: 'tickets', label: 'Tickets' },
      { id: 'logs', label: 'Logs' },
    ],
  },
];

const sectionItems = sectionGroups.flatMap((group) => group.items);

type ServerDashboardPageProps = {
  session: Session | null;
  failed: boolean;
  serverId: string;
};

function ServerDashboardPage({ session, failed, serverId }: ServerDashboardPageProps) {
  const [section, setSection] = useState<Section>('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement>(null);
  const sidebar = useSidebar();
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (session && !session.authenticated) location.replace('/login');
  }, [session]);

  useDismiss(menuOpen, pickerRef, () => setMenuOpen(false));

  const guild = session?.guilds?.find((item) => item.id === serverId);

  if (failed) {
    return (
      <main id="conteudo" className="mx-auto w-full max-w-[880px] px-5 py-12">
        <Message title="Painel indisponível" action={<button className={primaryButton} type="button" onClick={() => location.reload()}>Tentar de novo</button>}>
          Não foi possível falar com o servidor agora.
        </Message>
      </main>
    );
  }

  if (!session?.authenticated) {
    return (
      <main id="conteudo" className="mx-auto w-full max-w-[880px] px-5 py-12">
        <StatusSkeleton label="Carregando" rows={['h-9 w-60', 'h-[72px]', 'h-[72px]']} />
      </main>
    );
  }

  if (!guild) {
    return (
      <main id="conteudo" className="mx-auto w-full max-w-[880px] px-5 py-12">
        <Message title="Servidor não encontrado" action={<a className={outlineButton} href="/dashboard">Voltar</a>}>
          Esse servidor não existe ou você não tem permissão para configurá-lo.
        </Message>
      </main>
    );
  }

  const currentLabel = sectionItems.find((item) => item.id === section)?.label ?? '';
  const CurrentIcon = sectionIcons[section];

  function pickSection(target: Section) {
    setSection(target);
    setMenuOpen(false);
    pickerButtonRef.current?.focus();
  }

  function handlePickerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && menuOpen) {
      setMenuOpen(false);
      pickerButtonRef.current?.focus();
    }
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: sidebar.width };
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag) sidebar.setWidth(drag.startWidth + event.clientX - drag.startX);
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    sidebar.commit();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handleSeparatorKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft') sidebar.setWidth(stepSidebarWidth(sidebar.width, -1));
    else if (event.key === 'ArrowRight') sidebar.setWidth(stepSidebarWidth(sidebar.width, 1));
    else if (event.key === 'Home') sidebar.setWidth(SIDEBAR_SNAP - 1);
    else if (event.key === 'End') sidebar.setWidth(SIDEBAR_MAX);
    else if (event.key === 'Enter') sidebar.toggle();
    else return;
    sidebar.commit();
    event.preventDefault();
  }

  return (
    <div className="flex flex-1 flex-col min-[701px]:flex-row">
      <div ref={pickerRef} className="relative shrink-0 border-b border-border p-3 min-[701px]:hidden" onKeyDown={handlePickerKeyDown}>
        <button
          ref={pickerButtonRef}
          className="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-control bg-surface px-4 text-base font-semibold text-text hover:border-text"
          type="button"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          aria-label={`Seção do servidor: ${currentLabel}`}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <CurrentIcon className="size-5 shrink-0" />
          <span className="flex-1 text-left">{currentLabel}</span>
          <ChevronDownIcon className={`size-5 shrink-0 transition-transform motion-reduce:transition-none ${menuOpen ? 'rotate-180' : ''}`} />
        </button>
        {menuOpen ? (
          <div
            role="group"
            aria-label="Seções do servidor"
            className="absolute inset-x-3 top-[calc(100%_-_6px)] z-10 max-h-[560px] overflow-y-auto rounded-[14px] border border-control bg-background p-2"
          >
            {sectionGroups.map((group) => (
              <div key={group.label} role="group" aria-label={group.label} className="flex flex-col gap-0.5 pt-2.5">
                <h2 className="px-3 pb-1 text-xs font-semibold uppercase tracking-[0.14em] text-accent-fg">{group.label}</h2>
                {group.items.map((item) => {
                  const Icon = sectionIcons[item.id];
                  const active = item.id === section;
                  return (
                    <button
                      key={item.id}
                      className={`flex min-h-12 w-full items-center gap-3 rounded-[10px] border-0 px-3 text-left text-base font-medium ${active ? 'bg-accent-soft font-semibold text-accent-fg shadow-[inset_3px_0_0_var(--color-accent)]' : 'bg-transparent text-muted hover:text-text'}`}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => pickSection(item.id)}
                    >
                      <Icon className="size-5 shrink-0" />
                      <span className="flex-1">{item.label}</span>
                      {active ? <CheckIcon className="size-[18px] shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className={`relative hidden shrink-0 min-[701px]:sticky min-[701px]:block min-[701px]:self-start ${serverColumnWidth}`} style={{ top: serverHeaderHeight, height: `calc(100dvh - ${serverHeaderHeight})` }}>
        <aside className={`flex h-full flex-col overflow-y-auto border-r border-border py-5 ${sidebar.compact ? 'items-center px-2.5' : 'px-3'}`}>
          <nav aria-label="Seções do servidor" className="flex flex-col">
            {sectionGroups.map((group, index) => (
              <div key={group.label} role="group" aria-label={group.label} className={`flex flex-col gap-1 ${index > 0 ? (sidebar.compact ? 'mt-3 border-t border-border pt-3' : 'mt-[22px]') : ''}`}>
                {sidebar.compact ? null : <h2 className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-fg">{group.label}</h2>}
                {group.items.map((item) => {
                  const Icon = sectionIcons[item.id];
                  const active = item.id === section;
                  return (
                    <button
                      key={item.id}
                      className={`flex min-h-[38px] items-center rounded-lg border-0 text-left text-sm font-medium ${sidebar.compact ? 'w-11 justify-center px-0' : 'w-full gap-3 px-2.5'} ${active ? 'bg-accent-soft font-semibold text-accent-fg shadow-[inset_3px_0_0_var(--color-accent)]' : 'bg-transparent text-muted hover:text-text'}`}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      aria-label={sidebar.compact ? item.label : undefined}
                      title={sidebar.compact ? item.label : undefined}
                      onClick={() => setSection(item.id)}
                    >
                      <Icon className="size-[18px] shrink-0" />
                      {sidebar.compact ? null : <span>{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <button
            className={`mt-auto flex min-h-[38px] items-center rounded-lg border-0 bg-transparent text-sm font-medium text-muted hover:bg-surface hover:text-text ${sidebar.compact ? 'w-11 justify-center px-0' : 'w-full gap-2.5 px-2.5'}`}
            type="button"
            aria-label={sidebar.compact ? 'Expandir a barra lateral' : 'Recolher a barra lateral'}
            title={sidebar.compact ? 'Expandir' : undefined}
            onClick={sidebar.toggle}
          >
            <ChevronsIcon className="size-[18px] shrink-0" direction={sidebar.compact ? 'right' : 'left'} />
            {sidebar.compact ? null : <span>Recolher</span>}
          </button>
        </aside>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Redimensionar a barra lateral: arraste ou use as setas"
          aria-valuenow={sidebar.width}
          aria-valuemin={SIDEBAR_COMPACT}
          aria-valuemax={SIDEBAR_MAX}
          tabIndex={0}
          className="group absolute inset-y-0 -right-[7px] z-10 flex w-[14px] cursor-col-resize touch-none items-center justify-center"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={sidebar.toggle}
          onKeyDown={handleSeparatorKeyDown}
        >
          <span aria-hidden="true" className="h-11 w-1 rounded-sm bg-control opacity-75 group-hover:bg-text group-hover:opacity-100 group-focus-visible:bg-text group-focus-visible:opacity-100" />
        </div>
      </div>

      <main id="conteudo" className={`flex min-w-0 flex-[999_1_560px] flex-col gap-6 px-5 py-8 min-[701px]:pt-10 min-[701px]:pb-12 ${serverContentInset}`}>
        <GuildIdProvider guildId={guild.id} name={guild.name} iconUrl={guild.iconUrl}>
          {section === 'overview' ? (
            <OverviewView guild={guild} />
          ) : section === 'embeds' ? (
            <EmbedsView guildId={guild.id} />
          ) : section === 'member-events' ? (
            <MemberEventsView guildId={guild.id} />
          ) : section === 'auto-role' ? (
            <AutoRoleView guildId={guild.id} />
          ) : section === 'tickets' ? (
            <TicketsView guildId={guild.id} />
          ) : section === 'logs' ? (
            <LogsView guildId={guild.id} />
          ) : (
            <>
              <h1 className="text-[28px] font-semibold">Cargos</h1>
              <RoleGroupsView guildId={guild.id} />
            </>
          )}
        </GuildIdProvider>
      </main>
    </div>
  );
}

export { ServerDashboardPage };
