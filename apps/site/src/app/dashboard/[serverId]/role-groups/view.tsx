'use client';

import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../../../../components/ConfirmDialog';
import { RoleMark } from '../../../../components/selectors/RoleMark';
import { RoleMultiPicker } from '../../../../components/selectors/RoleMultiPicker';
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, PlusIcon } from '../../../../components/icons';
import { moveItem } from '../../../../lib/move';
import { useCollapsedSet } from '../../../../lib/collapsed';
import { ToggleAllButton } from '../../../../components/Collapsible';
import { RolePresetsSection } from '../role-presets/view';
import { errorText } from '../../../../lib/error-messages';
import { listRoles, type Role } from '../../../../lib/guild-api';
import { useFreshRoles } from '../../../../lib/fresh-roles';
import { card, dangerIconButton, field, iconButton, outlineButton, primaryButton, Message, SaveButton, StatusSkeleton, TrashIcon } from '../../ui';
import { CategoryHeader, MAX_CATEGORIES, UncategorizedHeader, categoryError } from './categories';
import { NameForm } from '../../../../components/NameForm';
import {
  createRoleGroup, createRoleGroupCategory, deleteRoleGroup, deleteRoleGroupCategory, listRoleGroupCategories, listRoleGroups,
  renameRoleGroupCategory, reorderRoleGroupCategories, updateRoleGroup,
  type RoleGroup, type RoleGroupCategory, type RoleGroupErrorCode,
} from '../../../../lib/role-groups-api';
import { ErrorMessage } from '../../../../components/ErrorMessage';

const MAX_ROLES = 25;

type Draft = {
  /** Grupo sendo editado; `null` quando é um grupo novo. */
  group: RoleGroup | null;
  name: string;
  /** Categoria escolhida; `null` deixa o grupo sem categoria. */
  categoryId: number | null;
  roleIds: string[];
  error: string | null;
  submitting: boolean;
};

/** Campo de nome da categoria que está sendo criada ou renomeada. */
type NameDraft = { name: string; error: string | null; submitting: boolean };
type RenameDraft = NameDraft & { id: number };

function roleGroupError(code: RoleGroupErrorCode, fallback: string): string {
  return errorText(code, {
    invalid_group_name: 'Dê um nome de 1 a 50 caracteres.',
    invalid_roles: 'Algum cargo não existe mais neste servidor ou não pode ser dado à mão.',
    dangerous_role: 'Cargos com permissões de administração ou moderação não podem entrar em grupos. Remova-os e tente de novo.',
    invalid_category: 'Essa categoria não existe mais. Escolha outra.',
    duplicate_role: 'Um cargo aparece duas vezes no grupo.',
    duplicate: 'Já existe um grupo com esse nome.',
    conflict: 'Este grupo foi alterado em outro lugar. Recarregue antes de salvar.',
    quota: 'Este servidor já tem o máximo de 25 grupos.',
    bot_not_in_guild: 'O bot não está neste servidor.',
    not_found: 'Este grupo não existe mais.',
    too_large: fallback,
    invalid_json: fallback,
    unknown: fallback,
  });
}

type PreviewProps = { roleIds: string[]; rolesById: Map<string, Role> };

/** Prévia do card fechado: uma faixa horizontal de chips com ícone e nome na cor do cargo, rolável quando há muitos. */
function ChipList({ roleIds, rolesById }: PreviewProps) {
  if (roleIds.length === 0) return <p className="text-sm text-muted">Nenhum cargo neste grupo.</p>;
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Cargos do grupo">
      {roleIds.map((roleId) => {
        const role = rolesById.get(roleId);
        return (
          <li
            key={roleId}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-control px-3 py-1 text-sm font-medium"
            style={{ color: role?.color ?? undefined }}
          >
            <RoleMark role={role} />
            <span className="whitespace-nowrap">{role ? `@ ${role.name}` : 'Cargo removido'}</span>
          </li>
        );
      })}
    </ul>
  );
}

type OrderedRolesProps = {
  roleIds: string[];
  rolesById: Map<string, Role>;
  labelledBy: string;
  disabled: boolean;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (roleId: string) => void;
};

