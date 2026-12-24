'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageEditor } from '../../../../../components/message-editor/MessageEditor';
import { SegmentedControl } from '../../../../../components/SegmentedControl';
import { ChannelSelect } from '../../../../../components/selectors/ChannelSelect';
import { TemplateSelect } from '../../../../../components/selectors/TemplateSelect';
import { ConfirmDialog } from '../../../../../components/ConfirmDialog';
import { ErrorMessage } from '../../../../../components/ErrorMessage';
import { useFloatingNotice } from '../../../../../components/FloatingNotice';
import { getTemplate } from '../../../../../lib/templates-api';
import { getSent, getSentEdit, listSent, requestSentDelete, requestSentEdit, type SentFilters, type SentMessage } from '../../../../../lib/sent-api';
import { card, compactDangerIconButton, compactOutlineButton, compactPrimaryButton, outlineButton, SaveButton, StatusSkeleton, TrashIcon } from '../../../ui';

type Kind = 'all' | 'bot' | 'webhook';
type Editing = { id: number; name: string; contentJson: string | null; error: string | null };

const EDIT_POLL_MS = 1000;
const EDIT_POLL_LIMIT = 30;

const loadErrors: Record<string, string> = {
  unauthenticated: 'Sua sessão expirou. Entre de novo para continuar.',
  bot_not_in_guild: 'A Kuruttina não está neste servidor.',
  unavailable: 'Não consegui carregar agora. Tente de novo em instantes.',
};

const deliveryErrors: Record<string, string> = {
  channel_not_found: 'O canal não existe mais.',
  missing_permission: 'A Kuruttina não tem permissão para enviar nesse canal.',
  requester_missing_permission: 'Quem pediu o envio não tinha permissão de ver ou escrever no canal.',
  template_not_found: 'O modelo foi apagado antes do envio.',
  render_failed: 'Não deu para montar a mensagem.',
  wrong_guild: 'O canal não é deste servidor.',
  not_text_channel: 'O canal não aceita mensagens de texto.',
  requester_not_found: 'Quem pediu o envio não está mais no servidor.',
  webhook_missing_permission: 'A Kuruttina precisa da permissão Gerenciar webhooks nesse canal.',
  webhook_unsupported_channel: 'Esse canal não aceita webhook.',
  webhook_failed: 'O Discord recusou o envio por webhook.',
  unknown_outcome: 'Não deu para confirmar se foi enviada. Confira o canal no Discord.',
};

const editErrors: Record<string, string> = {
  webhook_gone: 'O webhook que enviou essa mensagem foi apagado ou trocado. Ela não pode mais ser editada.',
  message_not_found: 'A mensagem foi apagada no Discord.',
  requester_missing_permission: 'Você não tem permissão de ver e escrever nesse canal.',
  missing_permission: 'A Kuruttina não tem permissão para editar nesse canal.',
  not_editable: 'Essa mensagem não pode ser editada.',
  invalid_template: 'O conteúdo não é válido.',
  render_failed: 'Não deu para montar a mensagem.',
  unknown_outcome: 'Não deu para confirmar se a edição foi aplicada. Confira a mensagem no Discord.',
  edit_failed: 'O Discord recusou a edição.',
};

const deleteErrors: Record<string, string> = {
  webhook_gone: 'O webhook que enviou essa mensagem foi apagado ou trocado. Apague a mensagem direto no Discord.',
  requester_missing_permission: 'Você não tem permissão de ver e escrever nesse canal.',
  missing_permission: 'A Kuruttina não tem permissão para apagar nesse canal.',
  webhook_missing_permission: 'A Kuruttina precisa da permissão Gerenciar webhooks nesse canal.',
  channel_not_found: 'O canal não existe mais.',
  not_text_channel: 'O canal não aceita mensagens de texto.',
  wrong_guild: 'O canal não é deste servidor.',
  requester_not_found: 'Você não está mais neste servidor.',
  webhook_unsupported_channel: 'Esse canal não aceita webhook.',
  webhook_failed: 'O Discord recusou apagar por webhook.',
  message_not_found: 'A mensagem já tinha sido apagada no Discord.',
  not_editable: 'Essa mensagem não pode ser apagada por aqui.',
  edit_failed: 'O Discord recusou apagar a mensagem.',
  unknown_outcome: 'Não deu para confirmar se a mensagem foi apagada. Confira o canal no Discord.',
  quota: 'Há pedidos demais na fila. Espere um pouco e tente de novo.',
  not_found: 'Essa mensagem não existe mais na lista.',
  unauthenticated: loadErrors.unauthenticated ?? '',
};

