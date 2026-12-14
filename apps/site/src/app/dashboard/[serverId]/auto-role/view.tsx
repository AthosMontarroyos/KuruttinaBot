'use client';

import { useEffect, useRef, useState } from 'react';
import { ErrorMessage } from '../../../../components/ErrorMessage';
import { FloatingNotice } from '../../../../components/FloatingNotice';
import { SegmentedControl } from '../../../../components/SegmentedControl';
import { SwitchField } from '../../../../components/Switch';
import { RoleMark } from '../../../../components/selectors/RoleMark';
import { RoleMultiPicker } from '../../../../components/selectors/RoleMultiPicker';
import { listRoles, type Role } from '../../../../lib/guild-api';
import { errorText, serverUnavailable, sessionExpired } from '../../../../lib/error-messages';
import { card, Message, outlineButton, primaryButton, SaveButton, StatusSkeleton } from '../../ui';
import { listAutoRoles, saveAutoRole, type AutoRole, type AutoRoleErrorCode, type AutoRoleTarget } from './auto-role-api';

const MAX_ROLES = 25;
const TARGETS: AutoRoleTarget[] = ['member', 'bot'];

const COPY: Record<AutoRoleTarget, { tab: string; toggle: string; toggleHint: string; rolesHint: string }> = {
  member: {
    tab: 'Membros',
    toggle: 'Dar cargos a quem entrar',
    toggleHint: 'Novos membros recebem os cargos abaixo assim que entram.',
    rolesHint: 'Cada pessoa que entrar recebe todos estes cargos.',
  },
  bot: {
    tab: 'Bots',
    toggle: 'Dar cargos a bots que entrarem',
    toggleHint: 'Bots adicionados ao servidor recebem os cargos abaixo na hora.',
    rolesHint: 'Cada bot que for adicionado recebe todos estes cargos.',
  },
};

/** O que o administrador escolheu para um alvo; é o que vai para o servidor ao salvar. */
type Settings = { enabled: boolean; roleIds: string[]; waitForRules: boolean };

type TabData = {
  /** Versão gravada; `null` quando o alvo ainda não foi salvo. */
  version: number | null;
  /** Último valor salvo, para saber se há alterações por salvar. */
  saved: Settings;
  /** Valor atual do formulário. */
  draft: Settings;
  submitting: boolean;
  error: string | null;
};

type Data = Record<AutoRoleTarget, TabData>;

/** Aviso flutuante no canto da tela; `leaving` começa a animação de saída antes de sumir. */
type Notice = { id: number; leaving: boolean; text: string };

type LoadError = 'unauthenticated' | 'unavailable';

function settingsEqual(a: Settings, b: Settings): boolean {
  return a.enabled === b.enabled && a.waitForRules === b.waitForRules && a.roleIds.length === b.roleIds.length && a.roleIds.every((id, index) => id === b.roleIds[index]);
}

function buildData(items: AutoRole[]): Data {
  const make = (target: AutoRoleTarget): TabData => {
    const item = items.find((entry) => entry.target === target);
    const settings: Settings = item
      ? { enabled: item.enabled, roleIds: item.roleIds, waitForRules: item.waitForRules }
      : { enabled: false, roleIds: [], waitForRules: true };
    return { version: item?.version ?? null, saved: settings, draft: settings, submitting: false, error: null };
  };
  return { member: make('member'), bot: make('bot') };
}

function saveError(error: AutoRoleErrorCode): string {
  return errorText(error, {
    roles_required: 'Escolha ao menos um cargo para ligar a entrega.',
    invalid_roles: 'Algum cargo não existe mais ou não pode ser entregue. Remova-o e tente de novo.',
    duplicate_role: 'Há um cargo repetido na lista.',
    dangerous_role: 'Cargos com permissões de administração ou moderação não podem ser entregues automaticamente. Remova-os e tente de novo.',
    conflict: 'Outra pessoa alterou isso. Recarregue e tente de novo.',
    bot_not_in_guild: 'O bot não está neste servidor.',
    not_found: 'Esta configuração não existe mais. Recarregue a página.',
    too_large: 'A lista de cargos é grande demais.',
    invalid_json: 'Não foi possível salvar. Tente de novo.',
    unknown: 'Não foi possível salvar agora. Tente de novo.',
  });
}

const chipButton = 'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-text disabled:opacity-50';

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-[18px]" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0" aria-hidden="true">
      <path d="M12 4l9 16H3zM12 10v4M12 17.5h.01" />
    </svg>
  );
}

