import { z } from 'zod';

const booleanish = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((value) => (value === undefined ? fallback : value === 'true' || value === '1'));

const trustProxy = z
  .string()
  .optional()
  .transform((value): boolean | number | string => {
    const trimmed = value?.trim();
    if (!trimmed || trimmed === 'false' || trimmed === '0') return false;
    if (trimmed === 'true') return true;
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    return trimmed;
  });

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  API_GLOBAL_PREFIX: z.string().default('api'),

  DATABASE_URL: z.string().url(),
  DIRECT_DATABASE_URL: z.string().url(),

  REDIS_URL: z.string().url(),

  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanish(true),
  S3_PUBLIC_URL: z.string().url(),

  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  TOTP_ENCRYPTION_KEY: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  COOKIE_SECURE: booleanish(false),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional(),
  ADMIN_CONSOLE_URL: z.string().url().optional(),
  CUSTOMER_SITE_URL: z.string().url().optional(),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:4200')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  PAYMENT_PROVIDER: z.string().default('mock'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(8),

  // console writes emails to the log; smtp sends them through SMTP_HOST.
  MAILER_DRIVER: z.enum(['console', 'smtp']).default('console'),
  SMTP_HOST: z.string().trim().optional().transform((value) => value || undefined),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  // TLS from the first byte (port 465). Unset: on for 465, otherwise STARTTLS when the server offers it.
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  SMTP_USER: z.string().optional().transform((value) => value || undefined),
  SMTP_PASSWORD: z.string().optional().transform((value) => value || undefined),
  SMS_DRIVER: z.string().default('console'),
  MAIL_FROM: z.string().default('VPI <no-reply@vpi.local>'),
  BRAND_NAME: z.string().trim().min(2).max(80).default('Verdure Partnering Insurtech'),

  TRUST_PROXY: trustProxy,
  // Shared with the website server. With it, the website may pass on its visitor's address,
  // so per-IP limits count each visitor instead of the website itself.
  CLIENT_IP_FORWARDING_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  ENABLE_DEV_PAYMENT_SIMULATOR: booleanish(false),
});

export type Env = z.infer<typeof envSchema>;

const PLACEHOLDER_SECRET = /change_me|changeme|^dev_|local/i;

const productionSafeSchema = envSchema.superRefine((env, ctx) => {
  if (env.MAILER_DRIVER === 'smtp') {
    if (!env.SMTP_HOST) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'is required when MAILER_DRIVER is smtp' });
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
      ctx.addIssue({
        code: 'custom',
        path: [env.SMTP_USER ? 'SMTP_PASSWORD' : 'SMTP_USER'],
        message: 'set SMTP_USER and SMTP_PASSWORD together, or neither',
      });
    }
  }

  if (env.NODE_ENV !== 'production') return;

  for (const key of [
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'PAYMENT_WEBHOOK_SECRET',
    'TOTP_ENCRYPTION_KEY',
  ] as const) {
    if (env[key].length < 32 || PLACEHOLDER_SECRET.test(env[key])) {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: 'must be a strong, non-placeholder secret of at least 32 characters in production',
      });
    }
  }

  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_REFRESH_SECRET'],
      message: 'must differ from JWT_ACCESS_SECRET',
    });
  }

  if (env.ENABLE_DEV_PAYMENT_SIMULATOR) {
    ctx.addIssue({
      code: 'custom',
      path: ['ENABLE_DEV_PAYMENT_SIMULATOR'],
      message: 'must not be enabled in production',
    });
  }

  const forwardingKey = env.CLIENT_IP_FORWARDING_KEY;
  if (forwardingKey && (forwardingKey.length < 32 || PLACEHOLDER_SECRET.test(forwardingKey))) {
    ctx.addIssue({
      code: 'custom',
      path: ['CLIENT_IP_FORWARDING_KEY'],
      message: 'must be a strong, non-placeholder secret of at least 32 characters in production',
    });
  }

  if (env.TRUST_PROXY === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['TRUST_PROXY'],
      message: 'use a hop count or proxy addresses, not "true", so clients cannot spoof their IP',
    });
  }

  if (!env.COOKIE_SECURE) {
    ctx.addIssue({
      code: 'custom',
      path: ['COOKIE_SECURE'],
      message: 'must be true in production',
    });
  }
});

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = productionSafeSchema.safeParse(raw);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  return parsed.data;
}
