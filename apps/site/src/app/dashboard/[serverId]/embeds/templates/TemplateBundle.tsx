'use client';

import { useEffect, useRef, useState } from 'react';
import { parseBundle } from '@kuruttina/message-templates/portable';
import { ErrorMessage } from '../../../../../components/ErrorMessage';
import { ArrowRightIcon, DownloadIcon, UploadIcon } from '../../../../../components/icons';
import { Modal } from '../../../../../components/Modal';
import { useSession } from '../../../../../lib/session';
import { fetchBundle, importBundle, transferBundle, type BundleOutcome } from '../../../../../lib/templates-api';
import { card, field, outlineButton, SaveButton, StatusSkeleton } from '../../../ui';
import { BundleSummaryView, bundleErrorMessage, describeBundle } from './BundleParts';

/** Mesma limpeza do campo de nome ao criar um modelo. */
function cleanName(value: string): string {
  return value.toLowerCase().replace(/\s+/gu, '-').replace(/[^a-z0-9_-]/gu, '');
}

const MAX_FILE_BYTES = 512 * 1024;

type Preview = { status: 'loading' } | { status: 'ready'; text: string; summary: ReturnType<typeof describeBundle>['summary']; pending: ReturnType<typeof describeBundle>['pending'] } | { status: 'error'; message: string };

/**
 * Seção "Exportar" da aba de mesmo nome: resumo do que vai no pacote, escolha de outro servidor da pessoa onde o bot está e os
 * botões de exportar direto ou baixar o arquivo. Sempre usa a versão salva do modelo.
 */
