import { MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import {
  countTemplateComponents,
  extractComponents,
  renderTemplate,
  validateTemplate,
  type MessageTemplate,
} from '@kuruttina/message-templates';
import {
  groupOptionValue,
  loadRoleMenuGroups,
  parseGroupOptionValue,
  parseRoleMenuCustomId,
  roleMenuCustomId,
  type RoleMenuGroup,
} from '../apps/bot/src/infrastructure/discord/messages/roleMenu.js';
import { handleRoleMenuInteraction, isRoleMenuCustomId } from '../apps/bot/src/infrastructure/discord/messages/roleMenuInteraction.js';
import { toCommandReply } from '../apps/bot/src/infrastructure/discord/messages/toCommandReply.js';
import { renderSwatches, swatchesSvg } from '../apps/bot/src/infrastructure/discord/roles/roleSwatches.js';

const roleMenu = (menu: Record<string, unknown>): MessageTemplate =>
  ({ embeds: [{ title: 'Cores' }], components: [{ kind: 'role_menu', menu }] }) as unknown as MessageTemplate;
const codes = (template: MessageTemplate) => validateTemplate(template, []).map((error) => error.code);

const RED = '100000000000000001';
const BLUE = '100000000000000002';
const NAVY = '100000000000000003';
const OTHER = '100000000000000004';
const GUILD = '200000000000000001';

const groups: RoleMenuGroup[] = [
  { id: 1, name: 'Vermelhos', categoryId: 7, roleIds: [RED] },
  { id: 2, name: 'Azuis', categoryId: 7, roleIds: [BLUE, NAVY] },
  { id: 3, name: 'Vazio', categoryId: 7, roleIds: [] },
  { id: 4, name: 'Outro', categoryId: 8, roleIds: [OTHER] },
];

describe('linha role_menu do template', () => {
  it('aceita categoria, modo e texto do menu', () => {
    expect(codes(roleMenu({ categoryId: 7, mode: 'single' }))).toEqual([]);
    expect(codes(roleMenu({ categoryId: 7, mode: 'multiple', placeholder: 'Escolha sua cor' }))).toEqual([]);
  });

  it('recusa categoria, modo, campo extra e variável no texto', () => {
    expect(codes(roleMenu({ categoryId: 0, mode: 'single' }))).toEqual(['invalid_action']);
    expect(codes(roleMenu({ categoryId: 7, mode: 'all' }))).toEqual(['invalid_action']);
    expect(codes(roleMenu({ categoryId: 7, mode: 'single', options: [] }))).toEqual(['invalid_action']);
    expect(codes(roleMenu({ categoryId: 7, mode: 'single', placeholder: '{user.name}' }))).toEqual(['variable_not_allowed']);
    expect(codes(roleMenu({ categoryId: 7, mode: 'single', placeholder: 'x'.repeat(151) }))).toEqual(['limit_exceeded']);
  });

  it('conta como menu na cota, não gera ação por opção e mantém o tipo ao renderizar', () => {
    const template = roleMenu({ categoryId: 7, mode: 'single' });
    expect(countTemplateComponents(template)).toEqual({ buttons: 0, menus: 1 });
    expect(extractComponents(template)).toEqual([]);
    expect(renderTemplate(template, [], {}).components).toEqual([{ kind: 'role_menu', menu: { categoryId: 7, mode: 'single' } }]);
  });
});

describe('custom_id do menu de cargos', () => {
  it('vai e volta para cada tipo', () => {
    const actions = [
      { kind: 'groups', categoryId: 7, mode: 'single' },
      { kind: 'back', categoryId: 7, mode: 'multiple' },
      { kind: 'roles', categoryId: 7, mode: 'single', groupId: 2 },
      { kind: 'clear', categoryId: 7, mode: 'multiple', groupId: 2 },
    ] as const;
    for (const action of actions) expect(parseRoleMenuCustomId(roleMenuCustomId(action))).toEqual(action);
    expect(roleMenuCustomId(actions[2])).toBe('kt:rg:7:s:2');
  });

  it('recusa outros formatos', () => {
    for (const id of ['kt:rm:7', 'kt:rm:0:s', 'kt:rm:7:x', 'kt:rg:7:s', 'kt:rm:7:s:2', 'kt:s:7-a', 'kt:rm:99999999999999999:s']) {
      expect(parseRoleMenuCustomId(id)).toBeNull();
    }
    expect(isRoleMenuCustomId('kt:help:0:1')).toBe(false);
    expect(parseGroupOptionValue(groupOptionValue(12))).toBe(12);
    expect(parseGroupOptionValue('12')).toBeNull();
  });
});

describe('envio do menu de cargos', () => {
  it('lista os grupos da categoria que têm cargo, sem os de outra categoria', async () => {
    const template = roleMenu({ categoryId: 7, mode: 'single', placeholder: 'Escolha sua cor' });
    const read = vi.fn(async () => groups);
    const reply = toCommandReply(template, await loadRoleMenuGroups(template, GUILD, read));
    expect(read).toHaveBeenCalledTimes(1);
    expect(reply).toMatchObject({
      components: [{
        components: [{
          custom_id: 'kt:rm:7:s',
          placeholder: 'Escolha sua cor',
          options: [
            { label: 'Vermelhos', value: 'g1', description: '1 cargo' },
            { label: 'Azuis', value: 'g2', description: '2 cargos' },
          ],
        }],
      }],
    });
  });

  it('deixa a linha de fora quando a categoria não tem grupo com cargo, e não lê o banco sem menu de cargos', async () => {
    const empty = toCommandReply(roleMenu({ categoryId: 9, mode: 'single' }), new Map([[9, []]]));
    expect(empty).toEqual({ embeds: [expect.objectContaining({ title: 'Cores' })] });
    const read = vi.fn(async () => groups);
    await loadRoleMenuGroups({ embeds: [], components: [], content: 'oi' }, GUILD, read);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('prévia das cores', () => {
  it('desenha uma amostra por cor, vazada quando o cargo não tem cor', async () => {
    const svg = swatchesSvg([0xff0000, 0]);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke-dasharray');
    const png = await renderSwatches([0xff0000, 0x00ff00]);
    expect(png).not.toBeNull();
    expect(Array.from((png ?? new Uint8Array()).slice(1, 4))).toEqual([0x50, 0x4e, 0x47]);
    expect(await renderSwatches([])).toBeNull();
  });
});

describe('cliques do menu de cargos', () => {
  function fakeRole(id: string, color: number) {
    return { id, name: `Cargo ${id.slice(-1)}`, color, managed: false, editable: true, permissions: { bitfield: 0n } };
  }

  function setup(held: string[]) {
    const roles = new Map([RED, BLUE, NAVY, OTHER].map((id, index) => [id, fakeRole(id, 0x110000 * (index + 1))]));
    const cache = new Set(held);
    const member = {
      roles: {
        cache: { has: (id: string) => cache.has(id) },
        add: vi.fn(async (list: Array<{ id: string }>) => { for (const role of list) cache.add(role.id); return member; }),
        remove: vi.fn(async (list: Array<{ id: string }>) => { for (const role of list) cache.delete(role.id); return member; }),
      },
    };
    const guild = {
      id: GUILD,
      roles: { cache: { get: (id: string) => roles.get(id) } },
      members: { fetch: vi.fn(async () => member) },
    };
    return { member, guild, cache };
  }

  function selectInteraction(customId: string, values: string[], guild: unknown, ephemeral: boolean) {
    const interaction = {
      customId,
      values,
      guild,
      member: null,
      user: { id: '300000000000000001' },
      deferred: false,
      replied: false,
      ephemeral,
      message: { flags: { has: (flag: number) => ephemeral && flag === MessageFlags.Ephemeral }, editable: false, components: [] },
      isStringSelectMenu: () => true,
      isButton: () => false,
      deferReply: vi.fn(async (_options?: unknown) => { interaction.deferred = true; }),
      deferUpdate: vi.fn(async () => { interaction.deferred = true; }),
      editReply: vi.fn(async (_payload: unknown) => undefined),
      followUp: vi.fn(async () => undefined),
      reply: vi.fn(async () => undefined),
    };
    return interaction;
  }

  const deps = { getRoleGroups: vi.fn(async () => groups), emoji: vi.fn(async () => '') };

  it('no menu central, abre o grupo só para quem clicou, com a prévia anexada', async () => {
    const { guild } = setup([]);
    const interaction = selectInteraction('kt:rm:7:s', ['g2'], guild, false);
    expect(await handleRoleMenuInteraction(interaction as never, deps)).toBe(true);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const payload = interaction.editReply.mock.calls[0]?.[0] as { embeds: Array<{ image?: unknown }>; files: unknown[]; components: Array<{ components: Array<{ custom_id: string; options?: unknown[] }> }> };
    expect(payload.components[0]?.components[0]?.custom_id).toBe('kt:rg:7:s:2');
    expect(payload.components[0]?.components[0]?.options).toHaveLength(2);
    expect(payload.embeds[0]?.image).toEqual({ url: 'attachment://cores.png' });
    expect(payload.files).toHaveLength(1);
  });

  it('no modo single, dar um cargo tira o outro da categoria e deixa os de outra categoria', async () => {
    const { member, guild, cache } = setup([RED, OTHER]);
    const interaction = selectInteraction('kt:rg:7:s:2', [NAVY], guild, true);
    await handleRoleMenuInteraction(interaction as never, deps);
    expect(member.roles.remove).toHaveBeenCalledWith([expect.objectContaining({ id: RED })]);
    expect(member.roles.add).toHaveBeenCalledWith([expect.objectContaining({ id: NAVY })]);
    expect([...cache].sort()).toEqual([NAVY, OTHER].sort());
  });

  it('no modo multiple, a escolha vira os cargos do grupo', async () => {
    const { guild, cache } = setup([BLUE, RED]);
    const interaction = selectInteraction('kt:rg:7:m:2', [NAVY], guild, true);
    await handleRoleMenuInteraction(interaction as never, deps);
    expect([...cache].sort()).toEqual([NAVY, RED].sort());
  });

  it('recusa grupo de outra categoria sem mexer em cargo', async () => {
    const { member, guild } = setup([]);
    const interaction = selectInteraction('kt:rg:7:s:4', [OTHER], guild, true);
    await handleRoleMenuInteraction(interaction as never, deps);
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: 'Esse grupo não está mais nesta lista.' }));
  });
});
