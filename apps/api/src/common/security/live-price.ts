import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedAdmin } from '../../modules/auth/auth.types';

const PRICE_APPROVERS = new Set(['super_admin', 'approver']);

export function assertMayChangeLivePrice(admin: AuthenticatedAdmin): void {
  if (!PRICE_APPROVERS.has(admin.role)) {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'approval_required',
      message: 'This product is live. An approver has to make price changes to it.',
    });
  }
}
