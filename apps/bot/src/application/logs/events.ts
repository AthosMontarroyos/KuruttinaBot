import type { EmbedLevel } from '#bot/application/messages/embedColors.js';

/** Categorias de log. O site agrupa a configuração por elas. */
export const LOG_CATEGORIES = ['members', 'moderation', 'messages', 'voice', 'channels', 'roles', 'server', 'tickets'] as const;
export type LogCategory = typeof LOG_CATEGORIES[number];

export interface LogFieldDefinition {
  readonly name: string;
  /** Emoji do catálogo antes do nome do campo; some quando indisponível. */
  readonly emoji?: string;
  /** Texto com `{valor}`. O campo some quando algum valor citado está ausente ou vazio. */
  readonly value: string;
  readonly inline?: boolean;
  /** Texto longo e fiel ao original: acima de 1024 caracteres continua em campos seguintes, até o limite do embed. */
  readonly long?: boolean;
}

export interface LogEventDefinition {
  readonly category: LogCategory;
  /** Nível padrão da barra do embed; uma regra pode sobrescrevê-lo. */
  readonly level: EmbedLevel;
  /**
   * Emojis do título. O primeiro tem alternativa Unicode no resolver e garante o emoji da
   * mensagem; os demais são complementos e somem quando indisponíveis.
   */
  readonly emojis: readonly [string, ...string[]];
  readonly title: string;
  /** Frase do embed, com `{valor}`. */
  readonly phrase: string;
  readonly fields: readonly LogFieldDefinition[];
}

const member = { name: 'Membro', emoji: 'ID', value: '{member}', inline: true } as const;
const channel = { name: 'Canal', value: '{channel}', inline: true } as const;
const replyTo = { name: 'Em resposta a', value: '{replyTo}' } as const;
const reason = { name: 'Motivo', emoji: 'Note', value: '{reason}' } as const;
const changes = { name: 'Alterações', value: '{changes}' } as const;
const ticketType = { name: 'Tipo', value: '{type}', inline: true } as const;
const ticketNumber = { name: 'Número', value: '{number}', inline: true } as const;
const ticketOpener = { name: 'Aberto por', value: '{opener}', inline: true } as const;

/**
 * Todos os eventos de log, na ordem do catálogo aprovado. A chave é a mesma gravada em
 * `bot_private.guild_log_events.event_key`. Falas e emojis: docs/project/bot-personality.md.
 */
