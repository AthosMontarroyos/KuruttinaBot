/** Configurações do servidor que o log "Configurações do servidor alteradas" compara. `Guild` já tem esta forma. */
export interface GuildSettings {
  readonly ownerId: string;
  readonly afkChannelId: string | null;
  readonly afkTimeout: number;
  readonly systemChannelId: string | null;
  readonly rulesChannelId: string | null;
  readonly publicUpdatesChannelId: string | null;
  readonly safetyAlertsChannelId: string | null;
  readonly verificationLevel: number;
  readonly explicitContentFilter: number;
  readonly defaultMessageNotifications: number;
  readonly mfaLevel: number;
  readonly preferredLocale: string;
  readonly vanityURLCode: string | null;
  readonly premiumProgressBarEnabled: boolean;
}

/** Chaves do audit log (`changes`) que correspondem a estas configurações. */
export const GUILD_SETTINGS_AUDIT_KEYS = [
  'owner_id', 'afk_channel_id', 'afk_timeout', 'system_channel_id', 'rules_channel_id', 'public_updates_channel_id',
  'safety_alerts_channel_id', 'verification_level', 'explicit_content_filter', 'default_message_notifications',
  'mfa_level', 'preferred_locale', 'vanity_url_code', 'premium_progress_bar_enabled',
] as const;

const VERIFICATION = ['Nenhum', 'Baixo (e-mail verificado)', 'Médio (conta com mais de 5 minutos)', 'Alto (membro há mais de 10 minutos)', 'Muito alto (telefone verificado)'];
const CONTENT_FILTER = ['Desativado', 'Membros sem cargo', 'Todos os membros'];
const NOTIFICATIONS = ['Todas as mensagens', 'Só menções'];
const MFA = ['Não exigida', 'Exigida dos moderadores'];

const channelName = (id: string | null): string => (id ? `<#${id}>` : 'nenhum');
const named = (list: readonly string[], index: number): string => list[index] ?? `valor ${index}`;
const minutes = (seconds: number): string => (seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`);

interface Setting {
  readonly label: string;
  readonly read: (settings: GuildSettings) => string;
}

const SETTINGS: readonly Setting[] = [
  { label: 'Dono do servidor', read: (s) => `<@${s.ownerId}>` },
  { label: 'Canal de inatividade', read: (s) => channelName(s.afkChannelId) },
  { label: 'Tempo de inatividade', read: (s) => minutes(s.afkTimeout) },
  { label: 'Canal de mensagens do sistema', read: (s) => channelName(s.systemChannelId) },
  { label: 'Canal de regras', read: (s) => channelName(s.rulesChannelId) },
  { label: 'Canal de atualizações da comunidade', read: (s) => channelName(s.publicUpdatesChannelId) },
  { label: 'Canal de alertas de segurança', read: (s) => channelName(s.safetyAlertsChannelId) },
  { label: 'Nível de verificação', read: (s) => named(VERIFICATION, s.verificationLevel) },
  { label: 'Filtro de conteúdo explícito', read: (s) => named(CONTENT_FILTER, s.explicitContentFilter) },
  { label: 'Notificações padrão', read: (s) => named(NOTIFICATIONS, s.defaultMessageNotifications) },
  { label: 'Autenticação em duas etapas dos moderadores', read: (s) => named(MFA, s.mfaLevel) },
  { label: 'Idioma preferido', read: (s) => s.preferredLocale },
  { label: 'Link personalizado', read: (s) => (s.vanityURLCode ? `discord.gg/${s.vanityURLCode}` : 'nenhum') },
  { label: 'Barra de progresso de impulsos', read: (s) => (s.premiumProgressBarEnabled ? 'ligada' : 'desligada') },
];

/** Uma linha "Nome: antes → depois" por configuração que mudou; vazio quando nada mudou. */
export function describeGuildSettings(before: GuildSettings, after: GuildSettings): string {
  return SETTINGS.flatMap((setting) => {
    const was = setting.read(before);
    const now = setting.read(after);
    return was === now ? [] : [`${setting.label}: ${was} → ${now}`];
  }).join('\n');
}
