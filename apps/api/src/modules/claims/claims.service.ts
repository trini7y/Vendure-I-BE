import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository, type SelectQueryBuilder } from 'typeorm';
import type { ClaimStatus } from '@vpi/shared';
import {
  AdminUser,
  Claim,
  ClaimEvent,
  ClaimEvidenceRequest,
  ClaimHandoffAttempt,
  ClaimMessage,
  InsurancePartner,
  Policy,
} from '../../db/entities';
import { Mailer, SmsSender } from '../../integrations/notifications/notification.interfaces';
import { ActivityService } from '../../common/activity/activity.service';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { generateReference } from '../../common/utils/reference';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { canTransition, describeTransitionFailure, OPEN_CLAIM_STATUSES } from './claim-workflow';
import type {
  ClaimDecisionDto,
  ClaimEvidenceRequestDto,
  ClaimMessageDto,
  HandoffRetryDto,
  InsurerAcknowledgedDto,
  AssignClaimDto,
  CreateClaimDto,
  QueryClaimsDto,
  RouteClaimDto,
  UpdateClaimStatusDto,
} from './dto/claim.dto';

export const CLAIM_ACK_AGREED_HOURS = 24;

const SENT = 'Sent, waiting for acknowledgement';

@Injectable()
export class ClaimsService {
  private readonly logger = new Logger(ClaimsService.name);

  constructor(
    @InjectRepository(Claim) private readonly claims: Repository<Claim>,
    @InjectRepository(ClaimEvent) private readonly claimEvents: Repository<ClaimEvent>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(InsurancePartner) private readonly partners: Repository<InsurancePartner>,
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    @InjectRepository(ClaimMessage) private readonly messages: Repository<ClaimMessage>,
    @InjectRepository(ClaimHandoffAttempt) private readonly attempts: Repository<ClaimHandoffAttempt>,
    @InjectRepository(ClaimEvidenceRequest) private readonly evidence: Repository<ClaimEvidenceRequest>,
    private readonly mailer: Mailer,
    private readonly sms: SmsSender,
    private readonly activity: ActivityService,
  ) {}

  async submit(dto: CreateClaimDto) {
    const policy = await this.policies.findOne({ where: { policyNumber: dto.policyNumber } });
    const customerId = policy?.customerId ?? null;
    const reference = generateReference('CLM');

    const claim = await this.claims.save(
      this.claims.create({
        reference,
        policyNumber: dto.policyNumber,
        policyId: policy?.id ?? null,
        customerId: customerId ?? null,
        claimantName: dto.claimantName ?? null,
        claimantEmail: dto.claimantEmail ?? null,
        claimantPhone: dto.claimantPhone ?? null,
        description: dto.description,
        status: 'received',
        partnerId: policy?.partnerId ?? null,
      }),
    );

    await this.claimEvents.insert({
      claimId: claim.id,
      fromStatus: null,
      toStatus: 'received',
      note: 'Claim submitted',
    });

    await this.activity.record({
      actorType: 'customer',
      action: 'claim.submitted',
      entityType: 'claim',
      entityId: claim.id,
      summary: `Claim ${reference} submitted against policy ${dto.policyNumber}`,
    });

    await this.acknowledge(claim);

    this.logger.log(`Claim ${reference} received for policy ${dto.policyNumber}`);

    return {
      reference: claim.reference,
      status: claim.status,
      submittedAt: claim.createdAt,
      message: 'Your claim has been received. We will contact you about it shortly.',
    };
  }

