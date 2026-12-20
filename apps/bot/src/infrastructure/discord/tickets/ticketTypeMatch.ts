import type { TicketTypeOption } from '#bot/command-system/types.js';

/** Limite de opções do autocomplete do Discord. */
export const AUTOCOMPLETE_LIMIT = 25;

/** Nome sem acento e em minúsculas: a comparação de tipos de ticket não diferencia acento nem caixa. */
export function normalizeTypeName(name: string): string {
  return name.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();
}

/** Tipo habilitado cujo nome casa com o digitado. Nome vazio nunca casa. */
export function findTypeByName<T extends { readonly name: string }>(types: readonly T[], typed: string): T | undefined {
  const wanted = normalizeTypeName(typed);
  if (wanted === '') return undefined;
  return types.find((type) => normalizeTypeName(type.name) === wanted);
}

/** Opções do autocomplete: tipos cujo nome começa pelo digitado, na ordem recebida, até o limite. */
export function filterTypeOptions(types: readonly TicketTypeOption[], typed: string): TicketTypeOption[] {
  const prefix = normalizeTypeName(typed);
  return types
    .filter((type) => normalizeTypeName(type.name).startsWith(prefix))
    .slice(0, AUTOCOMPLETE_LIMIT);
}
