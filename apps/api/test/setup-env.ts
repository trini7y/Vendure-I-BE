import { testDirectUrl, testPooledUrl } from './test-db';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testPooledUrl();
process.env.DIRECT_DATABASE_URL = testDirectUrl();
process.env.PAYMENT_PROVIDER = 'mock';
process.env.MAILER_DRIVER = 'console';
process.env.SMS_DRIVER = 'console';
process.env.TOTP_ENCRYPTION_KEY ??= 'test_totp_key_used_only_by_the_e2e_suite';
