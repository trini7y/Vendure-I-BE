import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InsurancePartner } from '../../db/entities';
import { uniqueSlug } from '../../common/utils/slug';
import type { CreatePartnerDto, UpdatePartnerDto } from './dto/partner.dto';

@Injectable()
export class PartnersService {
  constructor(
    @InjectRepository(InsurancePartner)
    private readonly partners: Repository<InsurancePartner>,
  ) {}

  list(): Promise<InsurancePartner[]> {
    return this.partners.find({ order: { name: 'ASC' } });
  }

  async findById(id: string): Promise<InsurancePartner> {
    const row = await this.partners.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Insurance partner not found');
    return row;
  }

  async create(dto: CreatePartnerDto): Promise<InsurancePartner> {
    const slug = await uniqueSlug(dto.name, (candidate) =>
      this.partners.exists({ where: { slug: candidate } }),
    );

    return this.partners.save(this.partners.create({ ...dto, slug }));
  }

  async update(id: string, dto: UpdatePartnerDto): Promise<InsurancePartner> {
    await this.findById(id);
    await this.partners.update({ id }, { ...dto });
    return this.findById(id);
  }

  async deactivate(id: string): Promise<InsurancePartner> {
    await this.findById(id);
    await this.partners.update({ id }, { isActive: false });
    return this.findById(id);
  }

  async assertUsable(id: string): Promise<void> {
    const partner = await this.findById(id);

    if (!partner.isActive) {
      throw new ConflictException(`Insurance partner "${partner.name}" is deactivated`);
    }
  }
}
