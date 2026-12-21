/**
 * Contrato compartilhado do sistema de tickets (docs/decisions/tickets.md): validação do tipo de ticket,
 * nome do canal, variáveis e modelos prontos das cinco mensagens do tipo.
 *
 * Módulo puro: o site valida o que o usuário envia, e o bot valida de novo o que lê do banco.
 * Não conhece discord.js, banco nem rede.
 */

import { TEMPLATE_NAME_PATTERN, validateTemplate } from './template.js';
import { ACTION_VARIABLES } from './variables.js';

export const MAX_TICKET_TYPES = 25;
export const MAX_STAFF_ROLES = 10;
export const TICKET_TYPE_NAME_MAX = 45;
export const NAME_PATTERN_MAX = 90;
export const MAX_OPEN_PER_USER = 5;
export const MAX_CLOSE_REASON = 300;
/** Nome de canal e de tópico no Discord: até 100 caracteres. */
export const CHANNEL_NAME_MAX = 100;
/** Conteúdo personalizado de uma mensagem do tipo, em texto JSON. */
export const TICKET_MESSAGE_MAX_BYTES = 16384;

/** @typedef {'channel'|'thread'} TicketMode */
export const TICKET_MODES = Object.freeze(/** @type {const} */ (['channel', 'thread']));

/** Mensagens de um tipo, na ordem mostrada no painel.
 * @typedef {'welcome'|'close_confirm'|'closed'|'delete_confirm'|'deleted'} TicketMessageKind */
export const TICKET_MESSAGE_KINDS = Object.freeze(/** @type {const} */ (['welcome', 'close_confirm', 'closed', 'delete_confirm', 'deleted']));

/** Origem de uma mensagem do tipo: o modelo pronto, uma mensagem de Mensagens ou uma personalizada.
 * @typedef {{source: 'default'}|{source: 'template', template: string}|{source: 'custom', content: import('./template.js').MessageTemplate}} TicketMessageSource */

/** @typedef {Record<TicketMessageKind, TicketMessageSource>} TicketMessages */

/**
 * Tipo de ticket como o site grava e o bot lê.
 * @typedef {Object} TicketTypeInput
 * @property {string} name
 * @property {boolean} enabled
 * @property {TicketMode} mode
 * @property {string} parentId Categoria (modo canal) ou canal de texto (modo tópico).
 * @property {string[]} staffRoleIds
 * @property {string} namePattern
 * @property {number} maxOpenPerUser
 * @property {TicketMessages} messages
 */

const SNOWFLAKE = /^[1-9][0-9]{16,19}$/u;
const MENTION_USER = /^<@[1-9][0-9]{16,19}>$/u;
const MENTION_CHANNEL = /^<#[1-9][0-9]{16,19}>$/u;

/**
 * Variáveis que só existem nas mensagens do tipo de ticket. Nomes em inglês: o formato de variável
 * do projeto aceita só letras minúsculas e pontos.
 * @type {readonly import('./variables.js').ActionVariable[]}
 */
export const TICKET_VARIABLES = Object.freeze([
  { name: 'ticket.number', maxLength: 10, format: 'raw', description: 'Número do ticket, com zeros à esquerda.', example: '0001' },
  { name: 'ticket.type', maxLength: TICKET_TYPE_NAME_MAX, description: 'Nome do tipo de ticket.', example: 'Denúncia' },
  { name: 'ticket.channel', maxLength: 23, format: 'raw', description: 'Menciona o canal ou tópico do ticket.', example: '<#123456789012345678>' },
  { name: 'ticket.opener', maxLength: 23, format: 'raw', description: 'Menciona quem abriu o ticket.', example: '<@123456789012345678>' },
  { name: 'ticket.claimer', maxLength: 23, format: 'raw', whenAbsent: 'Ninguém', description: 'Menciona quem assumiu o ticket. Sem ninguém, diz "Ninguém".', example: '<@223456789012345678>' },
  { name: 'ticket.closer', maxLength: 23, format: 'raw', description: 'Menciona quem fechou o ticket.', example: '<@323456789012345678>' },
  { name: 'ticket.reason', maxLength: MAX_CLOSE_REASON, whenAbsent: 'Nenhum motivo informado.', description: 'Motivo do fechamento. Sem motivo, diz "Nenhum motivo informado."', example: 'Resolvido pela equipe.' },
]);

