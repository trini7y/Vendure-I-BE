import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../../common/security/rate-limit';
import { CustomerAuthGuard } from '../customer-auth/customer-auth.guard';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CreateOrderDto, CreateQuoteDto } from './dto/quote.dto';
import { BillingService } from './billing.service';
import { OrdersService } from './orders.service';
import { QuotesService } from './quotes.service';

@Public()
@Controller()
export class QuotesController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
  ) {}

  @RateLimit(60, 15 * 60_000)
  @Post('quotes')
  @HttpCode(HttpStatus.OK)
  quote(@Body() dto: CreateQuoteDto) {
    return this.quotes.create(dto);
  }

  @RateLimit(10, 15 * 60_000)
  @Post('orders')
  createOrder(@Body() dto: CreateOrderDto) {
    return this.orders.create(dto);
  }

  @UseGuards(CustomerAuthGuard)
  @Get('orders')
  myOrders(@Query() query: PaginationDto, @Req() request: Request) {
    return this.orders.listForCustomer(request.customer!.id, query.page, query.limit);
  }

  @UseGuards(CustomerAuthGuard)
  @Get('orders/:reference/invoice')
  invoice(@Param('reference') reference: string, @Req() request: Request) {
    return this.billing.forCustomer(reference.slice(0, 64), request.customer!.id, 'invoice');
  }

  @UseGuards(CustomerAuthGuard)
  @Get('orders/:reference/receipt')
  receipt(@Param('reference') reference: string, @Req() request: Request) {
    return this.billing.forCustomer(reference.slice(0, 64), request.customer!.id, 'receipt');
  }

  @UseGuards(CustomerAuthGuard)
  @Get('orders/:reference')
  order(@Param('reference') reference: string, @Req() request: Request) {
    return this.orders.findForCustomer(reference, request.customer!.id);
  }
}
