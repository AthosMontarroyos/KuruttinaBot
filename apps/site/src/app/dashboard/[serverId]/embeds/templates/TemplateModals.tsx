'use client';

import { useMemo, useState } from 'react';
import { validateWebhookIdentity, WEBHOOK_AVATAR_URL_MAX, WEBHOOK_NAME_MAX } from '@kuruttina/message-templates/webhook';
import { ConfirmDialog } from '../../../../../components/ConfirmDialog';
import { WarningIcon } from '../../../../../components/icons';
import { MessagePreview } from '../../../../../components/message-editor/MessageEditor';
import { ChannelSelect } from '../../../../../components/selectors/ChannelSelect';
import { SwitchField } from '../../../../../components/Switch';
import { errorText } from '../../../../../lib/error-messages';
import { card, outlineButton, SaveButton } from '../../../ui';
import { requestDelivery, type TemplateErrorCode } from '../../../../../lib/templates-api';
import { ErrorMessage } from '../../../../../components/ErrorMessage';

type FolderForm = { name: string; error: string | null; submitting: boolean };

function NewFolderForm({
  form,
  onChange,
  onSubmit,
  onCancel,
}: {
  form: FolderForm;
  onChange: (name: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className={`${card} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="new-folder-name">Nome da nova pasta</label>
        <input
          id="new-folder-name"
          autoFocus
          className="min-h-9 flex-1 rounded-[10px] border border-control bg-transparent px-3 text-sm"
          type="text"
          value={form.name}
          onChange={(event) => onChange(event.target.value)}
        />
        <SaveButton saving={form.submitting} savingLabel="Criando…" onClick={onSubmit}>Criar pasta</SaveButton>
        <button className={outlineButton} type="button" onClick={onCancel}>Cancelar</button>
      </div>
      {form.error ? <ErrorMessage message={form.error} /> : null}
    </div>
  );
}

function RenameFolderForm({
  folderId,
  form,
  onChange,
  onSubmit,
  onCancel,
}: {
  folderId: number;
  form: FolderForm;
  onChange: (name: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`rename-folder-${folderId}`}>Nome da pasta</label>
      <input
        id={`rename-folder-${folderId}`}
        autoFocus
        className="min-h-9 flex-1 rounded-[10px] border border-control bg-transparent px-3 text-sm"
        type="text"
        value={form.name}
        onChange={(event) => onChange(event.target.value)}
      />
      <SaveButton saving={form.submitting} onClick={onSubmit}>Salvar</SaveButton>
      <button className={outlineButton} type="button" onClick={onCancel}>Cancelar</button>
      {form.error ? <div className="w-full"><ErrorMessage message={form.error} /></div> : null}
    </div>
  );
}

function DeleteFolderDialog({
  name,
  error,
  deleting,
  onConfirm,
  onCancel,
}: {
  name: string;
  error: string | null;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      titleId="delete-folder-title"
      title={`Apagar a pasta “${name}”?`}
      description="Os modelos dessa pasta passam para “Sem pasta”. Essa ação não pode ser desfeita."
      error={error}
      busy={deleting}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

const WEBHOOK_NAME_HINT = `De 1 a ${WEBHOOK_NAME_MAX} caracteres, sem "clyde", "discord" nem variáveis.`;
const WEBHOOK_AVATAR_HINT = 'Use um link https:// de imagem (png, jpg, webp ou gif), sem variáveis.';

function deliveryErrorMessage(error: TemplateErrorCode): string {
  return errorText(error, {
    invalid_channel_id: 'Escolha um canal.',
    invalid_channel: 'Esse canal não existe mais neste servidor. Escolha outro.',
    bot_not_in_guild: 'A Kuruttina não está mais neste servidor.',
    invalid_webhook_name: WEBHOOK_NAME_HINT,
    invalid_webhook_avatar: WEBHOOK_AVATAR_HINT,
    not_found: 'Esse modelo de mensagem não existe mais.',
    quota: 'Este servidor tem muitos envios pendentes. Aguarde ou tente mais tarde.',
  });
}

const fieldClass = 'min-h-11 rounded-[10px] border border-control bg-transparent px-3 text-sm';

/** Opção de envio por webhook: nome, foto e prévia do perfil. Os valores valem só para este envio. */
function WebhookOptions({
  name,
  avatarUrl,
  onName,
  onAvatarUrl,
  contentJson,
  disabled,
}: {
  name: string;
  avatarUrl: string;
  onName: (value: string) => void;
  onAvatarUrl: (value: string) => void;
  contentJson: string;
  disabled: boolean;
}) {
  const checked = validateWebhookIdentity({ name, avatarUrl });
  const nameError = name.trim() !== '' && !checked.ok && checked.code === 'invalid_webhook_name';
  const avatarError = avatarUrl.trim() !== '' && !checked.ok && checked.code === 'invalid_webhook_avatar';
  // A foto só é carregada depois de passar na validação; antes disso a prévia mostra a inicial do nome.
  const profile = useMemo(
    () => ({ name: name.trim() === '' ? 'Nome do webhook' : name.trim(), avatarUrl: checked.ok ? checked.value.avatarUrl : null }),
    [name, checked],
  );
  const content = useMemo<unknown>(() => {
    try { return JSON.parse(contentJson); } catch { return null; }
  }, [contentJson]);

  return (
    <div className="flex flex-col gap-4 rounded-[12px] border border-border p-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="webhook-name" className="text-sm font-medium">Nome do webhook</label>
        <input
          id="webhook-name"
          className={fieldClass}
          type="text"
          maxLength={WEBHOOK_NAME_MAX + 20}
          value={name}
          disabled={disabled}
          aria-invalid={nameError}
          aria-describedby="webhook-name-hint"
          onChange={(event) => onName(event.target.value)}
        />
        <p id="webhook-name-hint" className={`text-[13px] ${nameError ? 'text-danger' : 'text-muted'}`}>{WEBHOOK_NAME_HINT}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="webhook-avatar" className="text-sm font-medium">Foto (link da imagem)</label>
        <input
          id="webhook-avatar"
          className={fieldClass}
          type="url"
          maxLength={WEBHOOK_AVATAR_URL_MAX + 100}
          value={avatarUrl}
          disabled={disabled}
          aria-invalid={avatarError}
          aria-describedby="webhook-avatar-hint"
          onChange={(event) => onAvatarUrl(event.target.value)}
        />
        <p id="webhook-avatar-hint" className={`text-[13px] ${avatarError ? 'text-danger' : 'text-muted'}`}>
          {avatarError ? WEBHOOK_AVATAR_HINT : 'Opcional. Só links https:// de imagem (png, jpg, webp ou gif), sem variáveis. O Discord baixa a imagem desse link: use só fontes em que você confia. O bot não confere o conteúdo.'}
        </p>
      </div>
      {content !== null ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Prévia do perfil</span>
          <MessagePreview content={content} profile={profile} />
          <p className="text-[13px] text-muted">A prévia muda conforme você digita o nome e o link. Sem foto válida, o Discord mostra a foto padrão.</p>
        </div>
      ) : null}
      <div role="note" className="flex items-start gap-3 rounded-[10px] border border-control px-3.5 py-3">
        <WarningIcon className="mt-0.5 size-5 shrink-0" />
        <p className="text-sm leading-[1.45]">
          <strong className="font-semibold">O bot não consegue gerenciar esta mensagem.</strong>{' '}
          Mensagens enviadas por webhook não podem ser editadas nem apagadas pelo bot depois de enviadas. O bot precisa da permissão Gerenciar webhooks no canal.
        </p>
      </div>
    </div>
  );
}

/** Aba "Enviar" do editor: manda a versão salva do modelo a um canal, como o bot ou por webhook. */
function SendPanel({
  guildId,
  templateName,
  unsaved,
  contentJson,
}: {
  guildId: string;
  templateName: string | null;
  unsaved: boolean;
  /** Conteúdo salvo do modelo, o mesmo que o bot envia; a prévia do perfil do webhook mostra ele, não o rascunho. */
  contentJson: string;
}) {
  const [channelId, setChannelId] = useState('');
  const [asWebhook, setAsWebhook] = useState(false);
  const [webhookName, setWebhookName] = useState('');
  const [webhookAvatar, setWebhookAvatar] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (templateName === null) return <p className="text-sm text-muted">Salve o modelo para poder enviá-lo a um canal.</p>;

  const send = async () => {
    setError(null);
    setSuccess(null);
    let webhook: { name: string; avatarUrl: string | null } | undefined;
    if (asWebhook) {
      const checked = validateWebhookIdentity({ name: webhookName, avatarUrl: webhookAvatar });
      if (!checked.ok) {
        setError(deliveryErrorMessage(checked.code));
        return;
      }
      webhook = checked.value;
    }
    setSubmitting(true);
    const result = await requestDelivery(guildId, templateName, channelId.trim(), webhook);
    setSubmitting(false);
    if (result.ok) setSuccess('Pedido de envio registrado. Pode levar alguns instantes.');
    else setError(deliveryErrorMessage(result.error));
  };

  return (
    <div className="flex flex-col gap-3">
      {unsaved ? <p className="text-sm text-muted">Há alterações não salvas: o envio usa a versão salva do modelo.</p> : null}
      <ChannelSelect guildId={guildId} value={channelId} onChange={setChannelId} disabled={submitting} />
      <SwitchField
        boxed
        label="Enviar como webhook"
        description="Escolha o nome e a foto que aparecem nesta mensagem, só neste envio."
        checked={asWebhook}
        onChange={setAsWebhook}
        disabled={submitting}
      />
      {asWebhook ? (
        <WebhookOptions
          name={webhookName}
          avatarUrl={webhookAvatar}
          onName={setWebhookName}
          onAvatarUrl={setWebhookAvatar}
          contentJson={contentJson}
          disabled={submitting}
        />
      ) : null}
      {error ? <ErrorMessage message={error} /> : null}
      {success ? <p className="text-sm text-muted">{success}</p> : null}
      <div>
        <SaveButton saving={submitting} savingLabel="Enviando…" onClick={() => void send()}>Enviar</SaveButton>
      </div>
    </div>
  );
}

function DeleteTemplateDialog({
  name,
  error,
  deleting,
  onConfirm,
  onCancel,
}: {
  name: string;
  error: string | null;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      titleId="delete-template-title"
      title={`Apagar “${name}”?`}
      description="Essa ação não pode ser desfeita."
      error={error}
      busy={deleting}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

export { DeleteFolderDialog, DeleteTemplateDialog, NewFolderForm, RenameFolderForm, SendPanel };
