import { describe, expect, it } from 'vitest';
import { LOG_EVENTS, LOG_EVENT_KEYS, LOG_CATEGORIES } from '../apps/bot/src/application/logs/events.js';
import { emojiNamesInValues, emojiNamesOf, renderLogEmbed } from '../apps/bot/src/application/logs/render.js';
import type { LogEntry } from '../apps/bot/src/application/logs/types.js';

const entry = (extra: Partial<LogEntry> = {}): LogEntry => ({
  key: 'member.join', guildId: '1', at: Date.UTC(2026, 11, 6, 12, 0, 0), actor: { kind: 'user', id: '2' },
  values: { member: '<@2>', accountAge: 'há 3 anos', memberCount: '1284' }, footer: 'ID do membro: 2', ...extra,
});
const emojis = { add: '➕', Hi: '<:Hi:1>', ID: '🪪' };

describe('catálogo de eventos de log', () => {
  it('toda chave tem o formato aceito pelo banco e categoria conhecida', () => {
    for (const key of LOG_EVENT_KEYS) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/u);
      expect(key.length).toBeLessThanOrEqual(64);
      expect(LOG_CATEGORIES).toContain(LOG_EVENTS[key].category);
    }
  });

  it('todo evento tem emoji, título e frase', () => {
    for (const key of LOG_EVENT_KEYS) {
      const definition = LOG_EVENTS[key];
      expect(definition.emojis.length).toBeGreaterThan(0);
      expect(definition.title).not.toBe('');
      expect(definition.phrase).not.toBe('');
    }
  });

  it('o primeiro emoji de cada título é um dos que têm alternativa Unicode', () => {
    const withFallback = ['add', 'guild', 'label', 'error', 'moderation', 'cleaning', 'warning', 'Documentation', 'ChannelBrowser', 'settings', 'lock', 'photo', 'loading', 'stats'];
    for (const key of LOG_EVENT_KEYS) expect(withFallback).toContain(LOG_EVENTS[key].emojis[0]);
  });
});

