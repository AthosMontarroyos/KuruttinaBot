import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { functionTypeMeta, FunctionConfigEditor } from '../apps/site/src/app/dashboard/[serverId]/custom-actions/function-config.js';

const read = (path: string): Promise<string> => readFile(new URL(`../apps/site/src/${path}`, import.meta.url), 'utf8');

describe('tickets section in the server menu', () => {
  it('fica em Comunidade entre Cargos e Logs, com ícone próprio', async () => {
    const [page, icons] = await Promise.all([read('app/dashboard/[serverId]/page.tsx'), read('components/dashboard/section-icons.tsx')]);
    const order = ["{ id: 'roles'", "{ id: 'tickets', label: 'Tickets' }", "{ id: 'logs'"].map((item) => page.indexOf(item));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order[0]).toBeLessThan(order[1] ?? -1);
    expect(order[1]).toBeLessThan(order[2] ?? -1);
    expect(page).toContain("section === 'tickets'");
    expect(page).toContain('<TicketsView guildId={guild.id} />');
    expect(icons).toContain("tickets: sectionIcon(");
  });
});

describe('function config: ticket type field', () => {
  it('o campo de tipo de ticket é do tipo ticket_type no catálogo', () => {
    expect(functionTypeMeta.open_ticket?.fields).toEqual([{ key: 'ticketTypeId', kind: 'ticket_type', label: 'Tipo de ticket' }]);
  });

  it('renderiza o seletor de tipos de ticket com o rótulo e o carregamento', () => {
    const html = renderToStaticMarkup(createElement(FunctionConfigEditor, {
      guildId: '1',
      fn: { type: 'open_ticket', config: { ticketTypeId: null } },
      onChange: () => undefined,
    }));
    expect(html).toContain('Carregando tipos de ticket');
  });
});
