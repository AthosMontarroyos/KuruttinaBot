import { describe, expect, it } from 'vitest';
import { cookieNames } from '../apps/site/server/auth.js';

describe('site cookie names', () => {
  it('uses the __Host- prefix on https', () => {
    expect(cookieNames('https://kuruttina.kurutta.dev')).toEqual({
      session: '__Host-kuruttina_session',
      oauth: '__Host-kuruttina_oauth',
    });
  });

  it('keeps plain names on local http, where the browser refuses __Host- without Secure', () => {
    expect(cookieNames('http://localhost:3666')).toEqual({ session: 'kuruttina_session', oauth: 'kuruttina_oauth' });
  });
});
