import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CTA_TYPES,
  CURRENCIES,
  DURATION_UNITS,
  FULFILMENT_TYPES,
  type CtaType,
  type Currency,
  type DurationUnit,
  type FulfilmentType,
} from '@vpi/shared';

export class CreateProductDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  slug?: string;

  @IsIn(FULFILMENT_TYPES, {
    message: `fulfilmentType must be one of: ${FULFILMENT_TYPES.join(', ')}`,
  })
  fulfilmentType!: FulfilmentType;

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
  @MaxLength(400)
  shortDescription?: string;

  @IsOptional()
  @IsString()
  fullDescription?: string;

  @ValidateIf((dto: CreateProductDto) => dto.fulfilmentType === 'one_off_policy')
  @Type(() => Number)
  @IsInt({ message: 'priceMinor must be an integer number of minor units (e.g. kobo)' })
  @Min(0)
  priceMinor?: number;

  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: Currency;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  coveragePeriodValue?: number;

  @IsOptional()
  @IsIn(DURATION_UNITS)
  coveragePeriodUnit?: DurationUnit;

  @IsOptional()
  @IsIn(CTA_TYPES)
  ctaType?: CtaType;

  @ValidateIf((dto: CreateProductDto) => dto.fulfilmentType === 'external_link')
  @IsString()
  @MinLength(1, { message: 'ctaDestination is required for external_link products' })
  ctaDestination?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}
