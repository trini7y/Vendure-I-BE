import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  Customer,
  InsurancePartner,
  Policy,
  Product,
  Subscription,
  SubscriptionPlan,
  Transaction,
} from '../../src/db/entities';

export async function seedSubscriptionPurchase(db: DataSource) {
  const customer = await db.getRepository(Customer).save({
    email: `buyer-${randomUUID().slice(0, 8)}@example.ng`,
    firstName: 'Test',
    lastName: 'Buyer',
    phone: '+2348000000000',
    accountType: 'individual' as const,
  });

  const product = await db.getRepository(Product).save({
    slug: `weather-cover-${randomUUID().slice(0, 8)}`,
    title: 'Weather Index Cover',
    fulfilmentType: 'subscription' as const,
    shortDescription: 'Parametric weather cover.',
    status: 'published' as const,
    publishedAt: new Date(),
    currency: 'NGN' as const,
  });

  const plan = await db.getRepository(SubscriptionPlan).save({
    productId: product.id,
    name: 'Standard',
    priceMinor: 1_200_000,
    currency: 'NGN' as const,
    durationValue: 6,
    durationUnit: 'month' as const,
    isActive: true,
  });

  const subscription = await db.getRepository(Subscription).save({
    reference: `SUB-TEST-${randomUUID().slice(0, 8)}`,
    customerId: customer.id,
    productId: product.id,
    planId: plan.id,
    status: 'pending' as const,
    activationStatus: 'pending' as const,
  });

  const transaction = await db.getRepository(Transaction).save({
    reference: `TXN-TEST-${randomUUID().slice(0, 8)}`,
    customerId: customer.id,
    purpose: 'subscription' as const,
    subscriptionId: subscription.id,
    productId: product.id,
    planId: plan.id,
    amountMinor: plan.priceMinor,
    currency: 'NGN' as const,
    paymentStatus: 'pending' as const,
    provider: 'mock',
    providerReference: `mock_${randomUUID()}`,
  });

  return { customer, product, plan, subscription, transaction };
}

export async function seedPolicyPurchase(db: DataSource) {
  const partner = await db.getRepository(InsurancePartner).save({
    name: 'Test Underwriters',
    slug: `test-underwriters-${randomUUID().slice(0, 8)}`,
    contactEmail: 'claims@test-underwriters.example',
    isActive: true,
  });

  const customer = await db.getRepository(Customer).save({
    email: `motor-${randomUUID().slice(0, 8)}@example.ng`,
    firstName: 'Motor',
    lastName: 'Buyer',
    accountType: 'individual' as const,
  });

  const product = await db.getRepository(Product).save({
    slug: `motor-${randomUUID().slice(0, 8)}`,
    title: 'Motor Comprehensive',
    fulfilmentType: 'one_off_policy' as const,
    shortDescription: 'Comprehensive motor cover.',
    priceMinor: 4_500_000,
    currency: 'NGN' as const,
    coveragePeriodValue: 12,
    coveragePeriodUnit: 'month' as const,
    partnerId: partner.id,
    status: 'published' as const,
    publishedAt: new Date(),
  });

  const transaction = await db.getRepository(Transaction).save({
    reference: `TXN-POL-${randomUUID().slice(0, 8)}`,
    customerId: customer.id,
    purpose: 'policy' as const,
    productId: product.id,
    amountMinor: product.priceMinor!,
    currency: 'NGN' as const,
    paymentStatus: 'pending' as const,
    provider: 'mock',
    providerReference: `mock_${randomUUID()}`,
  });

  return { partner, customer, product, transaction };
}

export async function seedIssuedPolicy(db: DataSource) {
  const { partner, customer, product, transaction } = await seedPolicyPurchase(db);

  const policy = await db.getRepository(Policy).save({
    policyNumber: `VPI/TEST/${randomUUID().slice(0, 8)}`,
    customerId: customer.id,
    productId: product.id,
    transactionId: transaction.id,
    partnerId: partner.id,
    status: 'issued' as const,
    issuedAt: new Date(),
  });

  return { partner, customer, product, policy };
}
