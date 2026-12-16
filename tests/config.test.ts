import { describe, expect, it } from 'vitest';
import { loadConfig, selectBotEnvironment } from '../apps/bot/src/config.js';

const developmentBotId = ['123456789', '012345678'].join('');
const productionBotId = ['987654321', '098765432'].join('');
const base = {
  DATABASE_URL: 'postgresql://kuruttina_bot:test@localhost/postgres',
  APP_ENV: 'development',
  DISCORD_BOT_TOKEN: 'fake-dev-token',
  DISCORD_BOT_ID: developmentBotId,
};
describe('loadConfig', () => {
  it('selects only variables consumed by the bot', () => {
    expect(selectBotEnvironment({
      ...base,
      ASSETS_BASE_URL: 'https://assets.example.com',
      DATABASE_MIGRATION_URL: 'do-not-inherit',
      DISCORD_CLIENT_SECRET: 'do-not-inherit',
      DISCORD_PUBLIC_KEY: 'do-not-inherit',
      DISCORD_BOT_TOKEN_PRODUCTION: 'do-not-inherit',
      DATABASE_URL_DEVELOPMENT: 'do-not-inherit',
    })).toEqual(base);
  });
  it('rejects an invalid target', () => { expect(() => loadConfig({ ...base, APP_ENV: 'staging' })).toThrow(); });
  it('rejects non-canonical snowflakes', () => {
    expect(() => loadConfig({ ...base, DISCORD_BOT_ID: '01234567890123456' })).toThrow('snowflake');
  });
  it('reads the unsuffixed credential for the active environment', () => {
    const config = loadConfig({
      ...base,
      APP_ENV: 'production',
      DATABASE_URL: 'postgresql://kuruttina_bot:test@production.example/postgres',
      DISCORD_BOT_TOKEN: 'fake-prod-token',
      DISCORD_BOT_ID: productionBotId,
    });
    expect(config.target).toBe('production');
    expect(config.activeCredential).toEqual({ token: 'fake-prod-token', expectedBotId: productionBotId });
    expect(JSON.stringify(config)).not.toContain('fake-dev-token');
  });
  it('does not read a suffixed production token in development', () => {
    const config = loadConfig({ ...base, DISCORD_BOT_TOKEN_PRODUCTION: 'fake-prod-token', DISCORD_BOT_ID_PRODUCTION: productionBotId });
    expect(config.target).toBe('development');
    expect(config.activeCredential.token).toBe(base.DISCORD_BOT_TOKEN);
    expect(JSON.stringify(config)).not.toContain('fake-prod-token');
  });
  it('keeps GITHUB_WORKFLOW_TOKEN optional and out of enumerable config', () => {
    expect(loadConfig(base).githubWorkflowToken).toBeUndefined();
    const token = 'fake-github-workflow-token';
    const config = loadConfig({ ...base, GITHUB_WORKFLOW_TOKEN: `  ${token}\n` });
    expect(config.githubWorkflowToken).toBe(token);
    expect(JSON.stringify(config)).not.toContain(token);
    expect(Object.keys(config)).not.toContain('githubWorkflowToken');
    expect(selectBotEnvironment({ ...base, GITHUB_WORKFLOW_TOKEN: token })).toEqual({
      ...base,
      GITHUB_WORKFLOW_TOKEN: token,
    });
    expect(loadConfig({ ...base, GITHUB_WORKFLOW_TOKEN: '   ' }).githubWorkflowToken).toBeUndefined();
    expect(loadConfig({ ...base, GITHUB_WORKFLOW_TOKEN: 'bad token' }).githubWorkflowToken).toBeUndefined();
  });
  it('reads MESSAGE_CACHE_KEY as 32 bytes in base64, out of enumerable config, and fails on a malformed key', () => {
    expect(loadConfig(base).messageCacheKey).toBeUndefined();
    expect(loadConfig({ ...base, MESSAGE_CACHE_KEY: '' }).messageCacheKey).toBeUndefined();
    const key = Buffer.alloc(32, 7).toString('base64');
    const config = loadConfig({ ...base, MESSAGE_CACHE_KEY: ` ${key}\n` });
    expect(config.messageCacheKey).toEqual(Buffer.alloc(32, 7));
    expect(Object.keys(config)).not.toContain('messageCacheKey');
    expect(JSON.stringify(config)).not.toContain(key);
    expect(selectBotEnvironment({ ...base, MESSAGE_CACHE_KEY: key })).toEqual({ ...base, MESSAGE_CACHE_KEY: key });
    expect(() => loadConfig({ ...base, MESSAGE_CACHE_KEY: Buffer.alloc(16).toString('base64') })).toThrow('MESSAGE_CACHE_KEY');
    expect(() => loadConfig({ ...base, MESSAGE_CACHE_KEY: 'não é base64' })).toThrow('MESSAGE_CACHE_KEY');
  });
  it('reads LOG_FILES_DIR only as an absolute path, and leaves it out when unset', () => {
    expect(loadConfig(base).logFilesDir).toBeUndefined();
    expect(loadConfig({ ...base, LOG_FILES_DIR: ' /var/lib/kuruttina/log-files/ ' }).logFilesDir).toBe('/var/lib/kuruttina/log-files/');
    expect(() => loadConfig({ ...base, LOG_FILES_DIR: 'relativo/pasta' })).toThrow('LOG_FILES_DIR');
    expect(() => loadConfig({ ...base, LOG_FILES_DIR: '/' })).toThrow('LOG_FILES_DIR');
    expect(selectBotEnvironment({ ...base, LOG_FILES_DIR: '/x' })).toEqual({ ...base, LOG_FILES_DIR: '/x' });
  });
  it('requires the unsuffixed token and ignores suffixed names', () => {
    const production = {
      ...base,
      APP_ENV: 'production',
      DATABASE_URL: 'postgresql://kuruttina_bot:test@production.example/postgres',
      DISCORD_BOT_TOKEN_PRODUCTION: 'fake-prod-token',
      DISCORD_BOT_ID_PRODUCTION: productionBotId,
    };
    expect(() => loadConfig({ ...production, DISCORD_BOT_TOKEN: '' })).toThrow(
      'Missing required configuration: DISCORD_BOT_TOKEN',
    );
    expect(loadConfig(production).activeCredential.token).toBe(base.DISCORD_BOT_TOKEN);
  });
});
