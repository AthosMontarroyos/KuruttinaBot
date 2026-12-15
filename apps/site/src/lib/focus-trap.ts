/** Controles que recebem foco pelo Tab dentro de um diálogo. */
const FOCUSABLE_SELECTOR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/**
 * Decide para onde o Tab leva quando ele sairia do diálogo: do último controle volta ao primeiro, e do primeiro
 * (com Shift) vai ao último. Foco fora da lista também volta para dentro. Devolve `null` quando o navegador pode
 * seguir sozinho.
 */
function wrapFocus<T>(items: readonly T[], active: T | null, backwards: boolean): T | null {
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return null;
  const index = active === null ? -1 : items.indexOf(active);
  if (index === -1) return backwards ? last : first;
  if (backwards && index === 0) return last;
  if (!backwards && index === items.length - 1) return first;
  return null;
}

export { FOCUSABLE_SELECTOR, wrapFocus };
