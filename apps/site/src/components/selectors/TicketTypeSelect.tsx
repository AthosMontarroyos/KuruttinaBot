'use client';

import { listTicketTypes, type TicketErrorCode, type TicketTypeRecord } from '../../app/dashboard/[serverId]/tickets/tickets-api';
import { errorText } from '../../lib/error-messages';
import { ResourceSelect, type ResourceList } from './ResourceSelect';

type TicketTypeSelectProps = {
  guildId: string;
  /** Id do tipo escolhido; `null` quando nenhum. */
  value: number | null;
  onChange: (id: number | null) => void;
  label: string;
  disabled?: boolean;
};

// Função fora do componente: o seletor recarrega a lista quando a função de leitura muda.
async function loadTypes(guildId: string): Promise<ResourceList<TicketTypeRecord, TicketErrorCode>> {
  const result = await listTicketTypes(guildId);
  return result.ok ? { ok: true, items: result.data.items } : { ok: false, error: result.error };
}

// Tipo desligado continua na lista (um Component antigo pode apontar para ele), marcado como inativo.
function renderTypes(types: TicketTypeRecord[]) {
  return types.map((type) => (
    <option key={type.id} className="bg-surface text-text" value={String(type.id)}>
      {type.enabled ? type.name : `${type.name} (inativo)`}
    </option>
  ));
}

const missingType = (types: TicketTypeRecord[], value: string) => (types.some((type) => String(type.id) === value) ? null : `Tipo ${value} (não existe mais)`);

/**
 * Seleção de um tipo de ticket do servidor para a função "Abrir ticket". O valor é o id do tipo; tipo desligado aparece
 * com "(inativo)" e não abre ticket.
 *
 *     <TicketTypeSelect guildId={guildId} value={ticketTypeId} onChange={setTicketTypeId} label="Tipo de ticket" />
 */
function TicketTypeSelect({ guildId, value, onChange, label, disabled = false }: TicketTypeSelectProps) {
  return (
    <ResourceSelect
      guildId={guildId}
      value={value === null ? '' : String(value)}
      onChange={(id) => onChange(id === '' ? null : Number(id))}
      label={label}
      disabled={disabled}
      load={loadTypes}
      renderOptions={renderTypes}
      missingLabel={missingType}
      describeError={(error) => errorText(error)}
      placeholder="Escolha um tipo"
      emptyMessage="Nenhum tipo criado. Crie um tipo na seção Tickets para usar esta função."
      loadingLabel="Carregando tipos de ticket"
    />
  );
}

export { TicketTypeSelect };
