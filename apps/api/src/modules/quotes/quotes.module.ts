import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ActivityLog,
  ApprovalRequest,
  Customer,
  Order,
  OrderLine,
  Policy,
  PolicyDocument,
  Product,
  Quote,
  Transaction,
} from '../../db/entities';
import { PAYMENTS_QUEUE } from '../../jobs/queues';
import { CustomerAuthModule } from '../customer-auth/customer-auth.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminOrdersController } from './admin-orders.controller';
import { AdminOrdersService } from './admin-orders.service';
import { AdminQuotesController } from './admin-quotes.controller';
import { AdminQuotesService } from './admin-quotes.service';
import { BillingService } from './billing.service';
import { ReceiptEmailService } from './receipt-email.service';
import { OrdersService } from './orders.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      Quote,
      Order,
      OrderLine,
      Transaction,
      Customer,
      Policy,
      PolicyDocument,
      ActivityLog,
      ApprovalRequest,
    ]),
    BullModule.registerQueue({ name: PAYMENTS_QUEUE }),
    PaymentsModule,
    CustomerAuthModule,
  ],
  controllers: [QuotesController, AdminOrdersController, AdminQuotesController],
  providers: [QuotesService, OrdersService, AdminOrdersService, AdminQuotesService, BillingService, ReceiptEmailService],
})
export class QuotesModule {}
