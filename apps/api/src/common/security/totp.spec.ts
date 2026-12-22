import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotpStep,
  totpAt,
} from './totp';

const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

describe('TOTP', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    const vectors: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [seconds, code] of vectors) {
      expect(totpAt(RFC_SECRET, Math.floor(seconds / 30))).toBe(code);
    }
  });

  it('round-trips base32', () => {
    const bytes = Buffer.from('any bytes at all', 'utf8');
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
  });

  it('accepts the current code and one step either side', () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    const step = Math.floor(now / 30_000);
    expect(matchTotpStep(secret, totpAt(secret, step), null, now)).toBe(step);
    expect(matchTotpStep(secret, totpAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(matchTotpStep(secret, totpAt(secret, step + 1), null, now)).toBe(step + 1);
    expect(matchTotpStep(secret, totpAt(secret, step - 3), null, now)).toBeNull();
  });

  it('refuses a code from a step already used', () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    const step = Math.floor(now / 30_000);
    expect(matchTotpStep(secret, totpAt(secret, step), step, now)).toBeNull();
  });

  it('refuses malformed codes', () => {
    expect(matchTotpStep(generateTotpSecret(), '12345', null)).toBeNull();
    expect(matchTotpStep(generateTotpSecret(), 'abcdef', null)).toBeNull();
  });

  it('encrypts secrets so they cannot be read or altered without the key', () => {
    const secret = generateTotpSecret();
    const stored = encryptSecret(secret, 'a-key-of-reasonable-length-for-tests');
    expect(stored).not.toContain(secret);
    expect(decryptSecret(stored, 'a-key-of-reasonable-length-for-tests')).toBe(secret);
    expect(() => decryptSecret(stored, 'a-different-key-entirely-for-tests')).toThrow();
  });

  it('hashes recovery codes regardless of formatting', () => {
    const [code] = generateRecoveryCodes(1);
    expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/);
    expect(hashRecoveryCode(code.toUpperCase().replace('-', ' '))).toBe(hashRecoveryCode(code));
  });
});
