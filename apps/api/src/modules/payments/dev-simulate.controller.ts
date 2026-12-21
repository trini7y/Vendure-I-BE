import { BadRequestException, Body, Controller, NotFoundException, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { AppConfig } from '../../config/config.module';
import { Transaction } from '../../db/entities';
import {
  MockPaymentProvider,
  MOCK_SIGNATURE_HEADER,
} from '../../integrations/payments/mock-payment.provider';
import { Public } from '../auth/decorators/public.decorator';
import { WebhookService } from './webhook.service';

export class SimulatePaymentDto {
  @IsString()
  @MaxLength(100)
  reference!: string;

  @IsOptional()
  @IsIn(['succeeded', 'failed'])
  outcome?: 'succeeded' | 'failed';

  @IsOptional()
  @IsString()
  eventId?: string;
}

@Public()
@Controller('dev/payments')
export class DevSimulateController {
  constructor(
    private readonly config: AppConfig,
    private readonly mock: MockPaymentProvider,
    private readonly webhooks: WebhookService,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
  ) {}

  @Post('simulate')
  async simulate(@Body() dto: SimulatePaymentDto) {
    if (
      !this.config.get('ENABLE_DEV_PAYMENT_SIMULATOR') ||
      this.config.isProduction ||
      this.config.get('PAYMENT_PROVIDER') !== 'mock'
    ) {
      throw new NotFoundException();
    }

    // An order reference stands for the order's latest payment.
    const transaction =
      (await this.transactions.findOne({ where: { reference: dto.reference } })) ??
      (await this.transactions.findOne({
        where: { order: { reference: dto.reference } },
        order: { createdAt: 'DESC' },
      }));

    if (!transaction) {
      throw new BadRequestException(`No transaction with reference "${dto.reference}"`);
    }

    const succeeded = (dto.outcome ?? 'succeeded') === 'succeeded';

    const body = {
      id: dto.eventId ?? `evt_${randomUUID()}`,
      event: succeeded ? 'payment.succeeded' : 'payment.failed',
      data: {
        reference: transaction.reference,
        provider_reference: transaction.providerReference,
        amount: transaction.amountMinor,
        currency: transaction.currency,
        ...(succeeded ? {} : { failure_reason: 'Card declined (simulated)' }),
      },
    };

    const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    const signature = this.mock.sign(rawBody);

    const result = await this.webhooks.handle(rawBody, { [MOCK_SIGNATURE_HEADER]: signature });

    return { sent: body, signature, result };
  }
}
