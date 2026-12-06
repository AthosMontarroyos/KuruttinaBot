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

/** Junta as partes não vazias com um espaço: emoji indisponível some sem deixar espaço sobrando. */
function join(...parts: string[]): string {
  return parts.filter((part) => part !== '').join(' ');
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`;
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
export function renderLogEmbed({ entry, author, emojis }: RenderLogInput): APIEmbed {
  const definition: LogEventDefinition = LOG_EVENTS[entry.key];
  const emoji = (name: string | undefined): string => (name === undefined ? '' : emojis[name] ?? '');

  const title = truncate(join(...definition.emojis.map(emoji), definition.title), MAX_TITLE);
  // Na frase, valor ausente vira "Indisponível": a frase não pode sumir inteira.
  const description = truncate(definition.phrase.replace(PLACEHOLDER, (_, name: string) => {
    const value = entry.values[name];
    return value === undefined || value.trim() === '' ? 'indisponível' : value;
  }), MAX_DESCRIPTION);

  const fields: APIEmbedField[] = [];
  for (const field of definition.fields) {
    const value = fill(field.value, entry.values);
    if (value === null) continue;
    fields.push({
      name: truncate(join(emoji(field.emoji), field.name), MAX_FIELD_NAME),
      value: truncate(value, MAX_FIELD_VALUE),
      ...(field.inline ? { inline: true } : {}),
    });
  }
  const kept = fields.slice(0, MAX_FIELDS);

  const embed: APIEmbed = {
    color: embedColor(entry.level ?? definition.level),
    author: { name: truncate(author.name, MAX_FIELD_NAME), ...(author.iconUrl ? { icon_url: author.iconUrl } : {}) },
    title,
    description,
    ...(kept.length > 0 ? { fields: kept } : {}),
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
