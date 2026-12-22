import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { PlansService } from './plans.service';
import { CreatePlanDto, UpdatePlanDto } from './dto/plan.dto';

@Controller('admin/products/:productId/plans')
export class ProductPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  list(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.plans.listForProduct(productId);
  }

  @Post()
  @Roles('super_admin', 'approver', 'operations')
  create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreatePlanDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.plans.create(productId, dto, admin);
  }
}

@Controller('admin/plans')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.findById(id);
  }

  @Patch(':id')
  @Roles('super_admin', 'approver', 'operations')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlanDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.plans.update(id, dto, admin);
  }

  @Delete(':id')
  @Roles('super_admin', 'approver', 'operations')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.plans.remove(id, admin);
  }
}
