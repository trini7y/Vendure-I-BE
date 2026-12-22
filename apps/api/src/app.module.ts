import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './db/database.module';
import { HealthModule } from './common/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminUsersModule } from './modules/admin-users/admin-users.module';
import { StorageModule } from './integrations/storage/storage.module';
import { ActivityModule } from './common/activity/activity.module';
import { PartnersModule } from './modules/partners/partners.module';
import { TaxonomyModule } from './modules/taxonomy/taxonomy.module';
import { ProductsModule } from './modules/products/products.module';
import { PlansModule } from './modules/plans/plans.module';
import { CustomersModule } from './modules/customers/customers.module';
import { TransactionsModule } from './modules/transactions/transactions.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { PaymentsIntegrationModule } from './integrations/payments/payments.module';
import { NotificationsModule } from './integrations/notifications/notifications.module';
import { TraceModule } from './integrations/trace/trace.module';
import { JobsModule } from './jobs/jobs.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { CustomerAuthModule } from './modules/customer-auth/customer-auth.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { PoliciesModule } from './modules/policies/policies.module';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    StorageModule,
    ActivityModule,
    PaymentsIntegrationModule,
    NotificationsModule,
    TraceModule,
    JobsModule,
    AuthModule,
    HealthModule,
    AdminUsersModule,
    PartnersModule,
    TaxonomyModule,
    ProductsModule,
    PlansModule,
    CustomersModule,
    TransactionsModule,
    SubscriptionsModule,
    PaymentsModule,
    ClaimsModule,
    CustomerAuthModule,
    DashboardModule,
    QuotesModule,
    ApprovalsModule,
    PoliciesModule,
  ],
})
export class AppModule {}
