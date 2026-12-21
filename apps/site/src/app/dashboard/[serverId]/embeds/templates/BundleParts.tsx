'use client';

import { CUSTOM_FUNCTION_TYPES } from '@kuruttina/message-templates/custom-functions';
import type { Bundle } from '@kuruttina/message-templates/portable';
import { WarningIcon } from '../../../../../components/icons';
import { errorText } from '../../../../../lib/error-messages';
import type { BundleReport, BundleSummary, TemplateErrorCode } from '../../../../../lib/templates-api';

type PendingItem = BundleReport['pending'][number];

const MAX_PENDING_SHOWN = 6;

/** Resumo e pendências de um pacote já lido, para a aba Exportar (a importação recebe o mesmo formato do servidor). */
function describeBundle(bundle: Bundle): { summary: BundleSummary; pending: PendingItem[] } {
  const pending: PendingItem[] = [];
  for (const button of bundle.buttons) {
    for (const fn of button.functions) if (fn.config.pending === true) pending.push({ kind: 'button', component: button.name, type: fn.type });
  }
  for (const select of bundle.selects) {
    for (const option of select.options) {
      for (const fn of option.functions) if (fn.config.pending === true) pending.push({ kind: 'select', component: select.name, option: option.label, type: fn.type });
    }
  }
  return { summary: { templates: bundle.templates.map((template) => template.name), buttons: bundle.buttons.length, selects: bundle.selects.length }, pending };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function functionLabel(type: string): string {
  return Object.hasOwn(CUSTOM_FUNCTION_TYPES, type) ? (CUSTOM_FUNCTION_TYPES[type]?.label ?? type) : type;
}

function pendingPlace(item: PendingItem): string {
  return item.kind === 'button' ? `no botão “${item.component}”` : `no menu “${item.component}”, opção “${item.option ?? ''}”`;
}

/** "O que será criado" e "Ficará sem configurar", com o que mudou de nome ou saiu do texto quando é uma importação. */
function BundleSummaryView({ summary, pending, report }: { summary: BundleSummary; pending: PendingItem[]; report?: BundleReport }) {
  const shown = pending.slice(0, MAX_PENDING_SHOWN);
  const more = pending.length - shown.length;
  const notes: string[] = [];
  if (report !== undefined) {
    if (report.renamed.length > 0) notes.push(`Mudaram de nome porque já existiam no destino: ${report.renamed.map((item) => `“${item.from}” → “${item.to}”`).join(', ')}.`);
    if (report.emojisRemoved > 0) notes.push(`${plural(report.emojisRemoved, 'emoji de outro servidor foi retirado', 'emojis de outros servidores foram retirados')} dos botões e menus.`);
    if (report.mentionsRemoved > 0) notes.push(`${plural(report.mentionsRemoved, 'menção a cargo, canal ou usuário foi retirada', 'menções a cargos, canais ou usuários foram retiradas')} do texto.`);
  }
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex flex-col gap-1 rounded-[12px] border border-border p-4 text-[13px] leading-snug text-muted">
        <span className="font-semibold text-text">O que será criado</span>
        <span>{plural(summary.templates.length, 'modelo de mensagem', 'modelos de mensagem')}: {summary.templates.join(', ')}</span>
        {summary.buttons > 0 ? <span>{plural(summary.buttons, 'botão', 'botões')}</span> : null}
        {summary.selects > 0 ? <span>{plural(summary.selects, 'menu', 'menus')}</span> : null}
      </div>
      {pending.length > 0 ? (
        <div role="note" className="flex flex-col gap-2 rounded-[12px] border border-border p-4 text-[13px] leading-snug text-muted">
          <span className="font-semibold text-text">Ficará sem configurar</span>
          <ul className="flex flex-col gap-1.5">
            {shown.map((item, index) => (
              <li key={`${index}-${item.component}-${item.type}`} className="flex gap-2">
                <WarningIcon className="mt-0.5 size-4 shrink-0 text-warning" />
                <span><b className="font-semibold text-text">{functionLabel(item.type)}</b> {pendingPlace(item)}.</span>
              </li>
            ))}
            {more > 0 ? <li>e mais {more}.</li> : null}
          </ul>
          <span>Os botões e menus são criados e continuam na mensagem, mas só funcionam depois de configurados em Components.</span>
        </div>
      ) : null}
      {notes.map((note) => <p key={note} className="text-[13px] text-muted">{note}</p>)}
    </div>
  );
}

/** Frase de cada erro de exportar e importar; o resto cai nas frases comuns do painel. */
function bundleErrorMessage(error: TemplateErrorCode): string {
  return errorText(error, {
    duplicate: 'Já existe um modelo com esse nome no servidor de destino. Escolha outro nome.',
    invalid_name: 'Esse nome não é válido. Use letras minúsculas, números, _ e -, até 32 caracteres.',
    quota: 'O servidor de destino atingiu o limite de modelos ou de Components. Apague algum e tente de novo.',
    invalid_format: 'Esse arquivo não é um modelo exportado válido. Escolha outro arquivo.',
    invalid_json: 'Esse arquivo não é um modelo exportado válido. Escolha outro arquivo.',
    invalid_template: 'Esse arquivo não é um modelo exportado válido. Escolha outro arquivo.',
    too_large: 'Esse modelo, com tudo que ele usa, é grande demais para um arquivo só.',
    unsupported_version: 'Esse arquivo foi criado por uma versão que não é suportada. Exporte o modelo de novo e tente outra vez.',
    not_found: 'Você não administra o servidor de destino, ou o modelo não existe mais.',
    conflict: 'Algo mudou no servidor de destino durante a operação. Tente de novo.',
    validation: 'O conteúdo do modelo não é válido neste servidor.',
  });
}

export { BundleSummaryView, bundleErrorMessage, describeBundle };
