import { useEffect, useState } from 'react';
import type { Guild } from '../../../../lib/session';
import { listCategories, listChannels, listRoles, listVoiceChannels } from '../../../../lib/guild-api';
import { card, memberFormat, outlineButton } from '../../ui';
import { SegmentedControl } from '../../../../components/SegmentedControl';

type Counts = { roles: number | null; categories: number | null; channels: number | null; voice: number | null };
type Period = 7 | 30 | 90;

const periods: Period[] = [7, 30, 90];
const periodOptions = periods.map((days) => ({ value: String(days), label: `${days} dias` }));

const numberCells: { key: 'roles' | 'categories' | 'members' | 'channels' | 'voice'; label: string }[] = [
  { key: 'roles', label: 'Cargos' },
  { key: 'categories', label: 'Categorias' },
  { key: 'members', label: 'Membros' },
  { key: 'channels', label: 'Canais de texto' },
  { key: 'voice', label: 'Canais de voz' },
];

function initials(name: string): string {
  return name.split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => [...part][0] ?? '').join('').toUpperCase();
}

function OverviewView({ guild }: { guild: Guild }) {
  const [counts, setCounts] = useState<{ guildId: string; values: Counts } | null>(null);
  const [copied, setCopied] = useState(false);
  const [period, setPeriod] = useState<Period>(7);

  useEffect(() => {
    let active = true;
    const guildId = guild.id;
    void Promise.all([listRoles(guildId), listCategories(guildId), listChannels(guildId), listVoiceChannels(guildId)]).then(
      ([roles, categories, channels, voice]) => {
        if (!active) return;
        setCounts({
          guildId,
          values: {
            roles: roles.ok ? roles.items.length : null,
            categories: categories.ok ? categories.items.length : null,
            channels: channels.ok ? channels.items.length : null,
            voice: voice.ok ? voice.items.length : null,
          },
        });
      },
    );
    return () => {
      active = false;
    };
  }, [guild.id]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function copyId() {
    const write = navigator.clipboard?.writeText(guild.id);
    if (!write) return;
    write.then(
      () => setCopied(true),
      () => {},
    );
  }

  const current = counts?.guildId === guild.id ? counts.values : null;

  function numberText(key: keyof Counts | 'members'): string {
    if (key === 'members') return guild.members !== null ? memberFormat.format(guild.members) : '—';
    const value = current?.[key];
    return value === null || value === undefined ? '—' : String(value);
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[40px] font-medium leading-none tracking-[-0.04em] min-[701px]:text-[44px]">Visão geral</h1>

      <section aria-label="Servidor" className={`${card} flex flex-wrap items-center gap-5 p-5`}>
        {guild.iconUrl ? (
          <img className="size-[72px] shrink-0 rounded-full object-cover" src={guild.iconUrl} alt="" width={72} height={72} />
        ) : (
          <span aria-hidden="true" className="flex size-[72px] shrink-0 items-center justify-center rounded-full border border-border bg-background text-2xl font-semibold">
            {initials(guild.name)}
          </span>
        )}
        <div className="flex min-w-[200px] flex-1 flex-col gap-1">
          <span className="text-xl font-semibold">{guild.name}</span>
          <span className="break-all font-mono text-[13px] text-muted">{guild.id}</span>
        </div>
        <button className={`${outlineButton} gap-2`} type="button" onClick={copyId}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 9h11v11H9zM5 15H4V4h11v1" />
          </svg>
          {copied ? 'Copiado' : 'Copiar ID'}
        </button>
      </section>

      <dl className="m-0 grid grid-cols-2 gap-3 min-[701px]:grid-cols-5">
        {numberCells.map((cell) => (
          <div key={cell.key} className={`${card} flex min-w-0 flex-col gap-1 px-4 py-3.5`}>
            <dt className="text-[13px] text-muted">{cell.label}</dt>
            <dd className="m-0 text-2xl font-semibold">{numberText(cell.key)}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Entradas e saídas" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <h2 className="text-lg font-semibold">Entradas e saídas</h2>
            <div className="flex items-center gap-4 text-[13px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="w-[18px] border-t-2 border-text" />
                Entradas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="w-[18px] border-t-2 border-dashed border-text" />
                Saídas
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-muted">Período</span>
            <SegmentedControl
              label="Período"
              size="sm"
              options={periodOptions}
              value={String(period)}
              onChange={(next) => setPeriod(Number(next) as Period)}
            />
          </div>
        </div>

        <div role="img" aria-label="Gráfico de entradas e saídas do servidor, ainda sem dados" className={`${card} flex h-[260px] items-center justify-center p-6 text-center text-muted`}>
          Os dados de entrada e saída do servidor aparecerão aqui.
        </div>
      </section>
    </div>
  );
}

export { OverviewView };
