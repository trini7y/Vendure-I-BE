import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { POLICY_DOCUMENT_KINDS, type PolicyDocumentKind } from '../../../db/entities';

export class UploadPolicyDocumentDto {
  @IsIn(POLICY_DOCUMENT_KINDS)
  kind!: PolicyDocumentKind;

  /** What the holder sees. Defaults to the kind's own name, such as "Policy schedule". */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value))
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  @Matches(/^[\p{L}\p{N} .,'()&/-]+$/u, { message: 'name may use letters, numbers, spaces and . , \' ( ) & / -' })
  name?: string;
}
