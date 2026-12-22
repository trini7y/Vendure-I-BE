import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { SubscriptionsService } from './subscriptions.service';
import { QuerySubscriptionsDto } from './dto/query-subscriptions.dto';

@Controller('admin/subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  list(@Query() query: QuerySubscriptionsDto) {
    return this.subscriptions.list(query);
  }

  @Get('activation-breakdown')
  activationBreakdown() {
    return this.subscriptions.activationBreakdown();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.findById(id);
  }

  @Post(':id/retry-activation')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.ACCEPTED)
  retryActivation(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.subscriptions.retryActivation(id, admin);
  }
}
