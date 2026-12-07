import { config } from 'dotenv';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { hash } from '@node-rs/argon2';
import { AdminUser } from './entities';
import { migrationDataSourceOptions } from './data-source';

config({ path: resolve(__dirname, '../../../../.env') });

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const email = (args.email ?? process.env.ADMIN_SEED_EMAIL ?? '').trim().toLowerCase();
  const name = args.name ?? process.env.ADMIN_SEED_NAME ?? 'VPI Administrator';
  const password = args.password ?? process.env.ADMIN_SEED_PASSWORD ?? generatePassword();
  const generated = !args.password && !process.env.ADMIN_SEED_PASSWORD;

  if (!email) {
    throw new Error('An email is required: npm run db:seed:admin -- --email=you@example.com');
  }

  if (password.length < 12) {
    throw new Error('Password must be at least 12 characters');
  }

  const dataSource = await new DataSource(migrationDataSourceOptions).initialize();

  try {
    const admins = dataSource.getRepository(AdminUser);

    if (await admins.exists({ where: { email } })) {
      console.log(`Admin "${email}" already exists; nothing changed.`);
      return;
    }

    await admins.insert({
      email,
      name,
      passwordHash: await hash(password),
      role: 'super_admin',
      isActive: true,
    });

    console.log(`\nCreated super admin: ${email}`);
    if (generated) {
      console.log(`Generated password : ${password}`);
      console.log('This is shown once. Store it in a password manager now.\n');
    }
  } finally {
    await dataSource.destroy();
  }
}

function parseArgs(argv: string[]): Record<string, string> {
  const result: Record<string, string> = {};

  for (const arg of argv) {
    const match = /^--([^=]+)=(.*)$/.exec(arg);
    if (match) result[match[1]] = match[2];
  }

  return result;
}

function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
