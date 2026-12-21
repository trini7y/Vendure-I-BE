import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { AdminQuotesService } from './admin-quotes.service';
import { InsurerPriceDto, QueryQuotesDto } from './dto/admin-quote.dto';

const ref = (value: string) => value.slice(0, 64);

@Controller('admin/quotes')
export class AdminQuotesController {
  constructor(private readonly quotes: AdminQuotesService) {}

  @Get()
  list(@Query() query: QueryQuotesDto) {
    return this.quotes.list(query);
  }

  @Get(':reference')
  findOne(@Param('reference') reference: string) {
    return this.quotes.findByReference(ref(reference));
  }

  @Post(':reference/insurer-price')
  @Roles('super_admin', 'approver', 'operations')
  @HttpCode(HttpStatus.OK)
  insurerPrice(
    @Param('reference') reference: string,
    @Body() dto: InsurerPriceDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.quotes.recordInsurerPrice(ref(reference), dto, admin);
  }
}
