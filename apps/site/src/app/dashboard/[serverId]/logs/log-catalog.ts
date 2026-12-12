/**
 * Catálogo dos eventos de log mostrado no painel: categorias, descrições e o exemplo do embed. Chaves, categorias,
 * títulos, níveis, frases e campos espelham `LOG_EVENTS` do bot (`apps/bot/src/application/logs/events.ts`);
 * `tests/site-logs.test.ts` falha quando os dois divergem. O site não importa o bot.
 */
export type LogCategoryId = 'members' | 'moderation' | 'messages' | 'voice' | 'channels' | 'roles' | 'server';
export type LogLevel = 'default' | 'warning' | 'danger';

export type LogCategory = { id: LogCategoryId; label: string; description: string; icon: string };

export const LOG_CATEGORIES: readonly LogCategory[] = [
  { id: 'members', label: 'Membros', description: 'Quem entra, quem sai, apelidos e cargos de cada pessoa.', icon: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1a4 4 0 0 0-3-3.9M16 4.2a3.5 3.5 0 0 1 0 6.6' },
  { id: 'moderation', label: 'Moderação', description: 'Banimentos, expulsões e castigos.', icon: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4' },
  { id: 'messages', label: 'Mensagens', description: 'Mensagens apagadas e editadas.', icon: 'M4 5h16v11H9l-5 4z' },
  { id: 'voice', label: 'Voz', description: 'Entradas, saídas, movimentos e transmissões nas calls.', icon: 'M12 4a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v3' },
  { id: 'channels', label: 'Canais', description: 'Criação, mudanças e permissões dos canais.', icon: 'M5 9h14M5 15h14M10 4L8 20M16 4l-2 16' },
  { id: 'roles', label: 'Cargos', description: 'Criação e mudanças dos cargos.', icon: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01' },
  { id: 'server', label: 'Servidor', description: 'Emojis, figurinhas, efeitos sonoros e convites.', icon: 'M4 8l8-4 8 4v10l-8 4-8-4zM4 8l8 4 8-4M12 12v10' },
];

export type LogField = { name: string; value: string; inline?: true };

export type LogEvent = {
  key: string;
  category: LogCategoryId;
  level: LogLevel;
  title: string;
  description: string;
  /** Frase do embed, com `{valor}`. */
  phrase: string;
  fields: readonly LogField[];
};

export const LOG_EVENTS: readonly LogEvent[] = [
  { key: "member.join", category: "members", level: "default", title: "Membro entrou", description: "Avisa quando alguém entra no servidor.", phrase: "{member} entrou no servidor.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Conta criada", value: "{accountAge}", inline: true }, { name: "Total de membros", value: "{memberCount}", inline: true }] },
  { key: "member.leave", category: "members", level: "default", title: "Membro saiu", description: "Avisa quando alguém sai do servidor.", phrase: "{member} saiu do servidor.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Entrou em", value: "{joinedAt}", inline: true }, { name: "Cargos que tinha", value: "{roles}" }] },
  { key: "app.add", category: "members", level: "default", title: "Aplicativo adicionado", description: "Avisa quando um aplicativo é adicionado ao servidor.", phrase: "O aplicativo {member} foi adicionado ao servidor.", fields: [{ name: "Aplicativo", value: "{member}", inline: true }, { name: "Cargo criado", value: "{role} (automático)", inline: true }] },
  { key: "app.remove", category: "members", level: "default", title: "Aplicativo removido", description: "Avisa quando um aplicativo deixa o servidor.", phrase: "O aplicativo {member} saiu do servidor.", fields: [{ name: "Aplicativo", value: "{member}", inline: true }, { name: "Causa", value: "{cause}" }] },
  { key: "member.nickname_set", category: "members", level: "default", title: "Apelido definido", description: "Avisa quando um membro passa a ter apelido.", phrase: "O apelido de {member} foi definido.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Novo apelido", value: "{after}", inline: true }] },
  { key: "member.nickname_changed", category: "members", level: "default", title: "Apelido alterado", description: "Avisa quando o apelido de um membro muda.", phrase: "O apelido de {member} foi alterado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Antes", value: "{before}", inline: true }, { name: "Depois", value: "{after}", inline: true }] },
  { key: "member.nickname_reset", category: "members", level: "default", title: "Apelido removido", description: "Avisa quando o apelido de um membro é removido.", phrase: "O apelido de {member} foi removido.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Apelido anterior", value: "{before}", inline: true }] },
  { key: "member.role_add", category: "members", level: "default", title: "Cargo adicionado", description: "Avisa quando um membro recebe um cargo.", phrase: "{member} recebeu o cargo {role}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Cargo", value: "{role}", inline: true }] },
  { key: "member.role_remove", category: "members", level: "default", title: "Cargo removido", description: "Avisa quando um membro perde um cargo.", phrase: "{member} perdeu o cargo {role}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Cargo", value: "{role}", inline: true }] },
  { key: "moderation.ban", category: "moderation", level: "danger", title: "Membro banido", description: "Avisa quando um membro é banido.", phrase: "{member} foi banido.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Motivo", value: "{reason}" }] },
  { key: "moderation.unban", category: "moderation", level: "default", title: "Banimento revogado", description: "Avisa quando um banimento é revogado.", phrase: "O banimento de {member} foi revogado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Motivo", value: "{reason}" }] },
  { key: "moderation.kick", category: "moderation", level: "danger", title: "Membro expulso", description: "Avisa quando um membro é expulso.", phrase: "{member} foi expulso.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Motivo", value: "{reason}" }] },
  { key: "moderation.timeout", category: "moderation", level: "warning", title: "Castigo aplicado", description: "Avisa quando um membro recebe castigo.", phrase: "{member} recebeu um castigo.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Termina em", value: "{until}", inline: true }, { name: "Motivo", value: "{reason}" }] },
  { key: "moderation.untimeout", category: "moderation", level: "default", title: "Castigo removido", description: "Avisa quando um castigo é removido antes do fim.", phrase: "O castigo de {member} foi removido.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Motivo", value: "{reason}" }] },
  { key: "moderation.timeout_expired", category: "moderation", level: "default", title: "Castigo terminou", description: "Avisa quando o castigo de um membro termina sozinho.", phrase: "O castigo de {member} terminou.", fields: [{ name: "Membro", value: "{member}", inline: true }] },
  { key: "message.delete", category: "messages", level: "default", title: "Mensagem apagada", description: "Avisa quando uma mensagem é apagada, com o conteúdo que o bot conseguir recuperar.", phrase: "Uma mensagem de {author} foi apagada em {channel}.", fields: [{ name: "Conteúdo", value: "{content}" }, { name: "Canal", value: "{channel}", inline: true }, { name: "Em resposta a", value: "{replyTo}" }, { name: "Anexos", value: "{attachments}" }] },
  { key: "message.delete_by_moderator", category: "messages", level: "warning", title: "Mensagem apagada por moderador", description: "Avisa quando um moderador apaga a mensagem de outra pessoa.", phrase: "{actor} apagou uma mensagem de {author} em {channel}.", fields: [{ name: "Autor da mensagem", value: "{author}", inline: true }, { name: "Canal", value: "{channel}", inline: true }, { name: "Em resposta a", value: "{replyTo}" }, { name: "Conteúdo", value: "{content}" }, { name: "Anexos", value: "{attachments}" }] },
  { key: "message.edit", category: "messages", level: "default", title: "Mensagem editada", description: "Avisa quando uma mensagem é editada, mostrando antes e depois.", phrase: "{author} editou uma mensagem em {channel}.", fields: [{ name: "Antes", value: "{before}" }, { name: "Depois", value: "{after}" }, { name: "Mensagem", value: "{link}" }] },
  { key: "message.bulk_delete", category: "messages", level: "default", title: "Mensagens apagadas em massa", description: "Avisa quando várias mensagens são apagadas de uma vez.", phrase: "{count} mensagens foram apagadas em {channel}.", fields: [{ name: "Canal", value: "{channel}", inline: true }, { name: "Quantidade", value: "{count}", inline: true }, { name: "Mensagens em cache", value: "{cached}", inline: true }] },
  { key: "voice.join", category: "voice", level: "default", title: "Entrou na call", description: "Avisa quando alguém entra em uma call.", phrase: "{member} entrou em {channel}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.leave", category: "voice", level: "default", title: "Saiu da call", description: "Avisa quando alguém sai de uma call.", phrase: "{member} saiu de {channel}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.forced_leave", category: "voice", level: "danger", title: "Desconectado da call", description: "Avisa quando um moderador desconecta alguém da call.", phrase: "{member} foi desconectado de {channel}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.move", category: "voice", level: "default", title: "Mudou de call", description: "Avisa quando alguém troca de call por conta própria.", phrase: "{member} foi de {from} para {to}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "De", value: "{from}", inline: true }, { name: "Para", value: "{to}", inline: true }] },
  { key: "voice.moved", category: "voice", level: "default", title: "Movido de call", description: "Avisa quando um moderador move alguém para outra call.", phrase: "{member} foi movido de {from} para {to}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "De", value: "{from}", inline: true }, { name: "Para", value: "{to}", inline: true }] },
  { key: "voice.muted", category: "voice", level: "default", title: "Microfone silenciado", description: "Avisa quando um moderador silencia o microfone de um membro na call.", phrase: "{member} teve o microfone silenciado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.unmuted", category: "voice", level: "default", title: "Microfone liberado", description: "Avisa quando um moderador libera o microfone de um membro.", phrase: "{member} teve o microfone liberado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.deafened", category: "voice", level: "default", title: "Áudio desativado", description: "Avisa quando um moderador desativa o áudio de um membro, que deixa de ouvir a call.", phrase: "{member} teve o áudio desativado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.undeafened", category: "voice", level: "default", title: "Áudio liberado", description: "Avisa quando um moderador devolve o áudio de um membro.", phrase: "{member} teve o áudio liberado.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.stream_start", category: "voice", level: "default", title: "Transmissão aberta", description: "Avisa quando alguém abre uma transmissão em uma call.", phrase: "{member} abriu uma transmissão em {channel}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "voice.stream_stop", category: "voice", level: "default", title: "Transmissão encerrada", description: "Avisa quando uma transmissão é encerrada.", phrase: "{member} encerrou a transmissão em {channel}.", fields: [{ name: "Membro", value: "{member}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "channel.create", category: "channels", level: "default", title: "Canal criado", description: "Avisa quando um canal é criado.", phrase: "O canal {channel} foi criado.", fields: [{ name: "Nome", value: "{name}", inline: true }, { name: "Tipo", value: "{type}", inline: true }, { name: "Categoria", value: "{parent}", inline: true }] },
  { key: "channel.delete", category: "channels", level: "danger", title: "Canal apagado", description: "Avisa quando um canal é apagado.", phrase: "O canal **{name}** foi apagado.", fields: [{ name: "Nome", value: "{name}", inline: true }, { name: "Tipo", value: "{type}", inline: true }, { name: "Categoria", value: "{parent}", inline: true }] },
  { key: "channel.update", category: "channels", level: "default", title: "Canal alterado", description: "Avisa quando nome, tópico ou outras opções de um canal mudam.", phrase: "O canal {channel} foi alterado.", fields: [{ name: "Alterações", value: "{changes}" }] },
  { key: "channel.permissions", category: "channels", level: "warning", title: "Permissões alteradas", description: "Avisa quando as permissões de um canal mudam.", phrase: "As permissões de {channel} foram alteradas.", fields: [{ name: "Alvo", value: "{target}", inline: true }, { name: "Canal", value: "{channel}", inline: true }, { name: "Alterações", value: "{changes}" }] },
  { key: "role.create", category: "roles", level: "default", title: "Cargo criado", description: "Avisa quando um cargo é criado.", phrase: "O cargo {role} foi criado.", fields: [{ name: "Nome", value: "{name}", inline: true }, { name: "Cor", value: "{color}", inline: true }] },
  { key: "role.delete", category: "roles", level: "danger", title: "Cargo apagado", description: "Avisa quando um cargo é apagado.", phrase: "O cargo **{name}** foi apagado.", fields: [{ name: "Nome", value: "{name}", inline: true }, { name: "Cor", value: "{color}", inline: true }, { name: "Causa", value: "{cause}" }] },
  { key: "role.update", category: "roles", level: "warning", title: "Cargo alterado", description: "Avisa quando nome, cor ou permissões de um cargo mudam.", phrase: "O cargo {role} foi alterado.", fields: [{ name: "Alterações", value: "{changes}" }] },
  { key: "emoji.create", category: "server", level: "default", title: "Emoji criado", description: "Avisa quando um emoji é adicionado ao servidor.", phrase: "O emoji **{name}** foi criado.", fields: [{ name: "Emoji", value: "{emoji}", inline: true }, { name: "Nome", value: "{name}", inline: true }] },
  { key: "emoji.delete", category: "server", level: "default", title: "Emoji removido", description: "Avisa quando um emoji é removido do servidor.", phrase: "O emoji **{name}** foi removido.", fields: [{ name: "Nome", value: "{name}", inline: true }] },
  { key: "emoji.update", category: "server", level: "default", title: "Emoji alterado", description: "Avisa quando um emoji é renomeado.", phrase: "O emoji foi renomeado.", fields: [{ name: "Emoji", value: "{emoji}", inline: true }, { name: "Antes", value: "{before}", inline: true }, { name: "Depois", value: "{after}", inline: true }] },
  { key: "sticker.create", category: "server", level: "default", title: "Figurinha criada", description: "Avisa quando uma figurinha é criada.", phrase: "A figurinha **{name}** foi criada.", fields: [{ name: "Nome", value: "{name}", inline: true }] },
  { key: "sticker.update", category: "server", level: "default", title: "Figurinha alterada", description: "Avisa quando nome, emoji relacionado ou descrição de uma figurinha mudam.", phrase: "A figurinha **{name}** foi alterada.", fields: [{ name: "Alterações", value: "{changes}" }] },
  { key: "sticker.delete", category: "server", level: "default", title: "Figurinha removida", description: "Avisa quando uma figurinha é removida.", phrase: "A figurinha **{name}** foi removida.", fields: [{ name: "Nome", value: "{name}", inline: true }] },
  { key: "soundboard.create", category: "server", level: "default", title: "Efeito sonoro criado", description: "Avisa quando um efeito sonoro é criado.", phrase: "O efeito sonoro **{name}** foi criado.", fields: [{ name: "Nome", value: "{name}", inline: true }, { name: "Emoji do efeito", value: "{emoji}", inline: true }] },
  { key: "soundboard.delete", category: "server", level: "default", title: "Efeito sonoro removido", description: "Avisa quando um efeito sonoro é removido.", phrase: "O efeito sonoro **{name}** foi removido.", fields: [{ name: "Nome", value: "{name}", inline: true }] },
  { key: "soundboard.update", category: "server", level: "default", title: "Efeito sonoro alterado", description: "Avisa quando um efeito sonoro é alterado.", phrase: "O efeito sonoro **{name}** foi alterado.", fields: [{ name: "Alterações", value: "{changes}" }] },
  { key: "invite.create", category: "server", level: "default", title: "Convite criado", description: "Avisa quando um convite é criado.", phrase: "Um convite foi criado para {channel}.", fields: [{ name: "Código", value: "{code}", inline: true }, { name: "Canal", value: "{channel}", inline: true }, { name: "Expira em", value: "{expires}", inline: true }, { name: "Usos máximos", value: "{maxUses}", inline: true }] },
  { key: "invite.expired", category: "server", level: "default", title: "Convite expirado", description: "Avisa quando um convite chega ao fim do prazo e deixa de valer.", phrase: "O convite **{code}** expirou.", fields: [{ name: "Código", value: "{code}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
  { key: "invite.exhausted", category: "server", level: "default", title: "Convite esgotado", description: "Avisa quando um convite chega ao limite de usos e é encerrado.", phrase: "O convite **{code}** atingiu o limite de usos.", fields: [{ name: "Código", value: "{code}", inline: true }, { name: "Canal", value: "{channel}", inline: true }, { name: "Usos máximos", value: "{maxUses}", inline: true }] },
  { key: "invite.delete", category: "server", level: "default", title: "Convite excluído", description: "Avisa quando um convite é excluído.", phrase: "O convite **{code}** foi excluído.", fields: [{ name: "Código", value: "{code}", inline: true }, { name: "Canal", value: "{channel}", inline: true }] },
];

/** Valores de exemplo que preenchem `{valor}` na prévia. */
const SAMPLE_VALUES: Record<string, string> = {
  member: '@Fulano', actor: '@Moderador', author: '@Fulano', target: '@Fulano', accountAge: 'há 2 anos', memberCount: '1.284', joinedAt: 'há 3 meses',
  roles: '@Membro, @Veterano', role: '@Veterano', cause: 'O aplicativo foi removido por @Moderador', before: 'Fulano', after: 'Fulano Silva',
  reason: 'Spam nos canais', until: 'em 1 hora', channel: '#geral', content: 'Alguém viu o aviso de hoje?', attachments: 'foto.png · 240 KB · imagem anexada abaixo, oculta', replyTo: 'Ir para a mensagem', link: 'Ir para a mensagem',
  count: '12', cached: '8', from: '#Call 1', to: '#Call 2', name: 'novidades', type: 'Canal de texto', parent: 'Comunidade',
  changes: 'Nome: geral → bate-papo', color: '#8b1a2b', emoji: ':kuruttina:', code: 'aBcD123', expires: 'em 7 dias', maxUses: 'Sem limite',
};

/** Texto do exemplo: troca cada `{valor}` pelo exemplo. */
export function fillSample(text: string): string {
  return text.replace(/\{(\w+)\}/gu, (_, name: string) => SAMPLE_VALUES[name] ?? '');
}
