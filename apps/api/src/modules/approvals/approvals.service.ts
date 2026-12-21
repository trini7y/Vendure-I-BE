import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, QueryFailedError, Repository } from 'typeorm';
import type { ApprovalKind } from '@vpi/shared';
import { AdminUser, ApprovalRequest, OrderLine } from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import { paginate } from '../../common/dto/pagination.dto';
import { generateReference } from '../../common/utils/reference';
import { AppConfig } from '../../config/config.module';
import { Mailer, SmsSender } from '../../integrations/notifications/notification.interfaces';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ProductsService, type ProductView } from '../products/products.service';
import type { UpdateProductDto } from '../products/dto/update-product.dto';
import type { CreateApprovalDto, QueryApprovalsDto } from './dto/approval.dto';

export interface ApprovalView {
  id: string;
  reference: string;
  kind: ApprovalKind;
  status: ApprovalRequest['status'];
  entityType: ApprovalRequest['entityType'];
  entityId: string;
  objectLabel: string;
  title: string;
  before: string | null;
  after: string | null;
  reason: string;
  partnerReference: string | null;
  amountMinor: number | null;
  evidence: string | null;
  changes: Record<string, unknown> | null;
  requestedBy: { id: string; name: string; email: string };
  requestedAt: Date;
  decidedBy: { id: string; name: string } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  appliedAt: Date | null;
}

/** Who may decide a request: never the person who asked, whatever their role. */
const DECIDERS = new Set(['super_admin', 'approver']);

/** What a request is about, worked out when it is made and shown to the approver. */
interface Draft {
  entityType: ApprovalRequest['entityType'];
  objectLabel: string;
  title: string;
  before: string | null;
  after: string | null;
  amountMinor: number | null;
  payload: Record<string, unknown>;
}

const ngn = (minor: number) => `NGN ${(minor / 100).toLocaleString('en-NG')}`;

