/**
 * Conteúdo de template lido do banco ou da fila de entregas. Mesmo que o site tenha validado ao salvar,
 * o que volta do banco é entrada não confiável (security.md): confere o formato e roda o motor de novo.
 */
import { validateTemplate } from './template.js';
import { ACTION_VARIABLES } from './variables.js';

/**
 * Devolve o template quando tem o formato esperado e passa na validação; senão `null`.
 * @param {unknown} value
 * @returns {import('./template.js').MessageTemplate | null}
 */
export function readStoredTemplate(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const candidate = /** @type {Record<string, unknown>} */ (value);
  if (!Array.isArray(candidate.embeds) || !Array.isArray(candidate.components)) return null;
  if (candidate.content !== undefined && typeof candidate.content !== 'string') return null;
  const template = /** @type {import('./template.js').MessageTemplate} */ (value);
  try {
    return validateTemplate(template, ACTION_VARIABLES).length === 0 ? template : null;
  } catch {
    // Formato interno quebrado (embed ou linha que não é objeto) faz o validador lançar: também é inválido.
    return null;
  }
}
