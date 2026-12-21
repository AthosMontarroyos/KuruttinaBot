'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageTemplate } from '@kuruttina/message-templates';
import {
  DEFAULT_TICKET_MESSAGES,
  MAX_OPEN_PER_USER,
  MAX_STAFF_ROLES,
  NAME_PATTERN_MAX,
  renderTicketName,
  TICKET_MESSAGE_KINDS,
  TICKET_MESSAGE_VARIABLES,
  TICKET_TYPE_NAME_MAX,
  TICKET_VARIABLES,
  type TicketMode,
} from '@kuruttina/message-templates/ticket-config';
import { ErrorMessage } from '../../../../components/ErrorMessage';
import { MessageEditor, MessagePreview } from '../../../../components/message-editor/MessageEditor';
import { CategorySelect } from '../../../../components/selectors/CategorySelect';
import { ChannelSelect } from '../../../../components/selectors/ChannelSelect';
import { RoleMark } from '../../../../components/selectors/RoleMark';
import { listAssignableRoles } from '../../../../components/selectors/RoleSelect';
import { RoleMultiPicker } from '../../../../components/selectors/RoleMultiPicker';
import { TemplateSelect } from '../../../../components/selectors/TemplateSelect';
import { SegmentedControl } from '../../../../components/SegmentedControl';
import { SwitchField } from '../../../../components/Switch';
import { CloseIcon } from '../../../../components/icons';
import type { Role } from '../../../../lib/guild-api';
import { useFreshRoles } from '../../../../lib/fresh-roles';
import { card, compactOutlineButton, field, outlineButton, SaveButton } from '../../ui';
import { createTicketType, updateTicketType, type TicketFailure, type TicketMessageKind, type TicketTypeInput, type TicketTypeRecord } from './tickets-api';
import { describeTypeError, describeTypeIssue, type TypeFormField } from './type-issues';

/** Texto de cada mensagem do tipo (título, quando é postada e os botões que o bot acrescenta). */
const MESSAGE_META: Record<TicketMessageKind, { title: string; when: string; buttons: string | null }> = {
  welcome: { title: 'Boas-vindas', when: 'Postada quando o ticket abre.', buttons: 'O bot acrescenta Fechar e Assumir.' },
  close_confirm: { title: 'Confirmar fechamento', when: 'Só quem clicou vê.', buttons: 'O bot acrescenta Fechar, Fechar com motivo e Cancelar.' },
  closed: { title: 'Ticket fechado', when: 'Postada quando o ticket fecha.', buttons: 'O bot acrescenta Reabrir e Apagar, só para a staff.' },
  delete_confirm: { title: 'Confirmar exclusão', when: 'Só quem clicou vê.', buttons: 'O bot acrescenta Apagar e Cancelar.' },
  deleted: { title: 'Ticket apagado', when: 'Postada antes de apagar o canal.', buttons: null },
};

const SOURCE_OPTIONS = [
  { value: 'default', label: 'Modelo pronto' },
  { value: 'template', label: 'Mensagem existente' },
  { value: 'custom', label: 'Personalizada' },
] as const;
type MessageSource = (typeof SOURCE_OPTIONS)[number]['value'];

const MODE_OPTIONS: { value: TicketMode; label: string }[] = [
  { value: 'channel', label: 'Canal novo em uma categoria' },
  { value: 'thread', label: 'Tópico privado em um canal' },
];

const MAX_OPEN_OPTIONS = Array.from({ length: MAX_OPEN_PER_USER }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }));

/** Valores de exemplo da prévia das mensagens do tipo: o nome do tipo vem do formulário. */
function previewSample(typeName: string): Record<string, string> {
  const sample: Record<string, string> = { 'ticket.number': '0001', 'ticket.type': typeName.trim() || 'Suporte', 'ticket.opener': '@Luna', 'ticket.claimer': '@Marina', 'ticket.closer': '@Marina', 'ticket.channel': '#suporte0001' };
  const reason = TICKET_VARIABLES.find((variable) => variable.name === 'ticket.reason');
  if (reason) sample['ticket.reason'] = reason.example;
  return sample;
}

type MessageDraft = { source: MessageSource; template: string; /** JSON da mensagem personalizada (ou do modelo pronto, ao virar personalizada). */ json: string; revision: number };

type FormState = {
  name: string;
  enabled: boolean;
  mode: TicketMode;
  parentId: string;
  staffRoleIds: string[];
  namePattern: string;
  maxOpenPerUser: number;
  messages: Record<TicketMessageKind, MessageDraft>;
};

const defaultJson = (kind: TicketMessageKind) => JSON.stringify(DEFAULT_TICKET_MESSAGES[kind], null, 2);

