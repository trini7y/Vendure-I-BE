import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminRefreshToken, AdminUser } from '../../db/entities';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import { TwoFactorService } from './two-factor.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { RateLimitGuard } from '../../common/security/rate-limit';

@Global()
@Module({
  imports: [JwtModule.register({}), TypeOrmModule.forFeature([AdminUser, AdminRefreshToken])],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    TwoFactorService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [AuthService, PasswordService, TokenService, TwoFactorService],
})
export class AuthModule {}