/** Cargos do grupo na ordem em que ficam no grupo: número, cor, nome, Subir, Descer e Tirar do grupo. */
function OrderedRoles({ roleIds, rolesById, labelledBy, disabled, onMove, onRemove }: OrderedRolesProps) {
  if (roleIds.length === 0) return <p className="text-sm text-muted">Nenhum cargo neste grupo ainda.</p>;
  return (
    <ol className="m-0 flex list-none flex-col divide-y divide-border rounded-[10px] border border-control p-0" aria-labelledby={labelledBy}>
      {roleIds.map((roleId, index) => {
        const role = rolesById.get(roleId);
        const name = role ? `@ ${role.name}` : 'Cargo removido';
        return (
          <li key={roleId} className="flex min-h-14 items-center gap-3 py-1.5 pl-3 pr-1.5">
            <span className="w-6 shrink-0 text-right text-[13px] font-semibold text-muted">{`${index + 1}.`}</span>
            <RoleMark role={role} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium" style={{ color: role?.color ?? undefined }}>{name}</span>
            <button className={iconButton} type="button" aria-label={`Subir ${name}`} title="Subir" disabled={disabled || index === 0} onClick={() => onMove(index, -1)}>
              <ChevronUpIcon className="size-5" />
            </button>
            <button className={iconButton} type="button" aria-label={`Descer ${name}`} title="Descer" disabled={disabled || index === roleIds.length - 1} onClick={() => onMove(index, 1)}>
              <ChevronDownIcon className="size-5" />
            </button>
            <button className={dangerIconButton} type="button" aria-label={`Tirar ${name} do grupo`} title="Tirar do grupo" disabled={disabled} onClick={() => onRemove(roleId)}>
              <CloseIcon className="size-4" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

type GroupCardProps = { group: RoleGroup; rolesById: Map<string, Role>; onEdit: () => void; onDelete: () => void };

function GroupCard({ group, rolesById, onEdit, onDelete }: GroupCardProps) {
  return (
    <li className={`${card} flex flex-col gap-3 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px] font-semibold">{group.name}</span>
        <div className="flex gap-2">
          <button className={outlineButton} type="button" onClick={onEdit}>Editar</button>
          <button className={dangerIconButton} type="button" aria-label={`Apagar grupo ${group.name}`} title="Apagar" onClick={onDelete}>
            <TrashIcon />
          </button>
        </div>
      </div>
      <ChipList roleIds={group.roleIds} rolesById={rolesById} />
    </li>
  );
}

function RoleGroupsView({ guildId }: { guildId: string }) {
  const [groups, setGroups] = useState<RoleGroup[] | null>(null);
  const [rolesById, setRolesById] = useState<Map<string, Role>>(new Map());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoleGroup | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [categories, setCategories] = useState<RoleGroupCategory[]>([]);
  const [newCategory, setNewCategory] = useState<NameDraft | null>(null);
  const [renaming, setRenaming] = useState<RenameDraft | null>(null);
  const [categoryDeleteTarget, setCategoryDeleteTarget] = useState<RoleGroupCategory | null>(null);
  const [categoryDeleteError, setCategoryDeleteError] = useState<string | null>(null);
  const [categoryDeleting, setCategoryDeleting] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const collapsed = useCollapsedSet(`kuruttina.role-groups.${guildId}`);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<HTMLButtonElement | null>(null);

  async function load() {
    setLoadError(null);
    const [groupsResult, categoriesResult, rolesResult] = await Promise.all([listRoleGroups(guildId), listRoleGroupCategories(guildId), listRoles(guildId)]);
    if (!groupsResult.ok) { setLoadError(roleGroupError(groupsResult.error, 'Não foi possível carregar os grupos.')); return; }
    if (!categoriesResult.ok) { setLoadError(categoryError(categoriesResult.error, 'Não foi possível carregar as categorias.')); return; }
    setGroups(groupsResult.data.items);
    setCategories(categoriesResult.data.items);
    if (rolesResult.ok) setRolesById(new Map(rolesResult.items.map((role) => [role.id, role])));
  }

  useEffect(() => { void load(); }, [guildId]);

  const shownRoleIds = [...(groups ?? []).flatMap((group) => group.roleIds), ...(draft?.roleIds ?? [])];
  useFreshRoles(guildId, shownRoleIds, groups === null ? null : rolesById, (roles) => setRolesById(new Map(roles.map((role) => [role.id, role]))));

  function startDraft(group?: RoleGroup) {
    setNotice(null);
    setProblem(null);
    setPickerOpen(false);
    setDraft({ group: group ?? null, name: group?.name ?? '', categoryId: group?.categoryId ?? null, roleIds: group?.roleIds ?? [], error: null, submitting: false });
  }

  function setRoles(roleIds: string[]) {
    if (draft) setDraft({ ...draft, roleIds, error: null });
  }

  function moveRole(index: number, direction: -1 | 1) {
    if (draft) setDraft({ ...draft, roleIds: moveItem(draft.roleIds, index, direction), error: null });
  }

  function removeRole(roleId: string) {
    if (draft) setDraft({ ...draft, roleIds: draft.roleIds.filter((id) => id !== roleId), error: null });
  }

  async function save() {
    if (!draft) return;
    setDraft({ ...draft, submitting: true, error: null });
    const input = { name: draft.name, categoryId: draft.categoryId, roleIds: draft.roleIds };
    const result = draft.group
      ? await updateRoleGroup(guildId, { id: draft.group.id, expectedVersion: draft.group.version }, input)
      : await createRoleGroup(guildId, input);
    if (!result.ok) {
      setDraft({ ...draft, submitting: false, error: roleGroupError(result.error, 'Não foi possível salvar o grupo.') });
      return;
    }
    setDraft(null);
    setNotice(draft.group ? 'Grupo salvo.' : 'Grupo criado.');
    await load();
  }

  async function confirmRemove() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteRoleGroup(guildId, deleteTarget.id);
    setDeleting(false);
    if (!result.ok) { setDeleteError(roleGroupError(result.error, 'Não foi possível apagar o grupo.')); return; }
    if (draft?.group?.id === deleteTarget.id) setDraft(null);
    setDeleteTarget(null);
    setNotice('Grupo apagado.');
    await load();
  }

  async function createCategory() {
    if (!newCategory) return;
    setNewCategory({ ...newCategory, submitting: true, error: null });
    const result = await createRoleGroupCategory(guildId, newCategory.name);
    if (!result.ok) { setNewCategory({ ...newCategory, submitting: false, error: categoryError(result.error, 'Não foi possível criar a categoria.') }); return; }
    setNewCategory(null);
    setNotice('Categoria criada.');
    await load();
  }

  async function renameCategory() {
    if (!renaming) return;
    setRenaming({ ...renaming, submitting: true, error: null });
    const result = await renameRoleGroupCategory(guildId, renaming.id, renaming.name);
    if (!result.ok) { setRenaming({ ...renaming, submitting: false, error: categoryError(result.error, 'Não foi possível renomear a categoria.') }); return; }
    setRenaming(null);
    setNotice('Categoria renomeada.');
    await load();
  }

  async function moveCategory(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= categories.length) return;
    const ids = moveItem(categories.map((category) => category.id), index, direction);
    setReordering(true);
    setProblem(null);
    setNotice(null);
    const result = await reorderRoleGroupCategories(guildId, ids);
    setReordering(false);
    if (!result.ok) setProblem(categoryError(result.error, 'Não foi possível mudar a ordem.'));
    await load();
  }

  async function confirmRemoveCategory() {
    if (!categoryDeleteTarget) return;
    setCategoryDeleting(true);
    setCategoryDeleteError(null);
    const result = await deleteRoleGroupCategory(guildId, categoryDeleteTarget.id);
    setCategoryDeleting(false);
    if (!result.ok) { setCategoryDeleteError(categoryError(result.error, 'Não foi possível apagar a categoria.')); return; }
    if (renaming?.id === categoryDeleteTarget.id) setRenaming(null);
    setCategoryDeleteTarget(null);
    setNotice('Categoria apagada.');
    await load();
  }

  if (loadError) {
    return <Message title="Cargos indisponíveis" action={<button className={primaryButton} type="button" onClick={() => void load()}>Tentar de novo</button>}>{loadError}</Message>;
  }

  if (groups === null) {
    return <StatusSkeleton label="Carregando grupos de cargos" rows={['h-9 w-60', 'h-[72px]']} />;
  }

  const knownCategoryIds = new Set(categories.map((category) => category.id));
  const groupsOf = (categoryId: number | null) => groups.filter((group) => (group.categoryId !== null && knownCategoryIds.has(group.categoryId) ? group.categoryId : null) === categoryId);
  const uncategorized = groupsOf(null);
  // Chaves das seções que podem recolher (para o estado guardado e para "Recolher todas").
  const sectionKeys = [...categories.map((category) => `cat-${category.id}`), ...(uncategorized.length > 0 ? ['none'] : [])];
  const allCollapsed = sectionKeys.length > 0 && sectionKeys.every((key) => collapsed.has(key));

  function renderGroups(items: RoleGroup[]) {
    return (
      <ul className="flex flex-col gap-3">
        {items.map((group) => (
          <GroupCard
            key={group.id}
            group={group}
            rolesById={rolesById}
            onEdit={() => startDraft(group)}
            onDelete={() => { setDeleteError(null); setDeleteTarget(group); }}
          />
        ))}
      </ul>
    );
  }

  return (
    <section className="flex flex-col gap-5" aria-label="Grupos de cargos">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Grupos de cargos</h2>
          <p className="text-sm text-muted">Agrupe cargos do servidor para oferecê-los juntos.</p>
        </div>
        {draft ? null : (
          <div className="flex flex-wrap gap-3">
            <button
              className={outlineButton}
              type="button"
              disabled={newCategory !== null}
              onClick={() => { setNotice(null); setProblem(null); setNewCategory({ name: '', error: null, submitting: false }); }}
            >
              Nova categoria
            </button>
            <button className={primaryButton} type="button" onClick={() => startDraft()}>Novo grupo</button>
          </div>
        )}
      </header>

      {draft ? null : <RolePresetsSection guildId={guildId} onGroupsChanged={() => void load()} />}

      {notice ? <p role="status" className="text-sm text-muted">{notice}</p> : null}
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}

      {deleteTarget ? (
        <ConfirmDialog
          titleId="delete-role-group-title"
          title={`Apagar o grupo “${deleteTarget.name}”?`}
          description="Essa ação não pode ser desfeita."
          error={deleteError}
          busy={deleting}
          onConfirm={() => void confirmRemove()}
          onCancel={() => { if (!deleting) setDeleteTarget(null); }}
        />
      ) : null}

      {categoryDeleteTarget ? (
        <ConfirmDialog
          titleId="delete-role-group-category-title"
          title={`Apagar a categoria “${categoryDeleteTarget.name}”?`}
          description="Os grupos dela passam para “Sem categoria”. Essa ação não pode ser desfeita."
          error={categoryDeleteError}
          busy={categoryDeleting}
          onConfirm={() => void confirmRemoveCategory()}
          onCancel={() => { if (!categoryDeleting) setCategoryDeleteTarget(null); }}
        />
      ) : null}

      {newCategory && !draft ? (
        <NameForm
          fieldId="role-group-category-new"
          label="Nome da categoria"
          maxLength={50}
          autoFocus
          boxed
          value={newCategory.name}
          error={newCategory.error}
          submitting={newCategory.submitting}
          submitLabel="Criar categoria"
          hint={`De 1 a 50 caracteres. Até ${MAX_CATEGORIES} categorias por servidor.`}
          onChange={(name) => setNewCategory({ ...newCategory, name, error: null })}
          onSubmit={() => void createCategory()}
          onCancel={() => setNewCategory(null)}
        />
      ) : null}

      {draft ? (
        <div className={`${card} flex flex-col gap-5 p-5`}>
          <div className="flex max-w-[480px] flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor="role-group-name">Nome do grupo</label>
            <input
              id="role-group-name"
              className={field}
              type="text"
              maxLength={50}
              value={draft.name}
              disabled={draft.submitting}
              onChange={(event) => setDraft({ ...draft, name: event.target.value, error: null })}
            />
          </div>

          <div className="flex max-w-[480px] flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor="role-group-category">Categoria</label>
            <select
              id="role-group-category"
              className={field}
              value={draft.categoryId === null ? '' : String(draft.categoryId)}
              disabled={draft.submitting}
              onChange={(event) => setDraft({ ...draft, categoryId: event.target.value === '' ? null : Number(event.target.value), error: null })}
            >
              <option className="bg-surface text-text" value="">Sem categoria</option>
              {categories.map((category) => <option className="bg-surface text-text" key={category.id} value={String(category.id)}>{category.name}</option>)}
            </select>
            <p className="text-[13px] text-muted">Opcional. A categoria só organiza a lista de grupos.</p>
          </div>

          <div className="flex max-w-[560px] flex-col gap-2.5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium" id="role-group-roles">Cargos do grupo</span>
                <p className="text-[13px] text-muted">A ordem da lista é a ordem dos cargos no grupo, de cima para baixo.</p>
              </div>
              <button
                ref={setPickerAnchor}
                type="button"
                className={`${outlineButton} gap-2`}
                aria-haspopup="dialog"
                aria-expanded={pickerOpen}
                disabled={draft.submitting}
                onClick={() => setPickerOpen((open) => !open)}
              >
                <PlusIcon />
                Adicionar cargos
              </button>
            </div>
            <OrderedRoles
              roleIds={draft.roleIds}
              rolesById={rolesById}
              labelledBy="role-group-roles"
              disabled={draft.submitting}
              onMove={moveRole}
              onRemove={removeRole}
            />
            <p className="text-[13px] text-muted">{`${draft.roleIds.length} de ${MAX_ROLES} cargos`}</p>
          </div>

          {pickerOpen && pickerAnchor ? (
            <RoleMultiPicker
              guildId={guildId}
              value={draft.roleIds}
              anchor={pickerAnchor}
              label="Cargos do grupo"
              max={MAX_ROLES}
              disabled={draft.submitting}
              onChange={setRoles}
              onClose={() => setPickerOpen(false)}
            />
          ) : null}

          {draft.error ? <ErrorMessage message={draft.error} /> : null}

          <div className="flex flex-wrap gap-2">
            <SaveButton saving={draft.submitting} onClick={() => void save()}>Salvar grupo</SaveButton>
            <button className={outlineButton} type="button" disabled={draft.submitting} onClick={() => { setPickerOpen(false); setDraft(null); }}>Cancelar</button>
          </div>
        </div>
      ) : null}

      {groups.length === 0 && categories.length === 0 && !draft ? (
        <p className="text-sm text-muted">Nenhum grupo ainda. Crie o primeiro para agrupar cargos.</p>
      ) : null}

      {draft || (categories.length === 0 && uncategorized.length === 0) ? null : (
        <div className="-mb-4 flex justify-end">
          <ToggleAllButton allCollapsed={allCollapsed} onToggle={() => collapsed.set(allCollapsed ? [] : sectionKeys)} />
        </div>
      )}

      {draft ? null : (
        <div className="flex flex-col gap-10">
          {categories.map((category, index) => {
            const items = groupsOf(category.id);
            return (
              <section key={category.id} aria-label={`Categoria ${category.name}`} className="flex flex-col">
                {renaming?.id === category.id ? (
                  <NameForm
                    fieldId={`role-group-category-${category.id}`}
                    label="Nome da categoria"
                    maxLength={50}
                    autoFocus
                    className="pb-2"
                    value={renaming.name}
                    error={renaming.error}
                    submitting={renaming.submitting}
                    submitLabel="Salvar"
                    onChange={(name) => setRenaming({ ...renaming, name, error: null })}
                    onSubmit={() => void renameCategory()}
                    onCancel={() => setRenaming(null)}
                  />
                ) : (
                  <CategoryHeader
                    name={category.name}
                    count={items.length}
                    first={index === 0}
                    last={index === categories.length - 1}
                    busy={reordering}
                    open={!collapsed.has(`cat-${category.id}`)}
                    contentId={`role-group-category-list-${category.id}`}
                    onToggleOpen={() => collapsed.toggle(`cat-${category.id}`)}
                    onMove={(direction) => void moveCategory(index, direction)}
                    onRename={() => { setNotice(null); setProblem(null); setRenaming({ id: category.id, name: category.name, error: null, submitting: false }); }}
                    onDelete={() => { setCategoryDeleteError(null); setCategoryDeleteTarget(category); }}
                  />
                )}
                {collapsed.has(`cat-${category.id}`) ? null : (
                  <div id={`role-group-category-list-${category.id}`}>
                    {items.length === 0 ? <p className="text-sm text-muted">Nenhum grupo nesta categoria.</p> : renderGroups(items)}
                  </div>
                )}
              </section>
            );
          })}
          {uncategorized.length > 0 ? (
            <section aria-label="Sem categoria" className="flex flex-col">
              {categories.length > 0 ? (
                <UncategorizedHeader count={uncategorized.length} open={!collapsed.has('none')} contentId="role-group-uncategorized-list" onToggleOpen={() => collapsed.toggle('none')} />
              ) : null}
              {categories.length > 0 && collapsed.has('none') ? null : <div id="role-group-uncategorized-list">{renderGroups(uncategorized)}</div>}
            </section>
          ) : null}
        </div>
      )}
    </section>
  );
}

export { RoleGroupsView };
