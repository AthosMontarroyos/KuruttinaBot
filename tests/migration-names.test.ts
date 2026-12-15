import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const directory = new URL('../packages/database/migrations/', import.meta.url);
const migrations = readdirSync(directory).filter((name) => name.endsWith('.sql')).sort();

/**
 * Prefixos repetidos que já foram aplicados e não podem ser renomeados (a tabela de migrations guarda o nome
 * inteiro, e migration aplicada não se edita). Não acrescente nomes aqui: escolha outro horário.
 */
const KNOWN_DUPLICATE_PREFIXES = new Set(['20261214140000']);

describe('nomes das migrations', () => {
  it('seguem AAAAMMDDHHMMSS_nome.sql', () => {
    expect(migrations.filter((name) => !/^\d{14}_[a-z0-9_]+\.sql$/u.test(name))).toEqual([]);
  });

  it('não repetem o prefixo de horário', () => {
    const counts = new Map<string, number>();
    for (const name of migrations) {
      const prefix = name.slice(0, 14);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    const repeated = [...counts].filter(([prefix, count]) => count > 1 && !KNOWN_DUPLICATE_PREFIXES.has(prefix));
    expect(repeated).toEqual([]);
  });
});
