import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Customer,
  jsonColumn,
  Product,
  Subscription,
  SubscriptionPlan,
  Transaction,
} from '../../db/entities';
import { PaymentProvider } from '../../integrations/payments/payment-provider.interface';
import { ActivityService } from '../../common/activity/activity.service';
import { generateReference } from '../../common/utils/reference';
import { AppConfig } from '../../config/config.module';
import type { CheckoutDto } from './dto/checkout.dto';

export interface CheckoutResult {
  reference: string;
  amountMinor: number;
  currency: string;
  redirectUrl: string;
  provider: string;
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    private readonly provider: PaymentProvider,
    private readonly activity: ActivityService,
    private readonly config: AppConfig,
  ) {}

  async start(dto: CheckoutDto): Promise<CheckoutResult> {
    const product = await this.products.findOne({
      where: { slug: dto.productSlug, status: 'published' },
    });

    if (!product) {
      throw new NotFoundException('That product is not available');
    }

    if (product.fulfilmentType === 'external_link') {
      throw new BadRequestException('This product is not sold through the platform');
    }

    this.allowedCallbackUrl(dto.callbackUrl);

    const customerId = await this.resolveCustomer(dto.customer, dto.details);

    return product.fulfilmentType === 'subscription'
      ? this.startSubscription(product, dto, customerId)
      : this.startPolicyPurchase(product, dto, customerId);
  }

  private async startSubscription(
    product: Product,
    dto: CheckoutDto,
    customerId: string,
  ): Promise<CheckoutResult> {
    if (!dto.planId) {
      throw new BadRequestException('planId is required for a subscription product');
    }

    const plan = await this.plans.findOne({
      where: { id: dto.planId, productId: product.id, isActive: true },
    });

    if (!plan) {
      throw new BadRequestException('That plan does not belong to this product, or is not active');
    }

    const subscription = await this.subscriptions.save(
      this.subscriptions.create({
        reference: generateReference('SUB'),
        customerId,
        productId: product.id,
        planId: plan.id,
        status: 'pending',
        activationStatus: 'pending',
      }),
    );

    return this.createTransaction({
      customerId,
      purpose: 'subscription',
      subscriptionId: subscription.id,
      productId: product.id,
      planId: plan.id,
      amountMinor: plan.priceMinor,
      currency: plan.currency,
      description: `${product.title} — ${plan.name}`,
      dto,
    });
  }

  private async startPolicyPurchase(
    product: Product,
    dto: CheckoutDto,
    customerId: string,
  ): Promise<CheckoutResult> {
    if (product.priceMinor === null) {
      throw new BadRequestException('This product has no price set');
    }

    return this.createTransaction({
      customerId,
      purpose: 'policy',
      productId: product.id,
      amountMinor: product.priceMinor,
      currency: product.currency,
      description: product.title,
      dto,
    });
  }

  private async createTransaction(input: {
    customerId: string;
    purpose: 'subscription' | 'policy';
    subscriptionId?: string;
    productId: string;
    planId?: string;
    amountMinor: number;
    currency: string;
    description: string;
    dto: CheckoutDto;
  }): Promise<CheckoutResult> {
    const reference = generateReference('TXN');
    const customer = await this.customers.findOneOrFail({ where: { id: input.customerId } });

    const initialised = await this.provider.initializePayment({
      reference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      customerEmail: customer.email,
      customerName: [customer.firstName, customer.lastName].filter(Boolean).join(' ') || undefined,
      description: input.description,
      callbackUrl: this.allowedCallbackUrl(input.dto.callbackUrl),
      metadata: { purpose: input.purpose, productId: input.productId },
    });

    await this.transactions.insert({
      reference,
      customerId: input.customerId,
      purpose: input.purpose,
      subscriptionId: input.subscriptionId ?? null,
      productId: input.productId,
      planId: input.planId ?? null,
      amountMinor: input.amountMinor,
      currency: input.currency as Transaction['currency'],
      paymentStatus: 'pending',
      provider: this.provider.name,
      providerReference: initialised.providerReference,
      providerPayload: input.dto.details
        ? jsonColumn({ checkoutDetails: input.dto.details })
        : null,
    });

    await this.activity.record({
      actorType: 'customer',
      action: 'checkout.started',
      entityType: 'transaction',
      summary: `${customer.email} started a payment for ${input.description}`,
      metadata: { reference, amountMinor: input.amountMinor, currency: input.currency },
    });

    this.logger.log(`Checkout ${reference} started for ${customer.email}`);

    return {
      reference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      redirectUrl: initialised.redirectUrl,
      provider: this.provider.name,
    };
  }

  allowedCallbackUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;

    if (/^\/(?![\/\\])/.test(url)) return url;

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('callbackUrl must be a path or an absolute URL');
    }

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      !this.config.get('CORS_ORIGINS').includes(parsed.origin)
    ) {
      throw new BadRequestException('callbackUrl must point to an allowed site');
    }

    return url;
  }

  async resolveCustomer(
    input: CheckoutDto['customer'],
    details?: Record<string, unknown>,
  ): Promise<string> {
    const dto = { customer: input, details };
    const existing = await this.customers.findOne({ where: { email: dto.customer.email } });

    if (existing) {
      await this.customers.update(
        { id: existing.id },
        {
          phone: existing.phone ?? dto.customer.phone ?? null,
          firstName: existing.firstName ?? dto.customer.firstName ?? null,
          lastName: existing.lastName ?? dto.customer.lastName ?? null,
          companyName: existing.companyName ?? dto.customer.companyName ?? null,
          kyc: jsonColumn(dto.details ? { ...dto.details, ...existing.kyc } : existing.kyc),
        },
      );

      return existing.id;
    }

    const created = await this.customers.save(
      this.customers.create({
        email: dto.customer.email,
        phone: dto.customer.phone ?? null,
        firstName: dto.customer.firstName ?? null,
        lastName: dto.customer.lastName ?? null,
        companyName: dto.customer.companyName ?? null,
        accountType: dto.customer.accountType ?? 'individual',
        kyc: dto.details ?? {},
      }),
    );

    return created.id;
  }
}
