import type { Request } from 'express';
import { CLIENT_IP_HEADER, CLIENT_IP_KEY_HEADER, clientIp } from './client-ip';

const KEY = 'k'.repeat(40);

function request(headers: Record<string, string>, ip = '10.0.0.5'): Request {
  return { ip, headers } as unknown as Request;
}

describe('clientIp', () => {
  it('uses the visitor address the website names when the key matches', () => {
    const r = request({ [CLIENT_IP_HEADER]: '203.0.113.7', [CLIENT_IP_KEY_HEADER]: KEY });
    expect(clientIp(r, KEY)).toBe('203.0.113.7');
  });

  it('accepts IPv6 addresses', () => {
    const r = request({ [CLIENT_IP_HEADER]: '2001:db8::1', [CLIENT_IP_KEY_HEADER]: KEY });
    expect(clientIp(r, KEY)).toBe('2001:db8::1');
  });

  it('ignores a named address sent with the wrong key', () => {
    const r = request({ [CLIENT_IP_HEADER]: '203.0.113.7', [CLIENT_IP_KEY_HEADER]: 'x'.repeat(40) });
    expect(clientIp(r, KEY)).toBe('10.0.0.5');
  });

  it('ignores a named address sent without a key', () => {
    expect(clientIp(request({ [CLIENT_IP_HEADER]: '203.0.113.7' }), KEY)).toBe('10.0.0.5');
  });

  it('ignores the headers when no key is set up', () => {
    const r = request({ [CLIENT_IP_HEADER]: '203.0.113.7', [CLIENT_IP_KEY_HEADER]: KEY });
    expect(clientIp(r, undefined)).toBe('10.0.0.5');
  });

  it('ignores something that is not an address', () => {
    const r = request({ [CLIENT_IP_HEADER]: 'not-an-ip', [CLIENT_IP_KEY_HEADER]: KEY });
    expect(clientIp(r, KEY)).toBe('10.0.0.5');
  });
});
