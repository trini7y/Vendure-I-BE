import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ClaimsService } from './claims.service';
import { CLAIM_TRANSITIONS } from './claim-workflow';
import {
  AssignClaimDto,
  QueryClaimsDto,
  RouteClaimDto,
  UpdateClaimStatusDto,
} from './dto/claim.dto';

@Controller('admin/claims')
export class ClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @Get()
  list(@Query() query: QueryClaimsDto) {
    return this.claims.list(query);
  }

  @Get('status-breakdown')
  statusBreakdown() {
    return this.claims.statusBreakdown();
  }

  @Get('workflow')
  workflow() {
    return CLAIM_TRANSITIONS;
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.claims.findById(id);
  }

  @Patch(':id/status')
  @Roles('super_admin', 'admin', 'operations')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClaimStatusDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.updateStatus(id, dto, admin);
  }

  @Post(':id/route')
  @Roles('super_admin', 'admin', 'operations')
  route(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RouteClaimDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.route(id, dto, admin);
  }

  @Patch(':id/assignee')
  @Roles('super_admin', 'admin', 'operations')
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignClaimDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.assign(id, dto, admin);
  }
}
