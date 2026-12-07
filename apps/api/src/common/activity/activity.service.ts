import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { ActorType } from '@vpi/shared';
import { ActivityLog, jsonColumn } from '../../db/entities';
import type { AuthenticatedAdmin } from '../../modules/auth/auth.types';

export interface RecordActivityInput {
  action: string;
  entityType?: string;
  entityId?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  actorType?: ActorType;
  admin?: AuthenticatedAdmin;
}

@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(
    @InjectRepository(ActivityLog) private readonly activity: Repository<ActivityLog>,
  ) {}

  async record(input: RecordActivityInput): Promise<void> {
    try {
      await this.activity.insert({
        actorType: input.actorType ?? (input.admin ? 'admin' : 'system'),
        actorAdminId: input.admin?.id ?? null,
        actorLabel: input.admin ? `${input.admin.name} <${input.admin.email}>` : 'system',
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        summary: input.summary ?? null,
        metadata: jsonColumn(input.metadata ?? {}),
      });
    } catch (error) {
      this.logger.warn(
        `Failed to record activity "${input.action}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
