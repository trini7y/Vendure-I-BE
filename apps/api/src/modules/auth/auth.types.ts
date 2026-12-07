import type { AdminRole } from '@vpi/shared';

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
}

declare module 'express' {
  interface Request {
    admin?: AuthenticatedAdmin;
  }
}
