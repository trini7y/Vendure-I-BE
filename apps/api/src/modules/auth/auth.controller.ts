import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../../config/config.module';
import { AuthService, type LoginResult } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { clearRefreshCookie, readRefreshToken, setRefreshCookie } from './auth.cookies';
import type { AuthenticatedAdmin } from './auth.types';
import { RateLimit } from '../../common/security/rate-limit';
import { clientIp } from '../../common/security/client-ip';
import { AnyAdmin } from './decorators/roles.decorator';
import { AllowWithoutTwoFactor } from './decorators/two-factor.decorator';
import { TwoFactorCodeDto, TwoFactorLoginDto } from './dto/two-factor.dto';
import { TwoFactorService } from './two-factor.service';

@Controller('admin/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfig,
    private readonly twoFactor: TwoFactorService,
  ) {}

  @Public()
  @RateLimit(10, 15 * 60_000)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(dto.email, dto.password, requestContext(request, this.config));
    if ('twoFactorRequired' in result) return result;
    return this.respondWithSession(result, response);
  }

  @Public()
  @RateLimit(10, 15 * 60_000)
  @Post('login/two-factor')
  @HttpCode(HttpStatus.OK)
  async loginTwoFactor(
    @Body() dto: TwoFactorLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.completeTwoFactorLogin(
      dto.challengeToken,
      dto.code,
      requestContext(request, this.config),
    );
    return this.respondWithSession(result, response);
  }

  @AnyAdmin()
  @AllowWithoutTwoFactor()
  @Post('two-factor/setup')
  @HttpCode(HttpStatus.OK)
  startTwoFactorSetup(@CurrentUser() admin: AuthenticatedAdmin) {
    return this.twoFactor.startSetup(admin.id);
  }

  @AnyAdmin()
  @AllowWithoutTwoFactor()
  @Post('two-factor/enable')
  @HttpCode(HttpStatus.OK)
  enableTwoFactor(@CurrentUser() admin: AuthenticatedAdmin, @Body() dto: TwoFactorCodeDto) {
    return this.twoFactor.enable(admin.id, dto.code);
  }

  @AnyAdmin()
  @Post('two-factor/recovery-codes')
  @HttpCode(HttpStatus.OK)
  regenerateRecoveryCodes(
    @CurrentUser() admin: AuthenticatedAdmin,
    @Body() dto: TwoFactorCodeDto,
  ) {
    return this.twoFactor.regenerateRecoveryCodes(admin.id, dto.code);
  }

  @AnyAdmin()
  @Get('two-factor')
  async twoFactorStatus(@CurrentUser() admin: AuthenticatedAdmin) {
    return {
      enabled: admin.twoFactorEnabled,
      recoveryCodesLeft: admin.twoFactorEnabled
        ? await this.twoFactor.remainingRecoveryCodes(admin.id)
        : 0,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = readRefreshToken(request, dto.refreshToken);

    if (!token) {
      throw new UnauthorizedException('No refresh token supplied');
    }

    const result = await this.auth.refresh(token, requestContext(request, this.config));
    return this.respondWithSession(result, response);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body() dto: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(readRefreshToken(request, dto.refreshToken));
    clearRefreshCookie(response, this.config);
  }

  @AnyAdmin()
  @AllowWithoutTwoFactor()
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @CurrentUser() admin: AuthenticatedAdmin,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logoutAllSessions(admin.id);
    clearRefreshCookie(response, this.config);
  }

  @AnyAdmin()
  @AllowWithoutTwoFactor()
  @Get('me')
  me(@CurrentUser() admin: AuthenticatedAdmin): AuthenticatedAdmin {
    return admin;
  }

  private respondWithSession(result: LoginResult, response: Response) {
    const maxAge = result.refreshExpiresAt.getTime() - Date.now();
    setRefreshCookie(response, this.config, result.refreshToken, maxAge);

    return {
      admin: result.admin,
      accessToken: result.accessToken,
      expiresIn: this.config.get('JWT_ACCESS_TTL'),
    };
  }
}

function requestContext(request: Request, config: AppConfig) {
  return {
    userAgent: request.headers['user-agent'],
    ipAddress: clientIp(request, config.get('CLIENT_IP_FORWARDING_KEY')),
  };
}
