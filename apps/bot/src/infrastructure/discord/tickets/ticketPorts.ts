import type { TicketMode } from '@kuruttina/message-templates/ticket-config';
import type { LogCandidate } from '#bot/application/logs/types.js';

/**
 * Tipo de ticket como o banco devolve (`database.ticketTypes`). `messages` é o JSON cru: o serviço valida de novo
 * antes de usar, porque a linha pode ter sido gravada por outra versão do site.
 */
export interface TicketTypeRecord {
  readonly id: number;
  readonly name: string;
  readonly enabled: boolean;
  readonly mode: TicketMode;
  readonly parentId: string;
  readonly staffRoleIds: readonly string[];
  readonly namePattern: string;
  readonly maxOpenPerUser: number;
  readonly messages: unknown;
  readonly version: number;
  readonly updatedAt: Date;
}

export type TicketStatus = 'opening' | 'open' | 'closed';

/** Ticket como o banco devolve (`database.tickets`). O motivo do fechamento não é gravado. */
export interface TicketRecord {
  readonly id: number;
  readonly typeId: number | null;
  readonly typeName: string;
  readonly number: number;
  readonly mode: TicketMode;
  readonly channelId: string | null;
  readonly channelName: string | null;
  readonly openerId: string;
  readonly claimedBy: string | null;
  readonly status: TicketStatus;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
  readonly closedBy: string | null;
}

export type ReserveTicketResult =
  | { readonly ok: true; readonly ticket: TicketRecord }
  | { readonly ok: false; readonly code: 'limit'; readonly openChannelIds: readonly string[] }
  | { readonly ok: false; readonly code: 'guild_limit' };

export type ClaimTicketResult =
  | { readonly ok: true; readonly ticket: TicketRecord }
  | { readonly ok: false; readonly claimedBy: string | null };

/** Subconjunto do `database` que o sistema de tickets usa. O banco implementa; os testes passam um falso. */
export interface TicketDatabasePort {
  ticketTypes: {
    get(guildId: string, id: number): Promise<TicketTypeRecord | null>;
  };
  tickets: {
    reserve(input: {
      guildId: string;
      typeId: number;
      typeName: string;
      mode: TicketMode;
      openerId: string;
      maxOpen: number;
    }): Promise<ReserveTicketResult>;
    markOpen(guildId: string, id: number, channelId: string, channelName: string): Promise<TicketRecord | null>;
    discard(guildId: string, id: number): Promise<void>;
    findByChannel(guildId: string, channelId: string): Promise<TicketRecord | null>;
    get(guildId: string, id: number): Promise<TicketRecord | null>;
    close(guildId: string, id: number, closedBy: string): Promise<TicketRecord | null>;
    reopen(guildId: string, id: number): Promise<TicketRecord | null>;
    claim(guildId: string, id: number, userId: string): Promise<ClaimTicketResult>;
    rename(guildId: string, id: number, channelName: string): Promise<TicketRecord | null>;
    remove(guildId: string, id: number): Promise<boolean>;
    removeByChannel(guildId: string, channelId: string): Promise<boolean>;
  };
}

/** Entrada de log do resolvedor. Os tickets não têm regra de conflito, então saem na hora. */
export interface TicketLogPort {
  submit(candidate: LogCandidate): void;
}

/** Falha que vai ao usuário: `emojiName` é a chave do catálogo e `message` é o texto sem emoji. */
export interface TicketFailure {
  readonly ok: false;
  readonly emojiName: string;
  readonly message: string;
}

export type TicketOpenResult = { readonly ok: true; readonly channelId: string } | TicketFailure;

export type TicketActionResult = { readonly ok: true } | TicketFailure;
