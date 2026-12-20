import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TICKET_MESSAGES,
  MAX_OPEN_PER_USER,
  TICKET_MESSAGE_KINDS,
  buildTicketValues,
  isValidNamePattern,
  renderTicketName,
  validateTicketMessageContent,
  validateTicketMessages,
  validateTicketType,
} from '@kuruttina/message-templates/ticket-config';

const OPENER = '123456789012345678';
const CLAIMER = '223456789012345678';
const CHANNEL = '323456789012345678';

const validType = (overrides: Record<string, unknown> = {}) => ({
  name: '  Denúncia  ',
  enabled: true,
  mode: 'channel',
  parentId: '423456789012345678',
  staffRoleIds: ['523456789012345678'],
  namePattern: 'denuncia{numero}',
  maxOpenPerUser: 1,
  ...overrides,
});

const issuesOf = (input: unknown) => {
  const result = validateTicketType(input);
  if (result.ok) throw new Error('expected the type to be invalid');
  return result.issues.map((issue) => `${issue.field}:${issue.code}`);
};

describe('renderTicketName', () => {
  it('preenche {numero} com quatro dígitos', () => {
    expect(renderTicketName('denuncia{numero}', { number: 1, typeName: 'Denúncia', username: 'ana' })).toBe('denuncia0001');
  });

  it('mantém o número acima de 9999 com mais dígitos', () => {
    expect(renderTicketName('ticket-{numero}', { number: 12345, typeName: 'x', username: 'ana' })).toBe('ticket-12345');
  });

  it('sanitiza acentos, @everyone, emoji e espaços', () => {
    expect(renderTicketName('{tipo}-{usuario}-{numero}', { number: 7, typeName: 'Denúncia de @everyone 🚨', username: 'Ana Júlia' }))
      .toBe('denuncia-de-everyone-ana-julia-0007');
  });

  it('cai em ticket-0001 quando nada sobra depois da sanitização', () => {
    expect(renderTicketName('🚨{numero}🚨', { number: 1, typeName: 'x', username: 'y' })).toBe('0001');
    expect(renderTicketName('🚨 ✨', { number: 1, typeName: 'x', username: 'y' })).toBe('ticket-0001');
  });

  it('limita o nome a 100 caracteres', () => {
    const name = renderTicketName(`${'a'.repeat(150)}{numero}`, { number: 1, typeName: 'x', username: 'y' });
    expect(name.length).toBeLessThanOrEqual(100);
    expect(name.startsWith('aaaa')).toBe(true);
  });
});

describe('isValidNamePattern', () => {
  it('exige {numero}', () => {
    expect(isValidNamePattern('denuncia')).toBe(false);
    expect(isValidNamePattern('denuncia-{tipo}')).toBe(false);
    expect(isValidNamePattern('denuncia-{numero}-{usuario}')).toBe(true);
  });

  it('recusa variáveis desconhecidas e chaves soltas', () => {
    expect(isValidNamePattern('x-{numero}-{banana}')).toBe(false);
    expect(isValidNamePattern('x-{numero}-{')).toBe(false);
    expect(isValidNamePattern('x-{numero}}')).toBe(false);
  });
});

