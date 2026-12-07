import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type SelectQueryBuilder } from 'typeorm';
import type { ClaimStatus } from '@vpi/shared';
import {
  AdminUser,
  Claim,
  ClaimEvent,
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
  AssignClaimDto,
  CreateClaimDto,
  QueryClaimsDto,
  RouteClaimDto,
  UpdateClaimStatusDto,
} from './dto/claim.dto';

@Injectable()
export class ClaimsService {
  private readonly logger = new Logger(ClaimsService.name);

  constructor(
    @InjectRepository(Claim) private readonly claims: Repository<Claim>,
    @InjectRepository(ClaimEvent) private readonly claimEvents: Repository<ClaimEvent>,
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(InsurancePartner) private readonly partners: Repository<InsurancePartner>,
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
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

    return paginate(rows.map((row) => this.toView(row)), total, query.page, query.limit);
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

    return { ...this.toView(claim), timeline };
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

    await this.notifyPartner(claim, partner, dto.note);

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
      .leftJoinAndSelect('claim.customer', 'customer');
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
  ): Promise<void> {
    if (!partner.contactEmail) {
      this.logger.warn(
        `Routed claim ${claim.reference} to "${partner.name}", which has no contact email on file`,
      );
      return;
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
    } catch (error) {
      this.logger.warn(
        `Failed to notify ${partner.name} about ${claim.reference}: ${describe(error)}`,
      );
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