/** Variáveis aceitas nas mensagens do tipo: as de ação (`user.*`, `guild.*`, `nowtimestamp`) e as de ticket. */
export const TICKET_MESSAGE_VARIABLES = Object.freeze([...ACTION_VARIABLES, ...TICKET_VARIABLES]);

/**
 * Monta `chave -> valor` das variáveis de ticket. Menções só saem com snowflake válido; o resto fica vazio
 * e cai no `whenAbsent`.
 * @param {{number: number, typeName: string, channelId?: string|null, openerId?: string|null, claimerId?: string|null, closerId?: string|null, reason?: string|null}} source
 * @returns {Record<string, string>}
 */
export function buildTicketValues(source) {
  /** @type {Record<string, string>} */
  const values = {};
  if (Number.isSafeInteger(source.number) && source.number > 0) values['ticket.number'] = formatTicketNumber(source.number);
  if (typeof source.typeName === 'string') values['ticket.type'] = source.typeName;
  /** @param {string} key @param {string|null|undefined} id @param {string} prefix */
  const mention = (key, id, prefix) => {
    if (typeof id === 'string' && SNOWFLAKE.test(id)) values[key] = `<${prefix}${id}>`;
  };
  mention('ticket.channel', source.channelId, '#');
  mention('ticket.opener', source.openerId, '@');
  mention('ticket.claimer', source.claimerId, '@');
  mention('ticket.closer', source.closerId, '@');
  if (typeof source.reason === 'string' && source.reason.trim() !== '') values['ticket.reason'] = source.reason.trim();
  // Defesa extra: os formatos raw só saem como o próprio bot os monta.
  for (const key of ['ticket.channel']) if (values[key] !== undefined && !MENTION_CHANNEL.test(values[key])) delete values[key];
  for (const key of ['ticket.opener', 'ticket.claimer', 'ticket.closer']) if (values[key] !== undefined && !MENTION_USER.test(values[key])) delete values[key];
  return values;
}

/** Cor padrão dos embeds do bot (docs/decisions/embed-colors.md). */
const DEFAULT_COLOR = 0x010101;

/**
 * Modelos prontos das cinco mensagens. O bot acrescenta os botões do ticket; estes modelos não têm Components.
 * @type {Readonly<Record<TicketMessageKind, import('./template.js').MessageTemplate>>}
 */
export const DEFAULT_TICKET_MESSAGES = Object.freeze({
  welcome: {
    content: '{ticket.opener}',
    embeds: [{
      title: '👋 Ticket de {ticket.type}',
      description: 'Olá, {ticket.opener}. Seu ticket está aberto. Conte com calma o que aconteceu: a equipe responde por aqui.',
      footer: { text: 'Ticket {ticket.number}' },
      color: DEFAULT_COLOR,
    }],
    components: [],
  },
  close_confirm: {
    embeds: [{ description: '❓ Quer mesmo fechar este ticket? Depois de fechado, quem abriu deixa de ver este canal.', color: DEFAULT_COLOR }],
    components: [],
  },
  closed: {
    embeds: [{
      title: '🔒 Ticket fechado',
      description: '{ticket.closer} fechou este ticket.',
      fields: [{ name: 'Motivo', value: '{ticket.reason}' }],
      color: DEFAULT_COLOR,
    }],
    components: [],
  },
  delete_confirm: {
    embeds: [{ description: '⚠️ Quer mesmo apagar este ticket? O canal e as mensagens somem, e isso não tem volta.', color: DEFAULT_COLOR }],
    components: [],
  },
  deleted: {
    embeds: [{ description: '🧹 Este ticket será apagado em 5 segundos.', color: DEFAULT_COLOR }],
    components: [],
  },
});

/** Número com zeros à esquerda até 4 dígitos; acima de 9999 continua com mais dígitos. @param {number} number */
export function formatTicketNumber(number) {
  return String(number).padStart(4, '0');
}

/**
 * Converte um texto em nome de canal do Discord: sem acento, minúsculo, só `a-z 0-9 _ -`, sem hífen repetido
 * nem nas pontas, até 100 caracteres. Neutraliza também menções, Markdown e caracteres invisíveis.
 * @param {string} text @returns {string}
 */
export function sanitizeChannelName(text) {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/-{2,}/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, CHANNEL_NAME_MAX)
    .replace(/-+$/u, '');
}

