import { MockPaymentProvider, MOCK_SIGNATURE_HEADER } from './mock-payment.provider';
import type { AppConfig } from '../../config/config.module';

describe('MockPaymentProvider signature verification', () => {
  const secret = 'a-test-webhook-secret';
  const config = { get: (key: string) => (key === 'PAYMENT_WEBHOOK_SECRET' ? secret : '') };
  const provider = new MockPaymentProvider(config as unknown as AppConfig);

  const body = Buffer.from(JSON.stringify({ id: 'evt_1', event: 'payment.succeeded' }), 'utf8');

  it('accepts a correct signature', () => {
    const signature = provider.sign(body);
    expect(provider.verifySignature({ rawBody: body, headers: { [MOCK_SIGNATURE_HEADER]: signature } })).toBe(true);
  });

  it('rejects a missing signature', () => {
    expect(provider.verifySignature({ rawBody: body, headers: {} })).toBe(false);
  });

  it('rejects a signature of the wrong length without throwing', () => {
    expect(() =>
      provider.verifySignature({ rawBody: body, headers: { [MOCK_SIGNATURE_HEADER]: 'short' } }),
    ).not.toThrow();
    expect(provider.verifySignature({ rawBody: body, headers: { [MOCK_SIGNATURE_HEADER]: 'short' } })).toBe(false);
  });

  it('rejects a signature computed over different bytes', () => {
    const signature = provider.sign(Buffer.from('{"id":"evt_2"}', 'utf8'));
    expect(provider.verifySignature({ rawBody: body, headers: { [MOCK_SIGNATURE_HEADER]: signature } })).toBe(false);
  });

  it('rejects a body altered after signing', () => {
    const signature = provider.sign(body);
    const tampered = Buffer.from(body.toString('utf8').replace('evt_1', 'evt_9'), 'utf8');
    expect(provider.verifySignature({ rawBody: tampered, headers: { [MOCK_SIGNATURE_HEADER]: signature } })).toBe(false);
  });

  describe('parseEvent', () => {
    it('normalises a success event', () => {
      const event = provider.parseEvent({
        id: 'evt_3',
        event: 'payment.succeeded',
        data: { reference: 'TXN-1', amount: 1000, currency: 'NGN' },
      });

      expect(event).toMatchObject({ eventId: 'evt_3', reference: 'TXN-1', outcome: 'paid' });
    });

    it('normalises a failure event', () => {
      const event = provider.parseEvent({
        id: 'evt_4',
        event: 'payment.failed',
        data: { reference: 'TXN-2', failure_reason: 'Declined' },
      });

      expect(event).toMatchObject({ outcome: 'failed', failureReason: 'Declined' });
    });

    it('marks an unrecognised event type as "other" rather than guessing', () => {
      const event = provider.parseEvent({
        id: 'evt_5',
        event: 'customer.updated',
        data: { reference: 'TXN-3' },
      });

      expect(event?.outcome).toBe('other');
    });

    it('returns null when required fields are missing', () => {
      expect(provider.parseEvent({ event: 'payment.succeeded', data: {} })).toBeNull();
      expect(provider.parseEvent({ id: 'evt_6', data: {} })).toBeNull();
      expect(provider.parseEvent(null)).toBeNull();
      expect(provider.parseEvent('not an object')).toBeNull();
    });
  });
});
