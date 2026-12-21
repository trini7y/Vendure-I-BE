import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  Customer,
  Order,
  OrderLine,
  Product,
  Quote,
  Subscription,
  SubscriptionPlan,
  Transaction,
} from '../../db/entities';
import { PaymentProvider } from '../../integrations/payments/payment-provider.interface';
import { ActivityService } from '../../common/activity/activity.service';
import { generateReference } from '../../common/utils/reference';
import { paginate } from '../../common/dto/pagination.dto';
import { CheckoutService } from '../payments/checkout.service';
import type { CreateOrderDto } from './dto/quote.dto';
import { instalments } from './rating';
import { QuotesService } from './quotes.service';

export interface OrderLineView {
  id: string | null;
  kind: OrderLine['kind'];
  productSlug: string;
  productTitle: string | null;
  insurer: string | null;
  description: string;
  quoteReference: string | null;
  months: number | null;
  payPlan: OrderLine['payPlan'];
  premiumMinor: number;
  instalmentCount: number;
  instalmentMinor: number;
  totalMinor: number;
  todayMinor: number;
  startDate: string | null;
  status: OrderLine['status'];
  policyNumber: string | null;
  policyId: string | null;
  declineReason: string | null;
  updatedAt: Date | null;
}

export interface OrderView {
  reference: string;
  status: Order['status'];
  currency: string;
  totalTodayMinor: number;
  clientReference: string | null;
  invoiceNumber: string;
  receiptNumber: string | null;
  paidAt: Date | null;
  createdAt: Date;
  /** The latest payment taken for the order, as the payment partner reported it. */
  payment: {
    reference: string;
    status: Transaction['paymentStatus'];
    provider: string;
    paidAt: Date | null;
  } | null;
  lines: OrderLineView[];
}

export interface StartedOrder extends OrderView {
  transactionReference: string;
  redirectUrl: string;
  provider: string;
}

type DraftLine = Omit<
  OrderLine,
  'id' | 'orderId' | 'order' | 'product' | 'quote' | 'plan' | 'policy' | 'subscription' | 'createdAt' | 'updatedAt'
