import { IsIn, IsOptional, IsString } from 'class-validator';
import { ACCOUNT_TYPES, type AccountType } from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryCustomersDto extends PaginationDto {
  @IsOptional()
  @IsIn(ACCOUNT_TYPES)
  accountType?: AccountType;

  @IsOptional()
  @IsString()
  search?: string;
}