function ExportPanel({ guildId, templateName, unsaved }: { guildId: string; templateName: string | null; unsaved: boolean }) {
  const { session } = useSession();
  const destinations = (session?.guilds ?? []).filter((guild) => guild.id !== guildId && guild.botIn === true);
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [targetId, setTargetId] = useState<string | null>(null);
  const [targetName, setTargetName] = useState(templateName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const target = destinations.find((guild) => guild.id === targetId) ?? null;

  useEffect(() => {
    if (templateName === null) return;
    let alive = true;
    setPreview({ status: 'loading' });
    void fetchBundle(guildId, templateName).then((result) => {
      if (!alive) return;
      if (!result.ok) { setPreview({ status: 'error', message: bundleErrorMessage(result.error) }); return; }
      const parsed = parseBundle(result.data);
      if (!parsed.ok) { setPreview({ status: 'error', message: bundleErrorMessage('invalid_format') }); return; }
      setPreview({ status: 'ready', text: result.data, ...describeBundle(parsed.bundle) });
    });
    return () => { alive = false; };
  }, [guildId, templateName]);

  if (templateName === null) return <p className="text-sm text-muted">Salve o modelo para poder exportá-lo.</p>;

  const download = () => {
    if (preview.status !== 'ready') return;
    const url = URL.createObjectURL(new Blob([preview.text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${templateName}.kuruttina.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportToServer = async () => {
    if (target === null) return;
    setBusy(true);
    setError(null);
    setDone(null);
    const result = await transferBundle(guildId, templateName, target.id, targetName, false);
    setBusy(false);
    if (result.ok) setDone(`Modelo “${result.data.name}” exportado para ${target.name}.${result.data.report.pending.length > 0 ? ' Configure os botões e menus em Components no servidor de destino.' : ''}`);
    else setError(bundleErrorMessage(result.error));
  };

  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-base font-semibold">Exportar</h3>
      <p className="text-sm text-muted">Leva o modelo, os botões, os menus e os modelos que eles usam. A exportação usa a versão salva.</p>
      {unsaved ? <p className="text-sm text-muted">Há alterações não salvas: elas não entram na exportação.</p> : null}
      {preview.status === 'loading' ? <StatusSkeleton label="Montando o pacote" rows={['h-20']} /> : null}
      {preview.status === 'error' ? <ErrorMessage message={preview.message} /> : null}
      {preview.status === 'ready' ? <BundleSummaryView summary={preview.summary} pending={preview.pending} /> : null}

      <div className="flex flex-col gap-1.5">
        <span id="export-target-label" className="text-sm font-medium">Exportar para outro servidor</span>
        {destinations.length === 0 ? (
          <p className="text-[13px] text-muted">Nenhum outro servidor disponível: só aparecem servidores que você administra e onde o bot está.</p>
        ) : (
          <>
            <ul role="radiogroup" aria-labelledby="export-target-label" className="flex max-w-[520px] flex-col gap-2">
              {destinations.map((guild) => (
                <li key={guild.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={guild.id === targetId}
                    disabled={busy}
                    className={`flex min-h-[52px] w-full items-center gap-3 rounded-[12px] border bg-transparent px-3.5 text-left text-sm font-semibold ${guild.id === targetId ? 'border-2 border-accent-fg' : 'border-border hover:border-accent-fg'}`}
                    onClick={() => { setTargetId(guild.id); setDone(null); setError(null); }}
                  >
                    {guild.iconUrl ? <img src={guild.iconUrl} alt="" width={32} height={32} className="size-8 rounded-[10px] object-cover" /> : <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-[10px] border border-border bg-surface text-xs">{guild.name.slice(0, 2).toUpperCase()}</span>}
                    <span className="min-w-0 flex-1 truncate">{guild.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[13px] text-muted">Só aparecem servidores que você administra e onde o bot está.</p>
          </>
        )}
      </div>
      {destinations.length > 0 ? (
        <div className="flex max-w-[420px] flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor="export-target-name">Nome do modelo no destino</label>
          <input id="export-target-name" className={field} type="text" maxLength={32} value={targetName} disabled={busy} onChange={(event) => { setTargetName(cleanName(event.target.value)); setDone(null); setError(null); }} />
          <p className="text-[13px] text-muted">Use letras minúsculas, números, _ e -, até 32 caracteres.</p>
        </div>
      ) : null}
      {error ? <ErrorMessage message={error} /> : null}
      {done ? <p role="status" className="text-sm text-muted">{done}</p> : null}
      <div className="flex flex-wrap gap-3">
        {destinations.length > 0 ? (
          <SaveButton saving={busy} savingLabel="Exportando…" disabled={target === null || targetName === '' || preview.status !== 'ready'} onClick={() => void exportToServer()}>
            <ArrowRightIcon className="size-4" />{target ? `Exportar para ${target.name}` : 'Exportar para servidor'}
          </SaveButton>
        ) : null}
        <button type="button" className={`${outlineButton} gap-2`} disabled={preview.status !== 'ready' || busy} onClick={download}><DownloadIcon className="size-4" />Baixar arquivo</button>
      </div>
    </div>
  );
}

type ImportDialogProps = { guildId: string; onClose: () => void; onImported: (outcome: BundleOutcome) => void };

/** Diálogo "Importar modelo": arquivo, nome do modelo, o que será criado e o que ficará sem configurar. */
function ImportDialog({ guildId, onClose, onImported }: ImportDialogProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileJson, setFileJson] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [outcome, setOutcome] = useState<BundleOutcome | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  // Mostra o que a importação faria com o nome escolhido, sem gravar; refaz quando o nome muda.
  useEffect(() => {
    if (fileJson === null || name === '') { setOutcome(null); return; }
    let alive = true;
    setReading(true);
    const timer = window.setTimeout(() => {
      void importBundle(guildId, fileJson, name, true).then((result) => {
        if (!alive) return;
        setReading(false);
        if (result.ok) { setOutcome(result.data); setNameError(null); setError(null); return; }
        setOutcome(null);
        if (result.error === 'duplicate' || result.error === 'invalid_name') { setNameError(bundleErrorMessage(result.error)); setError(null); } else { setNameError(null); setError(bundleErrorMessage(result.error)); }
      });
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [guildId, fileJson, name]);

  const choose = async (file: File | undefined) => {
    if (file === undefined) return;
    setFileName(file.name);
    setOutcome(null);
    setFileJson(null);
    setError(null);
    setNameError(null);
    if (file.size > MAX_FILE_BYTES) { setError(bundleErrorMessage('too_large')); return; }
    const text = await file.text();
    const parsed = parseBundle(text);
    if (!parsed.ok) { setError(bundleErrorMessage(parsed.code === 'unsupported_version' ? 'unsupported_version' : 'invalid_format')); return; }
    setFileJson(text);
    setName(cleanName(parsed.bundle.templates[0]?.name ?? ''));
  };

  const confirm = async () => {
    if (fileJson === null) return;
    setBusy(true);
    setError(null);
    const result = await importBundle(guildId, fileJson, name, false);
    setBusy(false);
    if (result.ok) { onImported(result.data); return; }
    if (result.error === 'duplicate' || result.error === 'invalid_name') setNameError(bundleErrorMessage(result.error));
    else setError(bundleErrorMessage(result.error));
  };

  const close = () => { if (!busy) onClose(); };

  return (
    <Modal labelledBy="import-template-title" panelClassName={`${card} flex max-h-[90dvh] w-full max-w-[560px] flex-col gap-4 overflow-y-auto p-5`} onEscape={close} onBackdropClick={close}>
      <h2 id="import-template-title" className="text-lg font-semibold">Importar modelo</h2>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Arquivo do modelo</span>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={fileRef} id="import-template-file" type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Arquivo do modelo" onChange={(event) => void choose(event.target.files?.[0])} />
          <button type="button" className={outlineButton} disabled={busy} onClick={() => fileRef.current?.click()}>Escolher arquivo</button>
          <span className="min-w-0 truncate text-[13px] text-muted">{fileName ?? 'Nenhum arquivo escolhido'}</span>
        </div>
        <p className="text-[13px] text-muted">Use um arquivo .json exportado de um modelo.</p>
      </div>
      {fileJson !== null ? (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor="import-template-name">Nome do modelo</label>
          <input id="import-template-name" className={field} type="text" maxLength={32} value={name} disabled={busy} aria-invalid={nameError !== null} aria-describedby="import-template-name-hint" onChange={(event) => setName(cleanName(event.target.value))} />
          {nameError ? <p className="text-sm text-danger" role="alert">{nameError}</p> : null}
          <p id="import-template-name-hint" className="text-[13px] text-muted">Use letras minúsculas, números, _ e -, até 32 caracteres.</p>
        </div>
      ) : null}
      {reading && outcome === null ? <StatusSkeleton label="Lendo arquivo" rows={['h-20']} /> : null}
      {outcome ? <BundleSummaryView summary={outcome.summary} pending={outcome.report.pending} report={outcome.report} /> : null}
      {error ? <ErrorMessage message={error} /> : null}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className={outlineButton} disabled={busy} onClick={close}>Cancelar</button>
        <SaveButton saving={busy} savingLabel="Importando…" disabled={outcome === null || nameError !== null} onClick={() => void confirm()}>
          <UploadIcon className="size-4" />Importar modelo
        </SaveButton>
      </div>
    </Modal>
  );
}

export { ExportPanel, ImportDialog };
