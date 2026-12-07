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
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ChangePasswordDto } from '../auth/dto/change-password.dto';
import { AdminUsersService, type AdminUserView } from './admin-users.service';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Post('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async changeOwnPassword(
    @CurrentUser() admin: AuthenticatedAdmin,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.adminUsers.changeOwnPassword(admin.id, dto.currentPassword, dto.newPassword);
  }

  @Get()
  @Roles('super_admin', 'admin')
  list(): Promise<AdminUserView[]> {
    return this.adminUsers.list();
  }

  @Get(':id')
  @Roles('super_admin', 'admin')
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
