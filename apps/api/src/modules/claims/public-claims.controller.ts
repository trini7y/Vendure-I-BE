import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../../common/security/rate-limit';
import { ClaimsService } from './claims.service';
import { CreateClaimDto } from './dto/claim.dto';

@Public()
@Controller('claims')
export class PublicClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @RateLimit(10, 60 * 60_000)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  submit(@Body() dto: CreateClaimDto) {
    return this.claims.submit(dto);
  }
}