export const LOG_EVENTS = {
  // Membros
  'member.join': { category: 'members', level: 'default', emojis: ['add', 'Hi'], title: 'Membro entrou', phrase: '{member} entrou no servidor.', fields: [member, { name: 'Conta criada', value: '{accountAge}', inline: true }, { name: 'Total de membros', value: '{memberCount}', inline: true }, { name: 'Convite usado', value: '{invite}' }] },
  'member.leave': { category: 'members', level: 'default', emojis: ['guild', 'cry'], title: 'Membro saiu', phrase: '{member} saiu do servidor.', fields: [member, { name: 'Entrou em', value: '{joinedAt}', inline: true }, { name: 'Cargos que tinha', value: '{roles}', long: true }] },
  'app.add': { category: 'members', level: 'default', emojis: ['add', 'developer'], title: 'Aplicativo adicionado', phrase: 'O aplicativo {member} foi adicionado ao servidor.', fields: [{ name: 'Aplicativo', value: '{member}', inline: true }, { name: 'Cargo criado', value: '{role} (automático)', inline: true }] },
  'app.remove': { category: 'members', level: 'default', emojis: ['guild', 'developer'], title: 'Aplicativo removido', phrase: 'O aplicativo {member} saiu do servidor.', fields: [{ name: 'Aplicativo', value: '{member}', inline: true }, { name: 'Causa', value: '{cause}' }] },
  'member.nickname_set': { category: 'members', level: 'default', emojis: ['label'], title: 'Apelido definido', phrase: 'O apelido de {member} foi definido.', fields: [member, { name: 'Novo apelido', value: '{after}', inline: true }] },
  'member.nickname_changed': { category: 'members', level: 'default', emojis: ['label'], title: 'Apelido alterado', phrase: 'O apelido de {member} foi alterado.', fields: [member, { name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'member.nickname_reset': { category: 'members', level: 'default', emojis: ['label'], title: 'Apelido removido', phrase: 'O apelido de {member} foi removido.', fields: [member, { name: 'Apelido anterior', value: '{before}', inline: true }] },
  'member.role_add': { category: 'members', level: 'default', emojis: ['add', 'star'], title: 'Cargo adicionado', phrase: '{member} recebeu o cargo {role}.', fields: [member, { name: 'Cargo', value: '{role}', inline: true }] },
  'member.role_remove': { category: 'members', level: 'default', emojis: ['error', 'trash'], title: 'Cargo removido', phrase: '{member} perdeu o cargo {role}.', fields: [member, { name: 'Cargo', value: '{role}', inline: true }] },
  'member.avatar_update': { category: 'members', level: 'default', emojis: ['photo'], title: 'Foto de perfil global alterada', phrase: '{member} trocou a foto do **perfil global** (vale em todos os servidores).', fields: [member, ...[{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }]] },
  'member.server_avatar_update': { category: 'members', level: 'default', emojis: ['photo'], title: 'Foto de perfil do servidor alterada', phrase: '{member} trocou a foto do **perfil deste servidor** (recurso do Nitro). O perfil global não mudou.', fields: [member, ...[{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }]] },
  'member.server_banner_update': { category: 'members', level: 'default', emojis: ['photo'], title: 'Banner do perfil do servidor alterado', phrase: '{member} trocou o banner do **perfil deste servidor** (recurso do Nitro). O perfil global não mudou.', fields: [member, ...[{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }]] },
  'member.name_update': { category: 'members', level: 'default', emojis: ['label'], title: 'Nome do perfil global alterado', phrase: '{member} alterou o nome do **perfil global**.', fields: [member, { name: 'Mudanças', value: '{changes}' }] },
  'member.boost_start': { category: 'members', level: 'default', emojis: ['add', 'star'], title: 'Impulso iniciado', phrase: '{member} começou a impulsionar o servidor.', fields: [member, { name: 'Impulsos do servidor', value: '{boosts}', inline: true }] },
  'member.boost_end': { category: 'members', level: 'default', emojis: ['error', 'star'], title: 'Impulso encerrado', phrase: '{member} deixou de impulsionar o servidor.', fields: [member, { name: 'Impulsos do servidor', value: '{boosts}', inline: true }] },

  // Moderação
  'moderation.ban': { category: 'moderation', level: 'danger', emojis: ['moderation', 'ban'], title: 'Membro banido', phrase: '{member} foi banido.', fields: [member, reason] },
  'moderation.unban': { category: 'moderation', level: 'default', emojis: ['moderation', 'happy'], title: 'Banimento revogado', phrase: 'O banimento de {member} foi revogado.', fields: [member, reason] },
  'moderation.kick': { category: 'moderation', level: 'danger', emojis: ['moderation', 'kick'], title: 'Membro expulso', phrase: '{member} foi expulso.', fields: [member, reason] },
  'moderation.timeout': { category: 'moderation', level: 'warning', emojis: ['moderation', 'jail'], title: 'Castigo aplicado', phrase: '{member} recebeu um castigo.', fields: [member, { name: 'Termina em', emoji: 'info', value: '{until}', inline: true }, reason] },
  'moderation.untimeout': { category: 'moderation', level: 'default', emojis: ['moderation', 'unmute'], title: 'Castigo removido', phrase: 'O castigo de {member} foi removido.', fields: [member, reason] },
  'moderation.timeout_expired': { category: 'moderation', level: 'default', emojis: ['moderation', 'info'], title: 'Castigo terminou', phrase: 'O castigo de {member} terminou.', fields: [member] },

  // Mensagens
  'message.delete': { category: 'messages', level: 'default', emojis: ['cleaning', 'trash'], title: 'Mensagem apagada', phrase: 'Uma mensagem de {author} foi apagada em {channel}.', fields: [{ name: 'Conteúdo', value: '{content}', long: true }, channel, replyTo, { name: 'Anexos', value: '{attachments}' }] },
  'message.delete_by_moderator': { category: 'messages', level: 'warning', emojis: ['warning'], title: 'Mensagem apagada por moderador', phrase: '{actor} apagou uma mensagem de {author} em {channel}.', fields: [{ name: 'Autor da mensagem', emoji: 'ID', value: '{author}', inline: true }, channel, replyTo, { name: 'Conteúdo', value: '{content}', long: true }, { name: 'Anexos', value: '{attachments}' }] },
  'message.edit': { category: 'messages', level: 'default', emojis: ['Documentation'], title: 'Mensagem editada', phrase: '{author} editou uma mensagem em {channel}.', fields: [{ name: 'Antes', value: '{before}', long: true }, { name: 'Depois', value: '{after}', long: true }, { name: 'Mensagem', value: '{link}' }] },
  'message.bulk_delete': { category: 'messages', level: 'default', emojis: ['cleaning', 'trash'], title: 'Mensagens apagadas em massa', phrase: '{count} mensagens foram apagadas em {channel}.', fields: [channel, { name: 'Quantidade', value: '{count}', inline: true }, { name: 'Mensagens em cache', value: '{cached}', inline: true }] },
  'message.pin': { category: 'messages', level: 'default', emojis: ['Documentation', 'star'], title: 'Mensagem fixada', phrase: 'Uma mensagem de {author} foi fixada em {channel}.', fields: [{ name: 'Conteúdo', value: '{content}', long: true }, { name: 'Mensagem', value: '{link}' }] },
  'message.unpin': { category: 'messages', level: 'default', emojis: ['Documentation', 'error'], title: 'Mensagem desafixada', phrase: 'Uma mensagem de {author} foi desafixada em {channel}.', fields: [{ name: 'Conteúdo', value: '{content}', long: true }, { name: 'Mensagem', value: '{link}' }] },

  // Voz
  'voice.join': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'voice'], title: 'Entrou na call', phrase: '{member} entrou em {channel}.', fields: [member, channel] },
  'voice.leave': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'voice'], title: 'Saiu da call', phrase: '{member} saiu de {channel}.', fields: [member, channel] },
  'voice.forced_leave': { category: 'voice', level: 'danger', emojis: ['moderation', 'kick'], title: 'Desconectado da call', phrase: '{member} foi desconectado de {channel}.', fields: [member, channel] },
  'voice.move': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'voice'], title: 'Mudou de call', phrase: '{member} foi de {from} para {to}.', fields: [member, { name: 'De', value: '{from}', inline: true }, { name: 'Para', value: '{to}', inline: true }] },
  'voice.moved': { category: 'voice', level: 'default', emojis: ['moderation', 'voice'], title: 'Movido de call', phrase: '{member} foi movido de {from} para {to}.', fields: [member, { name: 'De', value: '{from}', inline: true }, { name: 'Para', value: '{to}', inline: true }] },
  'voice.muted': { category: 'voice', level: 'default', emojis: ['moderation', 'mute'], title: 'Microfone silenciado', phrase: '{member} teve o microfone silenciado.', fields: [member, channel] },
  'voice.unmuted': { category: 'voice', level: 'default', emojis: ['moderation', 'unmute'], title: 'Microfone liberado', phrase: '{member} teve o microfone liberado.', fields: [member, channel] },
  'voice.deafened': { category: 'voice', level: 'default', emojis: ['moderation', 'voice'], title: 'Áudio desativado', phrase: '{member} teve o áudio desativado.', fields: [member, channel] },
  'voice.undeafened': { category: 'voice', level: 'default', emojis: ['moderation', 'voice'], title: 'Áudio liberado', phrase: '{member} teve o áudio liberado.', fields: [member, channel] },
  'voice.self_muted': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'mute'], title: 'Microfone desligado pelo próprio usuário', phrase: '{member} desligou o próprio microfone (ação do próprio usuário).', fields: [member, channel] },
  'voice.self_unmuted': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'unmute'], title: 'Microfone ligado pelo próprio usuário', phrase: '{member} ligou o próprio microfone (ação do próprio usuário).', fields: [member, channel] },
  'voice.self_deafened': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'voice'], title: 'Áudio desativado pelo próprio usuário', phrase: '{member} desativou o próprio áudio e deixou de ouvir a call (ação do próprio usuário).', fields: [member, channel] },
  'voice.self_undeafened': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'voice'], title: 'Áudio reativado pelo próprio usuário', phrase: '{member} reativou o próprio áudio (ação do próprio usuário).', fields: [member, channel] },
  'voice.stream_start': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'ShareScreen'], title: 'Transmissão aberta', phrase: '{member} abriu uma transmissão em {channel}.', fields: [member, channel] },
  'voice.stream_stop': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'ShareScreen'], title: 'Transmissão encerrada', phrase: '{member} encerrou a transmissão em {channel}.', fields: [member, channel] },
  'voice.stage_join': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'stage'], title: 'Subiu ao palco', phrase: '{member} subiu ao palco {channel}.', fields: [member, { name: 'Palco', value: '{channel}', inline: true }] },
  'voice.stage_leave': { category: 'voice', level: 'default', emojis: ['ChannelBrowser', 'stage'], title: 'Saiu do palco', phrase: '{member} saiu do palco {channel}.', fields: [member, { name: 'Palco', value: '{channel}', inline: true }] },
  'voice.stage_authorized': { category: 'voice', level: 'default', emojis: ['moderation', 'unlock'], title: 'Autorizado no palco', phrase: '{member} foi autorizado a falar no palco {channel}.', fields: [member, { name: 'Palco', value: '{channel}', inline: true }] },

  // Canais
  'channel.create': { category: 'channels', level: 'default', emojis: ['ChannelBrowser', 'add'], title: 'Canal criado', phrase: 'O canal {channel} foi criado.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Tipo', value: '{type}', inline: true }, { name: 'Categoria', value: '{parent}', inline: true }] },
  'channel.delete': { category: 'channels', level: 'danger', emojis: ['ChannelBrowser', 'trash'], title: 'Canal apagado', phrase: 'O canal **{name}** foi apagado.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Tipo', value: '{type}', inline: true }, { name: 'Categoria', value: '{parent}', inline: true }] },
  'channel.update': { category: 'channels', level: 'default', emojis: ['settings'], title: 'Canal alterado', phrase: 'O canal {channel} foi alterado.', fields: [changes] },
  'channel.permissions': { category: 'channels', level: 'warning', emojis: ['lock'], title: 'Permissões alteradas', phrase: 'As permissões de {channel} foram alteradas.', fields: [{ name: 'Alvo', value: '{target}', inline: true }, channel, changes] },
  'thread.create': { category: 'channels', level: 'default', emojis: ['ChannelBrowser', 'add'], title: 'Tópico criado', phrase: 'O tópico {thread} foi criado em {channel}.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Canal', value: '{channel}', inline: true }, { name: 'Arquivamento automático', value: '{autoArchive}', inline: true }] },
  'thread.delete': { category: 'channels', level: 'default', emojis: ['ChannelBrowser', 'trash'], title: 'Tópico apagado', phrase: 'O tópico **{name}** foi apagado em {channel}.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Canal', value: '{channel}', inline: true }] },
  'thread.update': { category: 'channels', level: 'default', emojis: ['settings'], title: 'Tópico alterado', phrase: 'O tópico {thread} foi alterado.', fields: [{ name: 'Mudanças', value: '{changes}' }, { name: 'Canal', value: '{channel}', inline: true }] },

  // Cargos
  'role.create': { category: 'roles', level: 'default', emojis: ['guild', 'add'], title: 'Cargo criado', phrase: 'O cargo {role} foi criado.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Cor', value: '{color}', inline: true }] },
  'role.delete': { category: 'roles', level: 'danger', emojis: ['guild', 'trash'], title: 'Cargo apagado', phrase: 'O cargo **{name}** foi apagado.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Cor', value: '{color}', inline: true }, { name: 'Causa', value: '{cause}' }] },
  'role.update': { category: 'roles', level: 'warning', emojis: ['settings'], title: 'Cargo alterado', phrase: 'O cargo {role} foi alterado.', fields: [changes] },

  // Servidor
  'emoji.create': { category: 'server', level: 'default', emojis: ['add'], title: 'Emoji criado', phrase: 'O emoji **{name}** foi criado.', fields: [{ name: 'Emoji', value: '{emoji}', inline: true }, { name: 'Nome', value: '{name}', inline: true }] },
  'emoji.delete': { category: 'server', level: 'default', emojis: ['error'], title: 'Emoji removido', phrase: 'O emoji **{name}** foi removido.', fields: [{ name: 'Nome', value: '{name}', inline: true }] },
  'emoji.update': { category: 'server', level: 'default', emojis: ['label'], title: 'Emoji alterado', phrase: 'O emoji foi renomeado.', fields: [{ name: 'Emoji', value: '{emoji}', inline: true }, { name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'sticker.create': { category: 'server', level: 'default', emojis: ['photo', 'add'], title: 'Figurinha criada', phrase: 'A figurinha **{name}** foi criada.', fields: [{ name: 'Nome', value: '{name}', inline: true }] },
  'sticker.update': { category: 'server', level: 'default', emojis: ['photo', 'label'], title: 'Figurinha alterada', phrase: 'A figurinha **{name}** foi alterada.', fields: [changes] },
  'sticker.delete': { category: 'server', level: 'default', emojis: ['photo', 'trash'], title: 'Figurinha removida', phrase: 'A figurinha **{name}** foi removida.', fields: [{ name: 'Nome', value: '{name}', inline: true }] },
  'soundboard.create': { category: 'server', level: 'default', emojis: ['settings', 'add'], title: 'Efeito sonoro criado', phrase: 'O efeito sonoro **{name}** foi criado.', fields: [{ name: 'Nome', value: '{name}', inline: true }, { name: 'Emoji do efeito', value: '{emoji}', inline: true }] },
  'soundboard.delete': { category: 'server', level: 'default', emojis: ['settings', 'trash'], title: 'Efeito sonoro removido', phrase: 'O efeito sonoro **{name}** foi removido.', fields: [{ name: 'Nome', value: '{name}', inline: true }] },
  'soundboard.update': { category: 'server', level: 'default', emojis: ['settings'], title: 'Efeito sonoro alterado', phrase: 'O efeito sonoro **{name}** foi alterado.', fields: [changes] },
  'invite.create': { category: 'server', level: 'default', emojis: ['add', 'link'], title: 'Convite criado', phrase: 'Um convite foi criado para {channel}.', fields: [{ name: 'Código', value: '{code}', inline: true }, channel, { name: 'Expira em', value: '{expires}', inline: true }, { name: 'Usos máximos', value: '{maxUses}', inline: true }] },
  'invite.expired': { category: 'server', level: 'default', emojis: ['loading', 'link'], title: 'Convite expirado', phrase: 'O convite **{code}** expirou.', fields: [{ name: 'Código', value: '{code}', inline: true }, channel] },
  'invite.exhausted': { category: 'server', level: 'default', emojis: ['stats', 'link'], title: 'Convite esgotado', phrase: 'O convite **{code}** atingiu o limite de usos.', fields: [{ name: 'Código', value: '{code}', inline: true }, channel, { name: 'Usos máximos', value: '{maxUses}', inline: true }] },
  'invite.delete': { category: 'server', level: 'default', emojis: ['error', 'link'], title: 'Convite excluído', phrase: 'O convite **{code}** foi excluído.', fields: [{ name: 'Código', value: '{code}', inline: true }, channel] },
  'server.name_update': { category: 'server', level: 'default', emojis: ['guild', 'label'], title: 'Nome do servidor alterado', phrase: 'O nome do servidor foi alterado.', fields: [{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'server.icon_update': { category: 'server', level: 'default', emojis: ['photo'], title: 'Foto do servidor alterada', phrase: 'A foto do servidor foi alterada.', fields: [{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'server.banner_update': { category: 'server', level: 'default', emojis: ['photo'], title: 'Banner do servidor alterado', phrase: 'O banner do servidor foi alterado.', fields: [{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'server.splash_update': { category: 'server', level: 'default', emojis: ['photo'], title: 'Fundo do convite alterado', phrase: 'A imagem de fundo do convite do servidor foi alterada.', fields: [{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
  'server.description_update': { category: 'server', level: 'default', emojis: ['Documentation'], title: 'Descrição do servidor alterada', phrase: 'A descrição do servidor foi alterada.', fields: [{ name: 'Antes', value: '{before}', long: true }, { name: 'Depois', value: '{after}', long: true }] },
  'server.update': { category: 'server', level: 'warning', emojis: ['settings'], title: 'Configurações do servidor alteradas', phrase: 'As configurações do servidor foram alteradas.', fields: [{ name: 'Mudanças', value: '{changes}', long: true }] },
  'scheduled_event.create': { category: 'server', level: 'default', emojis: ['guild', 'add'], title: 'Evento criado', phrase: 'O evento **{name}** foi criado.', fields: [{ name: 'Quando', value: '{when}', inline: true }, { name: 'Onde', value: '{where}', inline: true }, { name: 'Descrição', value: '{description}' }] },
  'scheduled_event.update': { category: 'server', level: 'default', emojis: ['guild', 'settings'], title: 'Evento alterado', phrase: 'O evento **{name}** foi alterado.', fields: [{ name: 'Mudanças', value: '{changes}', long: true }] },
  'scheduled_event.delete': { category: 'server', level: 'default', emojis: ['guild', 'trash'], title: 'Evento apagado', phrase: 'O evento **{name}** foi apagado.', fields: [{ name: 'Quando', value: '{when}', inline: true }, { name: 'Onde', value: '{where}', inline: true }] },
  'scheduled_event.start': { category: 'server', level: 'default', emojis: ['guild', 'star'], title: 'Evento iniciado', phrase: 'O evento **{name}** começou.', fields: [{ name: 'Onde', value: '{where}', inline: true }] },
  'scheduled_event.end': { category: 'server', level: 'default', emojis: ['guild', 'loading'], title: 'Evento encerrado', phrase: 'O evento **{name}** terminou.', fields: [{ name: 'Onde', value: '{where}', inline: true }] },
  'automod.create': { category: 'server', level: 'default', emojis: ['moderation', 'add'], title: 'Regra do AutoMod criada', phrase: 'A regra **{name}** do AutoMod foi criada.', fields: [{ name: 'Tipo', value: '{trigger}', inline: true }, { name: 'Estado', value: '{state}', inline: true }, { name: 'Ações', value: '{actions}' }] },
  'automod.update': { category: 'server', level: 'warning', emojis: ['moderation', 'settings'], title: 'Regra do AutoMod alterada', phrase: 'A regra **{name}** do AutoMod foi alterada.', fields: [{ name: 'Mudanças', value: '{changes}', long: true }] },
  'automod.delete': { category: 'server', level: 'warning', emojis: ['moderation', 'trash'], title: 'Regra do AutoMod apagada', phrase: 'A regra **{name}** do AutoMod foi apagada.', fields: [{ name: 'Tipo', value: '{trigger}', inline: true }] },
  'webhook.create': { category: 'server', level: 'default', emojis: ['settings', 'add'], title: 'Webhook criado', phrase: 'Um webhook foi criado em {channel}.', fields: [{ name: 'Canal', value: '{channel}', inline: true }] },
  'webhook.update': { category: 'server', level: 'default', emojis: ['settings'], title: 'Webhooks alterados', phrase: 'Os webhooks de {channel} foram alterados.', fields: [{ name: 'Canal', value: '{channel}', inline: true }] },
  'webhook.delete': { category: 'server', level: 'warning', emojis: ['settings', 'trash'], title: 'Webhook apagado', phrase: 'Um webhook foi apagado em {channel}.', fields: [{ name: 'Canal', value: '{channel}', inline: true }] },
  'server.template_create': { category: 'server', level: 'warning', emojis: ['guild', 'add'], title: 'Modelo do servidor criado', phrase: 'O modelo do servidor **{name}** foi criado.', fields: [{ name: 'Link', value: '{link}' }, { name: 'Descrição', value: '{description}' }, { name: 'Criado por', value: '{creator}', inline: true }] },
  'server.template_update': { category: 'server', level: 'warning', emojis: ['guild', 'settings'], title: 'Modelo do servidor atualizado', phrase: 'O modelo do servidor **{name}** foi atualizado.', fields: [{ name: 'Mudanças', value: '{changes}', long: true }, { name: 'Link', value: '{link}' }] },
  'server.template_delete': { category: 'server', level: 'warning', emojis: ['guild', 'trash'], title: 'Modelo do servidor apagado', phrase: 'O modelo do servidor **{name}** foi apagado.', fields: [{ name: 'Link', value: '{link}' }] },

  // Tickets
  'ticket.open': { category: 'tickets', level: 'default', emojis: ['add', 'folder'], title: 'Ticket aberto', phrase: '{opener} abriu o ticket {ticket}.', fields: [ticketType, ticketNumber, ticketOpener] },
  'ticket.claim': { category: 'tickets', level: 'default', emojis: ['moderation', 'StaffPing'], title: 'Ticket assumido', phrase: '{actor} assumiu o ticket {ticket}.', fields: [ticketType, ticketOpener] },
  'ticket.close': { category: 'tickets', level: 'warning', emojis: ['lock', 'sucess'], title: 'Ticket fechado', phrase: '{actor} fechou o ticket {ticket}.', fields: [ticketType, ticketOpener, { name: 'Assumido por', value: '{claimer}', inline: true }, { name: 'Duração', value: '{duration}', inline: true }, reason] },
  'ticket.reopen': { category: 'tickets', level: 'default', emojis: ['settings', 'unlock'], title: 'Ticket reaberto', phrase: '{actor} reabriu o ticket {ticket}.', fields: [ticketType, ticketOpener] },
  'ticket.delete': { category: 'tickets', level: 'danger', emojis: ['cleaning', 'trash'], title: 'Ticket apagado', phrase: '{actor} apagou o ticket **{name}**.', fields: [ticketType, ticketOpener] },
  'ticket.member_add': { category: 'tickets', level: 'default', emojis: ['add', 'ID'], title: 'Membro adicionado ao ticket', phrase: '{actor} adicionou {member} ao ticket {ticket}.', fields: [member] },
  'ticket.member_remove': { category: 'tickets', level: 'default', emojis: ['error', 'ID'], title: 'Membro removido do ticket', phrase: '{actor} removeu {member} do ticket {ticket}.', fields: [member] },
  'ticket.rename': { category: 'tickets', level: 'default', emojis: ['label', 'settings'], title: 'Ticket renomeado', phrase: '{actor} renomeou o ticket {ticket}.', fields: [{ name: 'Antes', value: '{before}', inline: true }, { name: 'Depois', value: '{after}', inline: true }] },
} as const satisfies Record<string, LogEventDefinition>;

export type LogEventKey = keyof typeof LOG_EVENTS;

export const LOG_EVENT_KEYS = Object.keys(LOG_EVENTS) as LogEventKey[];

export function isLogEventKey(value: string): value is LogEventKey {
  return Object.hasOwn(LOG_EVENTS, value);
}