  async list(query: QueryClaimsDto): Promise<Paginated<Record<string, unknown>>> {
    const qb = this.baseQuery();

    if (query.status) qb.andWhere('claim.status = :status', { status: query.status });
    if (query.openOnly === 'true') {
      qb.andWhere('claim.status in (:...open)', { open: [...OPEN_CLAIM_STATUSES] });
    }
    if (query.partnerId) qb.andWhere('claim.partnerId = :partnerId', { partnerId: query.partnerId });
    if (query.assignedAdminId) {
      qb.andWhere('claim.assignedAdminId = :assignedAdminId', {
        assignedAdminId: query.assignedAdminId,
      });
    }
    if (query.dateFrom) {
      qb.andWhere('claim.createdAt >= :dateFrom', { dateFrom: new Date(query.dateFrom) });
    }
    if (query.dateTo) {
      qb.andWhere('claim.createdAt <= :dateTo', { dateTo: new Date(query.dateTo) });
    }

    if (query.search) {
      qb.andWhere(
        `(claim.reference ilike :search or claim.policy_number ilike :search
          or claim.claimant_name ilike :search or claim.claimant_email ilike :search
          or claim.description ilike :search)`,
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await qb
      .orderBy('claim.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    const waiting = new Set(
      rows.length
        ? (
            await this.evidence.find({
              where: { claimId: In(rows.map((row) => row.id)), fulfilledAt: IsNull() },
              select: { claimId: true },
            })
          ).map((request) => request.claimId)
        : [],
    );

    return paginate(
      rows.map((row) => ({ ...this.toView(row), evidenceRequested: waiting.has(row.id) })),
      total,
      query.page,
      query.limit,
    );
  }

  async findByReference(reference: string) {
    const claim = await this.claims.findOne({ where: { reference }, select: { id: true } });
    if (!claim) throw new NotFoundException('Claim not found');
    return this.findById(claim.id);
  }

  async findById(id: string) {
    const claim = await this.baseQuery().andWhere('claim.id = :id', { id }).getOne();

    if (!claim) throw new NotFoundException('Claim not found');

    const timeline = await this.claimEvents
      .createQueryBuilder('event')
      .leftJoin('event.actor', 'actor')
      .select([
        'event.id as id',
        'event.from_status as "fromStatus"',
        'event.to_status as "toStatus"',
        'event.note as note',
        'actor.name as "actorName"',
        'event.created_at as "createdAt"',
      ])
      .where('event.claim_id = :id', { id })
      .orderBy('event.created_at', 'ASC')
      .getRawMany();

    const [messages, attempts, evidenceRequests] = await Promise.all([
      this.messages.find({
        where: { claimId: id },
        relations: { author: true },
        order: { createdAt: 'ASC' },
      }),
      this.attempts.find({
        where: { claimId: id },
        relations: { actor: true },
        order: { createdAt: 'ASC' },
      }),
      this.evidence.find({
        where: { claimId: id },
        relations: { requestedBy: true },
        order: { createdAt: 'ASC' },
      }),
    ]);

    return {
      ...this.toView(claim),
      evidenceRequested: evidenceRequests.some((request) => request.fulfilledAt === null),
      timeline,
      messages: messages.map((message) => ({
        id: message.id,
        kind: message.kind,
        body: message.body,
        authorName: message.author?.name ?? message.authorName,
        createdAt: message.createdAt,
      })),
      handoffAttempts: attempts.map((attempt) => ({
        id: attempt.id,
        channel: attempt.channel,
        result: attempt.result,
        actorName: attempt.actor?.name ?? null,
        createdAt: attempt.createdAt,
      })),
      evidenceRequests: evidenceRequests.map((request) => ({
        id: request.id,
        items: request.items,
        dueDate: request.dueDate,
        requestedByName: request.requestedBy?.name ?? null,
        fulfilledAt: request.fulfilledAt,
        createdAt: request.createdAt,
      })),
    };
  }

  async recordAcknowledged(id: string, dto: InsurerAcknowledgedDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (claim.status !== 'routed') {
      throw new ConflictException('This claim is not waiting for the insurer to acknowledge it.');
    }

    const changed = await this.claims.update(
      { id, status: 'routed' },
      {
        status: 'in_review',
        insurerReference: dto.insurerReference,
        acknowledgedAt: new Date(),
      },
    );
    if (!changed.affected) {
      throw new ConflictException('This claim changed while you were working on it. Reload it.');
    }

    await this.claimEvents.insert({
      claimId: id,
      fromStatus: 'routed',
      toStatus: 'in_review',
      note: `Insurer acknowledged the claim. Their reference: ${dto.insurerReference}`,
      actorAdminId: admin.id,
    });

    await this.activity.record({
      admin,
      action: 'claim.acknowledged',
      entityType: 'claim',
      entityId: id,
      summary: `Recorded that the insurer received claim ${claim.reference} (${dto.insurerReference})`,
    });

    return this.findById(id);
  }

  async recordDecision(id: string, dto: ClaimDecisionDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (claim.status !== 'in_review') {
      throw new ConflictException('This claim is not waiting for a decision.');
    }

    const to: ClaimStatus = dto.outcome === 'declined' ? 'rejected' : 'approved';

    const changed = await this.claims.update(
      { id, status: 'in_review' },
      { status: to, decisionOutcome: dto.outcome, decisionNote: dto.note, decidedAt: new Date() },
    );
    if (!changed.affected) {
      throw new ConflictException('This claim changed while you were working on it. Reload it.');
    }

    await this.claimEvents.insert({
      claimId: id,
      fromStatus: 'in_review',
      toStatus: to,
      note: dto.note,
      actorAdminId: admin.id,
    });

    await this.activity.record({
      admin,
      action: 'claim.decided',
      entityType: 'claim',
      entityId: id,
      summary: `Recorded the insurer's decision on claim ${claim.reference}: ${dto.outcome}`,
      metadata: { outcome: dto.outcome },
    });

    await this.notifyClaimant(claim, to, dto.note);

    return this.findById(id);
  }

  async addMessage(id: string, dto: ClaimMessageDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);
    const email = await this.claimantEmail(claim);

    if (dto.kind === 'staff' && !email) {
      throw new BadRequestException('There is no email address for this customer, so a message cannot be sent.');
    }

    await this.messages.insert({
      claimId: id,
      kind: dto.kind,
      body: dto.body,
      authorAdminId: admin.id,
      authorName: admin.name,
    });

    await this.activity.record({
      admin,
      action: dto.kind === 'note' ? 'claim.note_added' : 'claim.customer_messaged',
      entityType: 'claim',
      entityId: id,
      summary:
        dto.kind === 'note'
          ? `Added an internal note to claim ${claim.reference}`
          : `Emailed the customer about claim ${claim.reference}`,
    });

    if (dto.kind === 'staff') {
      await this.sendClaimantEmail(
        email!,
        `About your claim (${claim.reference})`,
        `Hello ${claim.claimantName ?? 'there'},\n\n${dto.body}\n\n` +
          'Quote your claim reference if you reply or contact us.\n',
        claim.reference,
      );
    }

    return this.findById(id);
  }

  async requestEvidence(id: string, dto: ClaimEvidenceRequestDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (!OPEN_CLAIM_STATUSES.includes(claim.status)) {
      throw new ConflictException('This claim is no longer open, so evidence cannot be requested.');
    }

    const today = new Date().toISOString().slice(0, 10);
    if (dto.dueDate < today) {
      throw new BadRequestException('The due date cannot be in the past.');
    }

    const email = await this.claimantEmail(claim);
    if (!email) {
      throw new BadRequestException('There is no email address for this customer, so they cannot be asked.');
    }

    const items = [...new Set(dto.items.map((item) => item.trim()).filter(Boolean))];
    const list = items.map((item) => item.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1');
    const partner = claim.partnerId ? await this.partners.findOne({ where: { id: claim.partnerId } }) : null;
    const body =
      `${partner?.name ?? 'The insurer'} needs your ${list} by ${dto.dueDate} to continue your claim. ` +
      'Reply to this email with the documents attached.';

    await this.evidence.insert({ claimId: id, items, dueDate: dto.dueDate, requestedByAdminId: admin.id });
    await this.messages.insert({ claimId: id, kind: 'staff', body, authorAdminId: admin.id, authorName: admin.name });

    await this.activity.record({
      admin,
      action: 'claim.evidence_requested',
      entityType: 'claim',
      entityId: id,
      summary: `Requested ${items.join(', ')} for claim ${claim.reference}, due ${dto.dueDate}`,
    });

    await this.sendClaimantEmail(
      email,
      `We need more information for your claim (${claim.reference})`,
      `Hello ${claim.claimantName ?? 'there'},\n\n${body}\n`,
      claim.reference,
    );

    return this.findById(id);
  }

  async retryHandoff(id: string, dto: HandoffRetryDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (claim.status !== 'routed' || !claim.partnerId) {
      throw new ConflictException('This claim is not waiting for the insurer to acknowledge it.');
    }

    if (dto.channel === 'api') {
      throw new BadRequestException('No insurer claims API is connected yet. Send it by claims email.');
    }

    const partner = await this.partners.findOne({ where: { id: claim.partnerId } });
    if (!partner) throw new ConflictException('The insurer on this claim no longer exists.');

    const sent = await this.notifyPartner(claim, partner);
    await this.attempts.insert({
      claimId: id,
      channel: 'email',
      result: sent ? SENT : 'Not sent: no claims email on file',
      actorAdminId: admin.id,
    });

    await this.activity.record({
      admin,
      action: 'claim.handoff_retried',
      entityType: 'claim',
      entityId: id,
      summary: `Sent claim ${claim.reference} to ${partner.name} again by email`,
    });

    if (!sent) {
      throw new BadRequestException(`"${partner.name}" has no claims email on file. Add one on the insurer first.`);
    }

    return this.findById(id);
  }

  async escalate(id: string, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (claim.status !== 'routed' || !claim.flaggedAt) {
      throw new ConflictException('This claim is not waiting for the insurer to acknowledge it.');
    }
    if (claim.escalatedAt) {
      throw new ConflictException('This handoff has already been escalated.');
    }

    const hours = (Date.now() - claim.flaggedAt.getTime()) / 3_600_000;
    if (hours <= CLAIM_ACK_AGREED_HOURS) {
      throw new ConflictException(
        `The insurer has ${CLAIM_ACK_AGREED_HOURS} hours to acknowledge a claim. Escalate once that has passed.`,
      );
    }

    await this.claims.update({ id }, { escalatedAt: new Date() });

    await this.activity.record({
      admin,
      action: 'claim.handoff_escalated',
      entityType: 'claim',
      entityId: id,
      summary: `Escalated claim ${claim.reference}: not acknowledged after ${Math.floor(hours)} hours`,
    });

    return this.findById(id);
  }

  private async claimantEmail(claim: Claim): Promise<string | null> {
    if (claim.claimantEmail) return claim.claimantEmail;
    if (!claim.customerId) return null;
    const row = await this.claims.findOne({ where: { id: claim.id }, relations: { customer: true } });
    return row?.customer?.email ?? null;
  }

  private async sendClaimantEmail(to: string, subject: string, body: string, reference: string) {
    try {
      await this.mailer.send({ to, subject, body });
    } catch (error) {
      this.logger.warn(`Failed to email the customer about ${reference}: ${describe(error)}`);
    }
  }

  async statusBreakdown(): Promise<Record<string, number>> {
    const rows = await this.claims
      .createQueryBuilder('claim')
      .select('claim.status', 'status')
      .addSelect('count(*)::int', 'total')
      .groupBy('claim.status')
      .getRawMany<{ status: string; total: number }>();

    return Object.fromEntries(rows.map((row) => [row.status, row.total]));
  }

  async updateStatus(id: string, dto: UpdateClaimStatusDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);
    const from = claim.status;

    if (!canTransition(from, dto.status)) {
      throw new ConflictException(describeTransitionFailure(from, dto.status));
    }

    if (dto.status === 'in_review' && from === 'received' && !claim.partnerId) {
      throw new BadRequestException(
        'This claim has no insurance partner yet. Route it to a partner first, ' +
          'or set one before moving it into review.',
      );
    }

    await this.applyTransition(claim, dto.status, dto.note, admin);

    if (dto.status === 'approved' || dto.status === 'rejected' || dto.status === 'closed') {
      await this.notifyClaimant(claim, dto.status, dto.note);
    }

    return this.findById(id);
  }

  async route(id: string, dto: RouteClaimDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);
    const from = claim.status;

    const partner = await this.partners.findOne({ where: { id: dto.partnerId } });

    if (!partner) throw new BadRequestException('That insurance partner does not exist');
    if (!partner.isActive) {
      throw new ConflictException(`"${partner.name}" is deactivated and cannot take claims`);
    }

    const targetStatus: ClaimStatus = from === 'received' ? 'routed' : from;

    if (from !== 'received' && from !== 'routed' && !canTransition(from, 'routed')) {
      throw new ConflictException(describeTransitionFailure(from, 'routed'));
    }

    await this.claims.update(
      { id },
      { partnerId: partner.id, flaggedAt: new Date(), status: targetStatus },
    );

    await this.claimEvents.insert({
      claimId: id,
      fromStatus: from,
      toStatus: targetStatus,
      note: dto.note ? `Routed to ${partner.name}: ${dto.note}` : `Routed to ${partner.name}`,
      actorAdminId: admin.id,
    });

    await this.activity.record({
      admin,
      action: 'claim.routed',
      entityType: 'claim',
      entityId: id,
      summary: `Routed claim ${claim.reference} to ${partner.name}`,
    });

    const sent = await this.notifyPartner(claim, partner, dto.note);
    await this.attempts.insert({
      claimId: id,
      channel: 'email',
      result: sent ? SENT : 'Not sent: no claims email on file',
      actorAdminId: admin.id,
    });

    return this.findById(id);
  }

