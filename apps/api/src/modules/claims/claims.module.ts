import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AdminUser,
  Claim,
  ClaimEvent,
  Customer,
  InsurancePartner,
  Policy,
} from '../../db/entities';
import { ClaimsController } from './claims.controller';
import { PublicClaimsController } from './public-claims.controller';
import { ClaimsService } from './claims.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Claim, ClaimEvent, Policy, Customer, InsurancePartner, AdminUser]),
  ],
  controllers: [ClaimsController, PublicClaimsController],
  providers: [ClaimsService],
  exports: [ClaimsService],
})
export class ClaimsModule {}
