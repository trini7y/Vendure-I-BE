import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Product, SubscriptionPlan } from '../../db/entities';
import { ObjectStorage } from '../../integrations/storage/storage.interface';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import type { QueryCatalogueDto } from './dto/public-catalogue.dto';

export interface CatalogueItem {
  id: string;
  slug: string;
  title: string;
  shortDescription: string | null;
  fullDescription?: string | null;
  fulfilmentType: string;
  priceMinor: number | null;
  currency: string;
  coveragePeriodValue: number | null;
  coveragePeriodUnit: string | null;
  ctaType: string;
  ctaDestination: string | null;
  imageUrl: string | null;
  category: { name: string; slug: string } | null;
  sector: { name: string; slug: string } | null;
  partner: { name: string } | null;
  plans?: CataloguePlan[];
}

export interface CataloguePlan {
  id: string;
  name: string;
  description: string | null;
  priceMinor: number;
  currency: string;
  durationValue: number;
  durationUnit: string;
}

@Injectable()
export class CatalogueService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    private readonly storage: ObjectStorage,
  ) {}

  async list(query: QueryCatalogueDto): Promise<Paginated<CatalogueItem>> {
    const qb = this.baseQuery();

    if (query.category) qb.andWhere('category.slug = :category', { category: query.category });
    if (query.sector) qb.andWhere('sector.slug = :sector', { sector: query.sector });
    if (query.search) qb.andWhere('product.title ilike :search', { search: `%${query.search}%` });

    const [rows, total] = await qb
      .orderBy('product.sortOrder', 'ASC')
      .addOrderBy('product.publishedAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    const items = rows.map((row) => this.toItem(row));
    await this.attachPlans(items);

    return paginate(items, total, query.page, query.limit);
  }

  async findBySlug(slug: string): Promise<CatalogueItem> {
    const row = await this.baseQuery().andWhere('product.slug = :slug', { slug }).getOne();

    if (!row) throw new NotFoundException('Product not found');

    const item = this.toItem(row, true);
    await this.attachPlans([item]);

    return item;
  }

  async filters() {
    const rows = await this.baseQuery().getMany();

    const categories = new Map<string, { name: string; slug: string }>();
    const sectors = new Map<string, { name: string; slug: string }>();

    for (const row of rows) {
      if (row.category?.isActive) {
        categories.set(row.category.slug, { name: row.category.name, slug: row.category.slug });
      }
      if (row.sector?.isActive) {
        sectors.set(row.sector.slug, { name: row.sector.name, slug: row.sector.slug });
      }
    }

    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

    return {
      categories: [...categories.values()].sort(byName),
      sectors: [...sectors.values()].sort(byName),
    };
  }

  private baseQuery() {
    return this.products
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.sector', 'sector')
      .leftJoinAndSelect('product.partner', 'partner')
      .where('product.status = :status', { status: 'published' });
  }

  private toItem(row: Product, includeFullDescription = false): CatalogueItem {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      shortDescription: row.shortDescription,
      ...(includeFullDescription && { fullDescription: row.fullDescription }),
      fulfilmentType: row.fulfilmentType,
      priceMinor: row.priceMinor,
      currency: row.currency,
      coveragePeriodValue: row.coveragePeriodValue,
      coveragePeriodUnit: row.coveragePeriodUnit,
      ctaType: row.ctaType,
      ctaDestination: row.ctaDestination,
      imageUrl: row.imageKey ? this.storage.publicUrl(row.imageKey) : null,
      category: row.category ? { name: row.category.name, slug: row.category.slug } : null,
      sector: row.sector ? { name: row.sector.name, slug: row.sector.slug } : null,
      partner: row.partner ? { name: row.partner.name } : null,
    };
  }

  private async attachPlans(items: CatalogueItem[]): Promise<void> {
    const subscriptionItems = items.filter((item) => item.fulfilmentType === 'subscription');

    if (subscriptionItems.length === 0) return;

    const rows = await this.plans.find({
      where: { isActive: true, productId: In(subscriptionItems.map((item) => item.id)) },
      order: { sortOrder: 'ASC', priceMinor: 'ASC' },
    });

    const byProduct = new Map<string, CataloguePlan[]>();

    for (const row of rows) {
      const list = byProduct.get(row.productId) ?? [];
      list.push({
        id: row.id,
        name: row.name,
        description: row.description,
        priceMinor: row.priceMinor,
        currency: row.currency,
        durationValue: row.durationValue,
        durationUnit: row.durationUnit,
      });
      byProduct.set(row.productId, list);
    }

    for (const item of subscriptionItems) {
      item.plans = byProduct.get(item.id) ?? [];
    }
  }
}
