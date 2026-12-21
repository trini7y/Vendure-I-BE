import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Order } from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import { AppConfig } from '../../config/config.module';
import { Mailer, SmsSender } from '../../integrations/notifications/notification.interfaces';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { BillingService } from './billing.service';
import { receiptHtml, receiptPdf, receiptText } from './receipt-render';

/**
 * The payment confirmation: the receipt in the email, attached as a PDF, and a link to it in the dashboard.
 * Each order's receipt is emailed once by itself; staff can send it again.
 */
@Injectable()
export class ReceiptEmailService {
  private readonly logger = new Logger(ReceiptEmailService.name);

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly billing: BillingService,
    private readonly mailer: Mailer,
    private readonly sms: SmsSender,
    private readonly activity: ActivityService,
    private readonly config: AppConfig,
  ) {}

  /** Sends the receipt if it has not been sent. Never throws: a failed send is logged and left for a resend. */
  async sendOnce(orderId: string): Promise<boolean> {
    const claimed = await this.orders.update(
      { id: orderId, receiptNumber: Not(IsNull()), receiptSentAt: IsNull() },
      { receiptSentAt: new Date() },
    );
    if (!claimed.affected) return false;

    const order = await this.orders.findOneOrFail({ where: { id: orderId } });
    try {
      await this.send(order);
      return true;
    } catch (error) {
      await this.orders.update({ id: orderId }, { receiptSentAt: null });
      this.logger.warn(`Receipt for ${order.reference} not sent: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async resend(reference: string, admin: AuthenticatedAdmin): Promise<{ sentTo: string; receiptNumber: string }> {
    const order = await this.orders.findOne({ where: { reference } });
    if (!order?.receiptNumber) throw new NotFoundException('There is no receipt until the payment is confirmed');
    const sentTo = await this.send(order);
    await this.orders.update({ id: order.id }, { receiptSentAt: new Date() });
    await this.activity.record({
      admin,
      action: 'order.receipt_resent',
      entityType: 'order',
      entityId: order.id,
      summary: `Sent receipt ${order.receiptNumber} again to ${sentTo}`,
    });
    return { sentTo, receiptNumber: order.receiptNumber };
  }

  private async send(order: Order): Promise<string> {
    const doc = await this.billing.forStaff(order.reference, 'receipt');
    const to = doc.billedTo.email;
    const site = (this.config.get('CUSTOMER_SITE_URL') ?? this.config.get('CORS_ORIGINS')[0]).replace(/\/+$/, '');
    const link = `${site}/dashboard/orders/${encodeURIComponent(order.reference)}/receipt`;
    const brand = this.config.get('BRAND_NAME');
    const greeting = `Hello ${doc.billedTo.name ?? 'there'},`;
    const next = doc.lines.some((l) => l.insurer)
      ? 'Each insurer now confirms its own cover. We email you as each policy is issued, with its documents.'
      : 'Your access is being set up. We email you when it is ready.';

    await this.mailer.send({
      to,
      subject: `Payment received: receipt ${doc.number} for order ${order.reference}`,
      body: [
        greeting,
        '',
        `We have received your payment of NGN ${(doc.paidMinor / 100).toLocaleString('en-NG')}. Your receipt is attached and below.`,
        '',
        receiptText(doc),
        '',
        next,
        `See your receipt and order any time: ${link}`,
        '',
        brand,
      ].join('\n'),
      html: receiptHtml(doc, { brand, greeting, next, link }),
      attachments: [{ filename: `${doc.number}.pdf`, contentType: 'application/pdf', content: receiptPdf(doc, brand) }],
    });

    if (doc.billedTo.phone) {
      try {
        await this.sms.send({
          to: doc.billedTo.phone,
          body: `VPI: payment received for order ${order.reference}. Receipt ${doc.number} sent to ${to}.`,
        });
      } catch (error) {
        this.logger.warn(`Receipt SMS for ${order.reference} not sent: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return to;
  }
}
