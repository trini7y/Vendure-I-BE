import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Product, Quote } from '../../db/entities';
import { generateReference } from '../../common/utils/reference';
import { addDays, checkAnswers, isDay, lagosToday } from './answers';
import { currentTerms, QUOTE_HOLD_MS, rate } from './rating';

export interface PriceInput {
  productSlug: string;
  eligibility: Record<string, unknown>;
  answers: Record<string, unknown>;
  contactName?: string;
  contactEmail?: string;
  startDate?: string;
}

export interface QuoteView {
  reference: string;
  productSlug: string;
  result: Quote['result'];
  reason: string | null;
  summary: string;
  lengths: Quote['lengths'];
  payPlans: string[];
  excessMinor: number | null;
  details: Quote['details'];
  startDate: string | null;
  termsVersion: number;
  heldUntil: Date;
  /** The insurer priced this by hand after reviewing it: buy it by its reference. */
  pricedByInsurer: boolean;
  currency: string;
}

/** The furthest ahead cover may start when it is bought online. */
const LATEST_START_DAYS = 60;

@Injectable()
export class QuotesService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Quote) private readonly quotes: Repository<Quote>,
  ) {}

  async create(input: PriceInput): Promise<QuoteView> {
    const { quote, product } = await this.price(input, null, this.quotes.manager);
    return toView(quote, product);
  }

  /**
   * Checks the answers, prices them with the server's own rules and stores the result. Nothing the browser says
   * about a price is used.
   */
  async price(
    input: PriceInput,
    customerId: string | null,
    manager: EntityManager,
  ): Promise<{ quote: Quote; product: Product }> {
    const product = await manager.getRepository(Product).findOne({
      where: { slug: input.productSlug, status: 'published' },
      relations: { partner: true },
    });

    if (!product) throw new NotFoundException('That product is not available');

    if (product.fulfilmentType !== 'one_off_policy') {
      throw new BadRequestException('This product is not priced from answers');
    }

    const checked = checkAnswers(product.slug, input.eligibility, input.answers);

    if (!checked.ok) {
      throw new BadRequestException({
        message: 'Some answers need attention',
        code: 'invalid_answers',
        errors: checked.errors,
      });
    }

    const startDate = this.startDate(input.startDate ?? checked.answers.start);
    const insurer = product.partner?.name ?? 'The insurer';
    const rating = checked.notOnline
      ? ({
          result: 'declined',
          reason: `${insurer} does not offer this cover online. Speak to an advisor instead.`,
        } as const)
      : rate(product.slug, insurer, checked.eligibility, checked.answers, input.contactName ?? null);

    const repo = manager.getRepository(Quote);
    const quote = await repo.save(
      repo.create({
        reference: generateReference('QTE', 8),
        productId: product.id,
        customerId,
        eligibility: checked.eligibility,
        answers: checked.answers,
        result: rating.result,
        reason: rating.result === 'quote' ? null : rating.reason,
        summary:
          rating.result === 'quote'
            ? rating.quote.summary
            : rating.result === 'review'
              ? rating.summary
              : product.title,
        lengths:
          rating.result === 'quote'
            ? rating.quote.lengths.map((l) => ({ months: l.months, amountMinor: l.amount * 100 }))
            : [],
        payPlans: rating.result === 'quote' ? rating.quote.payPlans : [],
        excessMinor:
          rating.result === 'quote' && rating.quote.excess !== null
            ? rating.quote.excess * 100
            : null,
        details: rating.result === 'quote' ? rating.quote.details : [],
        startDate,
        termsVersion: currentTerms(product.slug),
        heldUntil: new Date(Date.now() + QUOTE_HOLD_MS),
        status: 'open',
        contactEmail: input.contactEmail?.trim().toLowerCase() || null,
      }),
    );

    return { quote, product };
  }

  /**
   * An insurer-priced quote being bought. It is locked and checked inside the order's transaction: it must be for
   * this product, still held, not bought already, and for this customer (or, before sign-in, their email).
   */
  async takePriced(
    reference: string,
    productSlug: string,
    customer: { id: string; email: string },
    manager: EntityManager,
  ): Promise<{ quote: Quote; product: Product }> {
    const repo = manager.getRepository(Quote);
    const quote = await repo.findOne({ where: { reference }, lock: { mode: 'pessimistic_write' } });
    const product = quote
      ? await manager.getRepository(Product).findOne({ where: { id: quote.productId, status: 'published' } })
      : null;

    const theirs =
      quote &&
      (quote.customerId ? quote.customerId === customer.id : !quote.contactEmail || quote.contactEmail === customer.email.toLowerCase());

    if (!quote || !product || product.slug !== productSlug || !theirs || !quote.pricedAt || quote.result !== 'quote') {
      throw new NotFoundException('That quote was not found');
    }

    if (quote.status !== 'open') {
      throw new ConflictException({ message: 'That quote has already been bought', code: 'quote_used' });
    }

    if (quote.heldUntil.getTime() <= Date.now()) {
      throw new ConflictException({
        message: `The price for ${product.title} is no longer held. Ask us to get it confirmed again.`,
        code: 'quote_expired',
      });
    }

    const today = lagosToday();
    if (quote.startDate && quote.startDate < today) quote.startDate = today;
    quote.customerId = customer.id;

    return { quote, product };
  }

  private startDate(raw: string | undefined): string {
    const today = lagosToday();
    if (!raw) return today;

    if (!isDay(raw) || raw < today || raw > addDays(today, LATEST_START_DAYS)) {
      throw new BadRequestException(
        `startDate must be a day between today and ${LATEST_START_DAYS} days from now`,
      );
    }

    return raw;
  }
}

export function toView(quote: Quote, product: Product): QuoteView {
  return {
    reference: quote.reference,
    productSlug: product.slug,
    result: quote.result,
    reason: quote.reason,
    summary: quote.summary,
    lengths: quote.lengths,
    payPlans: quote.payPlans,
    excessMinor: quote.excessMinor,
    details: quote.details,
    startDate: quote.startDate,
    termsVersion: quote.termsVersion,
    heldUntil: quote.heldUntil,
    pricedByInsurer: quote.pricedAt !== null,
    currency: product.currency,
  };
}
