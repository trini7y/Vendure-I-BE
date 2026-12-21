import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { ActivityLog, Quote } from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import { paginate } from '../../common/dto/pagination.dto';
import { Mailer } from '../../integrations/notifications/notification.interfaces';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { lagosToday } from './answers';
import type { InsurerPriceDto, QueryQuotesDto } from './dto/admin-quote.dto';
import { insurerPriced, proposalRows, QUOTE_HOLD_MS } from './rating';

export interface AdminQuoteView {
  id: string;
  reference: string;
  status: Quote['status'];
  result: Quote['result'];
  /** awaiting_price: the insurer is reviewing it. priced: staff recorded its price. */
  stage: 'awaiting_price' | 'priced' | 'online' | 'declined';
  product: { slug: string; title: string };
  insurer: { id: string; name: string } | null;
  customer: { id: string; email: string; name: string | null } | null;
  contactEmail: string | null;
  reason: string | null;
  summary: string;
  startDate: string | null;
  premiumMinor: number | null;
  excessMinor: number | null;
  currency: string;
  insurerReference: string | null;
  pricedAt: Date | null;
  pricedBy: string | null;
  heldUntil: Date;
  createdAt: Date;
}

export interface AdminQuoteDetail extends AdminQuoteView {
  /** Every question and answer, as the insurer reads the proposal. */
  proposal: { label: string; value: string }[];
  schedule: { label: string; value: string }[];
  events: { at: Date; actor: string; action: string; summary: string | null }[];
}

@Injectable()
export class AdminQuotesService {
  private readonly logger = new Logger(AdminQuotesService.name);

  constructor(
    private readonly db: DataSource,
    @InjectRepository(Quote) private readonly quotes: Repository<Quote>,
    @InjectRepository(ActivityLog) private readonly activityLog: Repository<ActivityLog>,
    private readonly activity: ActivityService,
    private readonly mailer: Mailer,
  ) {}

  async list(query: QueryQuotesDto) {
    const qb = this.base().orderBy('q.createdAt', 'DESC').take(query.limit).skip(query.offset);

    if (query.state === 'awaiting_price') {
      qb.andWhere("q.result = 'review' and q.status = 'open' and q.pricedAt is null");
    } else if (query.state === 'priced') {
      qb.andWhere('q.pricedAt is not null');
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
      qb.andWhere(
        new Brackets((w) => {
          w.where('q.reference ilike :term', { term })
            .orWhere('q.summary ilike :term', { term })
            .orWhere('q.contactEmail ilike :term', { term })
            .orWhere('customer.email ilike :term', { term })
            .orWhere('product.title ilike :term', { term });
        }),
      );
    }

    const [rows, total] = await qb.getManyAndCount();
    return paginate(rows.map(view), total, query.page, query.limit);
  }

  async findByReference(reference: string): Promise<AdminQuoteDetail> {
    const quote = await this.base().where('q.reference = :reference', { reference }).getOne();
    if (!quote) throw new NotFoundException('Quote not found');

    const events = await this.activityLog.find({
      where: { entityType: 'quote', entityId: quote.id },
      order: { createdAt: 'ASC' },
      take: 100,
    });

    return {
      ...view(quote),
      proposal: proposalRows(quote.product.slug, quote.eligibility, quote.answers),
      schedule: quote.details,
      events: events.map((e) => ({
        at: e.createdAt,
        actor: e.actorType === 'admin' ? (e.actorLabel?.replace(/\s*<.*>$/, '') ?? 'Staff') : e.actorType,
        action: e.action,
        summary: e.summary,
      })),
    };
  }

