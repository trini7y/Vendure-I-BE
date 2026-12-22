import { Controller, HttpCode, HttpStatus, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { WebhookService } from './webhook.service';

@Public()
@Controller('payments/webhook')
export class WebhookController {
  constructor(private readonly webhooks: WebhookService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(@Req() request: RawBodyRequest<Request>) {
    const rawBody = request.rawBody ?? Buffer.alloc(0);
    const result = await this.webhooks.handle(rawBody, request.headers);

    if (result.outcome === 'invalid_signature') {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    return { received: true, ...result };
  }
}
