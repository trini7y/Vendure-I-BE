import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Claim,
  Customer,
  CustomerEmailVerification,
  Policy,
  PolicyDocument,
  Subscription,
  Transaction,
} from '../../db/entities';
import { PasswordService } from '../auth/password.service';
import { CustomerAuthController } from './customer-auth.controller';
import { CustomerAuthGuard } from './customer-auth.guard';
import { CustomerAuthService } from './customer-auth.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Customer,
      CustomerEmailVerification,
      Policy,
      PolicyDocument,
      Subscription,
      Transaction,
      Claim,
    ]),
    JwtModule.register({}),
  ],
  controllers: [CustomerAuthController],
  providers: [CustomerAuthService, CustomerAuthGuard, PasswordService],
  exports: [CustomerAuthService, CustomerAuthGuard, JwtModule, TypeOrmModule],
})
export class CustomerAuthModule {}