  async assign(id: string, dto: AssignClaimDto, admin: AuthenticatedAdmin) {
    const claim = await this.requireClaim(id);

    if (dto.adminUserId) {
      const assignee = await this.admins.findOne({ where: { id: dto.adminUserId } });

      if (!assignee) throw new BadRequestException('That admin user does not exist');
      if (!assignee.isActive) throw new ConflictException('That admin account is deactivated');
    }

    await this.claims.update({ id }, { assignedAdminId: dto.adminUserId ?? null });

    await this.activity.record({
      admin,
      action: dto.adminUserId ? 'claim.assigned' : 'claim.unassigned',
      entityType: 'claim',
      entityId: id,
      summary: dto.adminUserId
        ? `Assigned claim ${claim.reference}`
        : `Cleared the assignee on claim ${claim.reference}`,
    });

    return this.findById(id);
  }

  private async applyTransition(
    claim: Claim,
    to: ClaimStatus,
    note: string | undefined,
    admin: AuthenticatedAdmin,
  ): Promise<void> {
    await this.claims.update(
      { id: claim.id },
      { status: to, closedAt: to === 'closed' ? new Date() : claim.closedAt },
    );

    await this.claimEvents.insert({
      claimId: claim.id,
      fromStatus: claim.status,
      toStatus: to,
      note: note ?? null,
      actorAdminId: admin.id,
    });

    await this.activity.record({
      admin,
      action: 'claim.status_changed',
      entityType: 'claim',
      entityId: claim.id,
      summary: `Claim ${claim.reference}: ${claim.status} -> ${to}`,
      metadata: { from: claim.status, to, note },
    });
  }

