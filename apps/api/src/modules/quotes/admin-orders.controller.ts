import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { AdminOrdersService } from './admin-orders.service';
import { BillingService } from './billing.service';
import { ReceiptEmailService } from './receipt-email.service';
import { InsurerAnswerDto, QueryOrdersDto } from './dto/admin-order.dto';

const ref = (value: string) => value.slice(0, 64);

@Controller('admin/orders')
export class AdminOrdersController {
  constructor(
    private readonly orders: AdminOrdersService,
    private readonly billing: BillingService,
    private readonly receipts: ReceiptEmailService,
  ) {}

  @Get()
  list(@Query() query: QueryOrdersDto) {
    return this.orders.list(query);
  }

  @Get(':reference/invoice')
  invoice(@Param('reference') reference: string) {
    return this.billing.forStaff(ref(reference), 'invoice');
  }

  @Get(':reference/receipt')
  receipt(@Param('reference') reference: string) {
    return this.billing.forStaff(ref(reference), 'receipt');
  }

  /** Emails the receipt to the customer again, as when they say it never arrived. */
  @Post(':reference/receipt/send')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  resendReceipt(@Param('reference') reference: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.receipts.resend(ref(reference), admin);
  }

  @Get(':reference')
  findOne(@Param('reference') reference: string) {
    return this.orders.findByReference(ref(reference));
  }

  @Post(':reference/lines/:lineId/insurer-answer')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  insurerAnswer(
    @Param('reference') reference: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: InsurerAnswerDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.orders.recordInsurerAnswer(ref(reference), lineId, dto, admin);
  }

  @Post(':reference/lines/:lineId/chase')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  chase(
    @Param('reference') reference: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.orders.chase(ref(reference), lineId, admin);
  }

  @Post(':reference/lines/:lineId/retry')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  retry(
    @Param('reference') reference: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.orders.retry(ref(reference), lineId, admin);
  }
}
