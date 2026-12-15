'use client';

import { useEffect, useMemo, useState } from 'react';
import { ROLE_PRESET_CATEGORIES, ROLE_PRESET_LIMITS, type PresetFamily } from '@kuruttina/role-presets';
import { CheckIcon, ChevronDownIcon } from '../../../../components/icons';
import { errorText } from '../../../../lib/error-messages';
import { useCollapsedSet } from '../../../../lib/collapsed';
import { listRoles, type Role } from '../../../../lib/guild-api';
import { card, outlineButton, primaryButton, Message, SaveButton, StatusSkeleton } from '../../ui';
import {
  createRolePresetImport, getRolePresetImport, listRolePresetImports, listReusableRoles,
  type RolePresetErrorCode, type RolePresetImport,
} from './role-presets-api';
import { listNames, matchPresets, plural, representativeColor, reservedSlots, selectableIds, summarize, toggleFamilySelection, type ReusableRole } from './selection';

const category = ROLE_PRESET_CATEGORIES[0]!;
const POLL_MS = 2000;

const tileClass = 'flex min-h-14 w-full items-center gap-2.5 rounded-[10px] border border-control bg-transparent px-3 text-left text-[15px] font-medium text-text hover:border-text aria-pressed:border-2 aria-pressed:border-text aria-pressed:bg-surface aria-pressed:px-[11px] aria-pressed:font-semibold disabled:cursor-default disabled:opacity-60 disabled:hover:border-control';
const linkButton = 'min-h-11 px-0.5 text-[15px] font-semibold text-muted hover:text-text';
const swatchShadow = 'shadow-[inset_0_0_0_1px_rgba(128,128,128,0.45)]';

function createError(code: RolePresetErrorCode, free: number | undefined, fallback: string): string {
  if (code === 'role_limit') return `O servidor só tem ${free ?? 0} ${free === 1 ? 'vaga' : 'vagas'} para cargos novos. Tire alguns para continuar.`;
  return errorText(code, {
    quota: 'Já há pedidos em andamento neste servidor. Espere terminarem para pedir mais.',
    bot_not_in_guild: 'O bot não está neste servidor.',
    missing_manage_roles: 'Só quem pode gerenciar cargos neste servidor pode criar estas cores.',
    invalid_roles: 'Alguma cor escolhida não existe mais. Recarregue a página.',
    invalid_category: fallback,
    duplicate_role: fallback,
    repeated_role: 'Há mais de um cargo igual a alguma cor escolhida. Recarregue a página.',
    invalid_json: fallback,
    too_large: fallback,
    not_found: fallback,
    unknown: fallback,
  });
}

/** Frase do motivo de uma falha, a partir dos códigos estáveis gravados pelo bot. */
function failureReason(codes: readonly (string | null)[]): string {
  if (codes.includes('role_limit')) return 'O servidor chegou ao limite de 250 cargos. Estas cores ficaram de fora:';
  if (codes.includes('missing_permissions')) return 'O bot não tem permissão para criar estes cargos:';
  if (codes.includes('repeated_role')) return 'Há mais de um cargo igual no servidor, e o bot não escolheu nenhum para estas cores:';
  return 'Não foi possível criar estas cores:';
}

function Swatch({ color, small = false }: { color: string; small?: boolean }) {
  return <span aria-hidden="true" className={`${small ? 'size-3.5' : 'size-6'} shrink-0 rounded-full ${swatchShadow}`} style={{ background: color }} />;
}

type FamilyProps = {
  family: PresetFamily;
  open: boolean;
  existing: ReadonlySet<string>;
  repeated: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  onToggleOpen: () => void;
  onToggleRole: (id: string) => void;
  onToggleAll: () => void;
};

