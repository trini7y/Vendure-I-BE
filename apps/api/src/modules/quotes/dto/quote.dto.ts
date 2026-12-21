import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CheckoutCustomerDto } from '../../payments/dto/checkout.dto';
import { PAY_PLANS, type PayPlan } from '../rating';

export class CreateQuoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  productSlug!: string;

  @IsObject()
  eligibility!: Record<string, unknown>;

  @IsObject()
  answers!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  contactName?: string;

  /** Who to tell when an insurer prices a quote it is reviewing. */
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  contactEmail?: string;
}

export const QUOTE_REFERENCE = /^QTE-\d{8}-[2-9A-HJKMNP-Z]{8}$/;

export class OrderPolicyLineDto extends CreateQuoteDto {
  @IsIn([12, 6, 3])
  months!: 12 | 6 | 3;

  @IsIn(PAY_PLANS)
  pay!: PayPlan;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be a date (YYYY-MM-DD)' })
  startDate?: string;

  /**
   * A quote the insurer priced by hand. Its stored price is used instead of pricing the answers again, which
   * would only send it back for review.
   */
  @IsOptional()
  @Matches(QUOTE_REFERENCE, { message: 'quoteReference must be a quote reference, like QTE-20261221-ABCD2345' })
  quoteReference?: string;

  /** What the website showed as due today, in kobo. If the server's price differs, the order is refused. */
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedTodayMinor?: number;
}

export class OrderSubscriptionLineDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  productSlug!: string;

  @IsUUID()
  planId!: string;
}

export class OrderContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  organisation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;
}

export class CreateOrderDto {
  @ValidateNested()
  @Type(() => CheckoutCustomerDto)
  customer!: CheckoutCustomerDto;

  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OrderPolicyLineDto)
  lines!: OrderPolicyLineDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OrderSubscriptionLineDto)
  subscriptions?: OrderSubscriptionLineDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => OrderContactDto)
  contact?: OrderContactDto;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  callbackUrl?: string;
}
