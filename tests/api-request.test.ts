import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../apps/site/src/lib/api-request.js';

const known = ['not_found', 'validation'] as const;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('apiRequest (cliente compartilhado da API do painel)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('manda o cookie da sessão e só põe JSON quando há corpo', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    expect(await apiRequest(known, 'GET', '/api/x')).toEqual({ ok: true, data: { items: [] } });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/x', { method: 'GET', credentials: 'same-origin' });
    await apiRequest(known, 'POST', '/api/x', { name: 'a' });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/x', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{"name":"a"}',
    });
  });

  it('devolve o código conhecido, o status e o corpo do erro', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(422, { error: 'validation', details: [{ code: 'x' }] }));
    expect(await apiRequest(known, 'PUT', '/api/x', {})).toEqual({
      ok: false, status: 422, error: 'validation', body: { error: 'validation', details: [{ code: 'x' }] },
    });
  });

  it('código fora da lista vira unknown', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: 'outro' }));
    expect(await apiRequest(known, 'GET', '/api/x')).toMatchObject({ ok: false, status: 400, error: 'unknown' });
  });

  it('rede fora do ar ou corpo que não é JSON vira unavailable, mesmo com 200', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await apiRequest(known, 'GET', '/api/x')).toEqual({ ok: false, status: 0, error: 'unavailable', body: {} });
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    expect(await apiRequest(known, 'GET', '/api/x')).toEqual({ ok: false, status: 200, error: 'unavailable', body: {} });
    fetchMock.mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }));
    expect(await apiRequest(known, 'GET', '/api/x')).toEqual({ ok: false, status: 502, error: 'unavailable', body: {} });
  });
});
