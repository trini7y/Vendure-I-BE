import { IsDateString, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import {
  PAYMENT_STATUSES,
  TRANSACTION_PURPOSES,
  type PaymentStatus,
  type TransactionPurpose,
} from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryTransactionsDto extends PaginationDto {
  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  paymentStatus?: PaymentStatus;

  @IsOptional()
  @IsIn(TRANSACTION_PURPOSES)
  purpose?: TransactionPurpose;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsString()
  provider?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsDateString({}, { message: 'dateFrom must be an ISO date' })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({}, { message: 'dateTo must be an ISO date' })
  dateTo?: string;
}
