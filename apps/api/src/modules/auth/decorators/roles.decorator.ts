import { SetMetadata } from '@nestjs/common';
import { ADMIN_ROLES, type AdminRole } from '@vpi/shared';

export const ROLES_KEY = 'vpi:roles';

export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);

export const AnyAdmin = () => Roles(...ADMIN_ROLES);
