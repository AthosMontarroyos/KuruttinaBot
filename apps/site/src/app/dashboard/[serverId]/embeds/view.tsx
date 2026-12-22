'use client';

import { useState } from 'react';
import { card, outlineButton } from '../../ui';
import { CustomActionsView } from '../custom-actions/view';
import { TemplatesView } from './templates/view';
import { SentView } from './sent/view';
import { ChevronRightIcon, FileTextIcon, GridIcon, PencilIcon } from '../../../../components/icons';

type EmbedsSection = 'menu' | 'templates' | 'components' | 'sent';

const menuRow = `${card} flex w-full items-center gap-4 px-5 py-4 text-left text-text hover:border-accent-fg`;
const iconBox = 'flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-accent-soft text-accent-fg';

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button className={`${outlineButton} self-start`} type="button" onClick={onClick}>
      ← Voltar a Mensagens
    </button>
  );
}

function EmbedsMenu({ onSelect }: { onSelect: (section: Exclude<EmbedsSection, 'menu'>) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <button className={menuRow} type="button" onClick={() => onSelect('templates')}>
        <span className={iconBox}><PencilIcon className="size-5" /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-semibold">Templates</span>
          <span className="text-[13px] text-muted">Crie mensagens com embeds para usar, enviar ou reaproveitar em outros módulos.</span>
        </span>
        <ChevronRightIcon className="size-5 shrink-0 text-muted" />
      </button>
      <button className={menuRow} type="button" onClick={() => onSelect('components')}>
        <span className={iconBox}><GridIcon className="size-5" /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-semibold">Components</span>
          <span className="text-[13px] text-muted">Crie botões e menus para usar nas mensagens.</span>
        </span>
        <ChevronRightIcon className="size-5 shrink-0 text-muted" />
      </button>
      <button className={menuRow} type="button" onClick={() => onSelect('sent')}>
        <span className={iconBox}><FileTextIcon className="size-5" /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-semibold">Enviadas</span>
          <span className="text-[13px] text-muted">Veja tudo que a Kuruttina enviou a partir dos seus modelos, como bot ou por webhook.</span>
        </span>
        <ChevronRightIcon className="size-5 shrink-0 text-muted" />
      </button>
    </div>
  );
}

function ComponentsView({ guildId, onBack }: { guildId: string; onBack: () => void }) {
  return (
    <>
      <BackButton onClick={onBack} />
      <h2 className="text-[22px] font-semibold">Components</h2>
      <CustomActionsView guildId={guildId} />
    </>
  );
}

function EmbedsView({ guildId }: { guildId: string }) {
  const [section, setSection] = useState<EmbedsSection>('menu');

  return (
    <>
      <h1 className="text-[28px] font-semibold">Mensagens</h1>
      {section === 'menu' ? (
        <EmbedsMenu onSelect={setSection} />
      ) : section === 'templates' ? (
        <>
          <BackButton onClick={() => setSection('menu')} />
          <TemplatesView guildId={guildId} />
        </>
      ) : section === 'sent' ? (
        <>
          <BackButton onClick={() => setSection('menu')} />
          <SentView guildId={guildId} />
        </>
      ) : (
        <ComponentsView guildId={guildId} onBack={() => setSection('menu')} />
      )}
    </>
  );
}

export { EmbedsView };
