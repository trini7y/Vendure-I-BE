import { config } from 'dotenv';
import { resolve } from 'node:path';

config({ path: resolve(__dirname, '../../../.env') });

export const TEST_DB_NAME = `${baseName(process.env.DIRECT_DATABASE_URL)}_test`;

export function testDirectUrl(): string {
  return withDatabase(requireEnv('DIRECT_DATABASE_URL'), TEST_DB_NAME);
}

export function testPooledUrl(): string {
  return withDatabase(requireEnv('DATABASE_URL'), TEST_DB_NAME);
}

export function adminUrl(): string {
  return withDatabase(requireEnv('DIRECT_DATABASE_URL'), 'postgres');
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function baseName(url: string | undefined): string {
  return url ? new URL(url).pathname.replace(/^\//, '') : 'vpi';
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; copy .env.example to .env first`);
  return value;
}
