import { readdir } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isCommandTopic } from '@kuruttina/command-catalog';
import { log } from '#bot/infrastructure/logging/logger.js';
import type { ChatInputCommand, CommandAccess, CommandHelp } from './types.js';

/** First path segment under the catalog root. Deeper folders do not create a category. */
const COMMAND_CATEGORIES = ['dev', 'mod', 'public'] as const;
type CommandCategory = (typeof COMMAND_CATEGORIES)[number];

interface CommandModule {
  readonly command?: unknown;
}

function isPermissionList(value: unknown): value is readonly bigint[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'bigint');
}

const denialMessageKeys: readonly string[] = [
  'guildOnly', 'userUnavailable', 'userMissing', 'botUnavailable', 'botMissing',
];

/** Discord only accepts lowercase names for subcommands and groups. */
const routeSegmentPattern = /^[a-z0-9_-]{1,32}$/u;
/** Prefix aliases stay exact and may also be written in uppercase by their authors. */
const routeAliasPattern = /^[A-Za-z0-9_-]{1,64}$/u;

function isDenialMessages(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).every(([key, text]) => denialMessageKeys.includes(key) && typeof text === 'string');
}

function isGuildPermissionRequirements(value: object): boolean {
  const access = value as {
    readonly userPermissions?: unknown;
    readonly botPermissions?: unknown;
    readonly requireChannelSend?: unknown;
    readonly messages?: unknown;
  };
  return (
    isPermissionList(access.userPermissions) &&
    isPermissionList(access.botPermissions) &&
    (access.requireChannelSend === undefined || typeof access.requireChannelSend === 'boolean') &&
    isDenialMessages(access.messages)
  );
}

function isCommandAccess(value: unknown): value is CommandAccess {
  if (typeof value !== 'object' || value === null) return false;
  const access = value as {
    readonly kind?: unknown;
    readonly minimumRole?: unknown;
  };
  if (access.kind === 'public') return true;
  if (access.kind !== 'guild' && access.kind !== 'staff') return false;
  if (access.kind === 'staff' && access.minimumRole !== 'creator' && access.minimumRole !== 'dev') return false;
  return isGuildPermissionRequirements(value);
}

/** Route access adds guild requirements. A `kind` would look like a replacement policy, so it is rejected. */
const routeAccessKeys = new Set(['userPermissions', 'botPermissions', 'requireChannelSend', 'messages']);

function isRouteAccess(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (!Object.keys(value).every((key) => routeAccessKeys.has(key))) return false;
  return isGuildPermissionRequirements(value);
}

/**
 * Discord's default member gate must mirror the declared runtime user policy:
 * a public command declares no default gate, and a guild command's default
 * gate (when present) equals exactly its `userPermissions`.
 */
export function hasConsistentDefaultPermissions(command: ChatInputCommand): boolean {
  const configured = command.data.toJSON().default_member_permissions;
  if (command.access.kind === 'public') return configured == null;
  if (configured == null) return true;
  if (!/^\d+$/u.test(configured)) return false;
  const required = command.access.userPermissions.reduce((bits, permission) => bits | permission, 0n);
  return BigInt(configured) === required;
}

function isStringList(value: unknown, pattern: RegExp): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && pattern.test(item));
}

const MAX_EXAMPLES = 3;
const MAX_EXAMPLE_LENGTH = 200;

function isExampleText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= MAX_EXAMPLE_LENGTH;
}

/** Whether `text` is exactly `head` or starts with `head` followed by a space. */
function startsWithWord(text: string, head: string): boolean {
  return text === head || text.startsWith(`${head} `);
}

/**
 * Usage examples must show the real address of the command: the slash path
 * (`/name route path`) and one of its prefix names (`k!name` or `k!alias`).
 */
function hasValidExamples(value: unknown, slashHead: string, prefixNames: readonly string[]): boolean {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_EXAMPLES) return false;
  return value.every((example: unknown) => {
    if (typeof example !== 'object' || example === null) return false;
    const { slash, prefix, ...extra } = example as { slash?: unknown; prefix?: unknown };
    if (Object.keys(extra).length > 0 || !isExampleText(slash) || !isExampleText(prefix)) return false;
    return startsWithWord(slash, slashHead) && prefixNames.some((name) => /^[kK]!/u.test(prefix) && startsWithWord(prefix.slice(2), name));
  });
}

function isCommandRoute(value: unknown, commandName: string): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const route = value as {
    readonly path?: unknown;
    readonly aliases?: unknown;
    readonly execute?: unknown;
    readonly access?: unknown;
    readonly examples?: unknown;
    readonly mentionDefault?: unknown;
  };
  if (route.access !== undefined && !isRouteAccess(route.access)) return false;
  if (route.mentionDefault !== undefined && route.mentionDefault !== true) return false;
  // A mention default is also reached by the bare `k!<nome>`, so its examples may show that form.
  const prefixNames = route.mentionDefault === true && Array.isArray(route.aliases) ? [...route.aliases, commandName] : route.aliases;
  return (
    typeof route.execute === 'function' &&
    isStringList(route.path, routeSegmentPattern) &&
    isStringList(route.aliases, routeAliasPattern) &&
    hasValidExamples(route.examples, `/${commandName} ${route.path.join(' ')}`, prefixNames as readonly string[])
  );
}

