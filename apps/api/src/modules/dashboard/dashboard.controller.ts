import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { QueryActivityDto } from './dto/query-activity.dto';

@Controller('admin/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('overview')
  overview() {
    return this.dashboard.overview();
  }

  @Get('activity')
  activity(@Query() query: QueryActivityDto) {
    return this.dashboard.activity(query);
  }
}
