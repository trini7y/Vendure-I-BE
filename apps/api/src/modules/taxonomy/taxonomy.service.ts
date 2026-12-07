import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category, Sector } from '../../db/entities';
import { uniqueSlug } from '../../common/utils/slug';
import type { CreateTaxonomyTermDto, UpdateTaxonomyTermDto } from './dto/taxonomy.dto';

export type TaxonomyKind = 'category' | 'sector';

type TaxonomyRow = Category | Sector;

@Injectable()
export class TaxonomyService {
  constructor(
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Sector) private readonly sectors: Repository<Sector>,
  ) {}

  list(kind: TaxonomyKind, activeOnly = false): Promise<TaxonomyRow[]> {
    return this.repo(kind).find({
      ...(activeOnly && { where: { isActive: true } }),
      order: { sortOrder: 'ASC', name: 'ASC' },
    });
  }

  async findById(kind: TaxonomyKind, id: string): Promise<TaxonomyRow> {
    const row = await this.repo(kind).findOne({ where: { id } });
    if (!row) throw new NotFoundException(`${label(kind)} not found`);
    return row;
  }

  async create(kind: TaxonomyKind, dto: CreateTaxonomyTermDto): Promise<TaxonomyRow> {
    const repo = this.repo(kind);
    const slug = await uniqueSlug(dto.name, (candidate) =>
      repo.exists({ where: { slug: candidate } }),
    );

    return repo.save(repo.create({ ...dto, slug }));
  }

  async update(kind: TaxonomyKind, id: string, dto: UpdateTaxonomyTermDto): Promise<TaxonomyRow> {
    await this.findById(kind, id);
    await this.repo(kind).update({ id }, { ...dto });
    return this.findById(kind, id);
  }

  async deactivate(kind: TaxonomyKind, id: string): Promise<TaxonomyRow> {
    await this.findById(kind, id);
    await this.repo(kind).update({ id }, { isActive: false });
    return this.findById(kind, id);
  }

  private repo(kind: TaxonomyKind): Repository<Category> | Repository<Sector> {
    return kind === 'category' ? this.categories : this.sectors;
  }
}

function label(kind: TaxonomyKind): string {
  return kind === 'category' ? 'Category' : 'Sector';
}