/**
 * Auto role: uma aba por alvo (membros e bots), cada uma com interruptor, os cargos entregues a quem entra e, para
 * membros, a opção de esperar a aceitação das regras do servidor. O bot entrega os cargos na entrada
 * (`apps/bot/src/events/members/autoRole.ts`).
 */
function AutoRoleView({ guildId }: { guildId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [active, setActive] = useState<AutoRoleTarget>('member');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeSeq = useRef(0);
  const noticeId = notice?.id;
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);

  async function load() {
    setLoadError(null);
    const result = await listAutoRoles(guildId);
    if (!result.ok) {
      setLoadError(result.error === 'unauthenticated' ? 'unauthenticated' : 'unavailable');
      return;
    }
    setData(buildData(result.data.items));
  }

  useEffect(() => { void load(); }, [guildId]);

  // Os nomes dos cargos vêm do Discord; se a leitura falhar, os chips mostram "Cargo removido" e o servidor confere ao salvar.
  useEffect(() => {
    let cancelled = false;
    void listRoles(guildId).then((result) => { if (!cancelled) setRoles(result.ok ? result.items : []); });
    return () => { cancelled = true; };
  }, [guildId]);

  useEffect(() => {
    if (noticeId === undefined) return undefined;
    const leaveAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? { ...current, leaving: true } : current)), 2200);
    const clearAt = window.setTimeout(() => setNotice((current) => (current && current.id === noticeId ? null : current)), 2520);
    return () => {
      window.clearTimeout(leaveAt);
      window.clearTimeout(clearAt);
    };
  }, [noticeId]);

  function patchTab(target: AutoRoleTarget, patch: Partial<TabData>) {
    setData((current) => (current ? { ...current, [target]: { ...current[target], ...patch } } : current));
  }

  function updateDraft(target: AutoRoleTarget, patch: Partial<Settings>) {
    setData((current) => {
      if (!current) return current;
      const tab = current[target];
      return { ...current, [target]: { ...tab, draft: { ...tab.draft, ...patch }, error: null } };
    });
  }

  function showNotice(text: string) {
    noticeSeq.current += 1;
    setNotice({ id: noticeSeq.current, leaving: false, text });
  }

  async function save(target: AutoRoleTarget) {
    if (!data) return;
    const { draft, version } = data[target];
    if (draft.enabled && draft.roleIds.length === 0) {
      patchTab(target, { error: 'Escolha ao menos um cargo para ligar a entrega.' });
      return;
    }
    patchTab(target, { submitting: true, error: null });
    const result = await saveAutoRole(guildId, target, { expectedVersion: version, enabled: draft.enabled, roleIds: draft.roleIds, waitForRules: draft.waitForRules });
    if (!result.ok) {
      patchTab(target, { submitting: false, error: saveError(result.error) });
      return;
    }
    patchTab(target, { version: result.data.version, saved: draft, submitting: false, error: null });
    showNotice('Alterações salvas.');
  }

  function pickTarget(target: AutoRoleTarget) {
    setPickerOpen(false);
    setActive(target);
  }

  const header = (
    <>
      <h1 className="text-[28px] font-semibold">Auto role</h1>
      <p className="text-[15px] text-muted">Escolha os cargos que a Kuruttina entrega sozinha a quem entra no servidor.</p>
    </>
  );

  const floating = notice ? (
    <FloatingNotice key={notice.id} motionClass={notice.leaving ? 'animate-notice-out' : 'animate-notice-in'}>{notice.text}</FloatingNotice>
  ) : null;

  if (loadError) {
    return (
      <>
        {header}
        <Message
          title="Auto role indisponível"
          action={loadError === 'unauthenticated'
            ? <a className={primaryButton} href="/login">Entrar de novo</a>
            : <button className={primaryButton} type="button" onClick={() => void load()}>Tentar de novo</button>}
        >
          {loadError === 'unauthenticated' ? sessionExpired : serverUnavailable}
        </Message>
      </>
    );
  }

  if (data === null) {
    return (
      <>
        {header}
        <StatusSkeleton label="Carregando auto role" rows={['h-11 w-48', 'h-[280px]']} />
      </>
    );
  }

  const tab = data[active];
  const copy = COPY[active];
  const dirty = !settingsEqual(tab.draft, tab.saved);
  const rolesById = new Map((roles ?? []).map((role) => [role.id, role]));
  const rolesKnown = roles !== null && roles.length > 0;
  const missing = rolesKnown ? tab.draft.roleIds.filter((id) => !rolesById.has(id)) : [];
  const dangerous = tab.draft.roleIds.map((id) => rolesById.get(id)).filter((role): role is Role => role?.dangerous === true);
  const blocked = dangerous.length > 0;

  return (
    <>
      {floating}
      {header}

      <SegmentedControl
        label="Quem recebe"
        options={TARGETS.map((target) => ({ value: target, label: COPY[target].tab }))}
        value={active}
        onChange={pickTarget}
      />

      <div className={`${card} flex flex-col gap-5 p-5`}>
        <SwitchField
          boxed
          label={copy.toggle}
          description={copy.toggleHint}
          checked={tab.draft.enabled}
          disabled={tab.submitting}
          onChange={(enabled) => updateDraft(active, { enabled })}
        />

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span id="auto-role-roles" className="text-base font-semibold">Cargos entregues</span>
            <span className="text-sm leading-6 text-muted">{copy.rolesHint}</span>
          </div>

          {tab.draft.roleIds.length > 0 ? (
            <ul aria-labelledby="auto-role-roles" className="flex flex-wrap gap-2">
              {tab.draft.roleIds.map((roleId) => {
                const role = rolesById.get(roleId);
                const bad = role?.dangerous === true || (rolesKnown && role === undefined);
                const name = role ? role.name : rolesKnown ? 'Cargo removido' : 'Cargo';
                return (
                  <li key={roleId} className={`inline-flex min-h-9 max-w-full items-center gap-2 rounded-full border py-0.5 pl-3 pr-1 text-sm font-medium ${bad ? 'border-danger text-danger' : 'border-control text-text'}`}>
                    {bad ? <WarningIcon /> : <RoleMark role={role} />}
                    <span className="truncate">{`@ ${name}`}</span>
                    <button
                      type="button"
                      className={chipButton}
                      aria-label={`Remover ${name}`}
                      title="Remover"
                      disabled={tab.submitting}
                      onClick={() => updateDraft(active, { roleIds: tab.draft.roleIds.filter((id) => id !== roleId) })}
                    >
                      <CloseIcon />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nenhum cargo escolhido.</p>
          )}

          <div ref={setAnchor} className="flex">
            <button
              type="button"
              className={`${outlineButton} min-h-11 gap-2 px-4 text-[15px]`}
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              disabled={tab.submitting || tab.draft.roleIds.length >= MAX_ROLES}
              onClick={() => setPickerOpen((open) => !open)}
            >
              <PlusIcon />
              Adicionar cargo
            </button>
          </div>

          {blocked ? (
            <div role="alert" className="flex items-start gap-3 rounded-[10px] border border-danger p-3.5 text-sm leading-6 text-text">
              <span className="mt-0.5 text-danger"><WarningIcon /></span>
              <span>{`${dangerous.map((role) => `@ ${role.name}`).join(', ')} ${dangerous.length === 1 ? 'tem' : 'têm'} permissão de administração ou moderação e não pode ser entregue. Remova ${dangerous.length === 1 ? 'este cargo' : 'estes cargos'} para salvar.`}</span>
            </div>
          ) : null}
          {missing.length > 0 ? (
            <p role="alert" className="text-sm text-danger">{missing.length === 1 ? 'Um dos cargos foi apagado do servidor. Remova-o para salvar.' : 'Alguns cargos foram apagados do servidor. Remova-os para salvar.'}</p>
          ) : null}

          <p className="text-sm leading-6 text-muted">A Kuruttina entrega somente cargos abaixo do cargo dela e precisa da permissão Gerenciar cargos.</p>
        </div>

        {active === 'member' ? (
          <SwitchField
            boxed
            label="Esperar a aceitação das regras"
            description="Se o servidor pede que a pessoa aceite as regras ao entrar, os cargos chegam só depois disso."
            checked={tab.draft.waitForRules}
            disabled={tab.submitting}
            onChange={(waitForRules) => updateDraft(active, { waitForRules })}
          />
        ) : null}

        {tab.error ? <ErrorMessage message={tab.error} /> : null}

        <div className="flex flex-wrap items-center gap-4">
          <SaveButton saving={tab.submitting} disabled={blocked || missing.length > 0} attention={dirty} onClick={() => void save(active)}>Salvar</SaveButton>
          <span className="text-sm text-muted">{`${tab.draft.roleIds.length} de ${MAX_ROLES} cargos`}</span>
        </div>
      </div>

      {pickerOpen && anchor ? (
        <RoleMultiPicker
          key={active}
          guildId={guildId}
          value={tab.draft.roleIds}
          anchor={anchor}
          max={MAX_ROLES}
          disabled={tab.submitting}
          onChange={(roleIds) => updateDraft(active, { roleIds })}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
    </>
  );
}

export { AutoRoleView };