function initialForm(type: TicketTypeRecord | null): FormState {
  const messages = Object.fromEntries(TICKET_MESSAGE_KINDS.map((kind) => {
    const source = type?.messages[kind] ?? { source: 'default' as const };
    const draft: MessageDraft = source.source === 'custom'
      ? { source: 'custom', template: '', json: JSON.stringify(source.content, null, 2), revision: 0 }
      : source.source === 'template'
        ? { source: 'template', template: source.template, json: defaultJson(kind), revision: 0 }
        : { source: 'default', template: '', json: defaultJson(kind), revision: 0 };
    return [kind, draft];
  })) as Record<TicketMessageKind, MessageDraft>;
  return {
    name: type?.name ?? '',
    enabled: type?.enabled ?? true,
    mode: type?.mode ?? 'channel',
    parentId: type?.parentId ?? '',
    staffRoleIds: type?.staffRoleIds ?? [],
    namePattern: type?.namePattern ?? '{tipo}{numero}',
    maxOpenPerUser: type?.maxOpenPerUser ?? 1,
    messages,
  };
}

type Errors = { fields: Partial<Record<TypeFormField, string>>; messages: Partial<Record<TicketMessageKind, string>>; form: string | null; conflict: boolean };
const noErrors: Errors = { fields: {}, messages: {}, form: null, conflict: false };

