import { DataSource, type DataSourceOptions } from 'typeorm';
import { adminUrl, testDirectUrl, TEST_DB_NAME } from './test-db';
import { migrationDataSourceOptions } from '../src/db/data-source';

export default async function globalSetup(): Promise<void> {
  const admin = new DataSource({ type: 'postgres', url: adminUrl() });

  try {
    await admin.initialize();
  } catch (error) {
    throw new Error(
      'Cannot reach PostgreSQL. The integration tests need the local stack:\n' +
        '  npm run infra:up\n' +
        `Tried ${adminUrl().replace(/:[^:@]*@/, ':***@')}\n` +
        `Underlying error: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    const existing = await admin.query('select 1 from pg_database where datname = $1', [
      TEST_DB_NAME,
    ]);

    if (existing.length === 0) {
      await admin.query(`create database "${TEST_DB_NAME}"`);
      console.log(`\nCreated test database "${TEST_DB_NAME}"`);
    }
  } finally {
    await admin.destroy();
  }

  const options: DataSourceOptions = {
    ...migrationDataSourceOptions,
    url: testDirectUrl(),
  } as DataSourceOptions;

  const dataSource = new DataSource(options);
  await dataSource.initialize();

  try {
    await dataSource.runMigrations();
  } finally {
    await dataSource.destroy();
  }
}
