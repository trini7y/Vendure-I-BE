import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Request } from 'express';
import { AppConfig } from '../../config/config.module';
import { Customer } from '../../db/entities';

export interface CustomerTokenPayload {
  sub: string;
  email: string;
  kind: 'customer';
  ver?: number;
}

export interface AuthenticatedCustomer {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  accountType: string;
  companyName: string | null;
}

declare module 'express' {
  interface Request {
    customer?: AuthenticatedCustomer;
  }
}

@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;
    const [scheme, token] = header ? header.split(' ') : [];

    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    let payload: CustomerTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<CustomerTokenPayload>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (payload.kind !== 'customer') {
      throw new UnauthorizedException('Invalid customer token');
    }

    const customer = await this.customers.findOne({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        accountType: true,
        companyName: true,
        emailVerifiedAt: true,
        sessionVersion: true,
      },
    });

    if (!customer || !customer.emailVerifiedAt || payload.ver !== customer.sessionVersion) {
      throw new UnauthorizedException('Your session has ended. Sign in again.');
    }

    request.customer = {
      id: customer.id,
      email: customer.email,
      firstName: customer.firstName,
      lastName: customer.lastName,
      phone: customer.phone,
      accountType: customer.accountType,
      companyName: customer.companyName,
    };
    return true;
  }
}
