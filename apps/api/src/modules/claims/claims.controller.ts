import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ClaimsService } from './claims.service';
import { CLAIM_TRANSITIONS } from './claim-workflow';
import {
  ClaimDecisionDto,
  ClaimEvidenceRequestDto,
  ClaimMessageDto,
  HandoffRetryDto,
  InsurerAcknowledgedDto,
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

  @Get('by-reference/:reference')
  findByReference(@Param('reference') reference: string) {
    return this.claims.findByReference(reference.slice(0, 64));
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.claims.findById(id);
  }

  @Patch(':id/status')
  @Roles('super_admin', 'approver', 'operations')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClaimStatusDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.updateStatus(id, dto, admin);
  }

  @Post(':id/route')
  @Roles('super_admin', 'approver', 'operations')
  route(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RouteClaimDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.route(id, dto, admin);
  }

  @Patch(':id/assignee')
  @Roles('super_admin', 'approver', 'operations')
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignClaimDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.assign(id, dto, admin);
  }

  @Post(':id/acknowledged')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  acknowledged(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InsurerAcknowledgedDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.recordAcknowledged(id, dto, admin);
  }

  @Post(':id/decision')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  decision(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClaimDecisionDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.recordDecision(id, dto, admin);
  }

  @Post(':id/messages')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  message(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClaimMessageDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.addMessage(id, dto, admin);
  }

  @Post(':id/evidence-requests')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  requestEvidence(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClaimEvidenceRequestDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.requestEvidence(id, dto, admin);
  }

  @Post(':id/handoff/retry')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  retryHandoff(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoffRetryDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.claims.retryHandoff(id, dto, admin);
  }

  @Post(':id/handoff/escalate')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  escalate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.claims.escalate(id, admin);
  }
}
