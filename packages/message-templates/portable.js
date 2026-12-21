/**
 * Pacote portátil de modelos: um modelo, os modelos que ele cita e os Components (botões e menus) que usam, num único
 * JSON que pode ser levado para outro servidor. Módulo puro (sem I/O): o site lê do banco e grava no banco, e este
 * módulo só monta, valida (o arquivo é dado de fora) e planeja a importação.
 *
 * O que é do servidor de origem não viaja: a função que exige cargo, canal, grupo ou categoria de cargos ou tipo de
 * ticket chega como função pendente (`pending: true`, veja `custom-functions.js`), só com o tipo e os valores que valem em
 * qualquer servidor. Modelos citados por função ou ação viajam no mesmo pacote e são ligados por referência (`t1`, `t2`).
 */

import { CUSTOM_FUNCTION_TYPES, MAX_FUNCTIONS, MAX_OPTIONS, MAX_OPTION_LABEL, settleFunction } from './custom-functions.js';
import { TEMPLATE_NAME_PATTERN, validateTemplate } from './template.js';
import { ACTION_VARIABLES } from './variables.js';

export const PORTABLE_FORMAT = 'kuruttina.template-bundle';
export const PORTABLE_VERSION = 1;
export const MAX_PORTABLE_BYTES = 512 * 1024;
export const MAX_BUNDLE_TEMPLATES = 10;
export const MAX_BUNDLE_COMPONENTS = 50;
export const MAX_COMPONENT_NAME = 50;