function hasUniqueRoutes(routes: readonly unknown[]): boolean {
  const paths = new Set(routes.map((route) => (route as { path: readonly string[] }).path.join('/')));
  const aliases = routes.flatMap((route) => [...(route as { aliases: readonly string[] }).aliases]);
  return paths.size === routes.length && new Set(aliases).size === aliases.length;
}

function isCommandHelp(value: unknown): value is CommandHelp {
  if (typeof value !== 'object' || value === null) return false;
  const help = value as { readonly topic?: unknown; readonly examples?: unknown };
  return isCommandTopic(help.topic);
}

function isChatInputCommand(value: unknown): value is ChatInputCommand {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as Partial<ChatInputCommand> & { readonly routes?: unknown; readonly scope?: unknown };
  if (!isCommandAccess(candidate.access)) return false;
  if (candidate.scope !== 'global' && candidate.scope !== 'dev-guild') return false;
  if (typeof candidate.data !== 'object' || candidate.data === null) return false;
  if (!isCommandHelp(candidate.help)) return false;
  const commandName = (candidate.data as { name?: unknown }).name;
  if (typeof commandName !== 'string') return false;

  // Exactly one execution strategy: a root executor or a non-empty route table.
  if (candidate.routes !== undefined) {
    if (!Array.isArray(candidate.routes) || candidate.routes.length === 0) return false;
    if (!candidate.routes.every((route) => isCommandRoute(route, commandName)) || !hasUniqueRoutes(candidate.routes)) return false;
    if (candidate.routes.filter((route) => (route as { mentionDefault?: unknown }).mentionDefault === true).length > 1) return false;
    if (candidate.execute !== undefined || candidate.help.examples !== undefined) return false;
  } else if (typeof candidate.execute !== 'function' || !hasValidExamples(candidate.help.examples, `/${commandName}`, [commandName])) {
    return false;
  }

  const data = candidate.data as Partial<ChatInputCommand['data']> & { description?: unknown };
  return (
    typeof data.name === 'string' &&
    data.name.length > 0 &&
    typeof data.description === 'string' &&
    data.description.length > 0 &&
    typeof data.toJSON === 'function'
  );
}

function isCommandCategory(value: string): value is CommandCategory {
  return (COMMAND_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Category, access policy, publishing scope and help topic are the same
 * restriction. `public/` is open and global (topic `public`, `fun` or
 * `utility`), `mod/` is a guild gate and global (topic `mod`), and `dev/` is
 * staff-only on the registered development guild (topic `dev`).
 */
function hasConsistentCategoryPlacement(command: ChatInputCommand, category: CommandCategory): boolean {
  if (category === 'public') {
    return command.access.kind === 'public' && command.scope === 'global' && !['mod', 'dev'].includes(command.help.topic);
  }
  if (category === 'mod') return command.access.kind === 'guild' && command.scope === 'global' && command.help.topic === 'mod';
  return command.access.kind === 'staff' && command.scope === 'dev-guild' && command.help.topic === 'dev';
}

function commandLoadError(message: string): Error {
  return Object.assign(new Error(message), { name: 'CommandLoadError' });
}

export async function loadCommands(
  commandsDirectory = new URL('../commands/', import.meta.url),
  correlationId?: string,
): Promise<ChatInputCommand[]> {
  const directoryPath = fileURLToPath(commandsDirectory);
  const entries = await readdir(directoryPath, { recursive: true, withFileTypes: true });
  const moduleExtension = extname(import.meta.url);
  const commandFiles = entries
    .filter((entry) => entry.isFile() && extname(entry.name) === moduleExtension && !entry.name.endsWith('.d.ts'))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const segments = relative(directoryPath, path).split(sep);
      return { path, segments, url: pathToFileURL(path) };
    })
    .sort((left, right) => left.url.href.localeCompare(right.url.href));

  for (const commandFile of commandFiles) {
    const [category, ...rest] = commandFile.segments;
    if (category === undefined || rest.length === 0 || !isCommandCategory(category)) {
      throw commandLoadError(
        `Executable module outside command categories: ${commandFile.path}. Expected dev/, mod/ or public/.`,
      );
    }
  }

  const commands: ChatInputCommand[] = [];
  for (const commandFile of commandFiles) {
    const category = commandFile.segments[0] as CommandCategory;
    const module = (await import(commandFile.url.href)) as CommandModule;
    const invalid =
      !isChatInputCommand(module.command) ||
      !hasConsistentDefaultPermissions(module.command) ||
      !hasConsistentCategoryPlacement(module.command, category);
    if (invalid) {
      throw commandLoadError(`Invalid command module: ${commandFile.path}`);
    }
    commands.push(module.command);
    log('info', 'command_loaded', {
      command: module.command.data.name,
      ...(correlationId ? { correlationId } : {}),
      scope: module.command.scope,
      description: module.command.data.toJSON().description,
    });
  }

  return commands;
}
