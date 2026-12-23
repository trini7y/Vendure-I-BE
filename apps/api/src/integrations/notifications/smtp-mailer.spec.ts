import { validateEnv, type Env } from '../../config/env.schema';
import type { AppConfig } from '../../config/config.module';

const sendMail = jest.fn().mockResolvedValue({});
const createTransport = jest.fn((options: Record<string, unknown>) => {
  void options;
  return { sendMail, verify: jest.fn().mockResolvedValue(true), close: jest.fn() };
});
jest.mock('nodemailer', () => ({ createTransport: (options: Record<string, unknown>) => createTransport(options) }));

import { SmtpMailer } from './smtp-mailer.service';

const BASE = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  DIRECT_DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  TOTP_ENCRYPTION_KEY: 'c'.repeat(40),
  PAYMENT_WEBHOOK_SECRET: 'd'.repeat(40),
  S3_ENDPOINT: 'http://localhost:8333',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket',
  S3_PUBLIC_URL: 'http://localhost:8333/bucket',
};

function configFrom(raw: Record<string, string>): AppConfig {
  const env = validateEnv({ ...BASE, ...raw });
  return {
    get: <K extends keyof Env>(key: K) => env[key],
    get isProduction() {
      return env.NODE_ENV === 'production';
    },
  } as AppConfig;
}

describe('SMTP settings', () => {
  it('needs SMTP_HOST with the smtp driver', () => {
    expect(() => validateEnv({ ...BASE, MAILER_DRIVER: 'smtp' })).toThrow(/SMTP_HOST: is required/);
  });

  it('needs the user and password together', () => {
    expect(() => validateEnv({ ...BASE, MAILER_DRIVER: 'smtp', SMTP_HOST: 'mail', SMTP_USER: 'me' })).toThrow(
      /SMTP_PASSWORD: set SMTP_USER and SMTP_PASSWORD together/,
    );
  });

  it('refuses a driver it does not know', () => {
    expect(() => validateEnv({ ...BASE, MAILER_DRIVER: 'sendgrid' })).toThrow(/MAILER_DRIVER/);
  });

  it('needs nothing more with the console driver', () => {
    expect(validateEnv(BASE).MAILER_DRIVER).toBe('console');
  });
});

describe('SmtpMailer', () => {
  beforeEach(() => jest.clearAllMocks());

  it('uses TLS from the start on port 465, and signs in', () => {
    new SmtpMailer(configFrom({ MAILER_DRIVER: 'smtp', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', SMTP_USER: 'me', SMTP_PASSWORD: 'pw' }));
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.example.com', port: 465, secure: true, auth: { user: 'me', pass: 'pw' } }),
    );
  });

  it('uses STARTTLS on 587, required in production', () => {
    new SmtpMailer(configFrom({ NODE_ENV: 'production', COOKIE_SECURE: 'true', MAILER_DRIVER: 'smtp', SMTP_HOST: 'smtp.example.com' }));
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ port: 587, secure: false, requireTLS: true }));
  });

  it('sends without signing in or requiring TLS for a local catcher', () => {
    new SmtpMailer(configFrom({ MAILER_DRIVER: 'smtp', SMTP_HOST: 'localhost', SMTP_PORT: '1025' }));
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ requireTLS: false, auth: undefined }));
  });

  it('sends the message with its attachments, from MAIL_FROM', async () => {
    const mailer = new SmtpMailer(configFrom({ MAILER_DRIVER: 'smtp', SMTP_HOST: 'localhost', MAIL_FROM: 'VPI <no-reply@vpi.test>' }));
    const content = Buffer.from('%PDF-1.4');
    await mailer.send({
      to: 'ada@example.com',
      subject: 'Your receipt',
      body: 'Hello',
      html: '<p>Hello</p>',
      replyTo: 'help@vpi.test',
      attachments: [{ filename: 'receipt.pdf', contentType: 'application/pdf', content }],
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'VPI <no-reply@vpi.test>',
      to: 'ada@example.com',
      replyTo: 'help@vpi.test',
      subject: 'Your receipt',
      text: 'Hello',
      html: '<p>Hello</p>',
      attachments: [{ filename: 'receipt.pdf', contentType: 'application/pdf', content }],
    });
  });

  it('passes a failed send on to the caller', async () => {
    sendMail.mockRejectedValueOnce(new Error('550 mailbox unavailable'));
    const mailer = new SmtpMailer(configFrom({ MAILER_DRIVER: 'smtp', SMTP_HOST: 'localhost' }));
    await expect(mailer.send({ to: 'x@example.com', subject: 's', body: 'b' })).rejects.toThrow('550 mailbox unavailable');
  });
});
