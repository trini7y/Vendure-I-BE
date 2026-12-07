import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Category,
  InsurancePartner,
  Product,
  Sector,
  SubscriptionPlan,
  Transaction,
} from '../../db/entities';
import { ProductsController } from './products.controller';
import { CatalogueController } from './catalogue.controller';
import { ProductsService } from './products.service';
import { CatalogueService } from './catalogue.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      SubscriptionPlan,
      Transaction,
      Category,
      Sector,
      InsurancePartner,
    ]),
  ],
  controllers: [ProductsController, CatalogueController],
  providers: [ProductsService, CatalogueService],
  exports: [ProductsService],
})
export class ProductsModule {}
