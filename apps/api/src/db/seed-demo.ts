import { config } from 'dotenv';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  Customer,
  Policy,
  Product,
  Subscription,
  SubscriptionPlan,
  Transaction,
} from './entities';
import { migrationDataSourceOptions } from './data-source';

config({ path: resolve(__dirname, '../../../../.env') });

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production');
  }

  const dataSource = await new DataSource(migrationDataSourceOptions).initialize();

  try {
    const products = dataSource.getRepository(Product);
    const plans = dataSource.getRepository(SubscriptionPlan);
    const customers = dataSource.getRepository(Customer);
    const subscriptions = dataSource.getRepository(Subscription);
    const transactions = dataSource.getRepository(Transaction);
    const policies = dataSource.getRepository(Policy);

    const subscriptionProduct = await products.findOne({
      where: { fulfilmentType: 'subscription', status: 'published' },
      order: { createdAt: 'ASC' },
    });
    const policyProduct = await products.findOne({
      where: { fulfilmentType: 'one_off_policy', status: 'published' },
      order: { createdAt: 'ASC' },
    });

    if (!subscriptionProduct || !policyProduct) {
      throw new Error(
        'Publish one subscription product and one one-off policy product first (see the README).',
      );
    }

    const plan = await plans.findOne({ where: { productId: subscriptionProduct.id } });

    if (!plan) throw new Error('The subscription product has no plans; add one first.');

    const people = [
      { email: 'ada@farmco.ng', firstName: 'Ada', lastName: 'Obi', accountType: 'individual' },
      { email: 'musa@agrisolve.ng', firstName: 'Musa', lastName: 'Bello', accountType: 'individual' },
      {
        email: 'accounts@greenfields.ng',
        firstName: 'Ngozi',
        lastName: 'Eze',
        accountType: 'corporate',
        companyName: 'Greenfields Agro Ltd',
      },
      { email: 'tunde@logistics.ng', firstName: 'Tunde', lastName: 'Ade', accountType: 'individual' },
    ] as const;

    const customerIds: string[] = [];

    for (const person of people) {
      const existing = await customers.findOne({ where: { email: person.email } });

      if (existing) {
        customerIds.push(existing.id);
        continue;
      }

      const created = await customers.save(
        customers.create({
          ...person,
          phone: `+23480${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        }),
      );

      customerIds.push(created.id);
    }

    const now = Date.now();
    const days = (n: number) => new Date(now + n * 86_400_000);

    const subscriptionSpecs = [
      { customer: 0, status: 'active', activationStatus: 'activated', start: -40, end: 50 },
      { customer: 1, status: 'pending', activationStatus: 'pending', start: -1, end: 89 },
      { customer: 2, status: 'active', activationStatus: 'failed', start: -5, end: 85 },
      { customer: 3, status: 'expired', activationStatus: 'activated', start: -200, end: -20 },
    ] as const;

    for (const [index, spec] of subscriptionSpecs.entries()) {
      const reference = `SUB-DEMO-${index + 1}`;

      if (await subscriptions.exists({ where: { reference } })) continue;

      const subscription = await subscriptions.save(
        subscriptions.create({
          reference,
          customerId: customerIds[spec.customer],
          productId: subscriptionProduct.id,
          planId: plan.id,
          status: spec.status,
          activationStatus: spec.activationStatus,
          startsAt: days(spec.start),
          endsAt: days(spec.end),
          activatedAt: spec.activationStatus === 'activated' ? days(spec.start) : null,
          activationError:
            spec.activationStatus === 'failed' ? 'Verdure Trace returned 503 (demo data)' : null,
          externalRef:
            spec.activationStatus === 'activated' ? `TRACE-${randomUUID().slice(0, 8)}` : null,
        }),
      );

      await transactions.insert({
        reference: `TXN-SUB-${index + 1}`,
        customerId: customerIds[spec.customer],
        purpose: 'subscription',
        subscriptionId: subscription.id,
        productId: subscriptionProduct.id,
        planId: plan.id,
        amountMinor: plan.priceMinor,
        currency: plan.currency,
        paymentStatus: 'paid',
        provider: 'mock',
        providerReference: `mock_${randomUUID().slice(0, 12)}`,
        paidAt: days(spec.start),
      });
    }

    const policySpecs = [
      { customer: 0, paymentStatus: 'paid', policyStatus: 'issued' },
      { customer: 1, paymentStatus: 'pending', policyStatus: null },
      { customer: 3, paymentStatus: 'failed', policyStatus: null },
      { customer: 2, paymentStatus: 'paid', policyStatus: 'pending' },
    ] as const;

    for (const [index, spec] of policySpecs.entries()) {
      const reference = `TXN-POL-${index + 1}`;

      if (await transactions.exists({ where: { reference } })) continue;

      const transaction = await transactions.save(
        transactions.create({
          reference,
          customerId: customerIds[spec.customer],
          purpose: 'policy',
          productId: policyProduct.id,
          amountMinor: policyProduct.priceMinor ?? 4_500_000,
          currency: policyProduct.currency,
          paymentStatus: spec.paymentStatus,
          provider: 'mock',
          providerReference: `mock_${randomUUID().slice(0, 12)}`,
          paidAt: spec.paymentStatus === 'paid' ? days(-index - 1) : null,
          failureReason: spec.paymentStatus === 'failed' ? 'Card declined (demo data)' : null,
        }),
      );

      if (spec.policyStatus) {
        await policies.insert({
          policyNumber: spec.policyStatus === 'issued' ? `VPI/MOT/2026/${1000 + index}` : null,
          customerId: customerIds[spec.customer],
          productId: policyProduct.id,
          transactionId: transaction.id,
          partnerId: policyProduct.partnerId,
          status: spec.policyStatus,
          startsAt: spec.policyStatus === 'issued' ? days(-index - 1) : null,
          endsAt: spec.policyStatus === 'issued' ? days(364 - index) : null,
          issuedAt: spec.policyStatus === 'issued' ? days(-index - 1) : null,
        });
      }
    }

    console.log('Demo data seeded: 4 customers, 4 subscriptions, 8 transactions, 2 policies.');
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Demo seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