function Family({ family, open, existing, repeated, selected, onToggleOpen, onToggleRole, onToggleAll }: FamilyProps) {
  const available = selectableIds(family, repeated);
  const chosen = family.roles.filter((role) => selected.has(role.id)).length;
  const allChosen = available.length > 0 && available.every((id) => selected.has(id));
  const contentId = `role-preset-family-${family.id}`;
  return (
    <section aria-label={`Família ${family.name}`} className={`flex flex-col gap-2 ${open ? '' : 'border-b border-border'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-xl font-semibold">
          <button className="group flex min-h-11 min-w-0 items-center gap-2 text-left" type="button" aria-expanded={open} aria-controls={contentId} onClick={onToggleOpen}>
            <ChevronDownIcon className={`size-5 shrink-0 ${open ? '' : '-rotate-90'}`} />
            <span className="group-hover:underline group-hover:underline-offset-4">{family.name}</span>
            <span className={`text-sm font-normal ${chosen > 0 ? 'text-text' : 'text-muted'}`}>{chosen > 0 ? `${chosen} de ${family.roles.length} escolhidas` : `${family.roles.length} cores`}</span>
            {open ? null : (
              <span aria-hidden="true" className="ml-1 hidden gap-1 min-[701px]:inline-flex">
                {family.roles.map((role) => <Swatch key={role.id} color={role.color} small />)}
              </span>
            )}
          </button>
        </h4>
        {available.length > 0 ? (
          <button className={linkButton} type="button" onClick={onToggleAll}>{allChosen ? 'Limpar' : 'Selecionar todas'}</button>
        ) : null}
      </div>
      {open ? (
        <ul id={contentId} className="grid grid-cols-2 gap-2 min-[701px]:grid-cols-4">
          {family.roles.map((role) => {
            const exists = existing.has(role.id);
            const isRepeated = repeated.has(role.id);
            return (
              <li key={role.id}>
                <button className={tileClass} type="button" aria-pressed={selected.has(role.id)} disabled={isRepeated} onClick={() => onToggleRole(role.id)}>
                  <Swatch color={role.color} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="min-[701px]:truncate">{role.name}</span>
                    <span className="font-mono text-xs font-normal text-muted">{role.color}</span>
                    {exists ? <span className="text-xs leading-[1.3] font-medium text-muted">Já existe · entra no grupo</span> : null}
                    {isRepeated ? <span className="text-xs leading-[1.3] font-medium text-muted">Repetido no servidor</span> : null}
                  </span>
                  {selected.has(role.id) ? <CheckIcon className="size-[18px] shrink-0" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function ChipList({ items, label }: { items: RolePresetImport['items']; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item) => {
        const hex = `#${item.color.toString(16).padStart(6, '0')}`;
        return (
          <li key={item.key} className="inline-flex items-center gap-2 rounded-full border border-control px-3 py-1 text-sm font-medium">
            <Swatch color={hex} small />
            {item.name}
          </li>
        );
      })}
    </ul>
  );
}

type JobPanelProps = {
  job: RolePresetImport;
  onRetry: (keys: string[]) => void;
  /** Fecha o cartão para o admin ver os grupos criados logo abaixo. */
  onBackToGroups: () => void;
  onMore: () => void;
};

