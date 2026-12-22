import { IsUUID, ValidateIf, IsBoolean, IsEmail, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ADMIN_ROLES, type AdminRole } from '@vpi/shared';

export class CreateAdminUserDto {
  @IsEmail({}, { message: 'A valid email address is required' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  @MinLength(12, { message: 'Password must be at least 12 characters' })
  password!: string;

  @IsIn(ADMIN_ROLES, { message: `Role must be one of: ${ADMIN_ROLES.join(', ')}` })
  role!: AdminRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4', { message: 'partnerId must be an insurance partner id' })
  partnerId?: string | null;
}
