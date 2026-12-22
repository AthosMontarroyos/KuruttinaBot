'use client';

import { useId, useState, type ReactNode } from 'react';
import { EmbedCard, InlineText } from './EmbedCard';
import { ActionRows } from './ActionRows';
import { TemplateGuide } from './TemplateGuide';
import { PreviewProvider } from './preview-values';
import { ChatMessage, MessagePreview } from './ChatMessagePreview';
import { LIMITS, emptyEmbed, isSavedRow, parseState, record, toTemplate, type EditorState } from './message-model';
import { moveItem } from '../../lib/move';
import { ErrorMessage } from '../ErrorMessage';
import { SegmentedControl } from '../SegmentedControl';
import { ACTION_VARIABLES, type ActionVariable } from '@kuruttina/message-templates/variables';

/** Aba do topo do editor: os dois modos de edição e os dois painéis. */
type EditorTab = 'visual' | 'export' | 'variables' | 'webhook' | 'send';

type MessageEditorProps = {
  /** JSON do modelo de mensagem (`{ content?, embeds, components }`) com que o editor começa; vazio para uma mensagem nova. */
  initialJson: string;
  /** Recebe o JSON do modelo a cada alteração, pronto para enviar ao servidor. */
  onChange: (json: string) => void;
  /** Título acima da mensagem; padrão "Mensagem". */
  label?: string;
  /** Mostra a aba Exportar, que traz o JSON da mensagem (modo avançado); padrão `true`. A aba Variáveis aparece sempre. */
  allowJson?: boolean;
  /** Seção "Exportar" da aba Exportar, abaixo do JSON (exportar o modelo com seus Components); sem ela a aba só traz o JSON. */
  exportPanel?: ReactNode;
  /** Aba Webhook: nome e foto com que o modelo é enviado. Fica salva junto com o modelo. */
  webhookPanel?: ReactNode;
  /** Conteúdo da aba Enviar, à direita de Webhook; sem ele a aba não aparece. */
  sendPanel?: ReactNode;
  /**
   * Permite botões e menus (Action Rows) no modo visual; padrão `true`. Com `false`, o botão "+ Action Row"
   * e a lista de linhas somem do modo visual. Componentes que já vieram no JSON seguem no modelo, só não aparecem aqui.
   */
  allowComponents?: boolean;
  /** Aba aberta ao montar: `'send'` abre a aba Enviar (só vale com `sendPanel`). Padrão: a edição. */
  initialPanel?: 'send';
  /** Ação extra no cabeçalho, entre o título e as abas (ex.: "Clonar de um template"). */
  headerAction?: ReactNode;
  /** Variáveis da aba Variáveis e da prévia; padrão: as de ação. Passe uma constante de módulo (ex.: as de ticket). */
  variables?: readonly ActionVariable[];
  /** Valores de exemplo extras para a prévia, por nome de variável (ex.: `ticket.number`). */
  sampleValues?: Record<string, string>;
};

/**
 * Editor visual: a própria mensagem do bot, como aparece no Discord, é editada no lugar.
 *
 * O valor é lido só ao montar. Para trocar de mensagem (ou quando ela chega depois de carregar),
 * remonte o editor com outra `key`:
 *
 *     <MessageEditor key={name} initialJson={json} onChange={setJson} label="Mensagem de boas-vindas" />
 */
