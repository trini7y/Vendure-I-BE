import { Controller, Get, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WEBHOOK_EVENT_STATUSES, type WebhookEventStatus } from '@vpi/shared';
import { WebhookEvent } from '../../db/entities';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';

export class QueryWebhookEventsDto extends PaginationDto {
  @IsOptional()
  @IsIn(WEBHOOK_EVENT_STATUSES)
  status?: WebhookEventStatus;

  @IsOptional()
  @IsString()
  provider?: string;
}

@Controller('admin/webhook-events')
export class WebhookEventsController {
  constructor(@InjectRepository(WebhookEvent) private readonly events: Repository<WebhookEvent>) {}

  @Get()
  async list(@Query() query: QueryWebhookEventsDto) {
    const qb = this.events
      .createQueryBuilder('event')
      .leftJoin('event.transaction', 'transaction')
      .select([
        'event.id as id',
        'event.provider as provider',
        'event.event_id as "eventId"',
        'event.event_type as "eventType"',
        'event.signature_valid as "signatureValid"',
        'event.status as status',
        'event.attempts as attempts',
        'event.error as error',
        'event.received_at as "receivedAt"',
        'event.processed_at as "processedAt"',
        'transaction.reference as "transactionReference"',
      ]);

    if (query.status) qb.andWhere('event.status = :status', { status: query.status });
    if (query.provider) qb.andWhere('event.provider = :provider', { provider: query.provider });

    const total = await qb.getCount();
    const rows = await qb
      .orderBy('event.received_at', 'DESC')
      .limit(query.limit)
      .offset(query.offset)
      .getRawMany();

    return paginate(rows, total, query.page, query.limit);
  }
}
