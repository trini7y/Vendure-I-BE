import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  Matches,
  ValidateNested,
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
import { Transform, Type } from 'class-transformer';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ProductFaqDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  q!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  a!: string;
}

export class ProductContentDto {
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(1200, { each: true })
  overview!: string[];

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  covered!: string[];

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  notCovered!: string[];

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  needs!: string[];

  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  steps!: string[];

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductFaqDto)
  faqs!: ProductFaqDto[];
}

export class ProductDisclosureDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{1,20}$/i)
  id!: string;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  title!: string;

  @IsBoolean()
  signedOff!: boolean;

  @IsOptional()
  @Matches(/^[A-Z]{2,5}-\d{4}-\d{3,5}$/, { message: 'A sign-off reference looks like SGN-2026-0063' })
  ref?: string | null;
}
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

  @ValidateIf(
    (dto: CreateProductDto) =>
      (dto.fulfilmentType === 'one_off_policy' && dto.ctaType !== 'request_quote') ||
      dto.priceMinor !== undefined,
  )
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

  @IsOptional()
  @ValidateNested()
  @Type(() => ProductContentDto)
  content?: ProductContentDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductDisclosureDto)
  disclosures?: ProductDisclosureDto[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  priceRule?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  priceTerm?: string;

  @IsOptional()
  @Matches(/^[A-Z]{2,5}-\d{4}-\d{3,5}$/, { message: 'An approval reference looks like APR-2026-0214' })
  approvalReference?: string;
}
