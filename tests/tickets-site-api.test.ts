import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTicketType, deleteTicketType, listTickets, updateTicketType } from '../apps/site/src/app/dashboard/[serverId]/tickets/tickets-api.js';
import { describeTypeError, describeTypeIssue } from '../apps/site/src/app/dashboard/[serverId]/tickets/type-issues.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const input = {
  name: 'Suporte',
  enabled: true,
  mode: 'channel' as const,
  parentId: '123456789012345678',
  staffRoleIds: ['223456789012345678'],
  namePattern: 'suporte{numero}',
  maxOpenPerUser: 1,
  messages: {
    welcome: { source: 'default' as const },
    close_confirm: { source: 'default' as const },
    closed: { source: 'default' as const },
    delete_confirm: { source: 'default' as const },
    deleted: { source: 'default' as const },
  },
};

describe('tickets API client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('envia a versão esperada no PUT e lê os problemas do tipo por campo', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(422, { error: 'validation', issues: [{ field: 'namePattern', code: 'missing_number' }] }));
    const result = await updateTicketType('1', 7, 3, input);
    expect(fetchMock).toHaveBeenCalledWith('/api/guilds/1/ticket-types/7', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ ...input, expectedVersion: 3 }) }));
    expect(result).toEqual({ ok: false, error: 'validation', issues: [{ field: 'namePattern', code: 'missing_number' }] });
  });

  it('mapeia 409 de conflito e de nome repetido para o código, sem campo extra', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: 'conflict' }));
    expect(await updateTicketType('1', 7, 1, input)).toEqual({ ok: false, error: 'conflict' });
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: 'quota' }));
    expect(await createTicketType('1', input)).toEqual({ ok: false, error: 'quota' });
  });

  it('devolve os Components que usam o tipo quando o apagar é recusado', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: 'in_use', components: ['abrir-suporte', 'painel-ajuda'] }));
    expect(await deleteTicketType('1', 7)).toEqual({ ok: false, error: 'in_use', components: ['abrir-suporte', 'painel-ajuda'] });
  });

  it('código fora da lista vira unknown e falha de rede vira unavailable', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(500, { error: 'boom' }));
    expect(await listTickets('1')).toEqual({ ok: false, error: 'unknown' });
    fetchMock.mockRejectedValueOnce(new TypeError('network down'));
    expect(await listTickets('1')).toEqual({ ok: false, error: 'unavailable' });
  });

  it('passa o cursor de monitoramento sem alterar o texto', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [], next: null, counts: { open: 0, closed: 0, unclaimed: 0 } }));
    const next = '2026-12-19T22:40:00.123Z|42';
    await listTickets('1', { status: 'open', type: 3, limit: 50, before: next });
    expect(fetchMock).toHaveBeenCalledWith(`/api/guilds/1/tickets?status=open&type=3&before=${encodeURIComponent(next)}&limit=50`, expect.any(Object));
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(new URL(url, 'http://x').searchParams.get('before')).toBe(next);
  });
});

describe('tickets type form issues', () => {
  it('aponta o problema ao campo certo, com a frase em português', () => {
    expect(describeTypeIssue({ field: 'namePattern', code: 'missing_number' })).toEqual({
      field: 'namePattern', kind: null, message: 'O nome precisa ter {numero}. Exemplo: denuncia{numero}.',
    });
    expect(describeTypeIssue({ field: 'staffRoleIds', code: 'too_many' }).message).toBe('Use no máximo 10 cargos de staff.');
    expect(describeTypeIssue({ field: 'maxOpenPerUser', code: 'invalid' }).message).toBe('Escolha de 1 a 5 tickets abertos por pessoa.');
  });

  it('mensagem com problema vai ao card da mensagem, com o motivo do modelo quando houver', () => {
    const plain = describeTypeIssue({ field: 'messages', code: 'invalid', kind: 'closed' });
    expect(plain).toEqual({ field: 'messages', kind: 'closed', message: 'Esta mensagem não está no formato certo. Confira o conteúdo.' });
    const detailed = describeTypeIssue({ field: 'messages', code: 'invalid', kind: 'welcome', details: [{ code: 'invalid', path: 'embeds[0].title', message: 'x' } as never] });
    expect(detailed.kind).toBe('welcome');
    expect(detailed.field).toBe('messages');
  });

  it('traduz o erro do servidor que não é de campo', () => {
    expect(describeTypeError('conflict')).toBe('Alguém alterou este tipo. Recarregue para ver a versão atual.');
    expect(describeTypeError('quota')).toContain('25');
  });
});
