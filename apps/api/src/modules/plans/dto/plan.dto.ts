import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { CURRENCIES, DURATION_UNITS, type Currency, type DurationUnit } from '@vpi/shared';

export class CreatePlanDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @Type(() => Number)
  @IsInt({ message: 'priceMinor must be an integer number of minor units (e.g. kobo)' })
  @Min(0)
  priceMinor!: number;

  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: Currency;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'durationValue must be at least 1' })
  durationValue!: number;

  @IsIn(DURATION_UNITS, { message: `durationUnit must be one of: ${DURATION_UNITS.join(', ')}` })
  durationUnit!: DurationUnit;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @IsOptional()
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
  @Min(1, { message: 'durationValue must be at least 1' })
  durationValue?: number;

  @IsOptional()
  @IsIn(DURATION_UNITS, { message: `durationUnit must be one of: ${DURATION_UNITS.join(', ')}` })
  durationUnit?: DurationUnit;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
