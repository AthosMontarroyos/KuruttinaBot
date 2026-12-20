'use client';

import { useState } from 'react';
import { SegmentedControl } from '../../../../components/SegmentedControl';
import { MonitorTab } from './monitor-tab';
import { PanelTab } from './panel-tab';
import { TypesTab } from './types-tab';

type TicketsTab = 'types' | 'panel' | 'monitor';

const TABS: { value: TicketsTab; label: string }[] = [
  { value: 'types', label: 'Tipos' },
  { value: 'panel', label: 'Painel' },
  { value: 'monitor', label: 'Monitoramento' },
];

/** Seção Tickets do painel do servidor: tipos, painel central e monitoramento, em três abas. */
function TicketsView({ guildId }: { guildId: string }) {
  const [tab, setTab] = useState<TicketsTab>('types');

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold">Tickets</h1>
        <p className="text-sm text-muted">Crie os tipos de ticket do servidor e acompanhe os atendimentos.</p>
      </div>
      <SegmentedControl label="Seção de tickets" options={TABS} value={tab} onChange={setTab} />
      {tab === 'types' ? <TypesTab guildId={guildId} /> : tab === 'panel' ? <PanelTab guildId={guildId} /> : <MonitorTab guildId={guildId} />}
    </>
  );
}

export { TicketsView };
