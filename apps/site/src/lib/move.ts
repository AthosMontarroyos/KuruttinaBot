/**
 * Cópia da lista com o item de `index` trocado de lugar com o vizinho de cima (`-1`) ou de baixo (`1`).
 * Fora dos limites devolve a lista igual, para os botões Subir e Descer das pontas não fazerem nada.
 */
export function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const next = [...items];
  const target = index + direction;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target] as T, next[index] as T];
  return next;
}
