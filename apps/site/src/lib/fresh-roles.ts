'use client';

import { useEffect, useRef } from 'react';
import { listFreshRoles, type Role } from './guild-api.js';

/**
 * Lê os cargos de novo quando a tela precisa mostrar um cargo que não está na lista carregada (criado há pouco pelo
 * bot ou no Discord), em vez de dá-lo como removido. Tenta uma vez por conjunto de cargos ausentes: cargo apagado de
 * verdade não gera leituras repetidas. `known` é `null` enquanto a lista não chegou.
 */
function useFreshRoles(guildId: string, wantedIds: readonly string[], known: { has(id: string): boolean } | null, onRoles: (roles: Role[]) => void): void {
  const missing = known === null ? '' : [...new Set(wantedIds.filter((id) => !known.has(id)))].sort().join(',');
  const apply = useRef(onRoles);
  apply.current = onRoles;

  useEffect(() => {
    if (!missing) return undefined;
    let cancelled = false;
    void listFreshRoles(guildId).then((result) => { if (!cancelled && result.ok) apply.current(result.items); });
    return () => { cancelled = true; };
  }, [guildId, missing]);
}

export { useFreshRoles };