describe('embed do log', () => {
  it('usa o autor no slot de autor, o título com emojis, a frase e a cor padrão', () => {
    const embed = renderLogEmbed({ entry: entry(), author: { name: 'Fulano', iconUrl: 'https://cdn/x.png' }, emojis });
    expect(embed).toMatchObject({
      color: 0x010101,
      author: { name: 'Fulano', icon_url: 'https://cdn/x.png' },
      title: '➕ <:Hi:1> Membro entrou',
      description: '<@2> entrou no servidor.',
      footer: { text: 'ID do membro: 2' },
      timestamp: '2026-12-06T12:00:00.000Z',
    });
    expect(embed.fields?.map((field) => field.name)).toEqual(['🪪 Membro', 'Conta criada', 'Total de membros']);
  });

  it('omite o campo cujo valor falta e mantém a frase', () => {
    const embed = renderLogEmbed({ entry: entry({ values: { member: '<@2>' } }), author: { name: 'Fulano' }, emojis });
    expect(embed.fields?.map((field) => field.name)).toEqual(['🪪 Membro']);
    expect(embed.description).toBe('<@2> entrou no servidor.');
    expect(embed.author).toEqual({ name: 'Fulano' });
  });

  it('mensagem apagada por moderador usa a barra de aviso e o moderador na frase', () => {
    const embed = renderLogEmbed({
      entry: entry({ key: 'message.delete_by_moderator', values: { actor: '<@9>', author: '<@2>', channel: '<#3>', content: 'oi' } }),
      author: { name: 'Ana' }, emojis: { warning: '⚠️', ID: '🪪' },
    });
    expect(embed.color).toBe(0xb8860b);
    expect(embed.title).toBe('⚠️ Mensagem apagada por moderador');
    expect(embed.description).toBe('<@9> apagou uma mensagem de <@2> em <#3>.');
  });

  it('o nível da entrada sobrescreve o do evento', () => {
    const embed = renderLogEmbed({ entry: entry({ key: 'role.delete', level: 'default', values: { name: 'Helper' } }), author: { name: 'Discord' }, emojis: {} });
    expect(embed.color).toBe(0x010101);
  });

  it('ticket aberto mostra tipo, número e quem abriu, com o emoji do título', () => {
    const embed = renderLogEmbed({
      entry: entry({ key: 'ticket.open', values: { opener: '<@2>', ticket: '<#5>', type: 'Suporte', number: '0001' } }),
      author: { name: 'Fulano' }, emojis: { add: '➕', folder: '📁' },
    });
    expect(embed.title).toBe('➕ 📁 Ticket aberto');
    expect(embed.description).toBe('<@2> abriu o ticket <#5>.');
    expect(embed.color).toBe(0x010101);
    expect(embed.fields).toEqual([
      { name: 'Tipo', value: 'Suporte', inline: true },
      { name: 'Número', value: '0001', inline: true },
      { name: 'Aberto por', value: '<@2>', inline: true },
    ]);
  });

  it('ticket fechado com motivo leva a barra de aviso, o atendimento, a duração e o motivo', () => {
    const embed = renderLogEmbed({
      entry: entry({ key: 'ticket.close', values: { actor: '<@9>', ticket: '<#5>', type: 'Suporte', opener: '<@2>', claimer: '<@9>', duration: '2 h 5 min', reason: 'Resolvido' } }),
      author: { name: 'Ana' }, emojis: { lock: '🔒', sucess: '✅', Note: '📝' },
    });
    expect(embed.color).toBe(0xb8860b);
    expect(embed.title).toBe('🔒 ✅ Ticket fechado');
    expect(embed.description).toBe('<@9> fechou o ticket <#5>.');
    expect(embed.fields?.map((field) => field.name)).toEqual(['Tipo', 'Aberto por', 'Assumido por', 'Duração', '📝 Motivo']);
    expect(embed.fields?.at(-1)?.value).toBe('Resolvido');
  });

  it('ticket fechado sem motivo omite o campo Motivo e mantém os demais', () => {
    const embed = renderLogEmbed({
      entry: entry({ key: 'ticket.close', values: { actor: '<@9>', ticket: '<#5>', type: 'Suporte', opener: '<@2>', claimer: '<@9>', duration: '2 h 5 min' } }),
      author: { name: 'Ana' }, emojis: { lock: '🔒', sucess: '✅', Note: '📝' },
    });
    expect(embed.fields?.map((field) => field.name)).toEqual(['Tipo', 'Aberto por', 'Assumido por', 'Duração']);
    expect(embed.description).toBe('<@9> fechou o ticket <#5>.');
  });

  it('corta valor longo e respeita o limite total do Discord', () => {
    const long = 'x'.repeat(5000);
    const embed = renderLogEmbed({ entry: entry({ key: 'message.edit', values: { author: '<@2>', channel: '<#3>', before: long, after: long, link: long } }), author: { name: 'A' }, emojis });
    for (const field of embed.fields ?? []) expect(field.value.length).toBeLessThanOrEqual(1024);
    const total = (embed.author?.name.length ?? 0) + (embed.title?.length ?? 0) + (embed.description?.length ?? 0) + (embed.footer?.text.length ?? 0)
      + (embed.fields ?? []).reduce((sum, field) => sum + field.name.length + field.value.length, 0);
    expect(total).toBeLessThanOrEqual(6000);
  });

  it('lista os nomes de emoji do evento, sem repetir', () => {
    expect(emojiNamesOf(LOG_EVENTS['member.join']).sort()).toEqual(['Hi', 'ID', 'add']);
  });

  it('texto longo de mensagem continua em campos seguintes em vez de ser cortado em 1024', () => {
    const content = `${'a'.repeat(900)} ${'b'.repeat(900)}\n${'c'.repeat(700)}`;
    const embed = renderLogEmbed({ entry: entry({ key: 'message.delete', values: { author: '<@2>', channel: '<#3>', content } }), author: { name: 'Fulano' }, emojis: {} });
    const parts = (embed.fields ?? []).filter((field) => field.name.startsWith('Conteúdo'));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]?.name).toBe('Conteúdo');
    expect(parts[1]?.name).toBe('Conteúdo (continuação)');
    expect(parts.every((field) => field.value.length <= 1024)).toBe(true);
    expect(parts.map((field) => field.value).join('').replace(/\s/gu, '')).toBe(content.replace(/\s/gu, ''));
  });

  it('antes e depois de uma edição dividem o espaço do embed e o total fica abaixo de 6000', () => {
    const before = 'x '.repeat(2500);
    const after = 'y '.repeat(2500);
    const embed = renderLogEmbed({ entry: entry({ key: 'message.edit', values: { author: '<@2>', channel: '<#3>', before, after, link: 'https://discord.com/x' } }), author: { name: 'Fulano' }, emojis: {} });
    const fields = embed.fields ?? [];
    const total = (embed.author?.name.length ?? 0) + (embed.title?.length ?? 0) + (embed.description?.length ?? 0) + (embed.footer?.text.length ?? 0) + fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
    expect(total).toBeLessThanOrEqual(6000);
    expect(fields.some((field) => field.name === 'Antes')).toBe(true);
    expect(fields.some((field) => field.name === 'Depois')).toBe(true);
    expect(fields.some((field) => field.name === 'Mensagem')).toBe(true);
  });
});

