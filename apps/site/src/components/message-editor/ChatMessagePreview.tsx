'use client';

import { useState, type ReactNode } from 'react';
import type { ActionVariable } from '@kuruttina/message-templates/variables';
import { readBotAvatarUrl } from '../../lib/bot-avatar';
import { EmbedCard, InlineText } from './EmbedCard';
import { ComponentsPreview } from './ComponentsPreview';
import { DISCORD_FONT, LIMITS, parseState } from './message-model';
import { PreviewProvider, usePreviewBotName } from './preview-values';

function BotAvatar({ url, initial = 'K' }: { url: string; initial?: string }) {
  const [failed, setFailed] = useState(false);
  if (url !== '' && !failed) {
    return <img className="size-10 shrink-0 rounded-full bg-[#1e1f22] object-cover" src={url} alt="" width={40} height={40} onError={() => setFailed(true)} />;
  }
  return <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#5865f2] font-semibold text-white">{initial}</span>;
}

/** Perfil de quem aparece como autor: no envio por webhook, o nome e a foto escolhidos no lugar do bot. */
export type ChatProfile = { name: string; avatarUrl: string | null };

/** Moldura de mensagem do bot, como aparece no chat do Discord. Com `profile`, mostra o perfil do webhook. */
export function ChatMessage({ children, profile }: { children: ReactNode; profile?: ChatProfile }) {
  const botName = usePreviewBotName();
  const [avatarUrl] = useState(readBotAvatarUrl);
  const [time] = useState(() => new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short' }).format(new Date()));
  const name = profile ? profile.name : botName;
  return (
    <div className="flex gap-4 rounded-[14px] bg-[#313338] p-4 text-[15px] leading-[1.4] text-[#dbdee1]" style={{ fontFamily: DISCORD_FONT }}>
      {profile ? (
        <BotAvatar key={profile.avatarUrl ?? ''} url={profile.avatarUrl ?? ''} initial={[...profile.name][0]?.toUpperCase() ?? '?'} />
      ) : (
        <BotAvatar url={avatarUrl} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium text-white">{name}</span>
          {profile ? null : <span className="rounded bg-[#5865f2] px-1.5 text-[10px] font-semibold uppercase leading-4 text-white">App</span>}
          <span className="text-xs text-[#949ba4]">Hoje às {time}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Como a mensagem aparece no Discord, sem edição. */
/** `variables` e `sampleValues` seguem `PreviewProvider` (ex.: as variáveis de ticket); sem eles, as de ação. */
export function MessagePreview({ content, profile, variables, sampleValues }: { content: unknown; profile?: ChatProfile; variables?: readonly ActionVariable[]; sampleValues?: Record<string, string> }) {
  const [state] = useState(() => parseState(JSON.stringify(content)));
  if (!state) return null;
  return (
    <PreviewProvider {...(variables ? { variables } : {})} {...(sampleValues ? { sampleValues } : {})}>
      <ChatMessage {...(profile ? { profile } : {})}>
        <InlineText rich readOnly label="Texto da mensagem" placeholder="" maxLength={LIMITS.content} value={state.content} onChange={() => undefined} />
        {state.embeds.map((embed, index) => <EmbedCard key={embed.key} readOnly embed={embed} index={index} />)}
        <ComponentsPreview rows={state.components} />
      </ChatMessage>
    </PreviewProvider>
  );
}
