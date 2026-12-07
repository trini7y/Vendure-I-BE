import {
  IsDateString,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CLAIM_STATUSES, type ClaimStatus } from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class CreateClaimDto {
  @IsString()
  @MinLength(1, { message: 'A policy number is required' })
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  policyNumber!: string;

  @IsString()
  @MinLength(10, { message: 'Please describe what happened, in at least 10 characters' })
  @MaxLength(5000)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  claimantName?: string;

  @IsOptional()
  @IsEmail({}, { message: 'claimantEmail must be a valid email address' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  claimantEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  claimantPhone?: string;
}

export class QueryClaimsDto extends PaginationDto {
  @IsOptional()
  @IsIn(CLAIM_STATUSES)
  status?: ClaimStatus;

  @IsOptional()
  @IsString()
  openOnly?: string;

  @IsOptional()
  @IsUUID()
  partnerId?: string;

  @IsOptional()
  @IsUUID()
  assignedAdminId?: string;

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

export class UpdateClaimStatusDto {
  @IsIn(CLAIM_STATUSES, { message: `status must be one of: ${CLAIM_STATUSES.join(', ')}` })
  status!: ClaimStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class RouteClaimDto {
  @IsUUID('4', { message: 'partnerId must be an insurance partner id' })
  partnerId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class AssignClaimDto {
  @IsOptional()
  @IsUUID()
  adminUserId?: string | null;
}
