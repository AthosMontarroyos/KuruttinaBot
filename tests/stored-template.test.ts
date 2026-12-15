import { describe, expect, it } from 'vitest';
import { readStoredTemplate } from '@kuruttina/message-templates';

describe('readStoredTemplate', () => {
  it('returns a template that has the expected shape and passes validation', () => {
    const template = { content: 'Oi {user.name}', embeds: [{ title: 'Olá' }], components: [] };
    expect(readStoredTemplate(template)).toBe(template);
  });

  it.each([
    ['null', null],
    ['a string', '{"content":"oi"}'],
    ['an array', []],
    ['missing embeds and components', { content: 'oi' }],
    ['content that is not text', { content: 7, embeds: [], components: [] }],
    ['an embed that is not an object', { embeds: [null], components: [] }],
    ['text over the Discord limit', { content: 'x'.repeat(2001), embeds: [], components: [] }],
    ['an unknown variable', { content: 'Oi {senha}', embeds: [], components: [] }],
  ])('rejects %s', (_label, value) => {
    expect(readStoredTemplate(value)).toBeNull();
  });
});
