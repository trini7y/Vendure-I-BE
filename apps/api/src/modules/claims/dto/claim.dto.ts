import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  Matches,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import {
  CLAIM_DECISION_OUTCOMES,
  CLAIM_HANDOFF_CHANNELS,
  CLAIM_STATUSES,
  type ClaimDecisionOutcome,
  type ClaimHandoffChannel,
  type ClaimStatus,
} from '@vpi/shared';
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

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class InsurerAcknowledgedDto {
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9/-]{3,59}$/, { message: 'Enter the claim reference the insurer gave' })
  insurerReference!: string;
}

export class ClaimDecisionDto {
  @IsIn(CLAIM_DECISION_OUTCOMES, { message: `outcome must be one of: ${CLAIM_DECISION_OUTCOMES.join(', ')}` })
  outcome!: ClaimDecisionOutcome;

  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'Say what the insurer decided, in plain language' })
  @MaxLength(1000)
  note!: string;
}

export class ClaimMessageDto {
  @IsIn(['staff', 'note'], { message: 'kind must be staff or note' })
  kind!: 'staff' | 'note';

  @Transform(trim)
  @IsString()
  @MinLength(5, { message: 'Write the message' })
  @MaxLength(2000)
  body!: string;
}

export class ClaimEvidenceRequestDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one document' })
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(80, { each: true })
  items!: string[];

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate must be a date like 2026-01-31' })
  @IsDateString({ strict: true }, { message: 'dueDate must be a real date' })
  dueDate!: string;
}

export class HandoffRetryDto {
  @IsIn(CLAIM_HANDOFF_CHANNELS, { message: `channel must be one of: ${CLAIM_HANDOFF_CHANNELS.join(', ')}` })
  channel!: ClaimHandoffChannel;
}
