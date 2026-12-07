import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { CatalogueService } from './catalogue.service';
import { QueryCatalogueDto } from './dto/public-catalogue.dto';

@Public()
@Controller('catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('products')
  list(@Query() query: QueryCatalogueDto) {
    return this.catalogue.list(query);
  }

  @Get('filters')
  filters() {
    return this.catalogue.filters();
  }

  @Get('products/:slug')
  findOne(@Param('slug') slug: string) {
    return this.catalogue.findBySlug(slug);
  }
}
