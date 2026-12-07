import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type SelectQueryBuilder } from 'typeorm';
import { Policy, Transaction, WebhookEvent } from '../../db/entities';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import type { QueryTransactionsDto } from './dto/query-transactions.dto';

export interface TransactionAccess {
  kind: 'subscription' | 'policy' | 'none';
  status: string | null;
  activationStatus: string | null;
  reference: string | null;
}

@Injectable()
export class TransactionsService {
  constructor(
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(WebhookEvent) private readonly webhookEvents: Repository<WebhookEvent>,
  ) {}

  async list(query: QueryTransactionsDto) {
    const qb = this.applyFilters(this.baseQuery(), query);

    const [rows, total] = await qb
      .orderBy('transaction.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    const paidTotal = await this.applyFilters(this.baseQuery(), query)
      .andWhere('transaction.paymentStatus = :paid', { paid: 'paid' })
      .select('coalesce(sum(transaction.amount_minor), 0)', 'total')
      .getRawOne<{ total: string }>();

    const policies = await this.policiesFor(rows.map((row) => row.id));
    const page = paginate(
      rows.map((row) => this.toView(row, policies.get(row.id))),
      total,
      query.page,
      query.limit,
    );

    return { ...page, totalPaidMinor: Number(paidTotal?.total ?? 0) };
  }

  async findById(id: string) {
    const row = await this.baseQuery().andWhere('transaction.id = :id', { id }).getOne();

    if (!row) throw new NotFoundException('Transaction not found');

    const [policies, events] = await Promise.all([
      this.policiesFor([id]),
      this.webhookEvents.find({
        where: { transactionId: id },
        select: {
          id: true,
          provider: true,
          eventId: true,
          eventType: true,
          signatureValid: true,
          status: true,
          attempts: true,
          error: true,
          receivedAt: true,
          processedAt: true,
        },
        order: { receivedAt: 'DESC' },
      }),
    ]);

    return {
      ...this.toView(row, policies.get(id)),
      providerPayload: row.providerPayload,
      webhookEvents: events,
    };
  }

  private applyFilters(
    qb: SelectQueryBuilder<Transaction>,
    query: QueryTransactionsDto,
  ): SelectQueryBuilder<Transaction> {
    if (query.paymentStatus) {
      qb.andWhere('transaction.paymentStatus = :paymentStatus', {
        paymentStatus: query.paymentStatus,
      });
    }
    if (query.purpose) qb.andWhere('transaction.purpose = :purpose', { purpose: query.purpose });
    if (query.customerId) {
      qb.andWhere('transaction.customerId = :customerId', { customerId: query.customerId });
    }
    if (query.productId) {
      qb.andWhere('transaction.productId = :productId', { productId: query.productId });
    }
    if (query.provider) qb.andWhere('transaction.provider = :provider', { provider: query.provider });
    if (query.dateFrom) {
      qb.andWhere('transaction.createdAt >= :dateFrom', { dateFrom: new Date(query.dateFrom) });
    }
    if (query.dateTo) {
      qb.andWhere('transaction.createdAt <= :dateTo', { dateTo: new Date(query.dateTo) });
    }

    if (query.search) {
      qb.andWhere(
        `(transaction.reference ilike :search or transaction.provider_reference ilike :search
          or customer.email ilike :search or customer.first_name ilike :search
          or customer.last_name ilike :search or customer.company_name ilike :search)`,
        { search: `%${query.search}%` },
      );
    }

    return qb;
  }

  private baseQuery(): SelectQueryBuilder<Transaction> {
    return this.transactions
      .createQueryBuilder('transaction')
      .leftJoinAndSelect('transaction.customer', 'customer')
      .leftJoinAndSelect('transaction.product', 'product')
      .leftJoinAndSelect('transaction.plan', 'plan')
      .leftJoinAndSelect('transaction.subscription', 'subscription');
  }

  private async policiesFor(transactionIds: string[]): Promise<Map<string, Policy>> {
    if (transactionIds.length === 0) return new Map();

    const rows = await this.policies
      .createQueryBuilder('policy')
      .where('policy.transaction_id in (:...ids)', { ids: transactionIds })
      .getMany();

    return new Map(rows.map((row) => [row.transactionId!, row]));
  }

  private toView(row: Transaction, policy?: Policy) {
    return {
      id: row.id,
      reference: row.reference,
      purpose: row.purpose,
      amountMinor: row.amountMinor,
      currency: row.currency,
      paymentStatus: row.paymentStatus,
      provider: row.provider,
      providerReference: row.providerReference,
      paidAt: row.paidAt,
      failureReason: row.failureReason,
      createdAt: row.createdAt,
      customer: row.customer
        ? {
            id: row.customer.id,
            email: row.customer.email,
            name: displayName(row.customer),
            accountType: row.customer.accountType,
          }
        : null,
      product: row.product ? { id: row.product.id, title: row.product.title } : null,
      plan: row.plan ? { id: row.plan.id, name: row.plan.name } : null,
      access: resolveAccess(row, policy),
    };
  }
}

function displayName(customer: {
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string;
}): string {
  const personal = [customer.firstName, customer.lastName].filter(Boolean).join(' ').trim();
  return customer.companyName || personal || customer.email || 'Unknown';
}

function resolveAccess(row: Transaction, policy?: Policy): TransactionAccess {
  if (row.subscription) {
    return {
      kind: 'subscription',
      status: row.subscription.status,
      activationStatus: row.subscription.activationStatus,
      reference: row.subscription.reference,
    };
  }

  if (policy) {
    return {
      kind: 'policy',
      status: policy.status,
      activationStatus: null,
      reference: policy.policyNumber,
    };
  }

  return { kind: 'none', status: null, activationStatus: null, reference: null };
}