/** Monta o tipo como o servidor recebe. Só o JSON de mensagem personalizada é conferido aqui; o resto é do servidor. */
function buildInput(form: FormState): { ok: true; input: TicketTypeInput } | { ok: false; messages: Partial<Record<TicketMessageKind, string>> } {
  const messages = {} as TicketTypeInput['messages'];
  const errors: Partial<Record<TicketMessageKind, string>> = {};
  for (const kind of TICKET_MESSAGE_KINDS) {
    const draft = form.messages[kind];
    if (draft.source === 'default') messages[kind] = { source: 'default' };
    else if (draft.source === 'template') {
      if (draft.template === '') errors[kind] = 'Escolha uma mensagem de Mensagens.';
      else messages[kind] = { source: 'template', template: draft.template };
    } else {
      try {
        messages[kind] = { source: 'custom', content: JSON.parse(draft.json) as MessageTemplate };
      } catch {
        errors[kind] = 'O conteúdo precisa ser um JSON válido.';
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, messages: errors };
  return {
    ok: true,
    input: {
      name: form.name,
      enabled: form.enabled,
      mode: form.mode,
      parentId: form.parentId,
      staffRoleIds: form.staffRoleIds,
      namePattern: form.namePattern,
      maxOpenPerUser: form.maxOpenPerUser,
      messages,
    },
  };
}

/** Erros do servidor por campo; o que não é de campo vai ao rodapé do formulário. */
function readFailure(failure: TicketFailure): Errors {
  const errors: Errors = { fields: {}, messages: {}, form: null, conflict: false };
  if (failure.error === 'validation' && failure.issues) {
    for (const issue of failure.issues) {
      const described = describeTypeIssue(issue);
      if (described.field === 'messages' && described.kind) errors.messages[described.kind] = described.message;
      else if (described.field === 'messages') errors.form = described.message;
      else errors.fields[described.field] = described.message;
    }
    return errors;
  }
  if (failure.error === 'duplicate') errors.fields.name = 'Já existe um tipo com esse nome.';
  else errors.form = describeTypeError(failure.error);
  errors.conflict = failure.error === 'conflict';
  return errors;
}

type TypeFormProps = {
  guildId: string;
  /** Tipo sendo editado; `null` para um tipo novo. */
  type: TicketTypeRecord | null;
  /** Chamado quando o tipo foi salvo; a tela volta para a lista. */
  onSaved: () => void;
  onCancel: () => void;
  /** Recarrega a versão atual do tipo depois de um conflito de edição. */
  onReload: () => void;
};

type RoleAnchor = HTMLElement | null;

function TypeForm({ guildId, type, onSaved, onCancel, onReload }: TypeFormProps) {
  const [form, setForm] = useState<FormState>(() => initialForm(type));
  const [errors, setErrors] = useState<Errors>(noErrors);
  const [saving, setSaving] = useState(false);
  const [roleAnchor, setRoleAnchor] = useState<RoleAnchor>(null);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const patternRef = useRef<HTMLInputElement>(null);

  // Nomes dos cargos para os chips: a lista é a mesma do seletor (sem cargos gerenciados nem @everyone).
  useEffect(() => {
    void listAssignableRoles(guildId).then((result) => { if (result.ok) setRoles(result.items); });
  }, [guildId]);

  useFreshRoles(guildId, form.staffRoleIds, roles === null ? null : new Set(roles.map((role) => role.id)), (fresh) => setRoles(fresh.filter((role) => !role.managed)));

  const preview = useMemo(() => previewSample(form.name), [form.name]);
  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));
  const setDraft = (kind: TicketMessageKind, patch: Partial<MessageDraft>) => setForm((current) => ({
    ...current,
    messages: { ...current.messages, [kind]: { ...current.messages[kind], ...patch } },
  }));

  function changeMode(mode: TicketMode) {
    // Categoria e canal de texto são coisas diferentes: trocar o modo limpa o destino.
    update({ mode, parentId: '' });
  }

  function changeSource(kind: TicketMessageKind, source: MessageSource) {
    setDraft(kind, { source });
  }

  function restoreDefault(kind: TicketMessageKind) {
    setDraft(kind, { json: defaultJson(kind), revision: form.messages[kind].revision + 1 });
  }

  function insertToken(token: string) {
    const input = patternRef.current;
    const start = input?.selectionStart ?? form.namePattern.length;
    const end = input?.selectionEnd ?? start;
    const next = form.namePattern.slice(0, start) + token + form.namePattern.slice(end);
    update({ namePattern: next });
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function removeRole(roleId: string) {
    update({ staffRoleIds: form.staffRoleIds.filter((id) => id !== roleId) });
  }

  async function save() {
    const built = buildInput(form);
    if (!built.ok) {
      setErrors({ ...noErrors, messages: built.messages });
      return;
    }
    setSaving(true);
    setErrors(noErrors);
    const result = type
      ? await updateTicketType(guildId, type.id, type.version, built.input)
      : await createTicketType(guildId, built.input);
    setSaving(false);
    if (result.ok) {
      onSaved();
      return;
    }
    setErrors(readFailure(result));
  }

  const roleName = (id: string) => roles?.find((role) => role.id === id);
  const fieldError = (name: TypeFormField) => (errors.fields[name] ? <p role="alert" className="text-[13px] text-danger">{errors.fields[name]}</p> : null);
  const nameInvalid = errors.fields.namePattern !== undefined;
  const sample = renderTicketName(form.namePattern, { number: 1, typeName: form.name.trim() || 'Suporte', username: 'luna' });

  return (
    <div className="flex flex-col gap-6">
      <button className={`${outlineButton} self-start`} type="button" onClick={onCancel}>← Voltar a Tipos</button>
      <h2 className="text-[22px] font-semibold">{type ? `Editar tipo “${type.name}”` : 'Novo tipo de ticket'}</h2>

      <div className={`${card} flex flex-col gap-6 p-5`}>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor="ticket-type-name">Nome do tipo</label>
          <input
            id="ticket-type-name"
            className={field}
            type="text"
            maxLength={TICKET_TYPE_NAME_MAX}
            aria-describedby="ticket-type-name-hint"
            aria-invalid={errors.fields.name !== undefined}
            value={form.name}
            onChange={(event) => update({ name: event.target.value })}
          />
          <p id="ticket-type-name-hint" className="text-[13px] text-muted">{`De 1 a ${TICKET_TYPE_NAME_MAX} caracteres.`}</p>
          {fieldError('name')}
        </div>

        <SwitchField
          boxed
          label="Ativo"
          description="Desligado, o Component “Abrir ticket” não abre tickets deste tipo."
          checked={form.enabled}
          onChange={(enabled) => update({ enabled })}
        />

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Cargos de staff</span>
            <span className="text-[13px] text-muted">{`${form.staffRoleIds.length}/${MAX_STAFF_ROLES}`}</span>
          </div>
          <ul className="flex flex-wrap items-center gap-2">
            {form.staffRoleIds.map((roleId) => {
              const role = roleName(roleId);
              const name = role ? role.name : roles === null ? '…' : 'Cargo removido';
              return (
                <li key={roleId} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-control py-0.5 pl-2.5 pr-1 text-sm font-medium">
                  <RoleMark role={role} />
                  <span className="truncate">{name}</span>
                  <button type="button" className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:text-danger" aria-label={`Remover ${name}`} title="Remover" onClick={() => removeRole(roleId)}>
                    <CloseIcon className="size-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div>
            <button
              type="button"
              className={compactOutlineButton}
              aria-haspopup="dialog"
              disabled={form.staffRoleIds.length >= MAX_STAFF_ROLES}
              onClick={(event) => setRoleAnchor(event.currentTarget)}
            >
              Adicionar cargo
            </button>
          </div>
          <p className="text-[13px] text-muted">A staff é marcada pelo cargo quando o ticket abre. Ninguém é adicionado ao ticket automaticamente.</p>
          {fieldError('staffRoleIds')}
        </div>
        {roleAnchor ? (
          <RoleMultiPicker
            guildId={guildId}
            anchor={roleAnchor}
            value={form.staffRoleIds}
            onChange={(staffRoleIds) => update({ staffRoleIds })}
            onClose={() => setRoleAnchor(null)}
            label="Cargos de staff"
            max={MAX_STAFF_ROLES}
          />
        ) : null}

        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium">Onde abrir</span>
          <SegmentedControl label="Onde abrir" size="sm" options={MODE_OPTIONS} value={form.mode} onChange={changeMode} />
          {form.mode === 'channel' ? (
            <>
              <CategorySelect guildId={guildId} label="Categoria" value={form.parentId} onChange={(parentId) => update({ parentId })} />
              <p className="text-[13px] text-muted">Cada ticket vira um canal novo dentro dessa categoria.</p>
            </>
          ) : (
            <>
              <ChannelSelect guildId={guildId} label="Canal de texto" value={form.parentId} onChange={(parentId) => update({ parentId })} />
              <p className="text-[13px] text-muted">A staff é marcada pelo cargo. Quem não tem a permissão Gerenciar tópicos pode não ver o ticket.</p>
            </>
          )}
          {fieldError('parentId')}
          {fieldError('mode')}
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor="ticket-name-pattern">Nome do ticket</label>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <span>Inserir:</span>
            {['{numero}', '{tipo}', '{usuario}'].map((token) => (
              <button key={token} type="button" className={compactOutlineButton} onClick={() => insertToken(token)}>{token}</button>
            ))}
          </div>
          <input
            ref={patternRef}
            id="ticket-name-pattern"
            className={field}
            type="text"
            maxLength={NAME_PATTERN_MAX}
            aria-describedby="ticket-name-pattern-hint"
            aria-invalid={nameInvalid}
            value={form.namePattern}
            onChange={(event) => update({ namePattern: event.target.value })}
          />
          <p className="text-[13px] text-muted">Prévia: <span className="font-mono text-text">{`# ${sample}`}</span></p>
          <p id="ticket-name-pattern-hint" className="text-[13px] text-muted">{'{numero} é obrigatório e vira o número do ticket com quatro dígitos.'}</p>
          {fieldError('namePattern')}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Mensagens</span>
            <span className="text-[13px] text-muted">Cada mensagem já vem pronta. Use outra de Mensagens ou edite aqui mesmo.</span>
          </div>
          {fieldError('messages')}
          {TICKET_MESSAGE_KINDS.map((kind) => {
            const meta = MESSAGE_META[kind];
            const draft = form.messages[kind];
            return (
              <section key={kind} aria-label={meta.title} className="flex flex-col gap-3 rounded-[12px] border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold">{meta.title}</span>
                    <span className="text-[13px] text-muted">{meta.when}</span>
                  </div>
                  <SegmentedControl label={`Origem: ${meta.title}`} size="sm" options={SOURCE_OPTIONS} value={draft.source} onChange={(source) => changeSource(kind, source)} />
                </div>
                {meta.buttons ? (
                  <p className="text-[13px] text-muted"><span className="font-semibold tracking-wide">BOTÕES DO TICKET, FIXOS</span>{` · ${meta.buttons}`}</p>
                ) : null}

                {draft.source === 'default' ? (
                  <MessagePreview content={DEFAULT_TICKET_MESSAGES[kind]} variables={TICKET_MESSAGE_VARIABLES} sampleValues={preview} />
                ) : null}
                {draft.source === 'template' ? (
                  <TemplateSelect guildId={guildId} label="Mensagem de Mensagens" value={draft.template} onChange={(template) => setDraft(kind, { template })} />
                ) : null}
                {draft.source === 'custom' ? (
                  <>
                    <MessageEditor
                      key={`${kind}-${draft.revision}`}
                      label="Mensagem"
                      initialJson={draft.json}
                      onChange={(json) => setDraft(kind, { json })}
                      allowComponents={false}
                      variables={TICKET_MESSAGE_VARIABLES}
                      sampleValues={preview}
                    />
                    <div>
                      <button type="button" className={compactOutlineButton} onClick={() => restoreDefault(kind)}>Restaurar modelo pronto</button>
                    </div>
                  </>
                ) : null}
                {errors.messages[kind] ? <ErrorMessage message={errors.messages[kind]} /> : null}
              </section>
            );
          })}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Tickets abertos por pessoa</span>
          <SegmentedControl
            label="Tickets abertos por pessoa"
            size="sm"
            options={MAX_OPEN_OPTIONS}
            value={String(form.maxOpenPerUser)}
            onChange={(value) => update({ maxOpenPerUser: Number(value) })}
          />
          <p className="text-[13px] text-muted">Quantos tickets deste tipo cada pessoa pode ter abertos ao mesmo tempo.</p>
          {fieldError('maxOpenPerUser')}
        </div>

        {errors.form ? <ErrorMessage message={errors.form} /> : null}
        {errors.conflict ? (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={outlineButton} onClick={onReload}>Recarregar</button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <SaveButton saving={saving} onClick={() => void save()}>Salvar</SaveButton>
          <button className={outlineButton} type="button" onClick={onCancel}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

export { TypeForm };