const TEMPLATE_REF = /^t[1-9][0-9]?$/u;
const BUTTON_REF = /^b[1-9][0-9]{0,2}$/u;
const SELECT_REF = /^s[1-9][0-9]{0,2}$/u;
const OPTION_KEY = /^[a-z0-9]{6,12}$/u;
const MENTION = /<(?:@&|@!?|#)\d{1,20}>/gu;
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** @typedef {{type: string, config: Record<string, unknown>}} PortableFunction */
/** @typedef {{ref: string, name: string, content: Record<string, unknown>}} PortableTemplate */
/** @typedef {{ref: string, name: string, functions: PortableFunction[]}} PortableButton */
/** @typedef {{key: string, label: string, functions: PortableFunction[]}} PortableOption */
/** @typedef {{ref: string, name: string, keepSelection: boolean, options: PortableOption[]}} PortableSelect */
/** @typedef {{format: string, version: number, templates: PortableTemplate[], buttons: PortableButton[], selects: PortableSelect[]}} Bundle */
/** @typedef {{id: number, name: string, functions: PortableFunction[]}} SourceButton */
/** @typedef {{id: number, name: string, keepSelection: boolean, options: PortableOption[]}} SourceSelect */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @template T @param {T} value @returns {T} */
function clone(value) {
  return structuredClone(value);
}

/** Campos do tipo que não valem em outro servidor: tudo que não é booleano nem modelo (que viaja por referência).
 * @param {string} type @returns {Set<string>} */
function foreignKeys(type) {
  const definition = Object.hasOwn(CUSTOM_FUNCTION_TYPES, type) ? CUSTOM_FUNCTION_TYPES[type] : undefined;
  return new Set((definition?.fields ?? []).filter((field) => field.kind !== 'boolean' && field.kind !== 'template').map((field) => field.key));
}

/** @param {string} type @returns {string[]} chaves dos campos do tipo que citam outro modelo */
function templateKeys(type) {
  const definition = Object.hasOwn(CUSTOM_FUNCTION_TYPES, type) ? CUSTOM_FUNCTION_TYPES[type] : undefined;
  return (definition?.fields ?? []).filter((field) => field.kind === 'template').map((field) => field.key);
}

/** Percorre os botões e menus de um conteúdo de modelo.
 * @param {unknown} content
 * @param {{button?: (button: Record<string, unknown>) => void, menu?: (menu: Record<string, unknown>) => void}} visit */
function eachComponent(content, visit) {
  const rows = isRecord(content) && Array.isArray(content.components) ? content.components : [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    if (row.kind === 'buttons' && Array.isArray(row.buttons)) {
      for (const button of row.buttons) if (isRecord(button)) visit.button?.(button);
    } else if (row.kind === 'select' && isRecord(row.menu)) {
      visit.menu?.(row.menu);
    }
  }
}

/** Ids dos Components (botões e menus) que um conteúdo de modelo usa, sem repetição e na ordem em que aparecem.
 * @param {unknown} content @returns {{buttons: number[], selects: number[]}} */
export function componentIdsOf(content) {
  /** @type {{buttons: number[], selects: number[]}} */
  const ids = { buttons: [], selects: [] };
  eachComponent(content, {
    button: (button) => { if (typeof button.component === 'number' && !ids.buttons.includes(button.component)) ids.buttons.push(button.component); },
    menu: (menu) => { if (typeof menu.component === 'number' && !ids.selects.includes(menu.component)) ids.selects.push(menu.component); },
  });
  return ids;
}

/** Nomes dos modelos que um conteúdo cita pelas ações antigas (`action.template`) e que as funções citam (`config.template`).
 * @param {unknown} content @param {readonly PortableFunction[]} functions @returns {string[]} */
export function citedTemplateNames(content, functions = []) {
  /** @type {string[]} */
  const names = [];
  /** @param {unknown} name */
  const add = (name) => { if (typeof name === 'string' && TEMPLATE_NAME_PATTERN.test(name) && !names.includes(name)) names.push(name); };
  /** @param {unknown} action */
  const fromAction = (action) => { if (isRecord(action)) add(action.template); };
  eachComponent(content, {
    button: (button) => fromAction(button.action),
    menu: (menu) => { if (Array.isArray(menu.options)) for (const option of menu.options) if (isRecord(option)) fromAction(option.action); },
  });
  for (const fn of functions) for (const key of templateKeys(fn.type)) add(fn.config[key]);
  return names;
}

/** Função de origem, como o painel a mostra, no formato que viaja: só booleanos e modelos citados (por referência);
 * o resto some e a função passa a pendente se ficou faltando algo.
 * @param {PortableFunction} fn @param {Map<string, string>} templateRefs nome do modelo → referência @returns {PortableFunction|null} */
function toPortableFunction(fn, templateRefs) {
  if (!Object.hasOwn(CUSTOM_FUNCTION_TYPES, fn.type)) return null;
  const definition = CUSTOM_FUNCTION_TYPES[fn.type];
  if (definition === undefined) return null;
  /** @type {Record<string, unknown>} */
  const config = {};
  for (const field of definition.fields) {
    const value = fn.config[field.key];
    if (field.kind === 'boolean' && typeof value === 'boolean') config[field.key] = value;
    if (field.kind === 'template' && typeof value === 'string' && templateRefs.has(value)) config[field.key] = templateRefs.get(value);
  }
  return settleFunction({ type: fn.type, config });
}

/** @param {readonly PortableFunction[]} functions @param {Map<string, string>} templateRefs @returns {PortableFunction[]} */
function toPortableFunctions(functions, templateRefs) {
  return functions.flatMap((fn) => {
    const portable = toPortableFunction(fn, templateRefs);
    return portable === null ? [] : [portable];
  });
}

/**
 * Monta o pacote. `templates` vem na ordem em que viajam (o primeiro é o modelo escolhido); `buttons` e `selects` são os
 * Components do servidor de origem por id. Component que não está nos mapas perde o vínculo no conteúdo.
 * @param {{templates: ReadonlyArray<{name: string, content: unknown}>, buttons: ReadonlyMap<number, SourceButton>, selects: ReadonlyMap<number, SourceSelect>}} input
 * @returns {Bundle}
 */
export function buildBundle({ templates, buttons, selects }) {
  /** @type {Map<string, string>} */
  const templateRefs = new Map(templates.map((template, index) => [template.name, `t${index + 1}`]));
  /** @type {Map<number, string>} */
  const buttonRefs = new Map();
  /** @type {Map<number, string>} */
  const selectRefs = new Map();

  /** @param {Record<string, unknown>} holder */
  const portAction = (holder) => {
    const action = holder.action;
    if (!isRecord(action)) return;
    if (action.type === 'delete') return;
    const ref = typeof action.template === 'string' ? templateRefs.get(action.template) : undefined;
    if (ref === undefined) delete holder.action;
    else action.template = ref;
  };

  const out = templates.map((template, index) => {
    const content = /** @type {Record<string, unknown>} */ (clone(isRecord(template.content) ? template.content : {}));
    eachComponent(content, {
      button: (button) => {
        portAction(button);
        const id = button.component;
        if (typeof id !== 'number') return;
        if (!buttons.has(id)) { delete button.component; return; }
        if (!buttonRefs.has(id)) buttonRefs.set(id, `b${buttonRefs.size + 1}`);
        button.component = buttonRefs.get(id);
      },
      menu: (menu) => {
        const options = Array.isArray(menu.options) ? menu.options : [];
        for (const option of options) if (isRecord(option)) portAction(option);
        const id = menu.component;
        if (typeof id !== 'number') return;
        if (!selects.has(id)) {
          delete menu.component;
          for (const option of options) if (isRecord(option)) delete option.componentOption;
          return;
        }
        if (!selectRefs.has(id)) selectRefs.set(id, `s${selectRefs.size + 1}`);
        menu.component = selectRefs.get(id);
      },
    });
    return { ref: `t${index + 1}`, name: template.name, content };
  });

  /** @type {PortableButton[]} */
  const portButtons = [];
  for (const [id, ref] of buttonRefs) {
    const source = /** @type {SourceButton} */ (buttons.get(id));
    portButtons.push({ ref, name: source.name, functions: toPortableFunctions(source.functions, templateRefs) });
  }
  /** @type {PortableSelect[]} */
  const portSelects = [];
  for (const [id, ref] of selectRefs) {
    const source = /** @type {SourceSelect} */ (selects.get(id));
    portSelects.push({
      ref,
      name: source.name,
      keepSelection: source.keepSelection,
      options: source.options.map((option) => ({ key: option.key, label: option.label, functions: toPortableFunctions(option.functions, templateRefs) })),
    });
  }
  return { format: PORTABLE_FORMAT, version: PORTABLE_VERSION, templates: out, buttons: portButtons, selects: portSelects };
}

/** Troca as referências de Component do conteúdo (`b1`, `s1`) por ids numéricos.
 * @param {Record<string, unknown>} content @param {ReadonlyMap<string, number>} ids @returns {Record<string, unknown>} */
export function bindComponents(content, ids) {
  const bound = /** @type {Record<string, unknown>} */ (clone(content));
  /** @param {Record<string, unknown>} holder */
  const bind = (holder) => {
    if (typeof holder.component !== 'string') return;
    const id = ids.get(holder.component);
    if (id === undefined) delete holder.component;
    else holder.component = id;
  };
  eachComponent(bound, { button: bind, menu: bind });
  return bound;
}

/** @param {unknown} value @param {number} max @returns {value is string} */
function isText(value, max) {
  return typeof value === 'string' && value.length >= 1 && value.length <= max && value.trim() === value;
}

/** @param {Record<string, unknown>} record @param {readonly string[]} keys */
function hasOnlyKeys(record, keys) {
  return Object.keys(record).every((key) => keys.includes(key));
}

/** Função vinda do arquivo (não confiável): tira o que é de servidor, mantém só referência de modelo que existe no pacote
 * e normaliza (completa, ou pendente). `null` se o formato da função é inválido.
 * @param {unknown} value @param {ReadonlySet<string>} templateRefs @returns {PortableFunction|null} */
function readFunction(value, templateRefs) {
  if (!isRecord(value) || !hasOnlyKeys(value, ['type', 'config']) || typeof value.type !== 'string' || !isRecord(value.config)) return null;
  if (!Object.hasOwn(CUSTOM_FUNCTION_TYPES, value.type)) return null;
  const foreign = foreignKeys(value.type);
  const keys = templateKeys(value.type);
  /** @type {Record<string, unknown>} */
  const config = {};
  for (const [key, field] of Object.entries(value.config)) {
    if (foreign.has(key)) continue;
    if (keys.includes(key)) {
      if (typeof field === 'string' && templateRefs.has(field)) config[key] = field;
      continue;
    }
    config[key] = field;
  }
  return settleFunction({ type: value.type, config });
}

/** @param {unknown} value @param {ReadonlySet<string>} templateRefs @returns {PortableFunction[]|null} */
function readFunctions(value, templateRefs) {
  if (!Array.isArray(value) || value.length > MAX_FUNCTIONS) return null;
  /** @type {PortableFunction[]} */
  const functions = [];
  for (const item of value) {
    const fn = readFunction(item, templateRefs);
    if (fn === null) return null;
    functions.push(fn);
  }
  return functions;
}

/** Conteúdo com as referências trocadas por números de mentira (1, 2, ...), só para a validação de modelo, que pede inteiros.
 * Devolve `null` se alguma referência não existe no pacote.
 * @param {Record<string, unknown>} content @param {ReadonlySet<string>} buttonRefs @param {ReadonlySet<string>} selectRefs
 * @param {ReadonlySet<string>} templateRefs */
function withPlaceholders(content, buttonRefs, selectRefs, templateRefs) {
  const copy = /** @type {Record<string, unknown>} */ (clone(content));
  let valid = true;
  /** @type {Map<string, number>} */
  const numbers = new Map();
  /** @param {string} ref */
  const number = (ref) => { if (!numbers.has(ref)) numbers.set(ref, numbers.size + 1); return numbers.get(ref); };
  /** @param {Record<string, unknown>} holder */
  const fixAction = (holder) => {
    const action = holder.action;
    if (!isRecord(action) || action.template === undefined) return;
    if (typeof action.template === 'string' && templateRefs.has(action.template)) action.template = 'placeholder';
    else valid = false;
  };
  eachComponent(copy, {
    button: (button) => {
      fixAction(button);
      if (button.component === undefined) return;
      if (typeof button.component === 'string' && buttonRefs.has(button.component)) button.component = number(button.component);
      else valid = false;
    },
    menu: (menu) => {
      const options = Array.isArray(menu.options) ? menu.options : [];
      for (const option of options) if (isRecord(option)) fixAction(option);
      if (menu.component === undefined) return;
      if (typeof menu.component === 'string' && selectRefs.has(menu.component)) menu.component = number(menu.component);
      else valid = false;
    },
  });
  return valid ? copy : null;
}

/**
 * Lê e valida o arquivo. Nada do que vem nele é confiado: forma exata, limites, referências e modelos passam pela mesma
 * validação do editor; o que é de servidor é descartado em vez de recusado.
 * @param {string} text
 * @returns {{ok: true, bundle: Bundle}|{ok: false, code: 'too_large'|'invalid_json'|'invalid_format'|'unsupported_version'|'invalid_template', path?: string}}
 */
export function parseBundle(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_PORTABLE_BYTES) return { ok: false, code: 'too_large' };
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: 'invalid_json' };
  }
  const invalid = /** @type {const} */ ({ ok: false, code: 'invalid_format' });
  if (!isRecord(raw) || raw.format !== PORTABLE_FORMAT || !hasOnlyKeys(raw, ['format', 'version', 'templates', 'buttons', 'selects'])) return invalid;
  if (raw.version !== PORTABLE_VERSION) return { ok: false, code: 'unsupported_version' };
  if (!Array.isArray(raw.templates) || raw.templates.length < 1 || raw.templates.length > MAX_BUNDLE_TEMPLATES) return invalid;
  if (!Array.isArray(raw.buttons) || raw.buttons.length > MAX_BUNDLE_COMPONENTS) return invalid;
  if (!Array.isArray(raw.selects) || raw.selects.length > MAX_BUNDLE_COMPONENTS) return invalid;

  /** @type {Set<string>} */
  const templateRefs = new Set();
  /** @type {Set<string>} */
  const templateNames = new Set();
  for (const item of raw.templates) {
    if (!isRecord(item) || !hasOnlyKeys(item, ['ref', 'name', 'content'])) return invalid;
    if (typeof item.ref !== 'string' || !TEMPLATE_REF.test(item.ref) || templateRefs.has(item.ref)) return invalid;
    if (typeof item.name !== 'string' || !TEMPLATE_NAME_PATTERN.test(item.name) || templateNames.has(item.name)) return invalid;
    if (!isRecord(item.content)) return invalid;
    templateRefs.add(item.ref);
    templateNames.add(item.name);
  }

  /** @type {PortableButton[]} */
  const buttons = [];
  for (const item of raw.buttons) {
    if (!isRecord(item) || !hasOnlyKeys(item, ['ref', 'name', 'functions'])) return invalid;
    if (typeof item.ref !== 'string' || !BUTTON_REF.test(item.ref) || buttons.some((button) => button.ref === item.ref)) return invalid;
    if (!isText(item.name, MAX_COMPONENT_NAME)) return invalid;
    const functions = readFunctions(item.functions, templateRefs);
    if (functions === null) return invalid;
    buttons.push({ ref: item.ref, name: item.name, functions });
  }

  /** @type {PortableSelect[]} */
  const selects = [];
  for (const item of raw.selects) {
    if (!isRecord(item) || !hasOnlyKeys(item, ['ref', 'name', 'keepSelection', 'options'])) return invalid;
    if (typeof item.ref !== 'string' || !SELECT_REF.test(item.ref) || selects.some((select) => select.ref === item.ref)) return invalid;
    if (!isText(item.name, MAX_COMPONENT_NAME) || typeof item.keepSelection !== 'boolean') return invalid;
    if (!Array.isArray(item.options) || item.options.length > MAX_OPTIONS) return invalid;
    /** @type {PortableOption[]} */
    const options = [];
    for (const option of item.options) {
      if (!isRecord(option) || !hasOnlyKeys(option, ['key', 'label', 'functions'])) return invalid;
      if (typeof option.key !== 'string' || !OPTION_KEY.test(option.key) || options.some((other) => other.key === option.key)) return invalid;
      if (!isText(option.label, MAX_OPTION_LABEL)) return invalid;
      const functions = readFunctions(option.functions, templateRefs);
      if (functions === null) return invalid;
      options.push({ key: option.key, label: option.label, functions });
    }
    selects.push({ ref: item.ref, name: item.name, keepSelection: item.keepSelection, options });
  }

  const buttonRefs = new Set(buttons.map((button) => button.ref));
  const selectRefs = new Set(selects.map((select) => select.ref));
  /** @type {PortableTemplate[]} */
  const templates = [];
  for (const item of /** @type {Array<Record<string, any>>} */ (raw.templates)) {
    const checked = withPlaceholders(item.content, buttonRefs, selectRefs, templateRefs);
    if (checked === null) return invalid;
    const errors = validateTemplate(/** @type {import('./template.js').MessageTemplate} */ (checked), ACTION_VARIABLES);
    if (errors.length > 0) return { ok: false, code: 'invalid_template', path: errors[0]?.path ?? '' };
    templates.push({ ref: item.ref, name: item.name, content: /** @type {Record<string, unknown>} */ (clone(item.content)) });
  }
  return { ok: true, bundle: { format: PORTABLE_FORMAT, version: PORTABLE_VERSION, templates, buttons, selects } };
}

