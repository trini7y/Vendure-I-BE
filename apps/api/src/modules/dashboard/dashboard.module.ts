import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ActivityLog,
  Claim,
  Customer,
  Product,
  Subscription,
  Transaction,
  WebhookEvent,
} from '../../db/entities';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      Subscription,
      Transaction,
      Claim,
      Customer,
      WebhookEvent,
      ActivityLog,
    ]),
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
