import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../config/config.module';
import {
  Customer,
  Order,
  OrderLine,
  Policy,
  Subscription,
  Transaction,
  WebhookEvent,
} from '../db/entities';
import { BillingService } from '../modules/quotes/billing.service';
import { ReceiptEmailService } from '../modules/quotes/receipt-email.service';
import { PaymentsProcessor } from './payments.processor';
import { PAYMENTS_QUEUE } from './queues';

@Module({
  imports: [
    BullModule.forRootAsync({
      extraOptions: { manualRegistration: true },
      inject: [AppConfig],
      useFactory: (config: AppConfig) => {
        const url = new URL(config.get('REDIS_URL'));

        return {
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            username: url.username || undefined,
            password: url.password || undefined,
            maxRetriesPerRequest: null,
          },
        };
      },
    }),
    BullModule.registerQueue({ name: PAYMENTS_QUEUE }),
    TypeOrmModule.forFeature([
      WebhookEvent,
      Transaction,
      Subscription,
      Policy,
      Customer,
      Order,
      OrderLine,
    ]),
  ],
  providers: [PaymentsProcessor, BillingService, ReceiptEmailService],
  exports: [BullModule],
})
export class JobsModule {}
