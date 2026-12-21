import { describe, expect, it } from 'vitest';
import {
  PORTABLE_FORMAT,
  bindComponents,
  buildBundle,
  citedTemplateNames,
  componentIdsOf,
  parseBundle,
  planImport,
  validatePlan,
} from '@kuruttina/message-templates/portable';

const ROLE = '323456789012345678';
const CHANNEL = '123456789012345678';
const SNOWFLAKE = /[1-9][0-9]{16,19}/u;

const main = {
  content: 'Olá <@&323456789012345678>, veja <#123456789012345678>.',
  embeds: [],
  components: [
    {
      kind: 'buttons',
      buttons: [
        { style: 'primary', label: 'Aceitar', customId: 'kt:b:abc12345', component: 11, emoji: { name: 'gato', id: '999999999999999999' } },
        { style: 'secondary', label: 'Regras', customId: 'kt:b:def67890', action: { type: 'reply', template: 'regras' } },
        { style: 'link', label: 'Site', url: 'https://example.com' },
      ],
    },
    {
      kind: 'select',
      menu: {
        customId: 'kt:s:xyz98765',
        component: 21,
        options: [{ label: 'Azul', value: 'azul', componentOption: 'opt111' + 'aa' }, { label: 'Verde', value: 'verde', componentOption: 'opt222bb' }],
      },
    },
  ],
};
const regras = { content: 'Regras da casa.', embeds: [], components: [] };

const buttons = new Map([[11, { id: 11, name: 'Aceitar regras', functions: [
  { type: 'add_roles', config: { roleIds: [ROLE] } },
  { type: 'send_message', config: { template: 'regras', ephemeral: true } },
  { type: 'send_channel_message', config: { template: 'regras', channelId: CHANNEL } },
  { type: 'delete_message', config: {} },
] }]]);
const selects = new Map([[21, { id: 21, name: 'Cores', keepSelection: true, options: [
  { key: 'opt111aa', label: 'Azul', functions: [{ type: 'add_role_group', config: { groupId: 4 } }] },
  { key: 'opt222bb', label: 'Verde', functions: [] },
] }]]);

const build = () => buildBundle({ templates: [{ name: 'boas-vindas', content: main }, { name: 'regras', content: regras }], buttons, selects });
const emptySets = { takenTemplates: new Set<string>(), takenButtons: new Set<string>(), takenSelects: new Set<string>(), allowedEmojiIds: new Set<string>() };

describe('componentIdsOf e citedTemplateNames', () => {
  it('lists the Components of a content and the templates its actions and functions cite', () => {
    expect(componentIdsOf(main)).toEqual({ buttons: [11], selects: [21] });
    expect(citedTemplateNames(main, [{ type: 'dm_user', config: { template: 'ajuda' } }])).toEqual(['regras', 'ajuda']);
  });
});

describe('buildBundle', () => {
  it('uses references instead of ids and carries the cited template', () => {
    const bundle = build();
    expect(bundle.format).toBe(PORTABLE_FORMAT);
    expect(bundle.templates.map((t) => [t.ref, t.name])).toEqual([['t1', 'boas-vindas'], ['t2', 'regras']]);
    expect(componentIdsOf(bundle.templates[0]?.content)).toEqual({ buttons: [], selects: [] });
    expect(JSON.stringify(bundle.templates[0]?.content)).toContain('"component":"b1"');
    expect(JSON.stringify(bundle.templates[0]?.content)).toContain('"template":"t2"');
  });

  it('keeps portable values, turns the rest into pending functions and never exports a server id from a function', () => {
    const bundle = build();
    expect(bundle.buttons[0]?.functions).toEqual([
      { type: 'add_roles', config: { pending: true } },
      { type: 'send_message', config: { template: 't2', ephemeral: true } },
      { type: 'send_channel_message', config: { template: 't2', pending: true } },
      { type: 'delete_message', config: {} },
    ]);
    expect(bundle.selects[0]?.options[0]?.functions).toEqual([{ type: 'add_role_group', config: { pending: true } }]);
    expect(JSON.stringify({ buttons: bundle.buttons, selects: bundle.selects })).not.toMatch(SNOWFLAKE);
  });

  it('drops the link of a Component that was not found and the action that cites a template left out', () => {
    const bundle = buildBundle({ templates: [{ name: 'boas-vindas', content: main }], buttons: new Map(), selects: new Map() });
    const text = JSON.stringify(bundle.templates[0]?.content);
    expect(text).not.toContain('"component"');
    expect(text).not.toContain('componentOption');
    expect(text).not.toContain('"action"');
  });
});

