import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  APPROVAL_KINDS,
  APPROVAL_STATUSES,
  type ApprovalKind,
  type ApprovalStatus,
} from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { UpdateProductDto } from '../../products/dto/update-product.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateApprovalDto {
  @IsIn(APPROVAL_KINDS)
  kind!: ApprovalKind;

  /** The order line or product the change is for. */
  @IsUUID()
  entityId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'Say why, in plain language. It is recorded with your name.' })
  @MaxLength(300)
  reason!: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]{3,59}$/, {
    message: 'partnerReference must be the reference from the insurer or collection partner',
  })
  partnerReference?: string;

  /** For a refund: the amount to return, in kobo. It must match what was paid for the line. */
  @IsOptional()
  @IsInt()
  @Min(0)
  amountMinor?: number;

  /** The name of the document backing the request, such as the insurer's decline notice. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  evidence?: string;

  /** For a product change: the fields to change, as the product edit takes them. */
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateProductDto)
  changes?: UpdateProductDto;
}

export class DecideApprovalDto {
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'Add a comment. It is recorded in the audit trail.' })
  @MaxLength(300)
  note!: string;
}

export class QueryApprovalsDto extends PaginationDto {
  @IsOptional()
  @IsIn(APPROVAL_STATUSES)
  status?: ApprovalStatus;

  @IsOptional()
  @IsIn(APPROVAL_KINDS)
  kind?: ApprovalKind;

  @IsOptional()
  @IsIn(['order_line', 'product'])
  entityType?: 'order_line' | 'product';

  @IsOptional()
  @IsUUID()
  entityId?: string;
}
