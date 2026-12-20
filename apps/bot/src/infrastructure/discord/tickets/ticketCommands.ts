import type { Client, Guild, GuildMember } from 'discord.js';
import type { TicketCommandPort, TicketCommandResult, TicketTypeOption } from '#bot/command-system/types.js';
import type { TicketRecord, TicketTypeRecord } from './ticketPorts.js';
import { isTicketStaff, type TicketService } from './ticketService.js';
import { findTypeByName } from './ticketTypeMatch.js';

/** Leituras que o adaptador faz além do serviço. O banco real satisfaz este formato. */
export interface TicketCommandDatabase {
  readonly ticketTypes: {
    list(guildId: string): Promise<readonly TicketTypeRecord[]>;
  };
  readonly tickets: {
    findByChannel(guildId: string, channelId: string): Promise<TicketRecord | null>;
  };
}

export interface TicketCommandAdapterOptions {
  readonly client: Pick<Client, 'guilds'>;
  readonly db: TicketCommandDatabase;
  readonly service: TicketService;
}

/** Membro do servidor, ou `null` quando não está nele. Falha de rede também vira `null` e a recusa diz "não encontrei". */
async function memberOf(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch(userId);
  } catch {
    return null;
  }
}

/**
 * Operações de ticket para os comandos, por ids. Resolve o servidor pelo cache do cliente, o membro pelo Discord e
 * o ticket pelo canal; as regras de quem pode o quê ficam no serviço, salvo a abertura em nome de outra pessoa e a
 * remoção de quem abriu, que são decididas aqui.
 */
export function createTicketCommandPort(options: TicketCommandAdapterOptions): TicketCommandPort {
  const { client, db, service } = options;

  function guildOf(guildId: string): Guild | null {
    return client.guilds.cache.get(guildId) ?? null;
  }

  async function enabledTypes(guildId: string): Promise<TicketTypeRecord[]> {
    return (await db.ticketTypes.list(guildId)).filter((type) => type.enabled);
  }

  /** Ticket do canal e membro que pediu, ou o motivo da recusa. */
  async function ticketAndMember(
    guildId: string,
    channelId: string,
    actorId: string,
  ): Promise<{ guild: Guild; ticket: TicketRecord; member: GuildMember } | Exclude<TicketCommandResult, { ok: true }>> {
    const guild = guildOf(guildId);
    if (!guild) return { ok: false, reason: 'unavailable' };
    const ticket = await db.tickets.findByChannel(guildId, channelId);
    if (!ticket) return { ok: false, reason: 'not_ticket' };
    const member = await memberOf(guild, actorId);
    if (!member) return { ok: false, reason: 'member_missing' };
    return { guild, ticket, member };
  }

  function fromService(result: { ok: true } | { ok: false; emojiName: string; message: string }): TicketCommandResult {
    return result.ok ? { ok: true } : { ok: false, reason: 'service', emojiName: result.emojiName, message: result.message };
  }

  return {
    async listTypes(guildId: string): Promise<readonly TicketTypeOption[]> {
      return (await enabledTypes(guildId)).map((type) => ({ id: type.id, name: type.name }));
    },

    async open({ guildId, openerId, actorId, typeName }): Promise<TicketCommandResult> {
      const guild = guildOf(guildId);
      if (!guild) return { ok: false, reason: 'unavailable' };
      const type = findTypeByName(await enabledTypes(guildId), typeName);
      if (!type) return { ok: false, reason: 'type_unknown' };

      // Abrir para outra pessoa é da equipe do tipo (cargo de staff ou Gerenciar canais), não de qualquer membro.
      if (openerId !== actorId) {
        const actor = await memberOf(guild, actorId);
        if (!actor || !isTicketStaff(actor, type)) return { ok: false, reason: 'not_staff' };
      }
      const opener = await memberOf(guild, openerId);
      if (!opener) return { ok: false, reason: 'member_missing' };

      const result = await service.open({ guild, opener, typeId: type.id, actorId });
      return result.ok ? { ok: true, channelId: result.channelId } : fromService(result);
    },

    async close({ guildId, channelId, actorId, reason }): Promise<TicketCommandResult> {
      const found = await ticketAndMember(guildId, channelId, actorId);
      if (!('guild' in found)) return found;
      return fromService(await service.close({ ticket: found.ticket, member: found.member, reason }));
    },

    async addMember({ guildId, channelId, actorId, targetId }): Promise<TicketCommandResult> {
      const found = await ticketAndMember(guildId, channelId, actorId);
      if (!('guild' in found)) return found;
      return fromService(await service.addMember({ ticket: found.ticket, member: found.member, target: { id: targetId } }));
    },

    async removeMember({ guildId, channelId, actorId, targetId }): Promise<TicketCommandResult> {
      const found = await ticketAndMember(guildId, channelId, actorId);
      if (!('guild' in found)) return found;
      if (found.ticket.openerId === targetId) return { ok: false, reason: 'opener' };
      return fromService(await service.removeMember({ ticket: found.ticket, member: found.member, target: { id: targetId } }));
    },

    async rename({ guildId, channelId, actorId, name }): Promise<TicketCommandResult> {
      const found = await ticketAndMember(guildId, channelId, actorId);
      if (!('guild' in found)) return found;
      return fromService(await service.rename({ ticket: found.ticket, member: found.member, name }));
    },
  };
}

