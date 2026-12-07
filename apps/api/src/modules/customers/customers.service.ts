import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Customer, Policy, Subscription, Transaction } from '../../db/entities';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import type { QueryCustomersDto } from './dto/query-customers.dto';

const VIEW_COLUMNS = {
  id: true,
  email: true,
  phone: true,
  firstName: true,
  lastName: true,
  accountType: true,
  companyName: true,
  kyc: true,
  createdAt: true,
} as const;

export interface CustomerView {
  id: string;
  email: string;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  accountType: string;
  companyName: string | null;
  kyc: Record<string, unknown>;
  createdAt: Date;
}

export interface CustomerDetail extends CustomerView {
  subscriptions: unknown[];
  transactions: unknown[];
  policies: unknown[];
}

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
  ) {}

  async list(query: QueryCustomersDto): Promise<Paginated<CustomerView>> {
    const qb = this.customers
      .createQueryBuilder('customer')
      .select(Object.keys(VIEW_COLUMNS).map((column) => `customer.${column}`));

    if (query.accountType) {
      qb.andWhere('customer.accountType = :accountType', { accountType: query.accountType });
    }

    if (query.search) {
      qb.andWhere(
        `(customer.email ilike :search or customer.firstName ilike :search
          or customer.lastName ilike :search or customer.companyName ilike :search
          or customer.phone ilike :search)`,
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await qb
      .orderBy('customer.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    return paginate(rows as unknown as CustomerView[], total, query.page, query.limit);
  }

  async findById(id: string): Promise<CustomerDetail> {
    const customer = await this.customers.findOne({ where: { id }, select: VIEW_COLUMNS });

    if (!customer) throw new NotFoundException('Customer not found');

    const [subscriptions, transactions, policies] = await Promise.all([
      this.subscriptions
        .createQueryBuilder('subscription')
        .leftJoin('subscription.product', 'product')
        .select([
          'subscription.id as id',
          'subscription.reference as reference',
          'subscription.status as status',
          'subscription.activation_status as "activationStatus"',
          'product.title as "productTitle"',
          'subscription.starts_at as "startsAt"',
          'subscription.ends_at as "endsAt"',
        ])
        .where('subscription.customer_id = :id', { id })
        .orderBy('subscription.created_at', 'DESC')
        .getRawMany(),
      this.transactions.find({
        where: { customerId: id },
        select: {
          id: true,
          reference: true,
          amountMinor: true,
          currency: true,
          paymentStatus: true,
          createdAt: true,
        },
        order: { createdAt: 'DESC' },
        take: 20,
      }),
      this.policies
        .createQueryBuilder('policy')
        .leftJoin('policy.product', 'product')
        .select([
          'policy.id as id',
          'policy.policy_number as "policyNumber"',
          'policy.status as status',
          'product.title as "productTitle"',
        ])
        .where('policy.customer_id = :id', { id })
        .orderBy('policy.created_at', 'DESC')
        .getRawMany(),
    ]);

    return { ...(customer as unknown as CustomerView), subscriptions, transactions, policies };
  }
}
