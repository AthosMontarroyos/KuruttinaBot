import { CUSTOM_FUNCTION_TYPES } from '@kuruttina/message-templates/custom-functions';
import { ChannelSelect } from '../../../../components/selectors/ChannelSelect';
import { RoleGroupCategorySelect, RoleGroupSelect } from '../../../../components/selectors/RoleGroupSelect';
import { TemplateSelect } from '../../../../components/selectors/TemplateSelect';
import { TicketTypeSelect } from '../../../../components/selectors/TicketTypeSelect';
import { SwitchField } from '../../../../components/Switch';
import { VoiceChannelSelect } from '../../../../components/selectors/VoiceChannelSelect';
import type { CustomFunction } from './custom-actions-api';

type FunctionFieldKind = 'template' | 'channel' | 'voice_channel' | 'roles' | 'role_group' | 'role_category' | 'ticket_type' | 'boolean';
type FunctionField = { key: string; kind: FunctionFieldKind; label: string };
export type FunctionTypeMeta = { label: string; description: string; fields: readonly FunctionField[] };

/** Catálogo de tipos de função, na ordem do seletor. */
export const functionTypeMeta: Record<string, FunctionTypeMeta> = CUSTOM_FUNCTION_TYPES;

/** Valor inicial de cada campo, usado ao adicionar a função. */
function emptyValue(kind: FunctionFieldKind): unknown {
  if (kind === 'roles') return [];
  if (kind === 'boolean') return false;
  // Grupo e categoria são ids numéricos; sem escolha, `null` deixa a função incompleta até o admin escolher.
  if (kind === 'role_group' || kind === 'role_category' || kind === 'ticket_type') return null;
  return '';
}

export function defaultFunctionConfig(type: string): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const field of functionTypeMeta[type]?.fields ?? []) config[field.key] = emptyValue(field.kind);
  return config;
}

/** Lista de IDs de cargo sem entradas vazias ou inválidas. */
export function readRoleIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}

/** Chave do campo de cargos quando ele é o único campo do tipo (adicionar, remover, alternar, definir cargos); senão `null`. */
export function rolesOnlyFieldKey(type: string): string | null {
  const fields = functionTypeMeta[type]?.fields ?? [];
  const [field] = fields;
  return fields.length === 1 && field?.kind === 'roles' ? field.key : null;
}

function FunctionFieldControl({ guildId, field, value, disabled, onChange }: { guildId: string; field: FunctionField; value: unknown; disabled: boolean; onChange: (value: unknown) => void }) {
  const text = typeof value === 'string' ? value : '';
  switch (field.kind) {
    case 'template':
      return <TemplateSelect guildId={guildId} label={field.label} value={text} disabled={disabled} onChange={onChange} />;
    case 'channel':
      return <ChannelSelect guildId={guildId} label={field.label} value={text} disabled={disabled} onChange={onChange} />;
    case 'voice_channel':
      return <VoiceChannelSelect guildId={guildId} label={field.label} value={text} disabled={disabled} onChange={onChange} />;
    case 'roles':
      return null; // Cargos são editados no painel flutuante da engrenagem (`RoleMultiPicker`), não neste formulário.
    case 'role_group':
    case 'role_category': {
      const Select = field.kind === 'role_group' ? RoleGroupSelect : RoleGroupCategorySelect;
      // O valor guardado é o id; o bot lê o grupo ou a categoria na hora do clique.
      return <Select guildId={guildId} label={field.label} value={typeof value === 'number' ? value : null} disabled={disabled} onChange={onChange} />;
    }
    case 'ticket_type':
      // O valor guardado é o id do tipo; o bot confere se ele existe e está ligado na hora do clique.
      return <TicketTypeSelect guildId={guildId} label={field.label} value={typeof value === 'number' ? value : null} disabled={disabled} onChange={onChange} />;
    case 'boolean':
      return <SwitchField label={field.label} checked={value === true} disabled={disabled} onChange={onChange} />;
  }
}

/** Formulário gerado a partir dos campos do tipo da função. Cada alteração devolve a função inteira. */
export function FunctionConfigEditor({ guildId, fn, onChange, disabled = false }: { guildId: string; fn: CustomFunction; onChange: (next: CustomFunction) => void; disabled?: boolean }) {
  const meta = functionTypeMeta[fn.type];
  if (!meta) return <p className="text-sm text-muted">Esta função não tem configuração.</p>;
  if (meta.fields.length === 0) return <p className="text-sm text-muted">Esta função não tem nada para configurar.</p>;
  return (
    <div className="flex flex-col gap-4">
      {meta.fields.map((field) => (
        <FunctionFieldControl
          key={field.key}
          guildId={guildId}
          field={field}
          value={fn.config[field.key]}
          disabled={disabled}
          onChange={(value) => onChange({ ...fn, config: { ...fn.config, [field.key]: value } })}
        />
      ))}
    </div>
  );
}