  private async requireClaim(id: string): Promise<Claim> {
    const claim = await this.claims.findOne({ where: { id } });
    if (!claim) throw new NotFoundException('Claim not found');
    return claim;
  }

  private baseQuery(): SelectQueryBuilder<Claim> {
    return this.claims
      .createQueryBuilder('claim')
      .leftJoinAndSelect('claim.partner', 'partner')
      .leftJoinAndSelect('claim.assignedAdmin', 'assignedAdmin')
      .leftJoinAndSelect('claim.customer', 'customer')
      .leftJoinAndSelect('claim.policy', 'policy')
      .leftJoinAndSelect('policy.product', 'product');
  }

  private toView(row: Claim) {
    return {
      id: row.id,
      reference: row.reference,
      policyNumber: row.policyNumber,
      policyId: row.policyId,
      description: row.description,
      status: row.status,
      claimantName: row.claimantName,
      claimantEmail: row.claimantEmail,
      claimantPhone: row.claimantPhone,
      flaggedAt: row.flaggedAt,
      closedAt: row.closedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      partnerId: row.partner?.id ?? null,
      partnerName: row.partner?.name ?? null,
      partnerEmail: row.partner?.contactEmail ?? null,
      assignedAdminId: row.assignedAdmin?.id ?? null,
      assignedAdminName: row.assignedAdmin?.name ?? null,
      customerId: row.customer?.id ?? null,
      customerEmail: row.customer?.email ?? null,
      customerName:
        [row.customer?.firstName, row.customer?.lastName].filter(Boolean).join(' ') || null,
      productTitle: row.policy?.product?.title ?? null,
      insurerReference: row.insurerReference,
      acknowledgedAt: row.acknowledgedAt,
      decisionOutcome: row.decisionOutcome,
      decisionNote: row.decisionNote,
      decidedAt: row.decidedAt,
      escalatedAt: row.escalatedAt,
      agreedAcknowledgementHours: CLAIM_ACK_AGREED_HOURS,
    };
  }

