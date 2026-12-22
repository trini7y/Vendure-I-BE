import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { customerPolicyView } from './policy-view';
import { documentView } from '../policies/policy-documents.service';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { AppConfig } from '../../config/config.module';
import {
  Claim,
  Customer,
  CustomerEmailVerification,
  jsonColumn,
  Policy,
  PolicyDocument,
  Subscription,
  Transaction,
  type PendingCustomerProfile,
} from '../../db/entities';
import { Mailer } from '../../integrations/notifications/notification.interfaces';
import { PasswordService } from '../auth/password.service';
import type {
  CustomerLoginDto,
  CustomerSignupDto,
  ResendVerificationDto,
  VerifyEmailDto,
} from './dto/customer-auth.dto';

export interface CustomerSessionResult {
  customer: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    phone: string | null;
    accountType: string;
    companyName: string | null;
  };
  accessToken: string;
}

export interface VerificationPending {
  verificationRequired: true;
  email: string;
}

const CODE_TTL_MS = 15 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60_000;
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const INVALID_CODE = 'That code is not right or has expired. Request a new one and try again.';

@Injectable()
export class CustomerAuthService {
  private readonly logger = new Logger(CustomerAuthService.name);

  constructor(
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(CustomerEmailVerification)
    private readonly verifications: Repository<CustomerEmailVerification>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(PolicyDocument) private readonly policyDocuments: Repository<PolicyDocument>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Claim) private readonly claims: Repository<Claim>,
    private readonly passwords: PasswordService,
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
    private readonly mailer: Mailer,
  ) {}

  async signup(dto: CustomerSignupDto): Promise<VerificationPending> {
    const existing = await this.customers.findOne({ where: { email: dto.email } });

    if (existing?.passwordHash && existing.emailVerifiedAt) {
      throw new ConflictException('An account with that email already exists');
    }

    const customer =
      existing ??
      (await this.customers.save(
        this.customers.create({
          email: dto.email,
          accountType: dto.accountType ?? 'individual',
        }),
      ));

    await this.startVerification(customer, {
      pendingPasswordHash: await this.passwords.hash(dto.password),
      pendingProfile: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        accountType: dto.accountType,
        companyName: dto.companyName,
      },
    });

    return { verificationRequired: true, email: customer.email };
  }

  async login(dto: CustomerLoginDto): Promise<CustomerSessionResult> {
    const customer = await this.customers.findOne({ where: { email: dto.email } });
    if (!customer || !customer.passwordHash) {
      await this.passwords.burnVerifyTime(dto.password);
      throw new UnauthorizedException('Email or password is not right');
    }

    const valid = await this.passwords.verify(customer.passwordHash, dto.password);
    if (!valid) {
      throw new UnauthorizedException('Email or password is not right');
    }

    if (!customer.emailVerifiedAt) {
      await this.startVerification(customer, { pendingPasswordHash: null, pendingProfile: {} });
      throw new ForbiddenException({
        statusCode: 403,
        code: 'email_unverified',
        message: 'Confirm your email address. We have sent you a 6-digit code.',
      });
    }

    return this.issueSession(customer);
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<CustomerSessionResult> {
    const customer = await this.customers.findOne({ where: { email: dto.email } });
    if (!customer) throw new BadRequestException(INVALID_CODE);

    const pending = await this.verifications.findOne({
      where: { customerId: customer.id, consumedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });

    if (!pending || pending.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(INVALID_CODE);
    }

    const claimed = await this.verifications
      .createQueryBuilder()
      .update()
      .set({ attempts: () => 'attempts + 1' })
      .where('id = :id AND attempts < :max AND consumed_at IS NULL', {
        id: pending.id,
        max: MAX_CODE_ATTEMPTS,
      })
      .execute();

    if (!claimed.affected) throw new BadRequestException(INVALID_CODE);

    if (!this.codeMatches(pending.codeHash, customer.id, dto.code)) {
      throw new BadRequestException(INVALID_CODE);
    }

    const consumed = await this.verifications.update(
      { id: pending.id, consumedAt: IsNull() },
      { consumedAt: new Date() },
    );
    if (!consumed.affected) throw new BadRequestException(INVALID_CODE);

    const profile = pending.pendingProfile ?? {};
    await this.customers.update(
      { id: customer.id },
      {
        emailVerifiedAt: customer.emailVerifiedAt ?? new Date(),
        passwordHash: pending.pendingPasswordHash ?? customer.passwordHash,
        firstName: profile.firstName ?? customer.firstName,
        lastName: profile.lastName ?? customer.lastName,
        phone: profile.phone ?? customer.phone,
        companyName: profile.companyName ?? customer.companyName,
        accountType: (profile.accountType as Customer['accountType']) ?? customer.accountType,
      },
    );
    await this.customers.increment({ id: customer.id }, 'sessionVersion', 1);

    const verified = await this.customers.findOneByOrFail({ id: customer.id });

    if (!verified.passwordHash) throw new BadRequestException(INVALID_CODE);

    this.logger.log(`Customer email verified: ${verified.email}`);
    return this.issueSession(verified);
  }

  async resendVerification(dto: ResendVerificationDto): Promise<{ sent: true }> {
    const customer = await this.customers.findOne({ where: { email: dto.email } });
    if (!customer) return { sent: true };

    const latest = await this.verifications.findOne({
      where: { customerId: customer.id, consumedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });

    if (latest && Date.now() - latest.createdAt.getTime() >= RESEND_COOLDOWN_MS) {
      await this.startVerification(customer, {
        pendingPasswordHash: latest.pendingPasswordHash,
        pendingProfile: latest.pendingProfile,
      });
    }

    return { sent: true };
  }

  async logout(customerId: string): Promise<void> {
    await this.customers.increment({ id: customerId }, 'sessionVersion', 1);
  }

  async me(customerId: string) {
    const [customer, policies, subscriptions, transactions, claims] = await Promise.all([
      this.customers.findOneOrFail({
        where: { id: customerId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          accountType: true,
          companyName: true,
          kyc: true,
          emailVerifiedAt: true,
          phoneVerifiedAt: true,
          createdAt: true,
        },
      }),
      this.policies.find({
        where: { customerId },
        relations: { product: { partner: true }, partner: true },
        order: { createdAt: 'DESC' },
      }),
      this.subscriptions.find({ where: { customerId }, order: { createdAt: 'DESC' } }),
      this.transactions.find({ where: { customerId }, order: { createdAt: 'DESC' } }),
      this.claims.find({ where: { customerId }, order: { createdAt: 'DESC' } }),
    ]);

    const documents = policies.length
      ? await this.policyDocuments.find({
          where: { policyId: In(policies.map((p) => p.id)) },
          order: { createdAt: 'ASC' },
        })
      : [];
    const views = policies.map((p) =>
      customerPolicyView(p, documents.filter((d) => d.policyId === p.id).map(documentView)),
    );

    return { customer, policies: views, subscriptions, transactions, claims };
  }

  private async startVerification(
    customer: Customer,
    pending: { pendingPasswordHash: string | null; pendingProfile: PendingCustomerProfile },
  ): Promise<void> {
    await this.verifications.update(
      { customerId: customer.id, consumedAt: IsNull() },
      { consumedAt: new Date() },
    );
    await this.verifications.delete({ expiresAt: LessThan(new Date(Date.now() - 86_400_000)) });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.verifications.insert({
      customerId: customer.id,
      codeHash: this.hashCode(customer.id, code),
      pendingPasswordHash: pending.pendingPasswordHash,
      pendingProfile: jsonColumn(pending.pendingProfile),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });

    try {
      await this.mailer.send({
        to: customer.email,
        subject: 'Your VPI verification code',
        body:
          `Your verification code is ${code}.\n\n` +
          'It expires in 15 minutes. If you did not try to create an account or sign in, ' +
          'you can ignore this email; nothing changes until the code is entered.\n',
      });
    } catch (error) {
      this.logger.warn(
        `Failed to send a verification code to ${customer.email}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private hashCode(customerId: string, code: string): string {
    return createHmac('sha256', this.config.get('JWT_REFRESH_SECRET'))
      .update(`customer-email-verification:${customerId}:${code}`)
      .digest('hex');
  }

  private codeMatches(storedHash: string, customerId: string, code: string): boolean {
    const expected = Buffer.from(storedHash, 'hex');
    const actual = Buffer.from(this.hashCode(customerId, code), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private async issueSession(customer: Customer): Promise<CustomerSessionResult> {
    const accessToken = await this.jwt.signAsync(
      {
        sub: customer.id,
        email: customer.email,
        kind: 'customer',
        ver: customer.sessionVersion,
      },
      {
        secret: this.config.get('JWT_ACCESS_SECRET'),
        algorithm: 'HS256',
        expiresIn: SESSION_TTL_SECONDS,
      },
    );

    return {
      customer: {
        id: customer.id,
        email: customer.email,
        firstName: customer.firstName,
        lastName: customer.lastName,
        phone: customer.phone,
        accountType: customer.accountType,
        companyName: customer.companyName,
      },
      accessToken,
    };
  }
}
