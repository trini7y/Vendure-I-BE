import { SetMetadata } from '@nestjs/common';
import type { AdminRole } from '@vpi/shared';

export const ROLES_KEY = 'vpi:roles';

export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);
