import { IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { ADMIN_ROLES, type AdminRole } from '@vpi/shared';

export class UpdateAdminUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsIn(ADMIN_ROLES, { message: `Role must be one of: ${ADMIN_ROLES.join(', ')}` })
  role?: AdminRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