  /**
   * The insurer sent back a price for a proposal it reviewed. The quote becomes payable at that price for 2 days,
   * and the customer is told. Each quote is priced once: a second price for the same proposal is refused.
   */
  async recordInsurerPrice(
    reference: string,
    dto: InsurerPriceDto,
    admin: AuthenticatedAdmin,
  ): Promise<AdminQuoteDetail> {
    const priced = await this.db.transaction(async (manager) => {
      const repo = manager.getRepository(Quote);
      const quote = await repo.findOne({ where: { reference }, lock: { mode: 'pessimistic_write' } });
      if (!quote) throw new NotFoundException('Quote not found');

      if (quote.pricedAt || quote.result !== 'review' || quote.status !== 'open') {
        throw new ConflictException({
          message: quote.pricedAt
            ? 'This quote has already been priced'
            : 'This quote is not waiting for an insurer price',
          code: 'not_awaiting_price',
        });
      }

      const full = await this.base().where('q.id = :id', { id: quote.id }).getOneOrFail();
      const name = customerName(full.customer);
      const terms = insurerPriced(
        full.product.slug,
        quote.answers,
        name,
        quote.summary,
        dto.premiumMinor / 100,
        dto.excessMinor === undefined ? null : dto.excessMinor / 100,
      );
      const today = lagosToday();
      const pricedAt = new Date();

      await repo.update(
        { id: quote.id },
        {
          result: 'quote',
          reason: null,
          lengths: terms.lengths.map((l) => ({ months: l.months, amountMinor: l.amount * 100 })),
          payPlans: terms.payPlans,
          excessMinor: dto.excessMinor ?? null,
          details: terms.details,
          startDate: quote.startDate && quote.startDate < today ? today : quote.startDate,
          heldUntil: new Date(pricedAt.getTime() + QUOTE_HOLD_MS),
          insurerReference: dto.insurerReference,
          pricedAt,
          pricedById: admin.id,
        },
      );

      return full;
    });

    const insurer = priced.product.partner?.name ?? 'The insurer';
    const amount = naira(dto.premiumMinor);

    await this.activity.record({
      admin,
      action: 'quote.insurer_priced',
      entityType: 'quote',
      entityId: priced.id,
      summary: `Recorded ${insurer} price of ${amount} a year${dto.excessMinor ? `, excess ${naira(dto.excessMinor)}` : ''} for ${priced.product.title} (insurer ref ${dto.insurerReference})`,
      metadata: {
        reference: priced.reference,
        premiumMinor: dto.premiumMinor,
        excessMinor: dto.excessMinor ?? null,
        insurerReference: dto.insurerReference,
      },
    });

    const to = priced.customer?.email ?? priced.contactEmail;
    if (to) {
      try {
        await this.mailer.send({
          to,
          subject: `Your ${priced.product.title.toLowerCase()} price is ready`,
          body: [
            `Hello ${customerName(priced.customer) ?? 'there'},`,
            '',
            `${insurer} has priced your ${priced.product.title} cover at ${amount} a year${dto.excessMinor ? `, with an excess of ${naira(dto.excessMinor)}` : ''}.`,
            'The price is held for 2 days. Pay for it from your cart.',
            `Quote reference: ${priced.reference}`,
          ].join('\n'),
        });
      } catch (error) {
        this.logger.warn(`Failed to tell ${to} their price is ready: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return this.findByReference(reference);
  }

  private base() {
    return this.quotes
      .createQueryBuilder('q')
      .innerJoinAndSelect('q.product', 'product')
      .leftJoinAndSelect('product.partner', 'partner')
      .leftJoinAndSelect('q.customer', 'customer')
      .leftJoinAndSelect('q.pricedBy', 'pricedBy');
  }
}

function customerName(c: Quote['customer']): string | null {
  if (!c) return null;
  return c.companyName || [c.firstName, c.lastName].filter(Boolean).join(' ') || null;
}

const naira = (minor: number) => `NGN ${(minor / 100).toLocaleString('en-NG')}`;

function view(q: Quote): AdminQuoteView {
  return {
    id: q.id,
    reference: q.reference,
    status: q.status,
    result: q.result,
    stage: q.pricedAt
      ? 'priced'
      : q.result === 'review'
        ? 'awaiting_price'
        : q.result === 'declined'
          ? 'declined'
          : 'online',
    product: { slug: q.product.slug, title: q.product.title },
    insurer: q.product.partner ? { id: q.product.partner.id, name: q.product.partner.name } : null,
    customer: q.customer ? { id: q.customer.id, email: q.customer.email, name: customerName(q.customer) } : null,
    contactEmail: q.contactEmail,
    reason: q.reason,
    summary: q.summary,
    startDate: q.startDate,
    premiumMinor: q.lengths[0]?.amountMinor ?? null,
    excessMinor: q.excessMinor,
    currency: q.product.currency,
    insurerReference: q.insurerReference,
    pricedAt: q.pricedAt,
    pricedBy: q.pricedBy?.name ?? null,
    heldUntil: q.heldUntil,
    createdAt: q.createdAt,
  };
}
