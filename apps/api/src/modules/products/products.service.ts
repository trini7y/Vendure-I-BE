import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import {
  Category,
  InsurancePartner,
  Product,
  Sector,
  SubscriptionPlan,
  Transaction,
} from '../../db/entities';
import { ObjectStorage } from '../../integrations/storage/storage.interface';
import { ActivityService } from '../../common/activity/activity.service';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { uniqueSlug } from '../../common/utils/slug';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { assertMayChangeLivePrice } from '../../common/security/live-price';
import type { CreateProductDto } from './dto/create-product.dto';
import type { UpdateProductDto } from './dto/update-product.dto';
import type { QueryProductsDto } from './dto/query-products.dto';

export interface ProductView extends Omit<Product, 'category' | 'sector' | 'partner' | 'createdBy' | 'plans'> {
  imageUrl: string | null;
  categoryName: string | null;
  sectorName: string | null;
  partnerName: string | null;
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    @InjectRepository(Transaction) private readonly transactions: Repository<Transaction>,
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Sector) private readonly sectors: Repository<Sector>,
    @InjectRepository(InsurancePartner) private readonly partners: Repository<InsurancePartner>,
    private readonly storage: ObjectStorage,
    private readonly activity: ActivityService,
  ) {}

  async list(query: QueryProductsDto): Promise<Paginated<ProductView>> {
    const qb = this.baseQuery();

    if (query.status) qb.andWhere('product.status = :status', { status: query.status });
    if (query.fulfilmentType) {
      qb.andWhere('product.fulfilmentType = :fulfilmentType', {
        fulfilmentType: query.fulfilmentType,
      });
    }
    if (query.categoryId) qb.andWhere('product.categoryId = :categoryId', { categoryId: query.categoryId });
    if (query.sectorId) qb.andWhere('product.sectorId = :sectorId', { sectorId: query.sectorId });
    if (query.partnerId) qb.andWhere('product.partnerId = :partnerId', { partnerId: query.partnerId });
    if (query.search) qb.andWhere('product.title ilike :search', { search: `%${query.search}%` });

    const [rows, total] = await qb
      .orderBy('product.sortOrder', 'ASC')
      .addOrderBy('product.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();

    return paginate(rows.map((row) => this.toView(row)), total, query.page, query.limit);
  }

  async findById(id: string): Promise<ProductView> {
    const row = await this.baseQuery().andWhere('product.id = :id', { id }).getOne();

    if (!row) throw new NotFoundException('Product not found');
    return this.toView(row);
  }

  async create(dto: CreateProductDto, admin: AuthenticatedAdmin): Promise<ProductView> {
    await this.assertLookupsExist(dto);

    const slug = await uniqueSlug(dto.slug ?? dto.title, (candidate) =>
      this.products.exists({ where: { slug: candidate } }),
    );

    const created = await this.products.save(
      this.products.create({
        ...this.writableFields(dto),
        slug,
        title: dto.title,
        fulfilmentType: dto.fulfilmentType,
        createdByAdminId: admin.id,
      }),
    );

    await this.activity.record({
      admin,
      action: 'product.created',
      entityType: 'product',
      entityId: created.id,
      summary: `Created product "${dto.title}"`,
    });

    return this.findById(created.id);
  }

  async update(id: string, dto: UpdateProductDto, admin: AuthenticatedAdmin): Promise<ProductView> {
    const existing = await this.findById(id);
    await this.assertLookupsExist(dto);

    const changes = <K extends keyof ProductView>(key: K) =>
      dto[key as keyof UpdateProductDto] !== undefined && dto[key as keyof UpdateProductDto] !== existing[key];
    const pricingKeys = [
      'priceMinor',
      'priceRule',
      'priceTerm',
      'approvalReference',
      'currency',
      'coveragePeriodValue',
      'coveragePeriodUnit',
      'fulfilmentType',
    ] as const;
    if (existing.status === 'published' && pricingKeys.some(changes)) {
      assertMayChangeLivePrice(admin);
    }

    if (dto.fulfilmentType && dto.fulfilmentType !== existing.fulfilmentType) {
      if (await this.transactions.exists({ where: { productId: id } })) {
        throw new ConflictException(
          'This product already has transactions; its fulfilment type can no longer be changed',
        );
      }
    }

    const slug =
      dto.slug && dto.slug !== existing.slug
        ? await uniqueSlug(dto.slug, (candidate) =>
            this.products.exists({ where: { slug: candidate, id: Not(id) } }),
          )
        : undefined;

    await this.products.update(
      { id },
      {
        ...this.writableFields(dto),
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.fulfilmentType !== undefined && { fulfilmentType: dto.fulfilmentType }),
        ...(slug && { slug }),
      },
    );

    await this.activity.record({
      admin,
      action: 'product.updated',
      entityType: 'product',
      entityId: id,
      summary: `Updated product "${dto.title ?? existing.title}"`,
    });

    return this.findById(id);
  }

  async publish(id: string, admin: AuthenticatedAdmin): Promise<ProductView> {
    const product = await this.findById(id);

    if (product.status === 'archived') {
      throw new BadRequestException(
        `"${product.title}" is archived. Restore it to draft before publishing it again.`,
      );
    }

    await this.assertPublishable(product);

    await this.products.update({ id }, { status: 'published', publishedAt: new Date() });

    await this.activity.record({
      admin,
      action: 'product.published',
      entityType: 'product',
      entityId: id,
      summary: `Published product "${product.title}"`,
    });

    return this.findById(id);
  }

  async unpublish(id: string, admin: AuthenticatedAdmin): Promise<ProductView> {
    const product = await this.findById(id);
    await this.products.update({ id }, { status: 'draft' });

    await this.activity.record({
      admin,
      action: 'product.unpublished',
      entityType: 'product',
      entityId: id,
      summary: `Unpublished product "${product.title}"`,
    });

    return this.findById(id);
  }

  async archive(id: string, admin: AuthenticatedAdmin): Promise<ProductView> {
    const product = await this.findById(id);

    if (product.status === 'published') {
      assertMayChangeLivePrice(admin);
    }
    await this.products.update({ id }, { status: 'archived' });

    await this.activity.record({
      admin,
      action: 'product.archived',
      entityType: 'product',
      entityId: id,
      summary: `Archived product "${product.title}"`,
    });

    return this.findById(id);
  }

  async restore(id: string, admin: AuthenticatedAdmin): Promise<ProductView> {
    const product = await this.findById(id);

    if (product.status !== 'archived') {
      throw new BadRequestException('Only archived products can be restored');
    }

    await this.products.update({ id }, { status: 'draft' });

    await this.activity.record({
      admin,
      action: 'product.restored',
      entityType: 'product',
      entityId: id,
      summary: `Restored product "${product.title}" to draft`,
    });

    return this.findById(id);
  }

  async setImage(
    id: string,
    file: { buffer: Buffer; mimetype: string; originalname: string },
    admin: AuthenticatedAdmin,
  ): Promise<ProductView> {
    const product = await this.findById(id);
    const extension = EXTENSIONS[file.mimetype];

    const key = `products/${id}/${Date.now()}.${extension}`;

    const stored = await this.storage.put({
      key,
      body: file.buffer,
      contentType: file.mimetype,
      cacheControl: 'public, max-age=31536000, immutable',
    });

    await this.products.update({ id }, { imageKey: stored.key });

    if (product.imageKey && product.imageKey !== stored.key) {
      await this.storage.delete(product.imageKey);
    }

    await this.activity.record({
      admin,
      action: 'product.image_updated',
      entityType: 'product',
      entityId: id,
      summary: `Updated image for "${product.title}"`,
    });

    return this.findById(id);
  }

  async removeImage(id: string, admin: AuthenticatedAdmin): Promise<ProductView> {
    const product = await this.findById(id);

    if (product.imageKey) {
      await this.products.update({ id }, { imageKey: null });
      await this.storage.delete(product.imageKey);
    }

    await this.activity.record({
      admin,
      action: 'product.image_removed',
      entityType: 'product',
      entityId: id,
      summary: `Removed image from "${product.title}"`,
    });

    return this.findById(id);
  }

  private baseQuery() {
    return this.products
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.sector', 'sector')
      .leftJoinAndSelect('product.partner', 'partner');
  }

  private toView(row: Product): ProductView {
    const { category, sector, partner, createdBy, plans, ...rest } = row as Product & {
      createdBy?: unknown;
      plans?: unknown;
    };

    return {
      ...(rest as Omit<ProductView, 'imageUrl' | 'categoryName' | 'sectorName' | 'partnerName'>),
      imageUrl: row.imageKey ? this.storage.publicUrl(row.imageKey) : null,
      categoryName: category?.name ?? null,
      sectorName: sector?.name ?? null,
      partnerName: partner?.name ?? null,
    };
  }

  private writableFields(dto: UpdateProductDto) {
    return {
      ...(dto.categoryId !== undefined && { categoryId: dto.categoryId }),
      ...(dto.sectorId !== undefined && { sectorId: dto.sectorId }),
      ...(dto.partnerId !== undefined && { partnerId: dto.partnerId }),
      ...(dto.shortDescription !== undefined && { shortDescription: dto.shortDescription }),
      ...(dto.fullDescription !== undefined && { fullDescription: dto.fullDescription }),
      ...(dto.priceMinor !== undefined && { priceMinor: dto.priceMinor }),
      ...(dto.currency !== undefined && { currency: dto.currency }),
      ...(dto.coveragePeriodValue !== undefined && {
        coveragePeriodValue: dto.coveragePeriodValue,
      }),
      ...(dto.coveragePeriodUnit !== undefined && { coveragePeriodUnit: dto.coveragePeriodUnit }),
      ...(dto.ctaType !== undefined && { ctaType: dto.ctaType }),
      ...(dto.ctaDestination !== undefined && { ctaDestination: dto.ctaDestination }),
      ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      ...(dto.content !== undefined && { content: { ...dto.content } }),
      ...(dto.disclosures !== undefined && {
        disclosures: dto.disclosures.map((d) => ({
          id: d.id,
          title: d.title,
          signedOff: d.signedOff,
          ref: d.ref ?? null,
        })),
      }),
      ...(dto.priceRule !== undefined && { priceRule: dto.priceRule || null }),
      ...(dto.priceTerm !== undefined && { priceTerm: dto.priceTerm || null }),
      ...(dto.approvalReference !== undefined && { approvalReference: dto.approvalReference }),
    };
  }

  private async assertPublishable(product: ProductView): Promise<void> {
    const problems: string[] = [];

    if (!product.shortDescription) {
      problems.push('a short description is required');
    }

    if (
      product.fulfilmentType === 'one_off_policy' &&
      product.ctaType !== 'request_quote' &&
      product.priceMinor === null
    ) {
      problems.push('a price is required');
    }

    if (product.fulfilmentType === 'external_link' && !product.ctaDestination) {
      problems.push('a call-to-action destination is required');
    }

    if (product.fulfilmentType === 'subscription') {
      const active = await this.plans.exists({
        where: { productId: product.id, isActive: true },
      });

      if (!active) problems.push('at least one active subscription plan is required');
    }

    if (problems.length) {
      throw new BadRequestException(`Cannot publish "${product.title}": ${problems.join('; ')}`);
    }
  }

  private async assertLookupsExist(dto: UpdateProductDto): Promise<void> {
    if (dto.categoryId && !(await this.categories.exists({ where: { id: dto.categoryId } }))) {
      throw new BadRequestException('categoryId does not match any category');
    }

    if (dto.sectorId && !(await this.sectors.exists({ where: { id: dto.sectorId } }))) {
      throw new BadRequestException('sectorId does not match any sector');
    }

    if (dto.partnerId && !(await this.partners.exists({ where: { id: dto.partnerId } }))) {
      throw new BadRequestException('partnerId does not match any insurance partner');
    }
  }
}

export const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