describe('validateTicketType', () => {
  it('aceita e normaliza: nome aparado, cargos copiados', () => {
    const result = validateTicketType(validType());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.name).toBe('Denúncia');
    expect(result.value.staffRoleIds).toEqual(['523456789012345678']);
    expect(result.value.messages).toEqual(expect.objectContaining({ welcome: { source: 'default' } }));
  });

  it('nome vazio é required e longo demais é too_long', () => {
    expect(issuesOf(validType({ name: '   ' }))).toContain('name:required');
    expect(issuesOf(validType({ name: 'a'.repeat(46) }))).toContain('name:too_long');
    expect(validateTicketType(validType({ name: 'a'.repeat(45) })).ok).toBe(true);
  });

  it('cargos: obrigatórios, no máximo 10, sem repetição e só snowflake', () => {
    expect(issuesOf(validType({ staffRoleIds: [] }))).toContain('staffRoleIds:required');
    const eleven = Array.from({ length: 11 }, (_, index) => String(523456789012345000n + BigInt(index)));
    expect(issuesOf(validType({ staffRoleIds: eleven }))).toContain('staffRoleIds:too_many');
    expect(issuesOf(validType({ staffRoleIds: ['523456789012345678', '523456789012345678'] }))).toContain('staffRoleIds:invalid');
    expect(issuesOf(validType({ staffRoleIds: ['abc'] }))).toContain('staffRoleIds:invalid');
  });

  it('padrão do nome: missing_number quando falta {numero}', () => {
    expect(issuesOf(validType({ namePattern: 'denuncia' }))).toContain('namePattern:missing_number');
    expect(issuesOf(validType({ namePattern: 'x{numero}{nada}' }))).toContain('namePattern:invalid');
  });

  it('limite de tickets por pessoa entre 1 e 5', () => {
    expect(issuesOf(validType({ maxOpenPerUser: 0 }))).toContain('maxOpenPerUser:invalid');
    expect(issuesOf(validType({ maxOpenPerUser: MAX_OPEN_PER_USER + 1 }))).toContain('maxOpenPerUser:invalid');
    expect(validateTicketType(validType({ maxOpenPerUser: MAX_OPEN_PER_USER })).ok).toBe(true);
  });

  it('chave desconhecida é recusada', () => {
    expect(validateTicketType(validType({ extra: true })).ok).toBe(false);
  });
});

describe('validateTicketMessages', () => {
  it('ausente vira modelo pronto', () => {
    const result = validateTicketMessages(undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const kind of TICKET_MESSAGE_KINDS) expect(result.value[kind]).toEqual({ source: 'default' });
  });

  it('origem template com nome inválido é recusada', () => {
    const result = validateTicketMessages({ welcome: { source: 'template', template: 'Nome Inválido!' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe('welcome');
  });

  it('personalizada com components é recusada', () => {
    const content = { embeds: [{ description: 'oi' }], components: [{ type: 'button', label: 'x' }] };
    const result = validateTicketMessages({ closed: { source: 'custom', content } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe('closed');
  });

  it('personalizada com variável desconhecida é recusada', () => {
    const content = { embeds: [{ description: 'Olá {ticket.banana}' }], components: [] };
    const result = validateTicketMessages({ welcome: { source: 'custom', content } });
    expect(result.ok).toBe(false);
  });

  it('personalizada com {ticket.reason} é aceita', () => {
    const content = { embeds: [{ description: 'Motivo: {ticket.reason}' }], components: [] };
    const result = validateTicketMessages({ closed: { source: 'custom', content } });
    expect(result.ok).toBe(true);
  });

  it('validateTicketMessageContent exige a forma de mensagem', () => {
    expect(validateTicketMessageContent('texto').ok).toBe(false);
    expect(validateTicketMessageContent({ embeds: [{ description: 'oi' }], components: [] }).ok).toBe(true);
  });
});

describe('modelos prontos', () => {
  it('cada modelo pronto passa na validação de conteúdo', () => {
    for (const kind of TICKET_MESSAGE_KINDS) {
      const result = validateTicketMessageContent(DEFAULT_TICKET_MESSAGES[kind]);
      expect(result.ok, kind).toBe(true);
    }
  });
});

describe('buildTicketValues', () => {
  it('monta menções só com snowflake válido', () => {
    const values = buildTicketValues({ number: 3, typeName: 'Denúncia', channelId: CHANNEL, openerId: OPENER, claimerId: 'abc', closerId: null, reason: '  Resolvido  ' });
    expect(values).toEqual({
      'ticket.number': '0003',
      'ticket.type': 'Denúncia',
      'ticket.channel': `<#${CHANNEL}>`,
      'ticket.opener': `<@${OPENER}>`,
      'ticket.reason': 'Resolvido',
    });
    expect(values).not.toHaveProperty('ticket.claimer');
    expect(values).not.toHaveProperty('ticket.closer');
  });

  it('motivo em branco fica de fora e menção de quem assumiu vem quando válida', () => {
    const values = buildTicketValues({ number: 1, typeName: 'x', claimerId: CLAIMER, reason: '   ' });
    expect(values).toHaveProperty('ticket.claimer', `<@${CLAIMER}>`);
    expect(values).not.toHaveProperty('ticket.reason');
  });
});
