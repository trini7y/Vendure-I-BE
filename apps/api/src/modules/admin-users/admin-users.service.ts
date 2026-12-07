import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import type { AdminRole } from '@vpi/shared';
import { AdminUser } from '../../db/entities';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import type { CreateAdminUserDto } from './dto/create-admin-user.dto';
import type { UpdateAdminUserDto } from './dto/update-admin-user.dto';

export interface AdminUserView {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

const VIEW_COLUMNS = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(AdminUser) private readonly admins: Repository<AdminUser>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  async list(): Promise<AdminUserView[]> {
    return this.admins.find({ select: VIEW_COLUMNS, order: { createdAt: 'ASC' } });
  }

  async findById(id: string): Promise<AdminUserView> {
    const row = await this.admins.findOne({ where: { id }, select: VIEW_COLUMNS });

    if (!row) {
      throw new NotFoundException('Admin user not found');
    }

    return row;
  }

  async create(dto: CreateAdminUserDto): Promise<AdminUserView> {
    const email = dto.email.trim().toLowerCase();

    if (await this.admins.exists({ where: { email } })) {
      throw new ConflictException('An admin user with that email already exists');
    }

    const created = await this.admins.save(
      this.admins.create({
        email,
        name: dto.name,
        passwordHash: await this.passwords.hash(dto.password),
        role: dto.role,
        isActive: dto.isActive ?? true,
      }),
    );

    return this.findById(created.id);
  }

  async update(id: string, dto: UpdateAdminUserDto, actingAdminId: string): Promise<AdminUserView> {
    const existing = await this.findById(id);

    if (id === actingAdminId && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    if (id === actingAdminId && dto.role && dto.role !== existing.role) {
      throw new BadRequestException('You cannot change your own role');
    }

    if (existing.role === 'super_admin' && (dto.role !== undefined || dto.isActive === false)) {
      await this.assertNotLastActiveSuperAdmin(id);
    }

    await this.admins.update(
      { id },
      {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.role !== undefined && { role: dto.role }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    );

    const roleChanged = dto.role !== undefined && dto.role !== existing.role;
    if (roleChanged || dto.isActive === false) {
      await this.tokens.revokeAllForUser(id);
    }

    return this.findById(id);
  }

  async changeOwnPassword(id: string, currentPassword: string, newPassword: string): Promise<void> {
    const row = await this.admins.findOne({ where: { id } });

    if (!row) {
      throw new NotFoundException('Admin user not found');
    }

    if (!(await this.passwords.verify(row.passwordHash, currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.setPassword(id, newPassword);
  }

  async resetPassword(id: string, newPassword: string): Promise<void> {
    await this.findById(id);
    await this.setPassword(id, newPassword);
  }

  private async setPassword(id: string, newPassword: string): Promise<void> {
    await this.admins.update({ id }, { passwordHash: await this.passwords.hash(newPassword) });

    await this.tokens.revokeAllForUser(id);
  }

  private async assertNotLastActiveSuperAdmin(id: string): Promise<void> {
    const others = await this.admins.count({
      where: { role: 'super_admin', isActive: true, id: Not(id) },
    });

    if (others === 0) {
      throw new BadRequestException(
        'This is the only super admin; promote another account before changing this one',
      );
    }
  }
}