const FIELD_LABELS: Record<string, string> = {
  title: 'Name',
  priceMinor: 'Price',
  priceRule: 'Price rule',
  priceTerm: 'Price term',
  approvalReference: 'Approval reference',
  currency: 'Currency',
  coveragePeriodValue: 'Cover length',
  coveragePeriodUnit: 'Cover length unit',
  fulfilmentType: 'How it is sold',
  shortDescription: 'Short description',
  partnerId: 'Insurer',
  categoryId: 'Category',
  content: 'Page content',
  disclosures: 'Disclosures',
};

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    @InjectRepository(ApprovalRequest) private readonly approvals: Repository<ApprovalRequest>,
    @InjectRepository(OrderLine) private readonly lines: Repository<OrderLine>,
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    private readonly products: ProductsService,
    private readonly activity: ActivityService,
    private readonly mailer: Mailer,
    private readonly sms: SmsSender,
    private readonly config: AppConfig,
  ) {}

  async list(query: QueryApprovalsDto) {
    const where = {
      ...(query.status && { status: query.status }),
      ...(query.kind && { kind: query.kind }),
      ...(query.entityType && { entityType: query.entityType }),
      ...(query.entityId && { entityId: query.entityId }),
    };
    const [rows, total] = await this.approvals.findAndCount({
      where,
      relations: { requestedBy: true, decidedBy: true },
      order: { createdAt: 'DESC' },
      take: query.limit,
      skip: query.offset,
    });
    return paginate(rows.map(toView), total, query.page, query.limit);
  }

  async findById(id: string): Promise<ApprovalView> {
    return toView(await this.load(id));
  }

  /**
   * Records a request. Nothing changes until another person approves it, except that a super admin's own request
   * applies at once (there may be only one super admin), logged as applied directly.
   */
  async request(dto: CreateApprovalDto, admin: AuthenticatedAdmin): Promise<ApprovalView> {
    const draft = await this.draft(dto);

    let saved: ApprovalRequest;
    try {
      saved = await this.approvals.save(
        this.approvals.create({
          reference: generateReference('APR'),
          kind: dto.kind,
          status: 'pending',
          entityType: draft.entityType,
          entityId: dto.entityId,
          objectLabel: draft.objectLabel,
          title: draft.title,
          beforeText: draft.before,
          afterText: draft.after,
          reason: dto.reason,
          partnerReference: dto.partnerReference ?? null,
          amountMinor: draft.amountMinor,
          payload: { ...draft.payload, ...(dto.evidence && { evidence: dto.evidence }) },
          requestedById: admin.id,
        }),
      );
    } catch (error) {
      if (error instanceof QueryFailedError && (error as { code?: string }).code === '23505') {
        throw new ConflictException(
          `A request for ${draft.objectLabel} is already waiting for a second approver. Decide it first.`,
        );
      }
      throw error;
    }

    await this.activity.record({
      admin,
      action: 'approval.requested',
      entityType: 'approval',
      entityId: saved.id,
      summary: `Requested: ${draft.title} (${draft.objectLabel})`,
      metadata: { kind: dto.kind, entityId: dto.entityId, reference: saved.reference },
    });

    if (admin.role === 'super_admin') {
      await this.claim(saved.id, admin, 'Applied directly by a super admin.');
      await this.applyOrRelease(saved.id, admin);
      return this.findById(saved.id);
    }

    await this.tellApprovers(saved, admin);
    return this.findById(saved.id);
  }

  async approve(id: string, note: string, admin: AuthenticatedAdmin): Promise<ApprovalView> {
    const request = await this.load(id);
    this.assertMayDecide(request, admin);

    await this.claim(id, admin, note);
    await this.applyOrRelease(id, admin);

    await this.tellRequester(request, admin, 'approved', note);
    return this.findById(id);
  }

  async reject(id: string, note: string, admin: AuthenticatedAdmin): Promise<ApprovalView> {
    const request = await this.load(id);
    this.assertMayDecide(request, admin);

    const result = await this.approvals.update(
      { id, status: 'pending' },
      { status: 'rejected', decidedById: admin.id, decidedAt: new Date(), decisionNote: note },
    );
    if (!result.affected) throw new ConflictException('This request has already been decided.');

    await this.activity.record({
      admin,
      action: 'approval.rejected',
      entityType: 'approval',
      entityId: id,
      summary: `Rejected: ${request.title} (${request.objectLabel})`,
      metadata: { note },
    });

    await this.tellRequester(request, admin, 'rejected', note);
    return this.findById(id);
  }

  /** The person who asked can withdraw a request that has not been decided. */
  async cancel(id: string, admin: AuthenticatedAdmin): Promise<ApprovalView> {
    const request = await this.load(id);
    if (request.requestedById !== admin.id) {
      throw new ForbiddenException('Only the person who asked can withdraw this request.');
    }

    const result = await this.approvals.update(
      { id, status: 'pending' },
      { status: 'cancelled', decidedAt: new Date(), decisionNote: 'Withdrawn by the requester.' },
    );
    if (!result.affected) throw new ConflictException('This request has already been decided.');

    await this.activity.record({
      admin,
      action: 'approval.cancelled',
      entityType: 'approval',
      entityId: id,
      summary: `Withdrew: ${request.title} (${request.objectLabel})`,
    });

    return this.findById(id);
  }

  private assertMayDecide(request: ApprovalRequest, admin: AuthenticatedAdmin) {
    if (!DECIDERS.has(admin.role)) {
      throw new ForbiddenException('Only an approver or a super admin can decide requests.');
    }
    if (request.requestedById === admin.id) {
      throw new ForbiddenException('You cannot approve your own request. Another approver must decide it.');
    }
    if (request.status !== 'pending') {
      throw new ConflictException('This request has already been decided.');
    }
  }

  /** Marks the request approved, so two approvers acting at once cannot both apply it. */
  private async claim(id: string, admin: AuthenticatedAdmin, note: string) {
    const result = await this.approvals.update(
      { id, status: 'pending' },
      { status: 'approved', decidedById: admin.id, decidedAt: new Date(), decisionNote: note },
    );
    if (!result.affected) throw new ConflictException('This request has already been decided.');
  }

  /** Applies an approved request. If the change can no longer be made, the request goes back to pending. */
  private async applyOrRelease(id: string, admin: AuthenticatedAdmin) {
    const request = await this.load(id);
    try {
      await this.apply(request, admin);
    } catch (error) {
      await this.approvals.update(
        { id },
        { status: 'pending', decidedById: null, decidedAt: null, decisionNote: null },
      );
      const message = error instanceof Error ? error.message : String(error);
      throw new ConflictException(`The change could not be made, so the request is still waiting: ${message}`);
    }

    await this.approvals.update({ id }, { appliedAt: new Date() });
    await this.activity.record({
      admin,
      action: 'approval.approved',
      entityType: 'approval',
      entityId: id,
      summary: `${request.requestedById === admin.id ? 'Applied directly' : 'Approved'}: ${request.title} (${request.objectLabel})`,
      metadata: { kind: request.kind, entityId: request.entityId },
    });
  }

  private async draft(dto: CreateApprovalDto): Promise<Draft> {
    if (dto.kind === 'order_line_refund' || dto.kind === 'order_line_replace') {
      const line = await this.lines.findOne({
        where: { id: dto.entityId },
        relations: { order: true, product: { partner: true } },
      });
      if (!line) throw new NotFoundException('That order line does not exist');
      if (line.status !== 'declined') {
        throw new ConflictException('Only a line the insurer declined can be refunded or replaced.');
      }
      if (!dto.partnerReference) {
        throw new BadRequestException('Enter the reference from the insurer or collection partner.');
      }

      const insurer = line.product.partner?.name ?? 'the insurer';
      const before = `${line.product.title} declined by ${insurer}; ${ngn(line.todayMinor)} held`;

      if (dto.kind === 'order_line_refund') {
        if (dto.amountMinor !== line.todayMinor) {
          throw new BadRequestException(`The refund must match what was paid for the line: ${ngn(line.todayMinor)}.`);
        }
        return {
          entityType: 'order_line',
          objectLabel: line.order.reference,
          title: 'Refund a declined line',
          before,
          after: `Refund ${ngn(line.todayMinor)} to the customer; other lines unchanged`,
          amountMinor: line.todayMinor,
          payload: { orderId: line.orderId, line: line.product.title },
        };
      }

      return {
        entityType: 'order_line',
        objectLabel: line.order.reference,
        title: 'Offer a replacement product',
        before,
        after: 'Offer an insurer-approved alternative; other lines unchanged',
        amountMinor: null,
        payload: { orderId: line.orderId, line: line.product.title },
      };
    }

    const product = await this.products.findById(dto.entityId);

    if (dto.kind === 'product_update') {
      const changes = this.productChanges(product, dto.changes);
      return {
        entityType: 'product',
        objectLabel: product.title,
        title: 'Change a product',
        before: describe(product, changes, 'before'),
        after: describe(product, changes, 'after'),
        amountMinor: typeof changes.priceMinor === 'number' ? changes.priceMinor : null,
        payload: { changes },
      };
    }

    const allowed: Record<string, ProductView['status'][]> = {
      product_publish: ['draft'],
      product_unpublish: ['published'],
      product_archive: ['draft', 'published'],
    };
    if (!allowed[dto.kind].includes(product.status)) {
      throw new ConflictException(`"${product.title}" is ${product.status}, so it cannot be changed that way.`);
    }

    const after = { product_publish: 'published', product_unpublish: 'draft', product_archive: 'archived' }[
      dto.kind as 'product_publish' | 'product_unpublish' | 'product_archive'
    ];
    const titles = {
      product_publish: 'Publish a product',
      product_unpublish: 'Unpublish a product',
      product_archive: 'Archive a product',
    };
    return {
      entityType: 'product',
      objectLabel: product.title,
      title: titles[dto.kind as keyof typeof titles],
      before: `Status: ${product.status}`,
      after: `Status: ${after}`,
      amountMinor: null,
      payload: {},
    };
  }

  /** Only the fields that actually change; a request that changes nothing is refused. */
  private productChanges(product: ProductView, changes: UpdateProductDto | undefined) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(changes ?? {})) {
      if (value === undefined) continue;
      const current = (product as unknown as Record<string, unknown>)[key];
      if (JSON.stringify(current ?? null) !== JSON.stringify(value)) out[key] = value;
    }
    if (!Object.keys(out).length) throw new BadRequestException('This request changes nothing on the product.');
    return out;
  }

  private async apply(request: ApprovalRequest, admin: AuthenticatedAdmin) {
    switch (request.kind) {
      case 'product_update':
        await this.products.update(request.entityId, request.payload.changes as UpdateProductDto, admin);
        return;
      case 'product_publish':
        await this.products.publish(request.entityId, admin);
        return;
      case 'product_unpublish':
        await this.products.unpublish(request.entityId, admin);
        return;
      case 'product_archive':
        await this.products.archive(request.entityId, admin);
        return;
      case 'order_line_refund':
      case 'order_line_replace':
        await this.applyLineResolution(request, admin);
        return;
    }
  }

  private async applyLineResolution(request: ApprovalRequest, admin: AuthenticatedAdmin) {
    const line = await this.lines.findOne({
      where: { id: request.entityId },
      relations: { order: { customer: true }, product: { partner: true } },
    });
    if (!line) throw new Error('The order line no longer exists');
    if (line.status !== 'declined') throw new Error('The line is no longer declined');

    const refund = request.kind === 'order_line_refund';
    if (refund) {
      const result = await this.lines.update({ id: line.id, status: 'declined' }, { status: 'refunded' });
      if (!result.affected) throw new Error('The line is no longer declined');
    }

    await this.activity.record({
      admin,
      action: refund ? 'order.line_refunded' : 'order.line_replacement_offered',
      entityType: 'order',
      entityId: line.orderId,
      summary: refund
        ? `Refund of ${ngn(line.todayMinor)} approved for ${line.product.title} (partner ref ${request.partnerReference})`
        : `Replacement approved for ${line.product.title} (insurer ref ${request.partnerReference})`,
      metadata: { lineId: line.id, approval: request.reference },
    });

    const { customer } = line.order;
    const name = customer.companyName || [customer.firstName, customer.lastName].filter(Boolean).join(' ') || customer.email;
    const insurer = line.product.partner?.name ?? 'The insurer';
    try {
      await this.mailer.send({
        to: customer.email,
        subject: refund
          ? `Your refund for ${line.product.title} is on its way`
          : `An alternative to ${line.product.title}`,
        body: refund
          ? `Hello ${name},\n\n${insurer} could not offer ${line.product.title}, so we are refunding ${ngn(line.todayMinor)} to you.\nOrder reference: ${line.order.reference}\nRefund reference: ${request.partnerReference}\n\nThe other items on your order are not affected.\n`
          : `Hello ${name},\n\n${insurer} could not offer ${line.product.title}. We will contact you shortly with an alternative ${insurer} has approved.\nOrder reference: ${line.order.reference}\n`,
      });
      const phone = line.order.contact?.phone ?? customer.phone;
      if (phone) {
        await this.sms.send({
          to: phone,
          body: refund
            ? `VPI: refund of ${ngn(line.todayMinor)} for ${line.product.title} (order ${line.order.reference}) is on its way.`
            : `VPI: we will contact you with an alternative to ${line.product.title} (order ${line.order.reference}).`,
        });
      }
    } catch (error) {
      this.logger.warn(`Failed to notify ${customer.email}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async load(id: string) {
    const request = await this.approvals.findOne({
      where: { id },
      relations: { requestedBy: true, decidedBy: true },
    });
    if (!request) throw new NotFoundException('Approval request not found');
    return request;
  }

  private link(id: string) {
    const base = (this.config.get('ADMIN_CONSOLE_URL') ?? this.config.get('CORS_ORIGINS')[0]).replace(/\/+$/, '');
    return `${base}/admin/access?tab=approvals&review=${id}`;
  }

  private async tellApprovers(request: ApprovalRequest, admin: AuthenticatedAdmin) {
    const approvers = await this.admins.find({
      where: { role: In(['super_admin', 'approver']), isActive: true, inviteExpiresAt: IsNull(), id: Not(admin.id) },
    });
    for (const approver of approvers) {
      try {
        await this.mailer.send({
          to: approver.email,
          subject: `Approval needed: ${request.title} (${request.objectLabel})`,
          body:
            `${admin.name} asked for a change that needs a second approver.\n\n` +
            `${request.title}: ${request.objectLabel}\n` +
            (request.beforeText ? `Before: ${request.beforeText}\n` : '') +
            (request.afterText ? `After: ${request.afterText}\n` : '') +
            `Reason: ${request.reason}\n\nReview it: ${this.link(request.id)}\n`,
        });
      } catch (error) {
        this.logger.warn(`Failed to tell ${approver.email}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async tellRequester(
    request: ApprovalRequest,
    admin: AuthenticatedAdmin,
    decision: 'approved' | 'rejected',
    note: string,
  ) {
    try {
      await this.mailer.send({
        to: request.requestedBy.email,
        subject: `${decision === 'approved' ? 'Approved' : 'Rejected'}: ${request.title} (${request.objectLabel})`,
        body: `${admin.name} ${decision} your request: ${note}\n\n${this.link(request.id)}\n`,
      });
    } catch (error) {
      this.logger.warn(`Failed to tell ${request.requestedBy.email}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function show(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (key === 'priceMinor' && typeof value === 'number') return ngn(value);
  if (typeof value === 'object') return 'updated';
  return String(value);
}

function describe(product: ProductView, changes: Record<string, unknown>, side: 'before' | 'after') {
  return Object.keys(changes)
    .map((key) => {
      const value = side === 'before' ? (product as unknown as Record<string, unknown>)[key] : changes[key];
      if (typeof value === 'object' && value !== null) return `${FIELD_LABELS[key] ?? key}: ${side === 'before' ? 'current' : 'updated'}`;
      return `${FIELD_LABELS[key] ?? key}: ${show(key, value)}`;
    })
    .join('; ')
    .slice(0, 1000);
}

function toView(r: ApprovalRequest): ApprovalView {
  return {
    id: r.id,
    reference: r.reference,
    kind: r.kind,
    status: r.status,
    entityType: r.entityType,
    entityId: r.entityId,
    objectLabel: r.objectLabel,
    title: r.title,
    before: r.beforeText,
    after: r.afterText,
    reason: r.reason,
    partnerReference: r.partnerReference,
    amountMinor: r.amountMinor,
    evidence: typeof r.payload.evidence === 'string' ? r.payload.evidence : null,
    changes: (r.payload.changes as Record<string, unknown> | undefined) ?? null,
    requestedBy: { id: r.requestedBy.id, name: r.requestedBy.name, email: r.requestedBy.email },
    requestedAt: r.createdAt,
    decidedBy: r.decidedBy ? { id: r.decidedBy.id, name: r.decidedBy.name } : null,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    appliedAt: r.appliedAt,
  };
}
