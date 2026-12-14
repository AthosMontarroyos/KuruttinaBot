import { describe, expect, it } from 'vitest';
import { cloneTemplateContent } from '../apps/site/src/app/dashboard/[serverId]/member-events/clone-template.js';

describe('cloneTemplateContent', () => {
  it('mantém texto e embeds e tira botões e menus', () => {
    const result = cloneTemplateContent({
      content: 'Olá',
      embeds: [{ title: 'Oi' }],
      components: [{ type: 'buttons' }, { type: 'menu' }],
    });
    expect(JSON.parse(result.contentJson)).toEqual({ content: 'Olá', embeds: [{ title: 'Oi' }], components: [] });
    expect(result.droppedRows).toBe(2);
  });

  it('aceita template sem componentes', () => {
    const result = cloneTemplateContent({ embeds: [] });
    expect(JSON.parse(result.contentJson)).toEqual({ embeds: [], components: [] });
    expect(result.droppedRows).toBe(0);
  });

  it('não quebra com conteúdo inesperado', () => {
    expect(JSON.parse(cloneTemplateContent(null).contentJson)).toEqual({ components: [] });
  });
});
