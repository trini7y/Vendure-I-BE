import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, IsNull, In, LessThanOrEqual, MoreThanOrEqual, Not, Repository } from 'typeorm';
import {
  ActivityLog,
  Claim,
  Customer,
  Product,
  Subscription,
  Transaction,
  WebhookEvent,
} from '../../db/entities';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { OPEN_CLAIM_STATUSES } from '../claims/claim-workflow';
import type { QueryActivityDto } from './dto/query-activity.dto';

export interface AttentionItem {
  kind: string;
  count: number;
  label: string;
  filter: string;
}

const DAY_MS = 86_400_000;

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Claim) private readonly claims: Repository<Claim>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(WebhookEvent) private readonly webhookEvents: Repository<WebhookEvent>,
    @InjectRepository(ActivityLog) private readonly activityLog: Repository<ActivityLog>,
  ) {}

  async overview() {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS);
    const thirtyDaysAhead = new Date(now.getTime() + 30 * DAY_MS);

    const [
      productRows,
      subscriptionRows,
      activationRows,
      expiringSoon,
      paymentRows,
      paidRecently,
      claimRows,
      unroutedClaims,
      customerTotal,
      customersRecent,
      failedWebhooks,
      recentActivity,
    ] = await Promise.all([
      this.groupCount(this.products, 'product', 'status'),
      this.groupCount(this.subscriptions, 'subscription', 'status'),
      this.groupCount(this.subscriptions, 'subscription', 'activation_status'),

      this.subscriptions.count({
        where: { status: 'active', endsAt: Between(now, thirtyDaysAhead) },
      }),

      this.transactions
        .createQueryBuilder('transaction')
        .select('transaction.payment_status', 'paymentStatus')
        .addSelect('transaction.currency', 'currency')
        .addSelect('count(*)::int', 'total')
        .addSelect('coalesce(sum(transaction.amount_minor), 0)', 'amountMinor')
        .groupBy('transaction.payment_status')
        .addGroupBy('transaction.currency')
        .getRawMany<{
          paymentStatus: string;
          currency: string;
          total: number;
          amountMinor: string;
        }>(),

      this.transactions
        .createQueryBuilder('transaction')
        .select('transaction.currency', 'currency')
        .addSelect('count(*)::int', 'total')
        .addSelect('coalesce(sum(transaction.amount_minor), 0)', 'amountMinor')
        .where('transaction.payment_status = :paid', { paid: 'paid' })
        .andWhere('transaction.paid_at >= :since', { since: thirtyDaysAgo })
        .groupBy('transaction.currency')
        .getRawMany<{ currency: string; total: number; amountMinor: string }>(),

      this.groupCount(this.claims, 'claim', 'status'),

      this.claims.count({
        where: { partnerId: IsNull(), status: In([...OPEN_CLAIM_STATUSES]) },
      }),

      this.customers.count(),
      this.customers.count({ where: { createdAt: MoreThanOrEqual(thirtyDaysAgo) } }),
      this.webhookEvents.count({ where: { status: 'failed' } }),
      this.recentActivity(10),
    ]);

    const productCounts = productRows;
    const subscriptionCounts = subscriptionRows;
    const activationCounts = activationRows;
    const claimCounts = claimRows;

    const awaitingActivation =
      (activationCounts.pending ?? 0) +
      (activationCounts.activating ?? 0) +
      (activationCounts.failed ?? 0);

    const openClaims = OPEN_CLAIM_STATUSES.reduce(
      (total, status) => total + (claimCounts[status] ?? 0),
      0,
    );

    const payments = this.groupPayments(paymentRows);

    return {
      generatedAt: now.toISOString(),

      headline: {
        activeProducts: productCounts.published ?? 0,
        pendingPayments: payments.pending?.total ?? 0,
        openClaims,
        activeSubscriptions: subscriptionCounts.active ?? 0,
      },

      products: { ...productCounts, total: sumValues(productCounts) },
      subscriptions: {
        ...subscriptionCounts,
        total: sumValues(subscriptionCounts),
        byActivation: activationCounts,
        awaitingActivation,
        expiringIn30Days: expiringSoon,
      },
      payments: {
        ...payments,
        paidLast30Days: Object.fromEntries(
          paidRecently.map((row) => [
            row.currency,
            { total: row.total, amountMinor: Number(row.amountMinor ?? 0) },
          ]),
        ),
      },
      claims: { ...claimCounts, total: sumValues(claimCounts), open: openClaims },
      customers: { total: customerTotal, newLast30Days: customersRecent },

      attention: this.buildAttention({
        awaitingActivation,
        failedActivations: activationCounts.failed ?? 0,
        unroutedClaims,
        failedWebhooks,
        pendingPayments: payments.pending?.total ?? 0,
      }),

      recentActivity,
    };
  }

  async activity(query: QueryActivityDto): Promise<Paginated<Record<string, unknown>>> {
    const qb = this.activityQuery();

    if (query.action) {
      qb.andWhere('entry.action like :action', { action: `${query.action}%` });
    }
    if (query.entityType) qb.andWhere('entry.entity_type = :entityType', { entityType: query.entityType });
    if (query.actorType) qb.andWhere('entry.actor_type = :actorType', { actorType: query.actorType });

    const total = await qb.getCount();
    const rows = await qb
      .orderBy('entry.created_at', 'DESC')
      .limit(query.limit)
      .offset(query.offset)
      .getRawMany();

    return paginate(rows, total, query.page, query.limit);
  }

  private recentActivity(limit: number) {
    return this.activityQuery().orderBy('entry.created_at', 'DESC').limit(limit).getRawMany();
  }

  private activityQuery() {
    return this.activityLog
      .createQueryBuilder('entry')
      .leftJoin('entry.actor', 'actor')
      .select([
        'entry.id as id',
        'entry.action as action',
        'entry.summary as summary',
        'entry.entity_type as "entityType"',
        'entry.entity_id as "entityId"',
        'entry.actor_type as "actorType"',
        'coalesce(actor.name, entry.actor_label) as actor',
        'entry.metadata as metadata',
        'entry.created_at as "createdAt"',
      ]);
  }

  private async groupCount<T extends object>(
    repo: Repository<T>,
    alias: string,
    column: string,
  ): Promise<Record<string, number>> {
    const rows = await repo
      .createQueryBuilder(alias)
      .select(`${alias}.${column}`, 'key')
      .addSelect('count(*)::int', 'total')
      .groupBy(`${alias}.${column}`)
      .getRawMany<{ key: string; total: number }>();

    return Object.fromEntries(rows.map((row) => [row.key, row.total]));
  }

  private groupPayments(
    rows: { paymentStatus: string; currency: string; total: number; amountMinor: string }[],
  ) {
    const grouped: Record<
      string,
      { total: number; byCurrency: Record<string, { total: number; amountMinor: number }> }
    > = {};

    for (const row of rows) {
      const entry = (grouped[row.paymentStatus] ??= { total: 0, byCurrency: {} });
      entry.total += row.total;
      entry.byCurrency[row.currency] = {
        total: row.total,
        amountMinor: Number(row.amountMinor ?? 0),
      };
    }

    return grouped;
  }

  private buildAttention(counts: {
    awaitingActivation: number;
    failedActivations: number;
    unroutedClaims: number;
    failedWebhooks: number;
    pendingPayments: number;
  }): AttentionItem[] {
    const items: AttentionItem[] = [
      {
        kind: 'failed_activations',
        count: counts.failedActivations,
        label: 'paid subscriptions whose activation failed',
        filter: '/admin/subscriptions?activationStatus=failed',
      },
      {
        kind: 'awaiting_activation',
        count: counts.awaitingActivation,
        label: 'subscriptions paid for but not yet active',
        filter: '/admin/subscriptions?awaitingActivation=true',
      },
      {
        kind: 'unrouted_claims',
        count: counts.unroutedClaims,
        label: 'open claims not yet routed to a partner',
        filter: '/admin/claims?openOnly=true',
      },
      {
        kind: 'failed_webhooks',
        count: counts.failedWebhooks,
        label: 'payment notifications that could not be processed',
        filter: '/admin/webhook-events?status=failed',
      },
      {
        kind: 'pending_payments',
        count: counts.pendingPayments,
        label: 'payments started but not confirmed',
        filter: '/admin/transactions?paymentStatus=pending',
      },
    ];

    return items.filter((item) => item.count > 0);
  }
}

function sumValues(counts: Record<string, number>): number {
  return Object.values(counts).reduce((total, value) => total + value, 0);
}