function MessageEditor({ initialJson, onChange, label = 'Mensagem', allowJson = true, exportPanel, webhookPanel, sendPanel, allowComponents = true, initialPanel, headerAction, variables = ACTION_VARIABLES, sampleValues }: MessageEditorProps) {
  const jsonFieldId = useId();
  const [initial] = useState(() => parseState(initialJson));
  const [mode, setMode] = useState<'visual' | 'json'>(initial ? 'visual' : 'json');
  const [state, setState] = useState<EditorState>(initial ?? { content: '', embeds: [], components: [] });
  const [rawJson, setRawJson] = useState(initialJson);
  const [modeError, setModeError] = useState<string | null>(null);
  const [panel, setPanel] = useState<'variables' | 'webhook' | 'send' | null>(initialPanel === 'send' && sendPanel ? 'send' : null);

  const update = (next: EditorState) => {
    setState(next);
    onChange(JSON.stringify(toTemplate(next)));
  };

  const showJson = () => {
    setRawJson(JSON.stringify(toTemplate(state), null, 2));
    setModeError(null);
    setMode('json');
  };

  const showVisual = () => {
    const parsed = parseState(rawJson);
    if (!parsed) {
      setModeError('Corrija o JSON da aba Exportar antes de voltar ao modo visual.');
      return;
    }
    setModeError(null);
    update(parsed);
    setMode('visual');
  };

  const openVisual = () => {
    setPanel(null);
    if (mode !== 'visual') showVisual();
  };

  const openJson = () => {
    setPanel(null);
    if (mode !== 'json') showJson();
  };

  const activeTab: EditorTab = panel ?? (mode === 'json' ? 'export' : 'visual');
  const tabs: { value: EditorTab; label: string }[] = [
    { value: 'visual', label: 'Visual' },
    ...(allowJson ? [{ value: 'export' as const, label: 'Exportar' }] : []),
    { value: 'variables', label: 'Variáveis' },
    ...(webhookPanel ? [{ value: 'webhook' as const, label: 'Webhook' }] : []),
    ...(sendPanel ? [{ value: 'send' as const, label: 'Enviar' }] : []),
  ];
  const selectTab = (next: EditorTab) => {
    if (next === 'visual') openVisual();
    else if (next === 'export') openJson();
    else setPanel(next);
  };
  const rowsFull = state.components.length >= LIMITS.actionRows;

  return (
    <PreviewProvider variables={variables} {...(sampleValues ? { sampleValues } : {})}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="mr-auto text-sm font-medium">{label}</span>
          {headerAction}
          <SegmentedControl label="Modo de edição" size="sm" options={tabs} value={activeTab} onChange={selectTab} />
        </div>
        {modeError ? <ErrorMessage message={modeError} /> : null}
        {panel === 'variables' ? (
          <TemplateGuide variables={variables} />
        ) : panel === 'webhook' ? (
          webhookPanel
        ) : panel === 'send' ? (
          sendPanel
        ) : mode === 'json' ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={jsonFieldId} className="text-sm font-medium">JSON da mensagem</label>
              <textarea
                id={jsonFieldId}
                spellCheck={false}
                className="min-h-[320px] rounded-[10px] border border-control bg-transparent px-3 py-2 font-mono text-[13px] leading-5"
                value={rawJson}
                onChange={(event) => {
                  setRawJson(event.target.value);
                  onChange(event.target.value);
                }}
              />
              <p className="text-[13px] text-muted">Edite o JSON da mensagem aqui. As alterações aparecem no modo Visual.</p>
            </div>
            {exportPanel ? <div className="border-t border-border pt-5">{exportPanel}</div> : null}
          </div>
        ) : (
          <ChatMessage>
            <InlineText rich label="Texto da mensagem" placeholder="Escreva a mensagem" maxLength={LIMITS.content} value={state.content} onChange={(content) => update({ ...state, content })} />
            {state.embeds.map((embed, index) => (
              <EmbedCard
                key={embed.key}
                embed={embed}
                index={index}
                onChange={(next) => update({ ...state, embeds: state.embeds.map((item) => (item.key === embed.key ? next : item)) })}
                onRemove={() => update({ ...state, embeds: state.embeds.filter((item) => item.key !== embed.key) })}
                onMove={(direction) => update({ ...state, embeds: moveItem(state.embeds, index, direction) })}
                canMoveUp={index > 0}
                canMoveDown={index < state.embeds.length - 1}
              />
            ))}
            {allowComponents ? <ActionRows rows={state.components} onChange={(components) => update({ ...state, components })} /> : null}
            <div className="flex flex-wrap gap-2 self-start">
              {state.embeds.length < LIMITS.embeds ? (
                <button type="button" className="self-start rounded border border-dashed border-[#4e5058] px-3 py-1 text-sm text-[#b5bac1] hover:bg-white/5 hover:text-white" onClick={() => update({ ...state, embeds: [...state.embeds, emptyEmbed()] })}>+ Adicionar embed</button>
              ) : null}
              {allowComponents ? (
                <button
                  type="button"
                  disabled={rowsFull}
                  title={rowsFull ? 'Máximo de 5 linhas' : undefined}
                  className="rounded border border-dashed border-[#4e5058] px-3 py-1 text-sm text-[#b5bac1] hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#5865f2] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#b5bac1]"
                  onClick={() => update({ ...state, components: [...state.components, { kind: 'pending' }] })}
                >
                  + Action Row
                </button>
              ) : null}
            </div>
          </ChatMessage>
        )}
        {allowComponents && panel === null && mode === 'visual' && state.components.some((row) => isSavedRow(row) && record(row).kind !== 'buttons' && record(row).kind !== 'select') ? <p className="text-[13px] text-muted">Linhas de formato desconhecido só podem ser editadas na aba Exportar, no JSON.</p> : null}
      </div>
    </PreviewProvider>
  );
}

export { MessageEditor, MessagePreview };
export type { MessageEditorProps };
