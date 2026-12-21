import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const QUOTE_QUEUE_STATES = ['awaiting_price', 'priced', 'all'] as const;
export type QuoteQueueState = (typeof QUOTE_QUEUE_STATES)[number];

export class QueryQuotesDto extends PaginationDto {
  /** awaiting_price: quotes an insurer is reviewing and has not priced yet. priced: ones staff priced. */
  @IsOptional()
  @IsIn(QUOTE_QUEUE_STATES)
  state: QuoteQueueState = 'awaiting_price';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class InsurerPriceDto {
  /** The annual premium the insurer quoted, in kobo: NGN 1,000 to NGN 500,000,000. */
  @IsInt()
  @Min(100_000)
  @Max(50_000_000_000)
  premiumMinor!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000_000)
  excessMinor?: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]{3,59}$/, {
    message: "insurerReference must be the reference on the insurer's quote",
  })
  insurerReference!: string;
}
