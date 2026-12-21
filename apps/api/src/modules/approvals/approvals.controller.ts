import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ApprovalsService } from './approvals.service';
import { CreateApprovalDto, DecideApprovalDto, QueryApprovalsDto } from './dto/approval.dto';

@Controller('admin/approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(@Query() query: QueryApprovalsDto) {
    return this.approvals.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.approvals.findById(id);
  }

  @Post()
  @Roles('super_admin', 'approver', 'operations')
  request(@Body() dto: CreateApprovalDto, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.approvals.request(dto, admin);
  }

  @Post(':id/approve')
  @Roles('super_admin', 'approver')
  @HttpCode(HttpStatus.OK)
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideApprovalDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.approvals.approve(id, dto.note, admin);
  }

  @Post(':id/reject')
  @Roles('super_admin', 'approver')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideApprovalDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.approvals.reject(id, dto.note, admin);
  }

  @Post(':id/cancel')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.approvals.cancel(id, admin);
  }
}