> & {
  productSlug: string;
  quoteReference: string | null;
  currency: string;
  policyNumber?: string | null;
  id?: string;
  productTitle?: string;
  insurer?: string | null;
  updatedAt?: Date;
};

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly db: DataSource,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    private readonly quotes: QuotesService,
    private readonly checkout: CheckoutService,
    private readonly provider: PaymentProvider,
    private readonly activity: ActivityService,
  ) {}

  /**
   * One order for everything in the cart, paid in one payment. Every amount is worked out here from the answers
   * and the live plans; if what the website showed differs, the order is refused so the customer sees the change.
   */
  async create(dto: CreateOrderDto): Promise<StartedOrder> {
    const subscriptionLines = dto.subscriptions ?? [];

    if (!dto.lines.length && !subscriptionLines.length) {
      throw new BadRequestException('An order needs at least one item');
    }

    const callbackUrl = this.checkout.allowedCallbackUrl(dto.callbackUrl);
    const customerId = await this.checkout.resolveCustomer(dto.customer);
    const buyer = { id: customerId, email: dto.customer.email };

    const { order, lines } = await this.db.transaction(async (manager) => {
      const drafts: DraftLine[] = [];

      for (const [index, line] of dto.lines.entries()) {
        const { quote, product } = line.quoteReference
          ? await this.quotes.takePriced(line.quoteReference, line.productSlug, buyer, manager)
          : await this.quotes.price(line, customerId, manager);

        if (quote.result !== 'quote') {
          throw new ConflictException({
            message: `${product.title} cannot be bought online with these answers`,
            code: quote.result === 'review' ? 'needs_review' : 'declined',
            line: index,
            reason: quote.reason,
          });
        }

        const length = quote.lengths.find((l) => l.months === line.months);

        if (!length) {
          throw new BadRequestException(`${product.title} is not sold for ${line.months} months`);
        }

        if (!quote.payPlans.includes(line.pay)) {
          throw new BadRequestException(`${product.title} cannot be paid that way`);
        }

        const plan = instalments(length.amountMinor, line.pay);

        if (line.expectedTodayMinor !== undefined && line.expectedTodayMinor !== plan.today) {
          throw new ConflictException({
            message: `The price of ${product.title} has changed`,
            code: 'price_changed',
            line: index,
            todayMinor: plan.today,
          });
        }

        await manager
          .getRepository(Quote)
          .update({ id: quote.id }, { status: 'ordered', customerId, startDate: quote.startDate });

        drafts.push({
          kind: 'policy',
          productId: product.id,
          productSlug: product.slug,
          quoteId: quote.id,
          quoteReference: quote.reference,
          planId: null,
          description: `${product.title}: ${quote.summary}`.slice(0, 500),
          months: line.months,
          payPlan: line.pay,
          premiumMinor: length.amountMinor,
          instalmentCount: plan.count,
          instalmentMinor: plan.each,
          totalMinor: plan.total,
          todayMinor: plan.today,
          startDate: quote.startDate,
          status: 'pending',
          policyId: null,
          subscriptionId: null,
          fulfilmentError: null,
          insurerReference: null,
          declineReason: null,
          chasedAt: null,
          decidedAt: null,
          currency: product.currency,
        });
      }

      for (const line of subscriptionLines) {
        const product = await manager.getRepository(Product).findOne({
          where: { slug: line.productSlug, status: 'published' },
        });

        if (!product || product.fulfilmentType !== 'subscription') {
          throw new NotFoundException(`"${line.productSlug}" is not available as a subscription`);
        }

        const plan = await manager.getRepository(SubscriptionPlan).findOne({
          where: { id: line.planId, productId: product.id, isActive: true },
        });

        if (!plan) {
          throw new BadRequestException(
            `That plan does not belong to ${product.title}, or is not active`,
          );
        }

        const subscriptions = manager.getRepository(Subscription);
        const subscription = await subscriptions.save(
          subscriptions.create({
            reference: generateReference('SUB'),
            customerId,
            productId: product.id,
            planId: plan.id,
            status: 'pending',
            activationStatus: 'pending',
          }),
        );

        drafts.push({
          kind: 'subscription',
          productId: product.id,
          productSlug: product.slug,
          quoteId: null,
          quoteReference: null,
          planId: plan.id,
          description: `${product.title}: ${plan.name}`.slice(0, 500),
          months: null,
          payPlan: null,
          premiumMinor: plan.priceMinor,
          instalmentCount: 1,
          instalmentMinor: plan.priceMinor,
          totalMinor: plan.priceMinor,
          todayMinor: plan.priceMinor,
          startDate: null,
          status: 'pending',
          policyId: null,
          subscriptionId: subscription.id,
          fulfilmentError: null,
          insurerReference: null,
          declineReason: null,
          chasedAt: null,
          decidedAt: null,
          currency: plan.currency,
        });
      }

      const currency = drafts[0].currency;

      if (drafts.some((d) => d.currency !== currency)) {
        throw new BadRequestException('Items in different currencies must be bought separately');
      }

      const totalTodayMinor = drafts.reduce((sum, d) => sum + d.todayMinor, 0);

      if (totalTodayMinor <= 0) {
        throw new BadRequestException('There is nothing to pay for in this order');
      }

      const orders = manager.getRepository(Order);
      const order = await orders.save(
        orders.create({
          reference: generateReference('ORD', 8),
          customerId,
          status: 'pending_payment',
          currency: currency as Order['currency'],
          totalTodayMinor,
          contact: {
            name: dto.contact?.name,
            organisation: dto.contact?.organisation ?? dto.customer.companyName ?? null,
            email: dto.customer.email,
            phone: dto.contact?.phone ?? dto.customer.phone ?? null,
          },
          clientReference: dto.clientReference ?? null,
        }),
      );

      const lineRepo = manager.getRepository(OrderLine);
      await lineRepo.insert(
        drafts.map(({ productSlug: _slug, quoteReference: _ref, currency: _cur, policyNumber: _no, ...d }) => ({
          ...d,
          orderId: order.id,
        })),
      );

      return { order, lines: drafts };
    });

    const customer = await this.customers.findOneOrFail({ where: { id: customerId } });
    const reference = generateReference('TXN');
    const description =
      lines.length === 1 ? lines[0].description : `Order ${order.reference} (${lines.length} items)`;

    let initialised: Awaited<ReturnType<PaymentProvider['initializePayment']>>;
    try {
      initialised = await this.provider.initializePayment({
        reference,
        amountMinor: order.totalTodayMinor,
        currency: order.currency,
        customerEmail: customer.email,
        customerName:
          [customer.firstName, customer.lastName].filter(Boolean).join(' ') || undefined,
        description: description.slice(0, 200),
        callbackUrl,
        metadata: { purpose: 'order', orderReference: order.reference },
      });
    } catch (error) {
      await this.orders.update({ id: order.id }, { status: 'cancelled' });
      throw error;
    }

    await this.transactions.insert({
      reference,
      customerId,
      purpose: 'order',
      orderId: order.id,
      amountMinor: order.totalTodayMinor,
      currency: order.currency,
      paymentStatus: 'pending',
      provider: this.provider.name,
      providerReference: initialised.providerReference,
    });

    await this.activity.record({
      actorType: 'customer',
      action: 'order.started',
      entityType: 'order',
      entityId: order.id,
      summary: `${customer.email} started order ${order.reference} (${lines.length} item${lines.length === 1 ? '' : 's'})`,
      metadata: { reference: order.reference, transaction: reference, amountMinor: order.totalTodayMinor },
    });

    this.logger.log(`Order ${order.reference} started for ${customer.email}`);

    return {
      ...orderView(order, lines),
      transactionReference: reference,
      redirectUrl: initialised.redirectUrl,
      provider: this.provider.name,
    };
  }

  async findForCustomer(reference: string, customerId: string): Promise<OrderView> {
    const order = await this.orders.findOne({ where: { reference, customerId } });
    if (!order) throw new NotFoundException('Order not found');
    const [view] = await this.views([order]);
    return view;
  }

  /** The customer's orders, newest first. Orders never paid for and given up on are left out after a day. */
  async listForCustomer(customerId: string, page: number, limit: number) {
    const [orders, total] = await this.orders
      .createQueryBuilder('o')
      .where('o.customerId = :customerId', { customerId })
      .andWhere(
        "not (o.status in ('cancelled', 'pending_payment') and o.createdAt < now() - interval '1 day')",
      )
      .orderBy('o.createdAt', 'DESC')
      .take(limit)
      .skip((page - 1) * limit)
      .getManyAndCount();
    return paginate(await this.views(orders), total, page, limit);
  }

  private async views(orders: Order[]): Promise<OrderView[]> {
    if (!orders.length) return [];
    const ids = orders.map((o) => o.id);

    const lines = await this.db.getRepository(OrderLine).find({
      where: { orderId: In(ids) },
      relations: { product: { partner: true }, quote: true, policy: true },
      order: { createdAt: 'ASC' },
    });

    const payments = await this.transactions
      .createQueryBuilder('t')
      .distinctOn(['t.orderId'])
      .where('t.orderId in (:...ids)', { ids })
      .orderBy('t.orderId')
      .addOrderBy('t.createdAt', 'DESC')
      .getMany();

    return orders.map((order) => {
      const payment = payments.find((t) => t.orderId === order.id);
      return {
        ...orderView(
          order,
          lines
            .filter((l) => l.orderId === order.id)
            .map((l) => ({
              ...l,
              productSlug: l.product.slug,
              productTitle: l.product.title,
              insurer: l.kind === 'subscription' ? null : (l.product.partner?.name ?? null),
              quoteReference: l.quote?.reference ?? null,
              currency: order.currency,
              policyNumber: l.policy?.policyNumber ?? null,
            })),
        ),
        payment: payment
          ? { reference: payment.reference, status: payment.paymentStatus, provider: payment.provider, paidAt: payment.paidAt }
          : null,
      };
    });
  }
}

function orderView(order: Order, lines: DraftLine[]): OrderView {
  return {
    reference: order.reference,
    status: order.status,
    currency: order.currency,
    totalTodayMinor: order.totalTodayMinor,
    clientReference: order.clientReference,
    invoiceNumber: order.invoiceNumber,
    receiptNumber: order.receiptNumber,
    paidAt: order.paidAt,
    createdAt: order.createdAt,
    payment: null,
    lines: lines.map((l) => ({
      id: l.id ?? null,
      kind: l.kind,
      productSlug: l.productSlug,
      productTitle: l.productTitle ?? null,
      insurer: l.insurer ?? null,
      description: l.description,
      quoteReference: l.quoteReference,
      months: l.months,
      payPlan: l.payPlan,
      premiumMinor: l.premiumMinor,
      instalmentCount: l.instalmentCount,
      instalmentMinor: l.instalmentMinor,
      totalMinor: l.totalMinor,
      todayMinor: l.todayMinor,
      startDate: l.startDate,
      status: l.status,
      policyNumber: l.policyNumber ?? null,
      policyId: l.policyId,
      declineReason: l.declineReason,
      updatedAt: l.updatedAt ?? null,
    })),
  };
}
