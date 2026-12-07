import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository, type SelectQueryBuilder } from 'typeorm';
import { Subscription, Transaction } from '../../db/entities';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { ActivityService } from '../../common/activity/activity.service';
import { FULFIL_PAYMENT_JOB, PAYMENTS_QUEUE, type FulfilPaymentJob } from '../../jobs/queues';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import type { QuerySubscriptionsDto } from './dto/query-subscriptions.dto';

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    private readonly activity: ActivityService,
    @InjectQueue(PAYMENTS_QUEUE) private readonly queue: Queue<FulfilPaymentJob>,
  ) {}

  async list(query: QuerySubscriptionsDto): Promise<Paginated<Record<string, unknown>>> {
    const [rows, total] = await this.applyFilters(this.baseQuery(), query)
      .orderBy('subscription.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    return paginate(rows.map((row) => this.toView(row)), total, query.page, query.limit);
  }

  async findById(id: string) {
    const row = await this.baseQuery().andWhere('subscription.id = :id', { id }).getOne();

    if (!row) throw new NotFoundException('Subscription not found');

    const payments = await this.transactions.find({
      where: { subscriptionId: id },
      select: {
        id: true,
        reference: true,
        amountMinor: true,
        currency: true,
        paymentStatus: true,
        provider: true,
        paidAt: true,
        createdAt: true,
      },
      order: { createdAt: 'DESC' },
    });

    return { ...this.toView(row), transactions: payments };
  }

  async activationBreakdown(): Promise<Record<string, number>> {
    const rows = await this.subscriptions
      .createQueryBuilder('subscription')
      .select('subscription.activation_status', 'activationStatus')
      .addSelect('count(*)::int', 'total')
      .groupBy('subscription.activation_status')
      .getRawMany<{ activationStatus: string; total: number }>();

    return Object.fromEntries(rows.map((row) => [row.activationStatus, row.total]));
  }

  async retryActivation(id: string, admin: AuthenticatedAdmin) {
    const subscription = await this.subscriptions.findOne({ where: { id } });

    if (!subscription) throw new NotFoundException('Subscription not found');

    if (subscription.activationStatus === 'activated') {
      throw new BadRequestException('That subscription is already activated');
    }

    const payment = await this.transactions.findOne({
      where: { subscriptionId: id, paymentStatus: 'paid' },
    });

    if (!payment) {
      throw new BadRequestException(
        'That subscription has no confirmed payment, so there is nothing to activate',
      );
    }

    await this.queue.add(
      FULFIL_PAYMENT_JOB,
      { retryTransactionId: payment.id },
      {
        jobId: `retry__${id}__${Date.now()}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 86_400, count: 100 },
        removeOnFail: false,
      },
    );

    await this.activity.record({
      admin,
      action: 'subscription.activation_retried',
      entityType: 'subscription',
      entityId: id,
      summary: `Re-queued activation for ${subscription.reference}`,
    });

    this.logger.log(`Re-queued activation for ${subscription.reference}`);

    return { queued: true, subscriptionReference: subscription.reference };
  }

  private applyFilters(
    qb: SelectQueryBuilder<Subscription>,
    query: QuerySubscriptionsDto,
  ): SelectQueryBuilder<Subscription> {
    if (query.status) qb.andWhere('subscription.status = :status', { status: query.status });
    if (query.activationStatus) {
      qb.andWhere('subscription.activationStatus = :activationStatus', {
        activationStatus: query.activationStatus,
      });
    }
    if (query.customerId) {
      qb.andWhere('subscription.customerId = :customerId', { customerId: query.customerId });
    }
    if (query.productId) {
      qb.andWhere('subscription.productId = :productId', { productId: query.productId });
    }
    if (query.planId) qb.andWhere('subscription.planId = :planId', { planId: query.planId });
    if (query.expiringBefore) {
      qb.andWhere('subscription.endsAt <= :expiringBefore', {
        expiringBefore: new Date(query.expiringBefore),
      });
    }

    if (query.awaitingActivation === 'true') {
      qb.andWhere('subscription.activationStatus in (:...awaiting)', {
        awaiting: ['pending', 'activating', 'failed'],
      }).andWhere('subscription.status <> :cancelled', { cancelled: 'cancelled' });
    }

    if (query.search) {
      qb.andWhere(
        `(subscription.reference ilike :search or subscription.external_ref ilike :search
          or customer.email ilike :search or customer.first_name ilike :search
          or customer.last_name ilike :search or customer.company_name ilike :search)`,
        { search: `%${query.search}%` },
      );
    }

    return qb;
  }

  private baseQuery(): SelectQueryBuilder<Subscription> {
    return this.subscriptions
      .createQueryBuilder('subscription')
      .leftJoinAndSelect('subscription.customer', 'customer')
      .leftJoinAndSelect('subscription.product', 'product')
      .leftJoinAndSelect('subscription.plan', 'plan');
  }

  private toView(row: Subscription) {
    const customer = row.customer;
    const personal = customer
      ? [customer.firstName, customer.lastName].filter(Boolean).join(' ').trim()
      : '';

    return {
      id: row.id,
      reference: row.reference,
      status: row.status,
      activationStatus: row.activationStatus,
      awaitingActivation: row.activationStatus !== 'activated' && row.status !== 'cancelled',
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      activatedAt: row.activatedAt,
      activationError: row.activationError,
      externalRef: row.externalRef,
      createdAt: row.createdAt,
      customer: customer
        ? {
            id: customer.id,
            email: customer.email,
            name: customer.companyName || personal || customer.email,
          }
        : null,
      product: row.product ? { id: row.product.id, title: row.product.title } : null,
      plan: row.plan
        ? {
            id: row.plan.id,
            name: row.plan.name,
            priceMinor: row.plan.priceMinor,
            currency: row.plan.currency,
            durationValue: row.plan.durationValue,
            durationUnit: row.plan.durationUnit,
          }
        : null,
    };
  }
}
