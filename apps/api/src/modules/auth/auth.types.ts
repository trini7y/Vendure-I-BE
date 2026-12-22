import type { AdminRole } from '@vpi/shared';

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  partnerId: string | null;
  twoFactorEnabled: boolean;
}

declare module 'express' {
  interface Request {
    admin?: AuthenticatedAdmin;
  }
}
