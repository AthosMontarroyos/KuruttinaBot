import type { APIEmbed, APIEmbedField } from 'discord.js';
import { embedColor } from '#bot/application/messages/embedColors.js';
import { LOG_EVENTS, type LogEventDefinition } from './events.js';
import type { LogEntry } from './types.js';

const MAX_TITLE = 256;
const MAX_DESCRIPTION = 4096;
const MAX_FIELD_NAME = 256;
const MAX_FIELD_VALUE = 1024;
const MAX_FOOTER = 2048;
const MAX_FIELDS = 25;
/** Limite do Discord para a soma de todos os textos do embed. */
const MAX_TOTAL = 6000;

export interface LogAuthor {
  readonly name: string;
  readonly iconUrl?: string | undefined;
}

export interface RenderLogInput {
  readonly entry: LogEntry;
  readonly author: LogAuthor;
  /** Emojis já resolvidos pelo nome do catálogo (alternativa Unicode quando o personalizado falta). */
  readonly emojis: Readonly<Record<string, string>>;
}

/** Nomes de emoji que a renderização do evento pode usar, para o resolver buscá-los de uma vez. */
export function emojiNamesOf(definition: LogEventDefinition): string[] {
  const names = new Set<string>(definition.emojis);
  for (const field of definition.fields) if (field.emoji) names.add(field.emoji);
  return [...names];
}

const EMOJI_TOKEN = /\{emoji:(\w+)\} ?/gu;

/** Nomes de emoji citados nos valores como `{emoji:nome}` (ex.: os grupos de permissões). */
export function emojiNamesInValues(values: Readonly<Record<string, string>>): string[] {
  const names = new Set<string>();
  for (const value of Object.values(values)) for (const match of value.matchAll(EMOJI_TOKEN)) if (match[1]) names.add(match[1]);
  return [...names];
}

/** Troca `{emoji:nome}` pelo emoji resolvido; indisponível some junto com o espaço que o seguia. */
function expandEmojis(text: string, emojis: Readonly<Record<string, string>>): string {
  return text.replace(EMOJI_TOKEN, (_, name: string) => (emojis[name] ? `${emojis[name]} ` : ''));
}

/** Junta as partes não vazias com um espaço: emoji indisponível some sem deixar espaço sobrando. */
function join(...parts: string[]): string {
  return parts.filter((part) => part !== '').join(' ');
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`;
}

/** Piso do espaço de um texto longo, mesmo quando o resto do embed já ocupa muito. */
const MIN_LONG = 300;

/** Parte o texto em pedaços de até `size`, preferindo quebrar em linha ou espaço para não cortar palavras. */
function splitText(text: string, size: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const window = rest.slice(0, size);
    const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
    const at = cut > size * 0.6 ? cut + 1 : size;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  chunks.push(rest);
  return chunks.filter((chunk) => chunk.trim() !== '');
}

function embedFixedLength(entry: LogEntry, author: LogAuthor, title: string, description: string): number {
  return Math.min(author.name.length, MAX_FIELD_NAME) + title.length + description.length + Math.min(entry.footer?.length ?? 0, MAX_FOOTER);
}

const PLACEHOLDER = /\{(\w+)\}/gu;

/** Troca `{valor}`; `null` quando algum valor citado está ausente ou vazio. */
function fill(template: string, values: Readonly<Record<string, string>>): string | null {
  let missing = false;
  const text = template.replace(PLACEHOLDER, (_, name: string) => {
    const value = values[name];
    if (value === undefined || value.trim() === '') {
      missing = true;
      return '';
    }
    return value;
  });
  return missing ? null : text;
}

/** Monta o embed do log: autor no slot de autor, título com emojis, frase, campos e rodapé. */
export function renderLogEmbed({ entry: original, author, emojis }: RenderLogInput): APIEmbed {
  const entry: LogEntry = { ...original, values: Object.fromEntries(Object.entries(original.values).map(([name, value]) => [name, expandEmojis(value, emojis)])) };
  const definition: LogEventDefinition = LOG_EVENTS[entry.key];
  const emoji = (name: string | undefined): string => (name === undefined ? '' : emojis[name] ?? '');

  const title = truncate(join(...definition.emojis.map(emoji), definition.title), MAX_TITLE);
  // Na frase, valor ausente vira "Indisponível": a frase não pode sumir inteira.
  const description = truncate(definition.phrase.replace(PLACEHOLDER, (_, name: string) => {
    const value = entry.values[name];
    return value === undefined || value.trim() === '' ? 'indisponível' : value;
  }), MAX_DESCRIPTION);

  const filled = definition.fields.flatMap((field) => {
    const value = fill(field.value, entry.values);
    return value === null ? [] : [{ field, name: truncate(join(emoji(field.emoji), field.name), MAX_FIELD_NAME), value }];
  });
  // Texto longo (conteúdo de mensagem) divide o que sobra do limite do embed entre si, em vez de cortar em 1024.
  const fixedLength = (embedFixedLength(entry, author, title, description))
    + filled.reduce((sum, item) => sum + item.name.length + (item.field.long ? 0 : Math.min(item.value.length, MAX_FIELD_VALUE)), 0);
  const longItems = filled.filter((item) => item.field.long);
  const perLong = longItems.length === 0 ? 0 : Math.max(MIN_LONG, Math.floor((MAX_TOTAL - fixedLength - longItems.length * 120) / longItems.length));

  const fields: APIEmbedField[] = [];
  for (const { field, name, value } of filled) {
    if (!field.long) {
      fields.push({ name, value: truncate(value, MAX_FIELD_VALUE), ...(field.inline ? { inline: true } : {}) });
      continue;
    }
    splitText(truncate(value, perLong), MAX_FIELD_VALUE).forEach((chunk, index) => {
      fields.push({ name: index === 0 ? name : truncate(`${name} (continuação)`, MAX_FIELD_NAME), value: chunk });
    });
  }
  const kept = fields.slice(0, MAX_FIELDS);

  const embed: APIEmbed = {
    color: embedColor(entry.level ?? definition.level),
    author: { name: truncate(author.name, MAX_FIELD_NAME), ...(author.iconUrl ? { icon_url: author.iconUrl } : {}) },
    title,
    description,
    ...(kept.length > 0 ? { fields: kept } : {}),
    ...(entry.images?.combined
      ? { image: { url: `attachment://${entry.images.combined.name}` } }
      : {
        ...(entry.images?.image ? { image: { url: entry.images.image } } : {}),
        ...(entry.images?.thumbnail ? { thumbnail: { url: entry.images.thumbnail } } : {}),
      }),
    ...(entry.footer ? { footer: { text: truncate(entry.footer, MAX_FOOTER) } } : {}),
    timestamp: new Date(entry.at).toISOString(),
  };

  // Soma dos textos acima do limite do Discord: corta primeiro os campos, do último para o primeiro.
  const total = (): number => (embed.author?.name.length ?? 0) + title.length + description.length + (embed.footer?.text.length ?? 0)
    + (embed.fields ?? []).reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  while (embed.fields && embed.fields.length > 0 && total() > MAX_TOTAL) {
    embed.fields = embed.fields.slice(0, -1);
    if (embed.fields.length === 0) delete embed.fields;
  }
  return embed;
}