const saveErrors: Record<string, string> = {
  invalid_json: 'O conteúdo não é válido.',
  invalid_content: 'O conteúdo não é válido.',
  invalid_component: 'Todo botão ou menu novo precisa de um Component, e ele precisa existir. Escolha um para cada botão ou menu.',
  not_editable: editErrors.not_editable ?? '',
  not_found: 'Essa mensagem não existe mais na lista.',
  quota: 'Há edições demais na fila. Espere um pouco e tente de novo.',
  unauthenticated: loadErrors.unauthenticated ?? '',
};

const timeFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : timeFormat.format(date);
}

function Pill({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'danger' }) {
  const color = tone === 'danger' ? 'border-danger text-danger' : 'border-border text-muted';
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${color}`}>{children}</span>;
}

function Row({ item, onEdit, onDelete }: { item: SentMessage; onEdit: (item: SentMessage) => void; onDelete: (item: SentMessage) => void }) {
  const failed = item.status === 'failed';
  const waiting = item.status === 'pending' || item.status === 'sending';
  return (
    <li className={`${card} flex flex-wrap items-center gap-3 px-4 py-3`}>
      {item.webhook?.avatarUrl ? <img className="size-10 rounded-full" src={item.webhook.avatarUrl} alt="" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold">{item.webhook ? item.webhook.name : 'Kuruttina'}</span>
          <Pill>{item.webhook ? 'Webhook' : 'Bot'}</Pill>
          <Pill>{item.templateName}</Pill>
          {failed ? <Pill tone="danger">Falhou</Pill> : null}
          {waiting ? <Pill>Enviando</Pill> : null}
          {item.editedAt ? <Pill>Editada</Pill> : null}
        </div>
        <p className="text-[13px] text-muted">
          {item.channelName ? `#${item.channelName}` : 'Canal removido'} · {when(item.deliveredAt ?? item.createdAt)}
          {item.requestedByName ? ` · pedido por ${item.requestedByName}` : ''}
        </p>
        {failed && item.error ? <p className="text-[13px] text-danger">{deliveryErrors[item.error] ?? 'Não foi possível enviar.'}</p> : null}
      </div>
      <div className="flex gap-2">
        {item.editable ? (
          <button className={compactPrimaryButton} type="button" onClick={() => onEdit(item)}>Editar</button>
        ) : null}
        {item.link ? (
          <a className={compactOutlineButton} href={item.link} target="_blank" rel="noopener noreferrer">Abrir no Discord</a>
        ) : null}
        {item.editable ? (
          <button className={compactDangerIconButton} type="button" aria-label={`Apagar mensagem de ${item.templateName}`} title="Apagar" onClick={() => onDelete(item)}>
            <TrashIcon />
          </button>
        ) : null}
      </div>
    </li>
  );
}

