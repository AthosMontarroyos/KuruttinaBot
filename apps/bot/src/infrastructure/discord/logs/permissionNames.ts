import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';

/** Nomes das permissões em português, como o Discord mostra. */
const NAMES: Readonly<Record<string, string>> = {
  CreateInstantInvite: 'Criar convite', KickMembers: 'Expulsar membros', BanMembers: 'Banir membros', Administrator: 'Administrador',
  ManageChannels: 'Gerenciar canais', ManageGuild: 'Gerenciar servidor', AddReactions: 'Adicionar reações', ViewAuditLog: 'Ver registro de auditoria',
  PrioritySpeaker: 'Voz prioritária', Stream: 'Vídeo', ViewChannel: 'Ver canal', SendMessages: 'Enviar mensagens', SendTTSMessages: 'Enviar mensagens de texto para voz',
  ManageMessages: 'Gerenciar mensagens', EmbedLinks: 'Inserir links', AttachFiles: 'Anexar arquivos', ReadMessageHistory: 'Ver histórico de mensagens',
  MentionEveryone: 'Mencionar @everyone', UseExternalEmojis: 'Usar emojis externos', ViewGuildInsights: 'Ver informações do servidor', Connect: 'Conectar',
  Speak: 'Falar', MuteMembers: 'Silenciar membros', DeafenMembers: 'Ensurdecer membros', MoveMembers: 'Mover membros', UseVAD: 'Usar detecção de voz',
  ChangeNickname: 'Alterar apelido', ManageNicknames: 'Gerenciar apelidos', ManageRoles: 'Gerenciar cargos', ManageWebhooks: 'Gerenciar webhooks',
  ManageEmojisAndStickers: 'Gerenciar emojis e figurinhas', ManageGuildExpressions: 'Gerenciar expressões', UseApplicationCommands: 'Usar comandos de aplicativos',
  RequestToSpeak: 'Pedir para falar', ManageEvents: 'Gerenciar eventos', ManageThreads: 'Gerenciar tópicos', CreatePublicThreads: 'Criar tópicos públicos',
  CreatePrivateThreads: 'Criar tópicos privados', UseExternalStickers: 'Usar figurinhas externas', SendMessagesInThreads: 'Enviar mensagens em tópicos',
  UseEmbeddedActivities: 'Usar atividades', ModerateMembers: 'Castigar membros', ViewCreatorMonetizationAnalytics: 'Ver análises de monetização',
  UseSoundboard: 'Usar painel de sons', CreateGuildExpressions: 'Criar expressões', CreateEvents: 'Criar eventos', UseExternalSounds: 'Usar sons externos',
  SendVoiceMessages: 'Enviar mensagens de voz', SendPolls: 'Criar enquetes', UseExternalApps: 'Usar aplicativos externos', PinMessages: 'Fixar mensagens',
  BypassSlowmode: 'Ignorar modo lento',
};

export function permissionName(flag: string): string {
  return NAMES[flag] ?? flag.replace(/([a-z])([A-Z])/gu, '$1 $2');
}

export type PermissionState = 'Permitida' | 'Negada' | 'Neutra';

/** Permissões que mudaram entre dois pares permitir/negar de um canal, uma linha por permissão. */
export function overwriteChanges(before: { allow: bigint; deny: bigint }, after: { allow: bigint; deny: bigint }): string[] {
  const lines: string[] = [];
  for (const [flag, bit] of Object.entries(PermissionFlagsBits)) {
    const stateOf = (value: { allow: bigint; deny: bigint }): PermissionState => (value.allow & bit ? 'Permitida' : value.deny & bit ? 'Negada' : 'Neutra');
    const previous = stateOf(before);
    const current = stateOf(after);
    if (previous !== current) lines.push(`${permissionName(flag)}: ${previous} → ${current}`);
  }
  return lines;
}

/** Permissões de cargo que mudaram, uma linha por permissão. */
export function rolePermissionChanges(before: bigint, after: bigint): string[] {
  const lines: string[] = [];
  const previous = new PermissionsBitField(before);
  const current = new PermissionsBitField(after);
  for (const [flag, bit] of Object.entries(PermissionFlagsBits)) {
    const had = previous.has(bit);
    const has = current.has(bit);
    if (had !== has) lines.push(`${permissionName(flag)}: ${had ? 'Permitida' : 'Negada'} → ${has ? 'Permitida' : 'Negada'}`);
  }
  return lines;
}
