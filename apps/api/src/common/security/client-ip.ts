import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';

export const CLIENT_IP_HEADER = 'x-vpi-client-ip';
export const CLIENT_IP_KEY_HEADER = 'x-vpi-forwarding-key';

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The address to count a request against. The website calls the API from its own server, so
 * without this every visitor would share the website's address. It may name its visitor's address,
 * and that is believed only when it also sends the shared key: anyone else gets their own address.
 */
export function clientIp(request: Request, forwardingKey: string | undefined): string {
  const own = request.ip ?? 'unknown';
  if (!forwardingKey) return own;

  const key = request.headers[CLIENT_IP_KEY_HEADER];
  const named = request.headers[CLIENT_IP_HEADER];
  if (typeof key !== 'string' || typeof named !== 'string') return own;
  if (!sameSecret(key, forwardingKey)) return own;

  const ip = named.trim();
  return isIP(ip) ? ip : own;
}
