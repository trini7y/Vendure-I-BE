import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import { FULFILMENT_TYPES, PRODUCT_STATUSES, type FulfilmentType, type ProductStatus } from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryProductsDto extends PaginationDto {
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatus;

  @IsOptional()
  @IsIn(FULFILMENT_TYPES)
  fulfilmentType?: FulfilmentType;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  sectorId?: string;

  @IsOptional()
  @IsUUID()
  partnerId?: string;

  @IsOptional()
  @IsString()
  search?: string;
}
