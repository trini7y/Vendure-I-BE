import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { Product, Subscription, SubscriptionPlan } from '../../db/entities';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { assertMayChangeLivePrice } from '../../common/security/live-price';
import type { CreatePlanDto, UpdatePlanDto } from './dto/plan.dto';

export type PlanDeletion =
  | { action: 'deleted'; plan: null }
  | { action: 'deactivated'; plan: SubscriptionPlan };

@Injectable()
export class PlansService {
  constructor(
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    private readonly activity: ActivityService,
  ) {}

  async listForProduct(productId: string): Promise<SubscriptionPlan[]> {
    await this.assertProductExists(productId);

    return this.plans.find({
      where: { productId },
      order: { sortOrder: 'ASC', priceMinor: 'ASC' },
    });
  }

  async findById(id: string): Promise<SubscriptionPlan> {
    const row = await this.plans.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Subscription plan not found');
    return row;
  }

  async create(
    productId: string,
    dto: CreatePlanDto,
    admin: AuthenticatedAdmin,
  ): Promise<SubscriptionPlan> {
    const product = await this.assertProductExists(productId);

    if (product.fulfilmentType !== 'subscription') {
      throw new BadRequestException(
        `"${product.title}" is a ${product.fulfilmentType} product, so it cannot have subscription plans`,
      );
    }

    if (await this.nameTaken(productId, dto.name)) {
      throw new ConflictException(`"${product.title}" already has a plan named "${dto.name}"`);
    }

    if (product.status === 'published' && (dto.isActive ?? true)) {
      assertMayChangeLivePrice(admin);
    }

    const row = await this.plans.save(
      this.plans.create({
        productId,
        name: dto.name,
        description: dto.description ?? null,
        priceMinor: dto.priceMinor,
        currency: dto.currency ?? product.currency,
        durationValue: dto.durationValue,
        durationUnit: dto.durationUnit,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
      }),
    );

    await this.activity.record({
      admin,
      action: 'plan.created',
      entityType: 'subscription_plan',
      entityId: row.id,
      summary: `Added plan "${row.name}" to "${product.title}"`,
      metadata: { productId, priceMinor: row.priceMinor, duration: this.durationLabel(row) },
    });

    return row;
  }

  async update(
    id: string,
    dto: UpdatePlanDto,
    admin: AuthenticatedAdmin,
  ): Promise<SubscriptionPlan> {
    const existing = await this.findById(id);

    if (
      dto.name &&
      dto.name !== existing.name &&
      (await this.nameTaken(existing.productId, dto.name, id))
    ) {
      throw new ConflictException(`This product already has a plan named "${dto.name}"`);
    }

    if (dto.isActive === false) {
      await this.assertNotLastActivePlanOfPublishedProduct(existing);
    }

    const pricingChanged =
      (dto.priceMinor !== undefined && dto.priceMinor !== existing.priceMinor) ||
      (dto.durationValue !== undefined && dto.durationValue !== existing.durationValue) ||
      (dto.durationUnit !== undefined && dto.durationUnit !== existing.durationUnit) ||
      (dto.isActive === true && !existing.isActive);

    if (pricingChanged && (await this.productIsPublished(existing.productId))) {
      assertMayChangeLivePrice(admin);
    }

    await this.plans.update({ id }, { ...dto });
    const row = await this.findById(id);

    await this.activity.record({
      admin,
      action: 'plan.updated',
      entityType: 'subscription_plan',
      entityId: id,
      summary: `Updated plan "${row.name}"`,
      metadata: this.describeChanges(existing, row),
    });

    return row;
  }

  async remove(id: string, admin: AuthenticatedAdmin): Promise<PlanDeletion> {
    const existing = await this.findById(id);
    const sold = await this.subscriptions.exists({ where: { planId: id } });

    await this.assertNotLastActivePlanOfPublishedProduct(existing);

    if (sold) {
      await this.plans.update({ id }, { isActive: false });

      await this.activity.record({
        admin,
        action: 'plan.deactivated',
        entityType: 'subscription_plan',
        entityId: id,
        summary: `Deactivated plan "${existing.name}" (it has subscriptions, so it was kept)`,
      });

      return { action: 'deactivated', plan: await this.findById(id) };
    }

    await this.plans.delete({ id });

    await this.activity.record({
      admin,
      action: 'plan.deleted',
      entityType: 'subscription_plan',
      entityId: id,
      summary: `Deleted unused plan "${existing.name}"`,
    });

    return { action: 'deleted', plan: null };
  }

  private async assertProductExists(productId: string): Promise<Product> {
    const product = await this.products.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private productIsPublished(productId: string): Promise<boolean> {
    return this.products.exists({ where: { id: productId, status: 'published' } });
  }

  private async assertNotLastActivePlanOfPublishedProduct(plan: SubscriptionPlan): Promise<void> {
    if (!plan.isActive) return;

    const product = await this.products.findOne({ where: { id: plan.productId } });

    if (!product || product.status !== 'published') return;

    const others = await this.plans.count({
      where: { productId: plan.productId, isActive: true, id: Not(plan.id) },
    });

    if (others === 0) {
      throw new ConflictException(
        `"${product.title}" is published and this is its only active plan. ` +
          'Add another plan or unpublish the product first.',
      );
    }
  }

  private nameTaken(productId: string, name: string, excludeId?: string): Promise<boolean> {
    return this.plans.exists({
      where: { productId, name, ...(excludeId && { id: Not(excludeId) }) },
    });
  }

  private durationLabel(plan: SubscriptionPlan): string {
    return `${plan.durationValue} ${plan.durationUnit}${plan.durationValue === 1 ? '' : 's'}`;
  }

  private describeChanges(
    before: SubscriptionPlan,
    after: SubscriptionPlan,
  ): Record<string, unknown> {
    const changes: Record<string, unknown> = {};

    if (before.name !== after.name) changes.name = { from: before.name, to: after.name };
    if (before.priceMinor !== after.priceMinor) {
      changes.priceMinor = { from: before.priceMinor, to: after.priceMinor };
    }
    if (before.durationValue !== after.durationValue || before.durationUnit !== after.durationUnit) {
      changes.duration = { from: this.durationLabel(before), to: this.durationLabel(after) };
    }
    if (before.isActive !== after.isActive) {
      changes.isActive = { from: before.isActive, to: after.isActive };
    }

    return changes;
  }
}
