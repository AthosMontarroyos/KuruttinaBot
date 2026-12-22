'use client';

import { errorText } from '../../lib/error-messages';
import { listAllTemplates, type TemplateErrorCode, type TemplateSummary } from '../../lib/templates-api';
import { ResourceSelect, type ResourceList } from './ResourceSelect';

type TemplateSelectProps = {
  guildId: string;
  /** Nome do template escolhido; vazio quando nenhum. */
  value: string;
  onChange: (name: string) => void;
  label: string;
  /** Texto da opção vazia; padrão "Escolha um template". Em filtro, algo como "Todos". */
  placeholder?: string;
  disabled?: boolean;
};

// Funções fora do componente: o seletor recarrega a lista quando a função de leitura muda.
async function loadTemplates(guildId: string): Promise<ResourceList<TemplateSummary, TemplateErrorCode>> {
  const result = await listAllTemplates(guildId);
  return result.ok ? { ok: true, items: result.data } : { ok: false, error: result.error };
}

function renderTemplates(templates: TemplateSummary[]) {
  return templates.map((template) => (
    <option key={template.name} className="bg-surface text-text" value={template.name}>{template.name}</option>
  ));
}

function missingTemplate(templates: TemplateSummary[], name: string): string | null {
  return templates.some((template) => template.name === name) ? null : `${name} (não existe mais)`;
}

/**
 * Seleção de um template de Mensagens do servidor, por nome. Um nome guardado que não existe mais aparece como
 * "(não existe mais)", para o administrador ver e trocar.
 */
function TemplateSelect({ guildId, value, onChange, label, placeholder = 'Escolha um template', disabled = false }: TemplateSelectProps) {
  return (
    <ResourceSelect
      guildId={guildId}
      value={value}
      onChange={onChange}
      label={label}
      disabled={disabled}
      load={loadTemplates}
      renderOptions={renderTemplates}
      missingLabel={missingTemplate}
      describeError={(error: TemplateErrorCode) => errorText(error)}
      placeholder={placeholder}
      emptyMessage="Nenhum template criado ainda. Crie um em Templates."
      loadingLabel="Carregando templates"
    />
  );
}

export { TemplateSelect };
