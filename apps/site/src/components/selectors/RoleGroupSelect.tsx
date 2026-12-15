'use client';

import { errorText } from '../../lib/error-messages';
import { listRoleGroupCategories, listRoleGroups, type RoleGroupErrorCode } from '../../lib/role-groups-api';
import { ResourceSelect, type ResourceList } from './ResourceSelect';

type RowOption = { id: number; label: string };

type RoleRowSelectProps = {
  guildId: string;
  /** Id escolhido; `null` quando nenhum. */
  value: number | null;
  onChange: (id: number | null) => void;
  label: string;
  disabled?: boolean;
};

// Funções fora do componente: o seletor recarrega a lista quando a função de leitura muda.
async function loadGroups(guildId: string): Promise<ResourceList<RowOption, RoleGroupErrorCode>> {
  const [groups, categories] = await Promise.all([listRoleGroups(guildId), listRoleGroupCategories(guildId)]);
  if (!groups.ok) return { ok: false, error: groups.error };
  const names = new Map((categories.ok ? categories.data.items : []).map((item) => [item.id, item.name]));
  return {
    ok: true,
    items: groups.data.items.map((item) => {
      const category = item.categoryId === null ? undefined : names.get(item.categoryId);
      return { id: item.id, label: category ? `${item.name} (${category})` : item.name };
    }),
  };
}

async function loadCategories(guildId: string): Promise<ResourceList<RowOption, RoleGroupErrorCode>> {
  const result = await listRoleGroupCategories(guildId);
  return result.ok ? { ok: true, items: result.data.items.map((item) => ({ id: item.id, label: item.name })) } : { ok: false, error: result.error };
}

function renderRows(options: RowOption[]) {
  return options.map((option) => (
    <option key={option.id} className="bg-surface text-text" value={String(option.id)}>{option.label}</option>
  ));
}

const describeError = (error: RoleGroupErrorCode) => errorText(error);
const missingGroup = (options: RowOption[], value: string) => (options.some((option) => String(option.id) === value) ? null : `Grupo ${value} (não existe mais)`);
const missingCategory = (options: RowOption[], value: string) => (options.some((option) => String(option.id) === value) ? null : `Categoria ${value} (não existe mais)`);

const toId = (value: string) => (value === '' ? null : Number(value));

/** Seleção de um grupo de cargos (com a categoria entre parênteses); o valor é o id do grupo. */
function RoleGroupSelect({ guildId, value, onChange, label, disabled = false }: RoleRowSelectProps) {
  return (
    <ResourceSelect
      guildId={guildId}
      value={value === null ? '' : String(value)}
      onChange={(id) => onChange(toId(id))}
      label={label}
      disabled={disabled}
      load={loadGroups}
      renderOptions={renderRows}
      missingLabel={missingGroup}
      describeError={describeError}
      placeholder="Escolha um grupo"
      emptyMessage="Nenhum grupo de cargos criado ainda. Crie um em Cargos."
      loadingLabel="Carregando grupos de cargos"
    />
  );
}

/** Seleção de uma categoria de grupos de cargos; o valor é o id da categoria. */
function RoleGroupCategorySelect({ guildId, value, onChange, label, disabled = false }: RoleRowSelectProps) {
  return (
    <ResourceSelect
      guildId={guildId}
      value={value === null ? '' : String(value)}
      onChange={(id) => onChange(toId(id))}
      label={label}
      disabled={disabled}
      load={loadCategories}
      renderOptions={renderRows}
      missingLabel={missingCategory}
      describeError={describeError}
      placeholder="Escolha uma categoria"
      emptyMessage="Nenhuma categoria de cargos criada ainda. Crie uma em Cargos."
      loadingLabel="Carregando categorias de cargos"
    />
  );
}

export { RoleGroupCategorySelect, RoleGroupSelect };