function EditCard({ guildId, editing, onClose, onSaved }: { guildId: string; editing: Editing; onClose: () => void; onSaved: () => void }) {
  const [json, setJson] = useState(editing.contentJson ?? '');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(false);
  // Muda quando o conteúdo é trocado de fora (Sincronizar), para o editor recomeçar com ele.
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(editing.error);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** Traz o estado atual do modelo para o editor; só vai ao Discord quando a pessoa salva. */
  async function sync() {
    setSyncing(true);
    setError(null);
    const result = await getTemplate(guildId, editing.name);
    if (!alive.current) return;
    setSyncing(false);
    if (!result.ok) {
      setError(result.error === 'not_found' ? 'O modelo não existe mais.' : 'Não consegui buscar o modelo agora.');
      return;
    }
    setJson(JSON.stringify(result.data.content));
    setRevision((current) => current + 1);
    setSynced(true);
  }

  async function save() {
    setSaving(true);
    setError(null);
    const queued = await requestSentEdit(guildId, editing.id, json);
    if (!queued.ok) {
      setSaving(false);
      setError(saveErrors[queued.error] ?? 'Não consegui salvar agora.');
      return;
    }
    for (let attempt = 0; attempt < EDIT_POLL_LIMIT && alive.current; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, EDIT_POLL_MS));
      if (!alive.current) return;
      const state = await getSentEdit(guildId, editing.id, queued.data.id);
      if (!state.ok) continue;
      if (state.data.status === 'applied') {
        setSaving(false);
        onSaved();
        return;
      }
      if (state.data.status === 'failed') {
        setSaving(false);
        setError(editErrors[state.data.error ?? ''] ?? 'Não foi possível editar a mensagem.');
        return;
      }
    }
    if (alive.current) {
      setSaving(false);
      setError('A edição está demorando. Confira a mensagem no Discord daqui a pouco.');
    }
  }

  return (
    <div className={`${card} flex flex-col gap-4 p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">Editar mensagem enviada</h2>
        <button className={outlineButton} type="button" onClick={onClose}>Fechar</button>
      </div>
      <p className="text-[13px] text-muted">
        Ao salvar, a mensagem de “{editing.name}” é editada no Discord. Mudar botões e menus vale só para esta mensagem e não altera o modelo.{' '}
        O nome e a foto do webhook não mudam.
      </p>
      {editing.contentJson === null ? (
        error ? null : <StatusSkeleton label="Carregando mensagem" rows={['h-40']} />
      ) : (
        <MessageEditor key={revision} initialJson={json} onChange={setJson} allowJson={false} />
      )}
      {error ? <ErrorMessage message={error} /> : null}
      {editing.contentJson !== null ? (
        <div className="flex gap-3">
          <SaveButton saving={saving} savingLabel="Salvando no Discord" onClick={() => void save()}>Salvar no Discord</SaveButton>
          <button className={outlineButton} type="button" disabled={saving || syncing} onClick={() => void sync()}>
            {syncing ? 'Buscando o modelo…' : 'Sincronizar com o modelo'}
          </button>
          <button className={outlineButton} type="button" onClick={onClose}>Cancelar</button>
        </div>
      ) : null}
      {synced ? <p className="text-[13px] text-muted">O editor agora mostra o modelo como está salvo, com botões e menus. O que você tinha mudado à mão foi substituído. Nada vai para o Discord até você salvar.</p> : null}
    </div>
  );
}

function SentView({ guildId }: { guildId: string }) {
  const [template, setTemplate] = useState('');
  const [channel, setChannel] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [items, setItems] = useState<SentMessage[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SentMessage | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const notice = useFloatingNotice();
  const seq = useRef(0);

  const filters = useCallback((): SentFilters => ({
    ...(template ? { template } : {}),
    ...(channel ? { channel } : {}),
    ...(kind !== 'all' ? { kind } : {}),
  }), [template, channel, kind]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setItems(null);
    setError(null);
    const result = await listSent(guildId, filters());
    if (mine !== seq.current) return;
    if (!result.ok) {
      setError(loadErrors[result.error] ?? 'Não consegui carregar as mensagens.');
      return;
    }
    setItems(result.data.items);
    setNext(result.data.nextBefore);
  }, [guildId, filters]);

  useEffect(() => { void load(); }, [load]);

  async function loadMore() {
    if (next === null || items === null) return;
    setMore(true);
    const result = await listSent(guildId, filters(), next);
    setMore(false);
    if (!result.ok) {
      setError(loadErrors[result.error] ?? 'Não consegui carregar mais mensagens.');
      return;
    }
    setItems((current) => [...(current ?? []), ...result.data.items]);
    setNext(result.data.nextBefore);
  }

  /** Pede ao bot para apagar a mensagem no Discord e espera o resultado; apagada, ela sai da lista. */
  async function confirmDelete() {
    if (deleteTarget === null) return;
    const target = deleteTarget;
    setDeleting(true);
    setDeleteError(null);
    const queued = await requestSentDelete(guildId, target.id);
    if (!queued.ok) {
      setDeleting(false);
      setDeleteError(deleteErrors[queued.error] ?? 'Não consegui apagar agora.');
      return;
    }
    for (let attempt = 0; attempt < EDIT_POLL_LIMIT; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, EDIT_POLL_MS));
      const state = await getSentEdit(guildId, target.id, queued.data.id);
      if (!state.ok) continue;
      if (state.data.status === 'applied') {
        setDeleting(false);
        setDeleteTarget(null);
        setItems((current) => current?.filter((item) => item.id !== target.id) ?? current);
        notice.show('Mensagem apagada no Discord.');
        return;
      }
      if (state.data.status === 'failed') {
        setDeleting(false);
        setDeleteError(deleteErrors[state.data.error ?? ''] ?? 'Não foi possível apagar a mensagem.');
        return;
      }
    }
    setDeleting(false);
    setDeleteError('Apagar está demorando. Confira a mensagem no Discord daqui a pouco.');
  }

  async function openEdit(item: SentMessage) {
    setEditing({ id: item.id, name: item.templateName, contentJson: null, error: null });
    const result = await getSent(guildId, item.id);
    if (!result.ok) {
      setEditing({ id: item.id, name: item.templateName, contentJson: null, error: saveErrors[result.error] ?? 'Não consegui abrir a mensagem.' });
      return;
    }
    setEditing({ id: item.id, name: item.templateName, contentJson: JSON.stringify(result.data.content), error: null });
  }

  if (editing) {
    return (
      <>
        <EditCard
          key={`${editing.id}-${editing.contentJson === null ? 'carregando' : 'pronto'}`}
          guildId={guildId}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); notice.show('Mensagem editada no Discord.'); void load(); }}
        />
        {notice.element}
      </>
    );
  }

  return (
    <>
      <h2 className="text-[22px] font-semibold">Enviadas</h2>
      <p className="text-[13px] text-muted">
        Aparecem aqui os painéis e mensagens enviados pela aba Enviar dos seus modelos. Mensagens automáticas, como entrada e saída, não entram.
      </p>
      <div className={`${card} flex flex-wrap items-end gap-4 p-4`}>
        <div className="min-w-48 flex-1">
          <TemplateSelect guildId={guildId} label="Modelo" placeholder="Todos" value={template} onChange={setTemplate} />
        </div>
        <div className="min-w-48 flex-1">
          <ChannelSelect guildId={guildId} label="Canal" placeholder="Todos" value={channel} onChange={setChannel} />
        </div>
        <SegmentedControl<Kind>
          label="Enviada como"
          size="sm"
          options={[{ value: 'all', label: 'Todas' }, { value: 'bot', label: 'Bot' }, { value: 'webhook', label: 'Webhook' }]}
          value={kind}
          onChange={setKind}
        />
      </div>
      {error ? <ErrorMessage message={error} /> : null}
      {deleteTarget ? (
        <ConfirmDialog
          titleId="delete-sent-title"
          title={`Apagar a mensagem de “${deleteTarget.templateName}”?`}
          description={`A mensagem${deleteTarget.channelName ? ` em #${deleteTarget.channelName}` : ''} é apagada no Discord e sai desta lista. Essa ação não pode ser desfeita.`}
          error={deleteError}
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => { if (!deleting) setDeleteTarget(null); }}
        />
      ) : null}
      {items === null ? (
        error ? null : <StatusSkeleton label="Carregando mensagens" rows={['h-16', 'h-16', 'h-16']} />
      ) : items.length === 0 ? (
        <p className={`${card} p-5 text-sm text-muted`}>Nada enviado ainda por aqui. Envie um modelo pela aba Enviar e ele aparece nesta lista.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => <Row key={item.id} item={item} onEdit={(picked) => void openEdit(picked)} onDelete={(picked) => { setDeleteError(null); setDeleteTarget(picked); }} />)}
        </ul>
      )}
      {next !== null ? (
        <button className={`${outlineButton} self-start`} type="button" disabled={more} onClick={() => void loadMore()}>
          {more ? 'Carregando…' : 'Carregar mais'}
        </button>
      ) : null}
      {notice.element}
    </>
  );
}

export { SentView };
