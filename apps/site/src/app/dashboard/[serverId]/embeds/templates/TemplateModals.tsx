'use client';

import { useMemo, useState } from 'react';
import { validateWebhookIdentity, WEBHOOK_AVATAR_URL_MAX, WEBHOOK_NAME_MAX } from '@kuruttina/message-templates/webhook';
import { ConfirmDialog } from '../../../../../components/ConfirmDialog';
import { WarningIcon } from '../../../../../components/icons';
import { MessagePreview } from '../../../../../components/message-editor/MessageEditor';
import { ChannelSelect } from '../../../../../components/selectors/ChannelSelect';
import { SwitchField } from '../../../../../components/Switch';
import { errorText } from '../../../../../lib/error-messages';
import { field, SaveButton } from '../../../ui';
import { requestDelivery, type TemplateErrorCode } from '../../../../../lib/templates-api';
import { ErrorMessage } from '../../../../../components/ErrorMessage';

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

/** Webhook do modelo como está sendo editado. Salvo junto com o modelo; `enabled` desligado envia como o próprio bot. */
type WebhookDraft = { enabled: boolean; name: string; avatarUrl: string };

function emptyWebhookDraft(): WebhookDraft {
  return { enabled: false, name: '', avatarUrl: '' };
}

/** Rascunho a partir do que está salvo no modelo. */
function webhookDraftFrom(saved: { name: string; avatarUrl: string | null } | null): WebhookDraft {
  return saved === null ? emptyWebhookDraft() : { enabled: true, name: saved.name, avatarUrl: saved.avatarUrl ?? '' };
}

/** Texto que identifica o que está salvo, para saber se o rascunho mudou. Desligado vale sempre o mesmo. */
function webhookDraftKey(draft: WebhookDraft): string {
  return draft.enabled ? JSON.stringify([draft.name.trim(), draft.avatarUrl.trim()]) : '';
}

/** O que gravar no modelo: `null` (sem webhook), a identidade validada, ou o código do erro de validação. */
function webhookFromDraft(draft: WebhookDraft): { ok: true; webhook: { name: string; avatarUrl: string | null } | null } | { ok: false; error: TemplateErrorCode } {
  if (!draft.enabled) return { ok: true, webhook: null };
  const checked = validateWebhookIdentity({ name: draft.name, avatarUrl: draft.avatarUrl });
  return checked.ok ? { ok: true, webhook: checked.value } : { ok: false, error: checked.code };
}

/** Aba Webhook do editor: nome, foto e prévia do perfil. Ficam salvos no modelo e valem em todo envio dele. */
function WebhookPanel({
  draft,
  onChange,
  contentJson,
  disabled,
}: {
  draft: WebhookDraft;
  onChange: (next: WebhookDraft) => void;
  contentJson: string;
  disabled: boolean;
}) {
  const checked = validateWebhookIdentity({ name: draft.name, avatarUrl: draft.avatarUrl });
  const nameError = draft.name.trim() !== '' && !checked.ok && checked.code === 'invalid_webhook_name';
  const avatarError = draft.avatarUrl.trim() !== '' && !checked.ok && checked.code === 'invalid_webhook_avatar';
  // A foto só é carregada depois de passar na validação; antes disso a prévia mostra a inicial do nome.
  const profile = useMemo(
    () => ({ name: draft.name.trim() === '' ? 'Nome do webhook' : draft.name.trim(), avatarUrl: checked.ok ? checked.value.avatarUrl : null }),
    [draft.name, checked],
  );
  const content = useMemo<unknown>(() => {
    try { return JSON.parse(contentJson); } catch { return null; }
  }, [contentJson]);

  return (
    <div className="flex flex-col gap-3">
      <SwitchField
        boxed
        label="Enviar como webhook"
        description="Sempre que este modelo for enviado, o nome e a foto abaixo aparecem no lugar do bot. Fica salvo junto com o modelo."
        checked={draft.enabled}
        onChange={(enabled) => onChange({ ...draft, enabled })}
        disabled={disabled}
      />
      {draft.enabled ? (
        <div className="flex flex-col gap-4 rounded-[12px] border border-border p-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="webhook-name" className="text-sm font-medium">Nome do webhook</label>
            <input
              id="webhook-name"
              className={field}
              type="text"
              maxLength={WEBHOOK_NAME_MAX + 20}
              value={draft.name}
              disabled={disabled}
              aria-invalid={nameError}
              aria-describedby="webhook-name-hint"
              onChange={(event) => onChange({ ...draft, name: event.target.value })}
            />
            <p id="webhook-name-hint" className={`text-[13px] ${nameError ? 'text-danger' : 'text-muted'}`}>{WEBHOOK_NAME_HINT}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="webhook-avatar" className="text-sm font-medium">Foto (link da imagem)</label>
            <input
              id="webhook-avatar"
              className={field}
              type="url"
              maxLength={WEBHOOK_AVATAR_URL_MAX + 100}
              value={draft.avatarUrl}
              disabled={disabled}
              aria-invalid={avatarError}
              aria-describedby="webhook-avatar-hint"
              onChange={(event) => onChange({ ...draft, avatarUrl: event.target.value })}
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
              <strong className="font-semibold">Mensagens por webhook também podem ser editadas.</strong>{' '}
              Edite pela aba Enviadas, em Mensagens. A Kuruttina só edita os webhooks que ela mesma criou no canal. O bot precisa da permissão Gerenciar webhooks no canal.
            </p>
          </div>
          <div role="note" className="flex items-start gap-3 rounded-[10px] border border-control px-3.5 py-3">
            <WarningIcon className="mt-0.5 size-5 shrink-0" />
            <p className="text-sm leading-[1.45]">
              <strong className="font-semibold">O nome e a foto valem para os envios da aba Enviar.</strong>{' '}
              As respostas dos botões do modelo saem como o bot, e uma resposta que só quem clicou vê nunca sai por webhook.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Aba "Enviar" do editor: manda a versão salva do modelo a um canal, como o bot ou pelo webhook salvo no modelo. */
function SendPanel({
  guildId,
  templateName,
  unsaved,
  webhookName,
}: {
  guildId: string;
  templateName: string | null;
  unsaved: boolean;
  /** Nome do webhook salvo no modelo; `null` quando o modelo envia como o próprio bot. */
  webhookName: string | null;
}) {
  const [channelId, setChannelId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (templateName === null) return <p className="text-sm text-muted">Salve o modelo para poder enviá-lo a um canal.</p>;

  const send = async () => {
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    const result = await requestDelivery(guildId, templateName, channelId.trim());
    setSubmitting(false);
    if (result.ok) setSuccess('Pedido de envio registrado. Pode levar alguns instantes. Depois, ele aparece em Mensagens, na aba Enviadas.');
    else setError(deliveryErrorMessage(result.error));
  };

  return (
    <div className="flex flex-col gap-3">
      {unsaved ? <p className="text-sm text-muted">Há alterações não salvas: o envio usa a versão salva do modelo.</p> : null}
      <ChannelSelect guildId={guildId} value={channelId} onChange={setChannelId} disabled={submitting} />
      <p className="text-[13px] text-muted">
        {webhookName === null ? 'Será enviado como a Kuruttina.' : `Será enviado como webhook “${webhookName}”.`}
      </p>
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

export { DeleteFolderDialog, DeleteTemplateDialog, SendPanel, WebhookPanel, emptyWebhookDraft, webhookDraftFrom, webhookDraftKey, webhookFromDraft };
export type { WebhookDraft };