describe('emojis dentro dos valores', () => {
  const changes = '{emoji:sucess} **Permitidas:** Ver canal\n{emoji:error} **Negadas:** Enviar mensagens\n{emoji:neutral} **Neutras:** Anexar arquivos';
  const permissions = (emojis: Record<string, string>) => renderLogEmbed({
    entry: entry({ key: 'channel.permissions', values: { channel: '<#3>', target: '<@&4>', changes } }),
    author: { name: 'Fulano' },
    emojis,
  });

  it('troca {emoji:nome} pelo emoji resolvido, mantendo a palavra', () => {
    const field = permissions({ sucess: '✅', error: '❌', neutral: '➖' }).fields?.find((item) => item.name === 'Alterações');
    expect(field?.value).toBe('✅ **Permitidas:** Ver canal\n❌ **Negadas:** Enviar mensagens\n➖ **Neutras:** Anexar arquivos');
  });

  it('emoji indisponível some sem deixar espaço, e a palavra continua dizendo o estado', () => {
    const field = permissions({ sucess: '✅' }).fields?.find((item) => item.name === 'Alterações');
    expect(field?.value).toBe('✅ **Permitidas:** Ver canal\n**Negadas:** Enviar mensagens\n**Neutras:** Anexar arquivos');
  });

  it('lista os nomes citados nos valores para o resolver buscá-los', () => {
    expect(emojiNamesInValues({ changes }).sort()).toEqual(['error', 'neutral', 'sucess']);
  });

  it('foto alterada leva a nova como imagem grande e a anterior como miniatura', () => {
    const embed = renderLogEmbed({ entry: entry({ key: 'member.avatar_update', values: { member: '<@2>', before: '[Ver imagem](a)', after: '[Ver imagem](b)' }, images: { image: 'https://cdn/novo.png', thumbnail: 'https://cdn/antigo.png' } }), author: { name: 'Fulano' }, emojis });
    expect(embed.image).toEqual({ url: 'https://cdn/novo.png' });
    expect(embed.thumbnail).toEqual({ url: 'https://cdn/antigo.png' });
    expect(renderLogEmbed({ entry: entry(), author: { name: 'Fulano' }, emojis }).image).toBeUndefined();
  });

  it('com a imagem de antes e depois, ela ocupa a imagem grande e a miniatura sai', () => {
    const images = { image: 'https://cdn/novo.png', thumbnail: 'https://cdn/antigo.png', combined: { name: 'antes-e-depois.png', data: new Uint8Array([1]) } };
    const embed = renderLogEmbed({ entry: entry({ key: 'member.avatar_update', values: { member: '<@2>', before: '[Ver imagem](a)', after: '[Ver imagem](b)' }, images }), author: { name: 'Fulano' }, emojis });
    expect(embed.image).toEqual({ url: 'attachment://antes-e-depois.png' });
    expect(embed.thumbnail).toBeUndefined();
    expect(embed.fields?.map((field) => field.value)).toContain('[Ver imagem](a)');
  });
});
