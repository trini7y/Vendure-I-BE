import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import {
  ORDER_LINE_STATUSES,
  ORDER_STATUSES,
  type OrderLineStatus,
  type OrderStatus,
} from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class QueryOrdersDto extends PaginationDto {
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OrderStatus;

  /** Orders with at least one line in this state, such as awaiting_insurer for the follow-up queue. */
  @IsOptional()
  @IsIn(ORDER_LINE_STATUSES)
  lineStatus?: OrderLineStatus;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class InsurerAnswerDto {
  @IsIn(['issued', 'declined'])
  outcome!: 'issued' | 'declined';

  @ValidateIf((dto: InsurerAnswerDto) => dto.outcome === 'issued')
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9][A-Z0-9-]{4,39}$/, {
    message: 'policyNumber must be the policy number the insurer issued, like POL-7781-2291',
  })
  policyNumber?: string;

  @ValidateIf((dto: InsurerAnswerDto) => dto.outcome === 'issued')
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be the start date the insurer confirmed' })
  startDate?: string;

  @Transform(trim)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]{3,59}$/, {
    message: "insurerReference must be the reference on the insurer's message",
  })
  insurerReference!: string;

  @ValidateIf((dto: InsurerAnswerDto) => dto.outcome === 'declined')
  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'Say why, in plain language. The customer sees this.' })
  @MaxLength(300)
  reason?: string;
}
