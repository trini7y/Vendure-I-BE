import { randomBytes } from 'node:crypto';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateReference(prefix: string, length = 6): string {
  const date = new Date();
  const stamp = [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('');

  const bytes = randomBytes(length);
  let suffix = '';

  for (let index = 0; index < length; index += 1) {
    suffix += ALPHABET[bytes[index] % ALPHABET.length];
  }

  return `${prefix}-${stamp}-${suffix}`;
}