/** Nome que não colide com `taken`: o próprio, ou com sufixo (`-2`, `-3`... ou ` (2)`...) cortando o nome para caber em `max`.
 * @param {string} base @param {ReadonlySet<string>} taken @param {number} max @param {(n: number) => string} suffix @returns {string} */
function uniqueName(base, taken, max, suffix) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const tail = suffix(n);
    const candidate = `${base.slice(0, max - tail.length)}${tail}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** @param {number} length @returns {string} */
function randomId(length) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => ID_CHARS.charAt(byte % ID_CHARS.length)).join('');
}

/** Tira de todos os textos as menções a cargo, canal e usuário, que apontam para ids do servidor de origem.
 * @param {unknown} node @returns {{value: unknown, removed: number}} */
function stripMentions(node) {
  let removed = 0;
  /** @param {unknown} value @returns {unknown} */
  const walk = (value) => {
    if (typeof value === 'string') {
      return value.replace(MENTION, () => { removed += 1; return ''; });
    }
    if (Array.isArray(value)) return value.map(walk);
    if (isRecord(value)) {
      /** @type {Record<string, unknown>} */
      const copy = {};
      for (const [key, child] of Object.entries(value)) copy[key] = key === 'customId' || key === 'component' ? child : walk(child);
      return copy;
    }
    return value;
  };
  const value = walk(node);
  return { value, removed };
}

/** Emoji personalizado que o servidor de destino não pode usar sai do botão ou da opção; botão que ficaria sem rótulo ganha o
 * nome do emoji como rótulo. Devolve quantos saíram.
 * @param {Record<string, unknown>} content @param {ReadonlySet<string>} allowed @returns {number} */
function stripEmojis(content, allowed) {
  let removed = 0;
  /** @param {Record<string, unknown>} holder */
  const strip = (holder) => {
    const emoji = holder.emoji;
    if (!isRecord(emoji) || emoji.id === undefined || (typeof emoji.id === 'string' && allowed.has(emoji.id))) return;
    delete holder.emoji;
    removed += 1;
    if (typeof holder.label === 'string' && holder.label.trim() === '') holder.label = typeof emoji.name === 'string' && emoji.name !== '' ? emoji.name : 'Botão';
  };
  eachComponent(content, {
    button: strip,
    menu: (menu) => { if (Array.isArray(menu.options)) for (const option of menu.options) if (isRecord(option)) strip(option); },
  });
  return removed;
}

/**
 * @typedef {{kind: 'button'|'select', component: string, option?: string, type: string}} PendingItem
 * @typedef {{kind: 'template'|'button'|'select', from: string, to: string}} Renamed
 * @typedef {{pending: PendingItem[], renamed: Renamed[], emojisRemoved: number, mentionsRemoved: number}} ImportReport
 * @typedef {{templates: PortableTemplate[], buttons: PortableButton[], selects: PortableSelect[], report: ImportReport}} ImportPlan
 */

/**
 * Planeja a importação no servidor de destino: nomes finais (sem colidir com os que já existem), referências de modelo
 * resolvidas para esses nomes, `custom_id` novos, emojis e menções que não valem no destino removidos, e o relatório do que
 * ficou pendente. Não toca no banco. As referências de Component (`b1`, `s1`) ficam para o banco trocar por ids.
 * @param {Bundle} bundle
 * @param {{name: string, takenTemplates: ReadonlySet<string>, takenButtons: ReadonlySet<string>, takenSelects: ReadonlySet<string>, allowedEmojiIds: ReadonlySet<string>}} options
 * @returns {{ok: true, plan: ImportPlan}|{ok: false, code: 'invalid_name'|'duplicate'}}
 */
export function planImport(bundle, { name, takenTemplates, takenButtons, takenSelects, allowedEmojiIds }) {
  if (!TEMPLATE_NAME_PATTERN.test(name)) return { ok: false, code: 'invalid_name' };
  if (takenTemplates.has(name)) return { ok: false, code: 'duplicate' };
  /** @type {Renamed[]} */
  const renamed = [];
  const usedTemplates = new Set(takenTemplates);
  usedTemplates.add(name);
  /** @type {Map<string, string>} */
  const finalNames = new Map();
  bundle.templates.forEach((template, index) => {
    if (index === 0) { finalNames.set(template.ref, name); return; }
    const chosen = uniqueName(template.name, usedTemplates, 32, (n) => `-${n}`);
    usedTemplates.add(chosen);
    finalNames.set(template.ref, chosen);
    if (chosen !== template.name) renamed.push({ kind: 'template', from: template.name, to: chosen });
  });

  /** @param {PortableFunction[]} functions @returns {PortableFunction[]} */
  const resolveFunctions = (functions) => functions.map((fn) => {
    const config = { ...fn.config };
    for (const key of templateKeys(fn.type)) {
      const ref = config[key];
      if (typeof ref === 'string' && finalNames.has(ref)) config[key] = finalNames.get(ref);
    }
    return { type: fn.type, config };
  });

  const usedButtons = new Set(takenButtons);
  const buttons = bundle.buttons.map((button) => {
    const chosen = uniqueName(button.name, usedButtons, MAX_COMPONENT_NAME, (n) => ` (${n})`);
    usedButtons.add(chosen);
    if (chosen !== button.name) renamed.push({ kind: 'button', from: button.name, to: chosen });
    return { ref: button.ref, name: chosen, functions: resolveFunctions(button.functions) };
  });
  const usedSelects = new Set(takenSelects);
  const selects = bundle.selects.map((select) => {
    const chosen = uniqueName(select.name, usedSelects, MAX_COMPONENT_NAME, (n) => ` (${n})`);
    usedSelects.add(chosen);
    if (chosen !== select.name) renamed.push({ kind: 'select', from: select.name, to: chosen });
    return {
      ref: select.ref,
      name: chosen,
      keepSelection: select.keepSelection,
      options: select.options.map((option) => ({ key: option.key, label: option.label, functions: resolveFunctions(option.functions) })),
    };
  });

  let emojisRemoved = 0;
  let mentionsRemoved = 0;
  const templates = bundle.templates.map((template) => {
    const mentions = stripMentions(template.content);
    mentionsRemoved += mentions.removed;
    const content = /** @type {Record<string, unknown>} */ (mentions.value);
    emojisRemoved += stripEmojis(content, allowedEmojiIds);
    /** @param {Record<string, unknown>} holder */
    const fixAction = (holder) => {
      const action = holder.action;
      if (isRecord(action) && typeof action.template === 'string') action.template = finalNames.get(action.template) ?? action.template;
    };
    eachComponent(content, {
      button: (button) => {
        fixAction(button);
        if (typeof button.customId === 'string') button.customId = `kt:b:${randomId(8)}`;
      },
      menu: (menu) => {
        if (Array.isArray(menu.options)) for (const option of menu.options) if (isRecord(option)) fixAction(option);
        if (typeof menu.customId === 'string') menu.customId = `kt:s:${randomId(8)}`;
      },
    });
    return { ref: template.ref, name: /** @type {string} */ (finalNames.get(template.ref)), content };
  });

  /** @type {PendingItem[]} */
  const pending = [];
  for (const button of buttons) {
    for (const fn of button.functions) if (fn.config.pending === true) pending.push({ kind: 'button', component: button.name, type: fn.type });
  }
  for (const select of selects) {
    for (const option of select.options) {
      for (const fn of option.functions) if (fn.config.pending === true) pending.push({ kind: 'select', component: select.name, option: option.label, type: fn.type });
    }
  }
  return { ok: true, plan: { templates, buttons, selects, report: { pending, renamed, emojisRemoved, mentionsRemoved } } };
}

/**
 * Valida os modelos do plano como ficarão (com ids de Component de mentira), antes de abrir a transação.
 * @param {ImportPlan} plan @returns {Array<{template: string, path: string, message: string}>}
 */
export function validatePlan(plan) {
  const ids = new Map([...plan.buttons.map((button) => button.ref), ...plan.selects.map((select) => select.ref)].map((ref, index) => [ref, index + 1]));
  /** @type {Array<{template: string, path: string, message: string}>} */
  const problems = [];
  for (const template of plan.templates) {
    for (const error of validateTemplate(/** @type {import('./template.js').MessageTemplate} */ (bindComponents(template.content, ids)), ACTION_VARIABLES)) {
      problems.push({ template: template.name, path: error.path, message: error.message });
    }
  }
  return problems;
}
