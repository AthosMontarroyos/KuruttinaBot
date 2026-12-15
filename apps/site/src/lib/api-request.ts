/** Métodos das rotas `/api` do painel. */
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Falha de uma chamada à API do painel. `status` 0 é falha de rede; `body` é o JSON do erro, para os campos extras
 * que cada tela lê (detalhes de validação, salvos, vagas).
 */
export interface ApiFailure<E extends string> {
  ok: false;
  status: number;
  error: E | 'unknown' | 'unavailable';
  body: Record<string, unknown>;
}

export type ApiOutcome<T, E extends string> = { ok: true; data: T } | ApiFailure<E>;

/**
 * Chama uma rota da API do painel com o cookie da sessão e corpo JSON. Toda resposta das rotas é JSON, então rede
 * fora do ar ou corpo que não é JSON (uma página de erro do proxy, por exemplo) viram `unavailable`, e um código de
 * erro fora de `known` vira `unknown`.
 */
export async function apiRequest<T, E extends string>(
  known: readonly E[],
  method: ApiMethod,
  path: string,
  body?: unknown,
): Promise<ApiOutcome<T, E>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, status: 0, error: 'unavailable', body: {} };
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { ok: false, status: response.status, error: 'unavailable', body: {} };
  }
  if (response.ok) return { ok: true, data: json as T };
  const fields = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  return { ok: false, status: response.status, error: known.find((code) => code === fields.error) ?? 'unknown', body: fields };
}
