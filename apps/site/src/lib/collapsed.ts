import { useCallback, useState } from 'react';

/** Itens recolhidos de uma lista, lembrados neste navegador (por chave). Só preferência de tela: nada vai ao servidor. */
function readStored(storageKey: string): string[] | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string').slice(0, 200) : null;
  } catch {
    return null;
  }
}

function writeStored(storageKey: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...ids]));
  } catch {
    /* sem armazenamento (navegação privada): a escolha só vale até recarregar. */
  }
}

/**
 * Conjunto de itens recolhidos, guardado no `localStorage` sob `storageKey`. Sem nada guardado, começa com `initial`.
 *
 *     const collapsed = useCollapsedSet(`kuruttina.cores.${guildId}`, ['azul', 'verde']);
 *     collapsed.has('azul'); collapsed.toggle('azul'); collapsed.set(allIds); collapsed.set([]);
 */
function useCollapsedSet(storageKey: string, initial: readonly string[] = []) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(readStored(storageKey) ?? initial));
  const update = useCallback((next: ReadonlySet<string>) => {
    setIds(next);
    writeStored(storageKey, next);
  }, [storageKey]);
  return {
    has: (id: string) => ids.has(id),
    toggle: (id: string) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id); else next.add(id);
      update(next);
    },
    set: (next: readonly string[]) => update(new Set(next)),
  };
}

export { useCollapsedSet };
