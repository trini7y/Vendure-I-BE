import { testDirectUrl, testPooledUrl } from './test-db';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testPooledUrl();
process.env.DIRECT_DATABASE_URL = testDirectUrl();
process.env.PAYMENT_PROVIDER = 'mock';
process.env.MAILER_DRIVER = 'console';
process.env.SMS_DRIVER = 'console';
