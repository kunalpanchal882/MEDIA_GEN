import { randomBytes } from 'node:crypto';
import { decryptToken, encryptToken } from './token-cipher.js';

describe('token cipher', () => {
  const key = randomBytes(32);

  it('round-trips and never stores the plaintext', () => {
    const encrypted = encryptToken('1//refresh-token', key);
    expect(encrypted).not.toContain('refresh-token');
    expect(decryptToken(encrypted, key)).toBe('1//refresh-token');
  });

  it('refuses a tampered value or a different key', () => {
    const [iv, tag, data] = encryptToken('1//refresh-token', key).split('.');
    expect(() =>
      decryptToken([iv, tag, `A${data.slice(1)}`].join('.'), key),
    ).toThrow();
    expect(() =>
      decryptToken([iv, tag, data].join('.'), randomBytes(32)),
    ).toThrow();
  });
});
