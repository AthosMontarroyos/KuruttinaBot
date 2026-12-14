import { describe, expect, it } from 'vitest';
import {
  normalizeWebhookAvatarUrl,
  normalizeWebhookName,
  validateWebhookIdentity,
  WEBHOOK_AVATAR_URL_MAX,
} from '@kuruttina/message-templates/webhook';

describe('webhook name', () => {
  it('accepts 1 to 80 characters and trims the edges', () => {
    expect(normalizeWebhookName('  Ateliê da Lua  ')).toBe('Ateliê da Lua');
    expect(normalizeWebhookName('a')).toBe('a');
    expect(normalizeWebhookName('x'.repeat(80))).toBe('x'.repeat(80));
    expect(normalizeWebhookName('😀'.repeat(80))).not.toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['   ', 'only spaces'],
    ['x'.repeat(81), 'too long'],
    ['Meu Clyde', 'contains clyde'],
    ['DISCORD oficial', 'contains discord, any case'],
    ['{user.name}', 'variable'],
    ['linha\nnova', 'control character'],
  ])('rejects %j (%s)', (value) => {
    expect(normalizeWebhookName(value)).toBeNull();
  });

  it('rejects values that are not text', () => {
    expect(normalizeWebhookName(undefined)).toBeNull();
    expect(normalizeWebhookName(12)).toBeNull();
    expect(normalizeWebhookName({})).toBeNull();
  });
});

describe('webhook avatar url', () => {
  it('accepts an https image link and normalizes it', () => {
    expect(normalizeWebhookAvatarUrl('https://cdn.discordapp.com/avatars/1/a.png?size=256')).toBe('https://cdn.discordapp.com/avatars/1/a.png?size=256');
    expect(normalizeWebhookAvatarUrl('  HTTPS://Example.COM/foto.JPG ')).toBe('https://example.com/foto.JPG');
    for (const extension of ['png', 'jpg', 'jpeg', 'webp', 'gif']) {
      expect(normalizeWebhookAvatarUrl(`https://exemplo.com/a.${extension}`)).not.toBeNull();
    }
  });

  it.each([
    ['http://exemplo.com/a.png', 'not https'],
    ['//exemplo.com/a.png', 'no protocol'],
    ['javascript:alert(1)', 'script'],
    ['data:image/png;base64,AAAA', 'data uri'],
    ['https://user:senha@exemplo.com/a.png', 'credentials'],
    ['https://user@exemplo.com/a.png', 'user only'],
    ['https://exemplo.com:8443/a.png', 'port'],
    ['https://127.0.0.1/a.png', 'ipv4'],
    ['https://[::1]/a.png', 'ipv6'],
    ['https://localhost/a.png', 'no dot'],
    ['https://servidor.local/a.png', 'local suffix'],
    ['https://exemplo.com/a.png#frag', 'fragment'],
    ['https://exemplo.com/a.exe', 'not an image'],
    ['https://exemplo.com/a', 'no extension'],
    ['https://exemplo.com/a.png.html', 'image extension is not last'],
    ['https://exemplo.com/{user.avatar}.png', 'variable'],
    ['https://exemplo.com/a b.png', 'whitespace'],
    ['https://exemplo.com\\@evil.com/a.png', 'backslash'],
    ['https://exemplo.123/a.png', 'numeric tld'],
    [`https://exemplo.com/${'a'.repeat(WEBHOOK_AVATAR_URL_MAX)}.png`, 'too long'],
    ['', 'empty'],
  ])('rejects %j (%s)', (value) => {
    expect(normalizeWebhookAvatarUrl(value)).toBeNull();
  });
});

describe('validateWebhookIdentity', () => {
  it('accepts a name alone and treats an empty photo as none', () => {
    expect(validateWebhookIdentity({ name: 'Lua' })).toEqual({ ok: true, value: { name: 'Lua', avatarUrl: null } });
    expect(validateWebhookIdentity({ name: 'Lua', avatarUrl: '' })).toEqual({ ok: true, value: { name: 'Lua', avatarUrl: null } });
    expect(validateWebhookIdentity({ name: 'Lua', avatarUrl: null })).toEqual({ ok: true, value: { name: 'Lua', avatarUrl: null } });
  });

  it('returns the name and the normalized photo', () => {
    expect(validateWebhookIdentity({ name: ' Lua ', avatarUrl: 'https://exemplo.com/a.png' })).toEqual({
      ok: true,
      value: { name: 'Lua', avatarUrl: 'https://exemplo.com/a.png' },
    });
  });

  it('reports which part is invalid, checking the name first', () => {
    expect(validateWebhookIdentity({ name: '' })).toEqual({ ok: false, code: 'invalid_webhook_name' });
    expect(validateWebhookIdentity({ name: 'Lua', avatarUrl: 'http://exemplo.com/a.png' })).toEqual({ ok: false, code: 'invalid_webhook_avatar' });
    expect(validateWebhookIdentity({ name: '', avatarUrl: 'http://x' })).toEqual({ ok: false, code: 'invalid_webhook_name' });
    expect(validateWebhookIdentity({ name: 'Lua', avatarUrl: 42 })).toEqual({ ok: false, code: 'invalid_webhook_avatar' });
  });
});
