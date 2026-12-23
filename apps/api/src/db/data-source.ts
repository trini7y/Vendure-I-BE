import { config } from 'dotenv';
import { resolve } from 'node:path';
import { DataSource, type DataSourceOptions } from 'typeorm';
import {
  ActivityLog,
  AdminRefreshToken,
  AdminUser,
  Category,
  Claim,
  ClaimEvent,
  ClaimEvidenceRequest,
  ClaimHandoffAttempt,
  ClaimMessage,
  Customer,
  CustomerEmailVerification,
  InsurancePartner,
  Order,
  OrderLine,
  Policy,
  Quote,
  ApprovalRequest,
  PolicyDocument,
  Product,
  Sector,
  Subscription,
  SubscriptionPlan,
  Transaction,
  WebhookEvent,
} from './entities';

config({ path: resolve(__dirname, '../../../../.env') });

export const entityList = [
  AdminUser,
  AdminRefreshToken,
  InsurancePartner,
  Category,
  Sector,
  Product,
  SubscriptionPlan,
  Customer,
  CustomerEmailVerification,
  Subscription,
  Transaction,
  WebhookEvent,
  Policy,
  Claim,
  ClaimEvent,
  ClaimMessage,
  ClaimHandoffAttempt,
  ClaimEvidenceRequest,
  Quote,
  ApprovalRequest,
  PolicyDocument,
  Order,
  OrderLine,
  ActivityLog,
];

export const migrationDataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  url: process.env.DIRECT_DATABASE_URL,
  entities: entityList,
  // Compiled, only the .js files: a .d.ts (or a stray .ts) beside them would be loaded too and fail.
  migrations: [resolve(__dirname, __filename.endsWith('.ts') ? 'migrations/*.ts' : 'migrations/*.js')],
  migrationsTableName: 'migrations',
  synchronize: false,
  uuidExtension: 'pgcrypto',
  logging: ['error', 'warn'],
};

export default new DataSource(migrationDataSourceOptions);
