import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Product, Subscription, SubscriptionPlan } from '../../db/entities';
import { PlansController, ProductPlansController } from './plans.controller';
import { PlansService } from './plans.service';

@Module({
  imports: [TypeOrmModule.forFeature([SubscriptionPlan, Product, Subscription])],
  controllers: [ProductPlansController, PlansController],
  providers: [PlansService],
  exports: [PlansService],
})
export class PlansModule {}