describe('parseBundle', () => {
  it('reads what buildBundle wrote', () => {
    const result = parseBundle(JSON.stringify(build()));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.buttons[0]?.functions).toEqual(build().buttons[0]?.functions);
  });

  it('refuses text that is not a bundle, a newer version and an oversized file', () => {
    expect(parseBundle('nope')).toEqual({ ok: false, code: 'invalid_json' });
    expect(parseBundle('[]')).toEqual({ ok: false, code: 'invalid_format' });
    expect(parseBundle(JSON.stringify({ ...build(), version: 2 }))).toEqual({ ok: false, code: 'unsupported_version' });
    expect(parseBundle('x'.repeat(600 * 1024))).toEqual({ ok: false, code: 'too_large' });
  });

  it('refuses an extra key, an orphan reference and an invalid template', () => {
    expect(parseBundle(JSON.stringify({ ...build(), extra: 1 })).ok).toBe(false);
    const orphan = build();
    orphan.buttons = [];
    expect(parseBundle(JSON.stringify(orphan))).toEqual({ ok: false, code: 'invalid_format' });
    const broken = build();
    (broken.templates[1] as { content: unknown }).content = { embeds: [], components: [] };
    expect(parseBundle(JSON.stringify(broken))).toEqual(expect.objectContaining({ ok: false, code: 'invalid_template' }));
  });

  it('drops server values a forged file carries and keeps only references that exist in the bundle', () => {
    const forged = build();
    (forged.buttons[0] as { functions: unknown }).functions = [
      { type: 'add_roles', config: { roleIds: [ROLE] } },
      { type: 'send_message', config: { template: 'regras' } },
      { type: 'send_message', config: { template: 't2' } },
    ];
    const result = parseBundle(JSON.stringify(forged));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.bundle.buttons[0]?.functions).toEqual([
        { type: 'add_roles', config: { pending: true } },
        { type: 'send_message', config: { ephemeral: false, pending: true } },
        { type: 'send_message', config: { template: 't2', ephemeral: false } },
      ]);
    }
  });
});

describe('planImport', () => {
  const parsed = () => {
    const result = parseBundle(JSON.stringify(build()));
    if (!result.ok) throw new Error('expected a valid bundle');
    return result.bundle;
  };
  const plan = (options: Partial<typeof emptySets> & { name?: string } = {}) => {
    const result = planImport(parsed(), { ...emptySets, name: 'novo', ...options });
    if (!result.ok) throw new Error(`expected a plan, got ${result.code}`);
    return result.plan;
  };

  it('names the main template as asked and refuses an invalid or taken name', () => {
    expect(plan().templates.map((t) => t.name)).toEqual(['novo', 'regras']);
    expect(planImport(parsed(), { ...emptySets, name: 'Nome Inválido' })).toEqual({ ok: false, code: 'invalid_name' });
    expect(planImport(parsed(), { ...emptySets, name: 'novo', takenTemplates: new Set(['novo']) })).toEqual({ ok: false, code: 'duplicate' });
  });

  it('renames cited templates and Components that already exist and rewrites the references to the final names', () => {
    const result = plan({ takenTemplates: new Set(['regras']), takenButtons: new Set(['Aceitar regras']), takenSelects: new Set(['Cores', 'Cores (2)']) });
    expect(result.templates[1]?.name).toBe('regras-2');
    expect(result.buttons[0]?.name).toBe('Aceitar regras (2)');
    expect(result.selects[0]?.name).toBe('Cores (3)');
    expect(result.buttons[0]?.functions[1]).toEqual({ type: 'send_message', config: { template: 'regras-2', ephemeral: true } });
    expect(JSON.stringify(result.templates[0]?.content)).toContain('"template":"regras-2"');
    expect(result.report.renamed).toHaveLength(3);
  });

  it('removes mentions, emojis the destination cannot use and regenerates every custom_id', () => {
    const result = plan();
    const text = JSON.stringify(result.templates[0]?.content);
    expect(text).not.toMatch(SNOWFLAKE);
    expect(result.report.mentionsRemoved).toBe(2);
    expect(result.report.emojisRemoved).toBe(1);
    expect(text).not.toContain('abc12345');
    expect(text).not.toContain('xyz98765');
    expect(text).toMatch(/"customId":"kt:b:[a-z0-9]{8}"/u);
    expect(text).toMatch(/"customId":"kt:s:[a-z0-9]{8}"/u);
  });

  it('keeps an emoji the destination can use', () => {
    const result = plan({ allowedEmojiIds: new Set(['999999999999999999']) });
    expect(result.report.emojisRemoved).toBe(0);
    expect(JSON.stringify(result.templates[0]?.content)).toContain('999999999999999999');
  });

  it('reports which functions stay pending, by Component and option', () => {
    expect(plan().report.pending).toEqual([
      { kind: 'button', component: 'Aceitar regras', type: 'add_roles' },
      { kind: 'button', component: 'Aceitar regras', type: 'send_channel_message' },
      { kind: 'select', component: 'Cores', option: 'Azul', type: 'add_role_group' },
    ]);
  });

  it('produces templates that pass validation once the references are bound', () => {
    const result = plan();
    expect(validatePlan(result)).toEqual([]);
    const bound = bindComponents(result.templates[0]?.content ?? {}, new Map([['b1', 5], ['s1', 6]]));
    expect(componentIdsOf(bound)).toEqual({ buttons: [5], selects: [6] });
  });
});
