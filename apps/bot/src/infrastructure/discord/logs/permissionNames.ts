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

/** Cada grupo abre com um emoji do catálogo (resolvido ao enviar) e a palavra, que continua dizendo o estado sem o emoji. */
const GROUP: Readonly<Record<PermissionState, string>> = { Permitida: '{emoji:sucess} **Permitidas:**', Negada: '{emoji:error} **Negadas:**', Neutra: '{emoji:neutral} **Neutras:**' };

/**
 * Permissões que mudaram entre dois pares permitir/negar de um canal, agrupadas pelo estado novo: uma linha para as
 * permitidas, uma para as negadas e uma para as que voltaram a neutras. O estado anterior só aparece quando não era
 * neutro (ex.: "Enviar mensagens (antes negada)").
 */
export function overwriteChanges(before: { allow: bigint; deny: bigint }, after: { allow: bigint; deny: bigint }): string[] {
  const groups: Record<PermissionState, string[]> = { Permitida: [], Negada: [], Neutra: [] };
  for (const [flag, bit] of Object.entries(PermissionFlagsBits)) {
    const stateOf = (value: { allow: bigint; deny: bigint }): PermissionState => (value.allow & bit ? 'Permitida' : value.deny & bit ? 'Negada' : 'Neutra');
    const previous = stateOf(before);
    const current = stateOf(after);
    if (previous === current) continue;
    // Neutra → algo é o caso comum; quando antes havia regra (permitida ou negada), o estado anterior aparece.
    groups[current].push(previous === 'Neutra' ? permissionName(flag) : `${permissionName(flag)} (antes ${previous.toLowerCase()})`);
  }
  return (['Permitida', 'Negada', 'Neutra'] as const).flatMap((state) => (groups[state].length > 0 ? [`${GROUP[state]} ${groups[state].join(', ')}`] : []));
}

/** Permissões de cargo que mudaram, agrupadas em permitidas e removidas. */
export function rolePermissionChanges(before: bigint, after: bigint): string[] {
  const added: string[] = [];
  const removed: string[] = [];
  const previous = new PermissionsBitField(before);
  const current = new PermissionsBitField(after);
  for (const [flag, bit] of Object.entries(PermissionFlagsBits)) {
    const had = previous.has(bit);
    const has = current.has(bit);
    if (!had && has) added.push(permissionName(flag));
    else if (had && !has) removed.push(permissionName(flag));
  }
  return [...(added.length > 0 ? [`{emoji:sucess} **Permitidas:** ${added.join(', ')}`] : []), ...(removed.length > 0 ? [`{emoji:error} **Removidas:** ${removed.join(', ')}`] : [])];
}