  private async acknowledge(claim: Claim): Promise<void> {
    const name = claim.claimantName ?? 'there';

    try {
      if (claim.claimantEmail) {
        await this.mailer.send({
          to: claim.claimantEmail,
          subject: `We have received your claim (${claim.reference})`,
          body:
            `Hello ${name},\n\n` +
            `We have received your claim against policy ${claim.policyNumber}.\n` +
            `Your claim reference is ${claim.reference}. Please quote it when you contact us.\n\n` +
            `We will be in touch as it progresses.\n`,
        });
      }

      if (claim.claimantPhone) {
        await this.sms.send({
          to: claim.claimantPhone,
          body: `VPI: claim ${claim.reference} received for policy ${claim.policyNumber}. We will be in touch.`,
        });
      }
    } catch (error) {
      this.logger.warn(`Failed to acknowledge claim ${claim.reference}: ${describe(error)}`);
    }
  }

  private async notifyPartner(
    claim: Claim,
    partner: InsurancePartner,
    note?: string,
  ): Promise<boolean> {
    if (!partner.contactEmail) {
      this.logger.warn(
        `Routed claim ${claim.reference} to "${partner.name}", which has no contact email on file`,
      );
      return false;
    }

    try {
      await this.mailer.send({
        to: partner.contactEmail,
        subject: `Claim ${claim.reference} routed to you — policy ${claim.policyNumber}`,
        body:
          `A claim has been routed to ${partner.name}.\n\n` +
          `Reference: ${claim.reference}\n` +
          `Policy: ${claim.policyNumber}\n` +
          `Claimant: ${claim.claimantName ?? 'not given'} (${claim.claimantEmail ?? 'no email'})\n\n` +
          `Description:\n${claim.description}\n` +
          (note ? `\nNote from VPI:\n${note}\n` : ''),
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `Failed to notify ${partner.name} about ${claim.reference}: ${describe(error)}`,
      );
      return false;
    }
  }

  private async notifyClaimant(
    claim: Claim,
    status: ClaimStatus,
    note?: string,
  ): Promise<void> {
    if (!claim.claimantEmail) return;

    const headline: Record<string, string> = {
      approved: 'Your claim has been approved',
      rejected: 'An update on your claim',
      closed: 'Your claim has been closed',
    };

    try {
      await this.mailer.send({
        to: claim.claimantEmail,
        subject: `${headline[status] ?? 'An update on your claim'} (${claim.reference})`,
        body:
          `Hello ${claim.claimantName ?? 'there'},\n\n` +
          `Your claim ${claim.reference} against policy ${claim.policyNumber} is now "${status}".\n` +
          (note ? `\n${note}\n` : '') +
          `\nIf you have questions, quote your claim reference when you contact us.\n`,
      });
    } catch (error) {
      this.logger.warn(`Failed to update claimant on ${claim.reference}: ${describe(error)}`);
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