const NAME_VARIABLES = new Set(['numero', 'tipo', 'usuario']);
const NAME_TOKEN = /\{([^{}]*)\}/gu;

/**
 * Valida o padrão do nome: 1 a 90 caracteres, só `{numero}`, `{tipo}` e `{usuario}`, com `{numero}` obrigatório
 * (garante nome único) e algo que sobre como nome de canal.
 * @param {unknown} pattern @returns {boolean}
 */
export function isValidNamePattern(pattern) {
  if (typeof pattern !== 'string' || pattern.length < 1 || pattern.length > NAME_PATTERN_MAX) return false;
  let hasNumber = false;
  for (const match of pattern.matchAll(NAME_TOKEN)) {
    const key = match[1] ?? '';
    if (!NAME_VARIABLES.has(key)) return false;
    if (key === 'numero') hasNumber = true;
  }
  // Chave solta (`{` ou `}` sem par) também é erro.
  if (pattern.replace(NAME_TOKEN, '').includes('{') || pattern.replace(NAME_TOKEN, '').includes('}')) return false;
  return hasNumber;
}

/**
 * Nome do canal ou tópico de um ticket. `{usuario}` é o nome de usuário (nunca o apelido).
 * Nome que some na sanitização vira `ticket-0001`.
 * @param {string} pattern @param {{number: number, typeName: string, username: string}} values @returns {string}
 */
