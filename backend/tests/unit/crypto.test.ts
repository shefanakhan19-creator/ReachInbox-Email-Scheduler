import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../../src/utils/crypto';

describe('AES-256-GCM helpers', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const a = encrypt('super-secret');
    const b = encrypt('super-secret');
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe('super-secret');
  });

  it('detects tampering', () => {
    const parts = encrypt('hello').split('.');
    parts[2] = Buffer.from('tampered!').toString('base64');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
});
