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

@Controller('admin/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfig,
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
    const result = await this.auth.login(dto.email, dto.password, requestContext(request));
    return this.respondWithSession(result, response);
  }

  @Public()
  @RateLimit(60, 15 * 60_000)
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

    const result = await this.auth.refresh(token, requestContext(request));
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

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @CurrentUser() admin: AuthenticatedAdmin,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logoutAllSessions(admin.id);
    clearRefreshCookie(response, this.config);
  }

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

function requestContext(request: Request) {
  return {
    userAgent: request.headers['user-agent'],
    ipAddress: request.ip,
  };
}
