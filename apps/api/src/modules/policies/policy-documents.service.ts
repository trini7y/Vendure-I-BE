import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { In, Repository } from 'typeorm';
import { Policy, PolicyDocument, type PolicyDocumentKind } from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import { Mailer } from '../../integrations/notifications/notification.interfaces';
import { ObjectStorage } from '../../integrations/storage/storage.interface';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { sniffDocumentType } from './document-upload';

export interface PolicyDocumentView {
  id: string;
  kind: PolicyDocumentKind;
  name: string;
  contentType: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface DocumentFile {
  body: Buffer;
  contentType: string;
  filename: string;
}

const KIND_NAMES: Record<PolicyDocumentKind, string> = {
  schedule: 'Policy schedule',
  certificate: 'Certificate of insurance',
  endorsement: 'Endorsement',
  other: 'Policy document',
};

export function documentView(d: PolicyDocument): PolicyDocumentView {
  return { id: d.id, kind: d.kind, name: d.name, contentType: d.contentType, sizeBytes: d.sizeBytes, createdAt: d.createdAt };
}

@Injectable()
export class PolicyDocumentsService {
  private readonly logger = new Logger(PolicyDocumentsService.name);

  constructor(
    @InjectRepository(Policy) private readonly policies: Repository<Policy>,
    @InjectRepository(PolicyDocument) private readonly documents: Repository<PolicyDocument>,
    private readonly storage: ObjectStorage,
    private readonly activity: ActivityService,
    private readonly mailer: Mailer,
  ) {}

  async list(policyId: string): Promise<PolicyDocumentView[]> {
    await this.policy(policyId);
    const docs = await this.documents.find({ where: { policyId }, order: { createdAt: 'ASC' } });
    return docs.map(documentView);
  }

  /** Documents for several policies at once, keyed by policy. */
  async forPolicies(policyIds: string[]): Promise<Map<string, PolicyDocumentView[]>> {
    const byPolicy = new Map<string, PolicyDocumentView[]>();
    if (!policyIds.length) return byPolicy;
    const docs = await this.documents.find({ where: { policyId: In(policyIds) }, order: { createdAt: 'ASC' } });
    for (const d of docs) byPolicy.set(d.policyId, [...(byPolicy.get(d.policyId) ?? []), documentView(d)]);
    return byPolicy;
  }

  /**
   * Stores a document the insurer issued and tells the holder. Only issued policies carry documents: before that
   * there is nothing from the insurer to show.
   */
  async upload(
    policyId: string,
    file: { buffer: Buffer; originalname: string },
    kind: PolicyDocumentKind,
    name: string | undefined,
    admin: AuthenticatedAdmin,
  ): Promise<PolicyDocumentView> {
    const policy = await this.policy(policyId);
    if (policy.status !== 'issued' && policy.status !== 'active') {
      throw new ConflictException('Documents can be added once the insurer has issued the policy');
    }

    const type = sniffDocumentType(file.buffer);
    if (!type) throw new BadRequestException('That file is not a PDF, PNG or JPEG');

    const id = randomUUID();
    const key = `policies/${policy.id}/${id}.${type.extension}`;
    await this.storage.put({ key, body: file.buffer, contentType: type.contentType, cacheControl: 'private, no-store' });

    const saved = await this.documents.save(
      this.documents.create({
        id,
        policyId: policy.id,
        kind,
        name: name ?? KIND_NAMES[kind],
        storageKey: key,
        contentType: type.contentType,
        sizeBytes: file.buffer.byteLength,
        uploadedById: admin.id,
      }),
    );

    await this.activity.record({
      admin,
      action: 'policy.document_added',
      entityType: 'policy',
      entityId: policy.id,
      summary: `Added "${saved.name}" to policy ${policy.policyNumber ?? policy.id}`,
      metadata: { documentId: saved.id, kind, sizeBytes: saved.sizeBytes },
    });

    try {
      await this.mailer.send({
        to: policy.customer.email,
        subject: `${saved.name} for ${policy.product.title}`,
        body: [
          `Hello ${policy.customer.firstName ?? policy.customer.companyName ?? 'there'},`,
          '',
          `${policy.partner?.name ?? 'Your insurer'} has issued your ${saved.name.toLowerCase()} for policy ${policy.policyNumber ?? ''}.`.replace(' .', '.'),
          'Download it from My policies in your dashboard.',
        ].join('\n'),
      });
    } catch (error) {
      this.logger.warn(`Failed to tell ${policy.customer.email} about a new document: ${error instanceof Error ? error.message : String(error)}`);
    }

    return documentView(saved);
  }

  async remove(policyId: string, documentId: string, admin: AuthenticatedAdmin): Promise<void> {
    const doc = await this.documents.findOne({ where: { id: documentId, policyId } });
    if (!doc) throw new NotFoundException('Document not found');
    await this.documents.delete({ id: doc.id });
    await this.storage.delete(doc.storageKey);
    await this.activity.record({
      admin,
      action: 'policy.document_removed',
      entityType: 'policy',
      entityId: policyId,
      summary: `Removed "${doc.name}" from the policy`,
      metadata: { documentId: doc.id },
    });
  }

  /** The file, for staff, or for the customer who holds the policy (customerId given). Anything else is not found. */
  async file(policyId: string, documentId: string, customerId?: string): Promise<DocumentFile> {
    const doc = await this.documents.findOne({ where: { id: documentId, policyId }, relations: { policy: true } });
    if (!doc || (customerId !== undefined && doc.policy.customerId !== customerId)) {
      throw new NotFoundException('Document not found');
    }
    const stored = await this.storage.get(doc.storageKey);
    if (!stored) throw new NotFoundException('Document not found');
    const ext = doc.storageKey.split('.').pop();
    const base = `${doc.name}${doc.policy.policyNumber ? ` ${doc.policy.policyNumber}` : ''}`.replace(/[^\w .()-]/g, '');
    return { body: stored.body, contentType: doc.contentType, filename: `${base}.${ext}` };
  }

  private async policy(id: string) {
    const policy = await this.policies.findOne({ where: { id }, relations: { customer: true, product: true, partner: true } });
    if (!policy) throw new NotFoundException('Policy not found');
    return policy;
  }
}
