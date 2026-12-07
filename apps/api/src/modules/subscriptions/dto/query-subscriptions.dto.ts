import { IsBooleanString, IsDateString, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import {
  ACTIVATION_STATUSES,
  SUBSCRIPTION_STATUSES,
  type ActivationStatus,
  type SubscriptionStatus,
} from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QuerySubscriptionsDto extends PaginationDto {
  @IsOptional()
  @IsIn(SUBSCRIPTION_STATUSES)
  status?: SubscriptionStatus;

  @IsOptional()
  @IsIn(ACTIVATION_STATUSES)
  activationStatus?: ActivationStatus;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsUUID()
  planId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsDateString({}, { message: 'expiringBefore must be an ISO date' })
  expiringBefore?: string;

  @IsOptional()
  @IsBooleanString()
  awaitingActivation?: string;
}
