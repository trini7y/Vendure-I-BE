import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../../common/security/rate-limit';
import { CustomerAuthGuard } from './customer-auth.guard';
import { CustomerAuthService } from './customer-auth.service';
import {
  CustomerLoginDto,
  CustomerSignupDto,
  ResendVerificationDto,
  VerifyEmailDto,
} from './dto/customer-auth.dto';

@Public()
@Controller('customer/auth')
export class CustomerAuthController {
  constructor(private readonly customerAuth: CustomerAuthService) {}

  @RateLimit(5, 60 * 60_000)
  @Post('signup')
  @HttpCode(HttpStatus.ACCEPTED)
  signup(@Body() dto: CustomerSignupDto) {
    return this.customerAuth.signup(dto);
  }

  @RateLimit(20, 15 * 60_000)
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.customerAuth.verifyEmail(dto);
  }

  @RateLimit(5, 60 * 60_000)
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.customerAuth.resendVerification(dto);
  }

  @RateLimit(10, 15 * 60_000)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: CustomerLoginDto) {
    return this.customerAuth.login(dto);
  }

  @UseGuards(CustomerAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: Request): Promise<void> {
    await this.customerAuth.logout(request.customer!.id);
  }

  @UseGuards(CustomerAuthGuard)
  @Get('me')
  me(@Req() request: Request) {
    return this.customerAuth.me(request.customer!.id);
  }
}
