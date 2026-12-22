import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Policy, PolicyDocument } from '../../db/entities';
import { CustomerAuthModule } from '../customer-auth/customer-auth.module';
import { AdminPolicyDocumentsController, CustomerPolicyDocumentsController } from './policy-documents.controller';
import { PolicyDocumentsService } from './policy-documents.service';

@Module({
  imports: [TypeOrmModule.forFeature([Policy, PolicyDocument]), CustomerAuthModule],
  controllers: [AdminPolicyDocumentsController, CustomerPolicyDocumentsController],
  providers: [PolicyDocumentsService],
  exports: [PolicyDocumentsService],
})
export class PoliciesModule {}
