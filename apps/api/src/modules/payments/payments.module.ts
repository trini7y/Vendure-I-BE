import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Customer,
  Product,
  Subscription,
  SubscriptionPlan,
  Transaction,
  WebhookEvent,
} from '../../db/entities';
import { PAYMENTS_QUEUE } from '../../jobs/queues';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { WebhookEventsController } from './webhook-events.controller';
import { DevSimulateController } from './dev-simulate.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Transaction,
      WebhookEvent,
      Product,
      SubscriptionPlan,
      Subscription,
      Customer,
    ]),
    BullModule.registerQueue({ name: PAYMENTS_QUEUE }),
  ],
  controllers: [
    CheckoutController,
    WebhookController,
    WebhookEventsController,
    DevSimulateController,
  ],
  providers: [CheckoutService, WebhookService],
  exports: [CheckoutService, WebhookService],
})
export class PaymentsModule {}
