import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { TaxonomyService } from './taxonomy.service';
import { CreateTaxonomyTermDto, UpdateTaxonomyTermDto } from './dto/taxonomy.dto';

@Controller('admin')
export class TaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get('categories')
  listCategories() {
    return this.taxonomy.list('category');
  }

  @Post('categories')
  @Roles('super_admin', 'approver', 'operations')
  createCategory(@Body() dto: CreateTaxonomyTermDto) {
    return this.taxonomy.create('category', dto);
  }

  @Patch('categories/:id')
  @Roles('super_admin', 'approver', 'operations')
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaxonomyTermDto) {
    return this.taxonomy.update('category', id, dto);
  }

  @Delete('categories/:id')
  @Roles('super_admin', 'approver', 'operations')
  deactivateCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.taxonomy.deactivate('category', id);
  }

  @Get('sectors')
  listSectors() {
    return this.taxonomy.list('sector');
  }

  @Post('sectors')
  @Roles('super_admin', 'approver', 'operations')
  createSector(@Body() dto: CreateTaxonomyTermDto) {
    return this.taxonomy.create('sector', dto);
  }

  @Patch('sectors/:id')
  @Roles('super_admin', 'approver', 'operations')
  updateSector(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaxonomyTermDto) {
    return this.taxonomy.update('sector', id, dto);
  }

  @Delete('sectors/:id')
  @Roles('super_admin', 'approver', 'operations')
  deactivateSector(@Param('id', ParseUUIDPipe) id: string) {
    return this.taxonomy.deactivate('sector', id);
  }
}
