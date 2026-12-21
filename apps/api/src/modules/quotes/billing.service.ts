import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order, OrderLine, Transaction } from '../../db/entities';

export type BillingKind = 'invoice' | 'receipt';

export interface BillingDocument {
  kind: BillingKind;
  number: string;
  issuedAt: Date;
  orderReference: string;
  orderStatus: Order['status'];
  currency: string;
  billedTo: { name: string | null; organisation: string | null; email: string; phone: string | null };
  payment: { reference: string; providerReference: string | null; provider: string; paidAt: Date | null } | null;
  lines: {
    productTitle: string;
    insurer: string | null;
    summary: string;
    months: number | null;
    payPlan: OrderLine['payPlan'];
    instalmentCount: number;
    instalmentMinor: number;
    premiumMinor: number;
    /** What this line adds to the amount paid at checkout. */
    amountMinor: number;
    status: OrderLine['status'];
    policyNumber: string | null;
  }[];
  totalMinor: number;
  paidMinor: number;
  /** What is still owed on an invoice: nothing once the order is paid, or once it was cancelled. */
  dueMinor: number;
  /** Lines refunded after an insurer declined them. */
  refunds: { productTitle: string; amountMinor: number }[];
}

/**
 * The invoice for an order (numbered when it is placed) and its receipt (numbered when its payment is confirmed).
 * Amounts and lines come from the order as stored, never from anything the website sends.
 */
@Injectable()
export class BillingService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(OrderLine) private readonly lines: Repository<OrderLine>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
  ) {}

  /** For the customer who placed the order: anyone else's order reads as not found. */
  forCustomer(reference: string, customerId: string, kind: BillingKind) {
    return this.build({ reference, customerId }, kind);
  }

  forStaff(reference: string, kind: BillingKind) {
    return this.build({ reference }, kind);
  }

  private async build(where: { reference: string; customerId?: string }, kind: BillingKind): Promise<BillingDocument> {
    const order = await this.orders.findOne({ where, relations: { customer: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (kind === 'receipt' && !order.receiptNumber) {
      throw new NotFoundException('There is no receipt until the payment is confirmed');
    }

    const [lines, payment] = await Promise.all([
      this.lines.find({
        where: { orderId: order.id },
        relations: { product: { partner: true }, policy: true },
        order: { createdAt: 'ASC' },
      }),
      this.transactions.findOne({
        where: kind === 'receipt' ? { orderId: order.id, paymentStatus: 'paid' } : { orderId: order.id },
        order: { createdAt: 'DESC' },
      }),
    ]);

    const c = order.customer;
    const paid = order.status === 'paid';

    return {
      kind,
      number: kind === 'receipt' ? order.receiptNumber! : order.invoiceNumber,
      issuedAt: kind === 'receipt' ? (order.receiptIssuedAt ?? order.paidAt ?? order.updatedAt) : order.createdAt,
      orderReference: order.reference,
      orderStatus: order.status,
      currency: order.currency,
      billedTo: {
        name: order.contact?.name || [c.firstName, c.lastName].filter(Boolean).join(' ') || null,
        organisation: order.contact?.organisation ?? c.companyName ?? null,
        email: order.contact?.email ?? c.email,
        phone: order.contact?.phone ?? c.phone ?? null,
      },
      payment: payment
        ? {
            reference: payment.reference,
            providerReference: payment.providerReference,
            provider: payment.provider,
            paidAt: payment.paidAt,
          }
        : null,
      lines: lines.map((l) => ({
        productTitle: l.product.title,
        insurer: l.kind === 'subscription' ? null : (l.product.partner?.name ?? null),
        summary: l.description.replace(`${l.product.title}: `, ''),
        months: l.months,
        payPlan: l.payPlan,
        instalmentCount: l.instalmentCount,
        instalmentMinor: l.instalmentMinor,
        premiumMinor: l.premiumMinor,
        amountMinor: l.todayMinor,
        status: l.status,
        policyNumber: l.policy?.policyNumber ?? null,
      })),
      totalMinor: order.totalTodayMinor,
      paidMinor: paid ? order.totalTodayMinor : 0,
      dueMinor: order.status === 'pending_payment' || order.status === 'payment_failed' ? order.totalTodayMinor : 0,
      refunds: lines
        .filter((l) => l.status === 'refunded')
        .map((l) => ({ productTitle: l.product.title, amountMinor: l.todayMinor })),
    };
  }
}