export function renderTicketName(pattern, { number, typeName, username }) {
  const formatted = formatTicketNumber(number);
  const filled = pattern.replace(NAME_TOKEN, (raw, key) => {
    if (key === 'numero') return formatted;
    if (key === 'tipo') return typeName;
    if (key === 'usuario') return username;
    return raw;
  });
  const name = sanitizeChannelName(filled);
  return name === '' ? `ticket-${formatted}` : name;
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {number} */
function jsonBytes(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Valida o conteúdo de uma mensagem personalizada: template válido com as variáveis de ticket,
 * sem Components (o bot põe os botões do ticket) e até 16 KiB.
 * @param {unknown} content @returns {{ok: true, value: import('./template.js').MessageTemplate}|{ok: false, errors: import('./template.js').TemplateValidationError[]|null}}
 */
export function validateTicketMessageContent(content) {
  if (!isRecord(content) || jsonBytes(content) > TICKET_MESSAGE_MAX_BYTES) return { ok: false, errors: null };
  const template = /** @type {import('./template.js').MessageTemplate} */ (/** @type {unknown} */ (content));
  if (!Array.isArray(template.embeds) || !Array.isArray(template.components) || template.components.length > 0) return { ok: false, errors: null };
  const errors = validateTemplate(template, TICKET_MESSAGE_VARIABLES);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: structuredClone(template) };
}

/**
 * Valida as cinco mensagens. Ausente vira modelo pronto.
 * @param {unknown} value
 * @returns {{ok: true, value: TicketMessages}|{ok: false, kind: TicketMessageKind|null, errors: import('./template.js').TemplateValidationError[]|null}}
 */
export function validateTicketMessages(value) {
  if (value === undefined) value = {};
  if (!isRecord(value)) return { ok: false, kind: null, errors: null };
  if (Object.keys(value).some((key) => !TICKET_MESSAGE_KINDS.includes(/** @type {TicketMessageKind} */ (key)))) return { ok: false, kind: null, errors: null };
  /** @type {Partial<TicketMessages>} */
  const messages = {};
  for (const kind of TICKET_MESSAGE_KINDS) {
    const item = value[kind];
    if (item === undefined) {
      messages[kind] = { source: 'default' };
      continue;
    }
    if (!isRecord(item)) return { ok: false, kind, errors: null };
    if (item.source === 'default' && Object.keys(item).length === 1) {
      messages[kind] = { source: 'default' };
    } else if (item.source === 'template' && Object.keys(item).length === 2 && typeof item.template === 'string' && TEMPLATE_NAME_PATTERN.test(item.template)) {
      messages[kind] = { source: 'template', template: item.template };
    } else if (item.source === 'custom' && Object.keys(item).length === 2) {
      const result = validateTicketMessageContent(item.content);
      if (!result.ok) return { ok: false, kind, errors: result.errors };
      messages[kind] = { source: 'custom', content: result.value };
    } else {
      return { ok: false, kind, errors: null };
    }
  }
  return { ok: true, value: /** @type {TicketMessages} */ (messages) };
}

/** Nomes de mensagens de Mensagens citadas pelas cinco mensagens, sem repetição. @param {TicketMessages} messages @returns {string[]} */
export function ticketMessageTemplates(messages) {
  const names = new Set();
  for (const kind of TICKET_MESSAGE_KINDS) {
    const item = messages[kind];
    if (item.source === 'template') names.add(item.template);
  }
  return /** @type {string[]} */ ([...names]);
}

/**
 * Campo inválido do tipo de ticket, com código estável para o site mostrar a mensagem certa.
 * @typedef {{field: 'name'|'enabled'|'mode'|'parentId'|'staffRoleIds'|'namePattern'|'maxOpenPerUser'|'messages', code: 'invalid'|'required'|'too_long'|'too_many'|'missing_number', kind?: TicketMessageKind|null, details?: import('./template.js').TemplateValidationError[]|null}} TicketTypeIssue
 */

/**
 * Valida e normaliza um tipo de ticket (sem `id` nem `version`). Nome é aparado; cargos sem repetição.
 * @param {unknown} input
 * @returns {{ok: true, value: TicketTypeInput}|{ok: false, issues: TicketTypeIssue[]}}
 */
export function validateTicketType(input) {
  /** @type {TicketTypeIssue[]} */
  const issues = [];
  if (!isRecord(input)) return { ok: false, issues: [{ field: 'name', code: 'invalid' }] };
  const allowed = new Set(['name', 'enabled', 'mode', 'parentId', 'staffRoleIds', 'namePattern', 'maxOpenPerUser', 'messages']);
  if (Object.keys(input).some((key) => !allowed.has(key))) return { ok: false, issues: [{ field: 'name', code: 'invalid' }] };

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (typeof input.name !== 'string') issues.push({ field: 'name', code: 'invalid' });
  else if (name === '') issues.push({ field: 'name', code: 'required' });
  else if (name.length > TICKET_TYPE_NAME_MAX) issues.push({ field: 'name', code: 'too_long' });
  else if (/[\u0000-\u001f\u007f]/u.test(name)) issues.push({ field: 'name', code: 'invalid' });

  if (typeof input.enabled !== 'boolean') issues.push({ field: 'enabled', code: 'invalid' });
  if (input.mode !== 'channel' && input.mode !== 'thread') issues.push({ field: 'mode', code: 'invalid' });
  if (typeof input.parentId !== 'string' || !SNOWFLAKE.test(input.parentId)) issues.push({ field: 'parentId', code: 'required' });

  const roles = input.staffRoleIds;
  if (!Array.isArray(roles) || roles.length === 0) issues.push({ field: 'staffRoleIds', code: 'required' });
  else if (roles.length > MAX_STAFF_ROLES) issues.push({ field: 'staffRoleIds', code: 'too_many' });
  else if (!roles.every((id) => typeof id === 'string' && SNOWFLAKE.test(id)) || new Set(roles).size !== roles.length) issues.push({ field: 'staffRoleIds', code: 'invalid' });

  const pattern = input.namePattern;
  if (typeof pattern !== 'string' || pattern === '') issues.push({ field: 'namePattern', code: 'required' });
  else if (pattern.length > NAME_PATTERN_MAX) issues.push({ field: 'namePattern', code: 'too_long' });
  else if (!/\{numero\}/u.test(pattern)) issues.push({ field: 'namePattern', code: 'missing_number' });
  else if (!isValidNamePattern(pattern)) issues.push({ field: 'namePattern', code: 'invalid' });

  const max = input.maxOpenPerUser;
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1 || max > MAX_OPEN_PER_USER) issues.push({ field: 'maxOpenPerUser', code: 'invalid' });

  const messages = validateTicketMessages(input.messages);
  if (!messages.ok) issues.push({ field: 'messages', code: 'invalid', kind: messages.kind, details: messages.errors });

  if (issues.length > 0 || !messages.ok) return { ok: false, issues };
  return {
    ok: true,
    value: {
      name,
      enabled: /** @type {boolean} */ (input.enabled),
      mode: /** @type {TicketMode} */ (input.mode),
      parentId: /** @type {string} */ (input.parentId),
      staffRoleIds: [.../** @type {string[]} */ (roles)],
      namePattern: /** @type {string} */ (pattern),
      maxOpenPerUser: /** @type {number} */ (max),
      messages: messages.value,
    },
  };
}