/** Andamento e resultado de um pedido: criando, concluído, concluído em parte ou falho. */
function JobPanel({ job, onRetry, onBackToGroups, onMore }: JobPanelProps) {
  const total = job.items.length;
  const created = job.items.filter((item) => item.status === 'created');
  const failed = job.items.filter((item) => item.status === 'failed');

  if (job.status === 'pending' || job.status === 'processing') {
    const settled = created.length + failed.length;
    return (
      <div role="status" aria-live="polite" className={`${card} flex max-w-[520px] flex-col gap-3 p-5`}>
        <h3 className="text-lg font-semibold">Criando os cargos…</h3>
        <div role="progressbar" aria-label="Cargos criados" aria-valuemin={0} aria-valuemax={total} aria-valuenow={settled} className="h-2 overflow-hidden rounded-full bg-border">
          <div className="h-full bg-text" style={{ width: `${total === 0 ? 0 : Math.round((settled / total) * 100)}%` }} />
        </div>
        <p className="text-sm text-muted">{settled} de {total} cargos criados. Você pode sair desta página: o bot termina em segundo plano.</p>
      </div>
    );
  }

  if (job.status === 'failed' && created.length === 0) {
    const noPermission = job.error === 'missing_permissions' || failed.some((item) => item.error === 'missing_permissions');
    return (
      <Message
        title={noPermission ? 'O bot não pode criar cargos' : 'Não foi possível criar os cargos'}
        action={<button className={primaryButton} type="button" onClick={() => onRetry(failed.map((item) => item.key))}>Tentar de novo</button>}
      >
        {noPermission
          ? 'Dê ao bot a permissão “Gerenciar cargos” e deixe o cargo dele acima dos cargos novos. Depois tente de novo.'
          : job.error === 'bot_not_in_guild' ? 'O bot não está neste servidor.' : 'O bot não conseguiu criar nenhum cargo agora. Tente de novo em instantes.'}
      </Message>
    );
  }

  const groupNames = [...new Set(created.filter((item) => item.grouped).map((item) => item.familyName))];
  const ungrouped = created.filter((item) => !item.grouped).length;
  return (
    <div role="status" className={`${card} flex max-w-[520px] flex-col gap-3 p-5`}>
      <h3 className="text-lg font-semibold">{failed.length === 0 ? plural(created.length, 'cargo criado', 'cargos criados') : `${created.length} de ${total} cargos criados`}</h3>
      {groupNames.length > 0 ? (
        <p className="text-sm text-muted">{groupNames.length === 1 ? 'O grupo' : 'Os grupos'} {listNames(groupNames)} {groupNames.length === 1 ? 'está' : 'estão'} na categoria “{job.categoryName}”.</p>
      ) : null}
      {ungrouped > 0 ? (
        <p className="text-sm text-muted">{plural(ungrouped, 'cargo ficou', 'cargos ficaram')} sem grupo porque o servidor chegou ao limite de grupos ou de cargos por grupo. Os cargos existem no servidor.</p>
      ) : null}
      {failed.length > 0 ? (
        <>
          <p className="text-sm text-muted">{failureReason(failed.map((item) => item.error))}</p>
          <ChipList items={failed} label="Cores que não foram criadas" />
        </>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {failed.length > 0 ? (
          <>
            <button className={primaryButton} type="button" onClick={() => onRetry(failed.map((item) => item.key))}>Tentar de novo</button>
            <button className={outlineButton} type="button" onClick={onBackToGroups}>Ver grupos</button>
          </>
        ) : (
          <>
            <button className={primaryButton} type="button" onClick={onBackToGroups}>Ver grupos</button>
            <button className={outlineButton} type="button" onClick={onMore}>Escolher mais cores</button>
          </>
        )}
      </div>
    </div>
  );
}

type RolePresetsSectionProps = {
  guildId: string;
  /** Chamado quando um pedido muda os grupos do servidor (criou cargos e grupos): quem lista os grupos recarrega. */
  onGroupsChanged: () => void;
};

/** "Modelos prontos": no topo da lista de grupos, um cartão por categoria do catálogo que expande no próprio lugar. */
function RolePresetsSection({ guildId, onGroupsChanged }: RolePresetsSectionProps) {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [reusable, setReusable] = useState<ReusableRole[]>([]);
  const [openImports, setOpenImports] = useState<RolePresetImport[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [job, setJob] = useState<RolePresetImport | null>(null);
  // O cartão começa fechado; o que o admin abriu fica lembrado neste navegador, por servidor.
  const cards = useCollapsedSet(`kuruttina.role-preset-cards.${guildId}`, [category.id]);
  const families = useCollapsedSet(`kuruttina.role-presets.${guildId}`, category.families.slice(1).map((family) => family.id));
  const open = !cards.has(category.id);

  async function load() {
    setLoadError(null);
    const [rolesResult, reusableResult, importsResult] = await Promise.all([listRoles(guildId), listReusableRoles(guildId), listRolePresetImports(guildId)]);
    if (!rolesResult.ok || !reusableResult.ok) {
      const notInGuild = (!rolesResult.ok && rolesResult.error === 'bot_not_in_guild') || (!reusableResult.ok && reusableResult.error === 'bot_not_in_guild');
      setLoadError(notInGuild ? 'O bot não está neste servidor.' : 'Não foi possível carregar os cargos do servidor.');
      return;
    }
    setReusable(reusableResult.data.items);
    setOpenImports(importsResult.ok ? importsResult.data.items : []);
    setRoles(rolesResult.items);
    // Um pedido ainda em andamento (a página foi recarregada) volta para a tela de andamento.
    if (importsResult.ok) {
      const pending = importsResult.data.items.find((entry) => entry.status === 'pending' || entry.status === 'processing');
      // Só assume o pedido aberto se o cartão ainda não tem um (a recarga não pode desfazer um resultado já mostrado).
      if (pending) setJob((current) => current ?? pending);
    }
  }

  // Só consulta o Discord e a fila quando o cartão é aberto pela primeira vez.
  useEffect(() => {
    if (open && roles === null && loadError === null) void load();
  }, [open, guildId]);

  // Acompanha o pedido em andamento até ele fechar.
  const jobId = job?.id;
  const active = job !== null && (job.status === 'pending' || job.status === 'processing');
  useEffect(() => {
    if (jobId === undefined || !active) return undefined;
    const timer = setInterval(() => {
      void getRolePresetImport(guildId, jobId).then((result) => {
        if (!result.ok) return;
        setJob(result.data);
        if (result.data.status !== 'pending' && result.data.status !== 'processing') {
          void load();
          onGroupsChanged();
        }
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [guildId, jobId, active]);

  const { existing, repeated } = useMemo(() => matchPresets(category, reusable), [reusable]);
  // O Discord conta o @everyone no limite de cargos; a lista do painel não o traz.
  const serverRoleCount = (roles?.length ?? 0) + 1;
  const reserved = useMemo(() => reservedSlots(openImports, reusable), [openImports, reusable]);
  const summary = summarize(category, selected, existing, serverRoleCount, reserved);

  function toggleRole(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
    setSubmitError(null);
  }

  async function submit() {
    setSubmitting(true);
    setSubmitError(null);
    const result = await createRolePresetImport(guildId, category.id, [...selected]);
    setSubmitting(false);
    if (!result.ok) {
      setConfirming(false);
      setSubmitError(createError(result.error, result.free, 'Não foi possível pedir os cargos.'));
      return;
    }
    const created = await getRolePresetImport(guildId, result.data.id);
    setConfirming(false);
    setSelected(new Set());
    if (created.ok) setJob(created.data);
    else void load();
  }

  function retry(keys: string[]) {
    // Volta para a escolha com as cores que falharam já marcadas (as que já foram criadas aparecem como “Já existe”).
    setSelected(new Set(keys));
    setJob(null);
    void load();
  }

  const allIds = category.families.map((family) => family.id);
  const roleTotal = category.families.reduce((total, family) => total + family.roles.length, 0);
  const bodyId = `role-presets-${category.id}`;

  return (
    <section aria-label="Modelos prontos" className="flex flex-col gap-2.5">
      <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">Modelos prontos</p>
      <div className="flex flex-col gap-1 rounded-[14px] border border-border px-4 pt-1 pb-1">
        <h3 className="text-xl font-semibold">
          <button className="group flex min-h-16 w-full min-w-0 items-center gap-2 text-left" type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => cards.toggle(category.id)}>
            <ChevronDownIcon className={`size-5 shrink-0 ${open ? '' : '-rotate-90'}`} />
            <span className="group-hover:underline group-hover:underline-offset-4">{category.name}</span>
            <span className="text-sm font-normal text-muted">{plural(category.families.length, 'família', 'famílias')}, {plural(roleTotal, 'cor', 'cores')}</span>
            {open ? null : (
              <span aria-hidden="true" className="ml-auto hidden gap-1 min-[701px]:inline-flex">
                {category.families.map((family) => <Swatch key={family.id} color={representativeColor(family)} small />)}
              </span>
            )}
          </button>
        </h3>

        {open ? (
          <div id={bodyId} className="flex flex-col gap-5 pb-4">
            {loadError ? (
              <Message title="Cargos indisponíveis" action={<button className={primaryButton} type="button" onClick={() => void load()}>Tentar de novo</button>}>{loadError}</Message>
            ) : roles === null ? (
              <StatusSkeleton label="Carregando cores" rows={['h-9 w-60', 'h-[72px]', 'h-[72px]']} />
            ) : job ? (
              <JobPanel
                job={job}
                onRetry={retry}
                onBackToGroups={() => { cards.toggle(category.id); onGroupsChanged(); }}
                onMore={() => { setJob(null); void load(); }}
              />
            ) : (
              <>
                <p className="text-[15px] text-muted">{category.description} Cada família vira um grupo de cargos na categoria “{category.name}”.</p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm text-muted">O servidor tem {serverRoleCount} de {ROLE_PRESET_LIMITS.rolesPerGuild} cargos.</span>
                  <div className="flex items-center gap-4">
                    <button className={linkButton} type="button" onClick={() => families.set([])}>Expandir todas</button>
                    <button className={linkButton} type="button" onClick={() => families.set(allIds)}>Recolher todas</button>
                  </div>
                </div>

                <div className="flex flex-col gap-5">
                  {category.families.map((family) => (
                    <Family
                      key={family.id}
                      family={family}
                      open={!families.has(family.id)}
                      existing={existing}
                      repeated={repeated}
                      selected={selected}
                      onToggleOpen={() => families.toggle(family.id)}
                      onToggleRole={toggleRole}
                      onToggleAll={() => { setSelected(toggleFamilySelection(family, repeated, selected)); setSubmitError(null); }}
                    />
                  ))}
                </div>

                {confirming ? (
                  <div role="alertdialog" aria-labelledby="role-presets-confirm-title" className={`${card} flex max-w-[520px] flex-col gap-3 p-5`}>
                    <h4 id="role-presets-confirm-title" className="text-lg font-semibold">{summary.count > 0 ? `Criar ${plural(summary.count, 'cargo', 'cargos')}?` : `Agrupar ${plural(summary.reused, 'cargo', 'cargos')}?`}</h4>
                    <p className="text-sm text-muted">Os cargos são criados sem permissões, com a cor escolhida. Uma cor que já existe no servidor entra no grupo, sem criar outro cargo.</p>
                    <ul className="flex flex-col divide-y divide-border border-y border-border">
                      {summary.groups.map((group) => (
                        <li key={group.id} className="flex justify-between gap-3 py-2 text-[15px]">
                          <span>Grupo {group.name}</span>
                          <span className="text-muted">{plural(group.count, 'cor', 'cores')}</span>
                        </li>
                      ))}
                    </ul>
                    {submitError ? <p role="alert" className="text-sm text-danger">{submitError}</p> : null}
                    <div className="flex flex-wrap gap-3">
                      <SaveButton saving={submitting} savingLabel="Pedindo…" onClick={() => void submit()}>Criar cargos</SaveButton>
                      <button className={outlineButton} type="button" disabled={submitting} onClick={() => setConfirming(false)}>Cancelar</button>
                    </div>
                  </div>
                ) : null}

                <div role="region" aria-label="Resumo da escolha" className="sticky bottom-4 flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-border bg-background px-4 py-3.5">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-base font-semibold">
                      {summary.total === 0 ? 'Nenhuma cor escolhida' : `${plural(summary.total, 'cargo escolhido', 'cargos escolhidos')} em ${plural(summary.groups.length, 'grupo', 'grupos')}`}
                    </span>
                    {summary.overLimit ? (
                      <span role="alert" className="text-sm text-danger">{createError('role_limit', summary.free, '')}</span>
                    ) : submitError && !confirming ? (
                      <span role="alert" className="text-sm text-danger">{submitError}</span>
                    ) : (
                      <span className="text-sm text-muted">{summary.total === 0 ? 'Marque cores ou famílias inteiras para criar.' : `O servidor passará a ter ${summary.after} de ${ROLE_PRESET_LIMITS.rolesPerGuild} cargos.`}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button className={outlineButton} type="button" disabled={summary.total === 0} onClick={() => { setSelected(new Set()); setSubmitError(null); setConfirming(false); }}>Limpar escolha</button>
                    <button className={primaryButton} type="button" disabled={summary.total === 0 || summary.overLimit || confirming} onClick={() => setConfirming(true)}>
                      {summary.total === 0 ? 'Criar cargos' : summary.count > 0 ? `Criar ${plural(summary.count, 'cargo', 'cargos')}` : `Agrupar ${plural(summary.reused, 'cargo', 'cargos')}`}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export { RolePresetsSection };
