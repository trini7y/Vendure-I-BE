import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { AnyAdmin, Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ChangePasswordDto } from '../auth/dto/change-password.dto';
import { AdminUsersService, type AdminUserView } from './admin-users.service';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { AcceptInviteDto, InviteAdminUserDto } from './dto/invite-admin-user.dto';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../../common/security/rate-limit';

@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @AnyAdmin()
  @Post('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async changeOwnPassword(
    @CurrentUser() admin: AuthenticatedAdmin,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.adminUsers.changeOwnPassword(admin.id, dto.currentPassword, dto.newPassword);
  }

  @Get()
  @Roles('super_admin', 'approver', 'operations')
  list(): Promise<AdminUserView[]> {
    return this.adminUsers.list();
  }

  @Get(':id')
  @Roles('super_admin', 'approver', 'operations')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<AdminUserView> {
    return this.adminUsers.findById(id);
  }

  @Post()
  @Roles('super_admin')
  create(@Body() dto: CreateAdminUserDto): Promise<AdminUserView> {
    return this.adminUsers.create(dto);
  }

  @Patch(':id')
  @Roles('super_admin')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminUserDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ): Promise<AdminUserView> {
    return this.adminUsers.update(id, dto, admin.id);
  }

  @Post('invite')
  @Roles('super_admin')
  invite(
    @Body() dto: InviteAdminUserDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ): Promise<AdminUserView> {
    return this.adminUsers.invite(dto, admin);
  }

  @Public()
  @RateLimit(10, 15 * 60_000)
  @Post('invite/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  async acceptInvite(@Body() dto: AcceptInviteDto): Promise<void> {
    await this.adminUsers.acceptInvite(dto.token, dto.password, dto.name);
  }

  @Post(':id/invite/resend')
  @Roles('super_admin')
  @HttpCode(HttpStatus.OK)
  resendInvite(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ): Promise<AdminUserView> {
    return this.adminUsers.resendInvite(id, admin);
  }

  @Post(':id/two-factor/reset')
  @Roles('super_admin')
  @HttpCode(HttpStatus.OK)
  resetTwoFactor(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ): Promise<AdminUserView> {
    return this.adminUsers.resetTwoFactor(id, admin.id);
  }

  @Post(':id/password')
  @Roles('super_admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
  ): Promise<void> {
    await this.adminUsers.resetPassword(id, dto.newPassword);
  }
}
