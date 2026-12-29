import { config } from 'dotenv';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { hash } from '@node-rs/argon2';
import Redis from 'ioredis';
import {
  AdminUser,
  ApprovalRequest,
  Category,
  Customer,
  InsurancePartner,
  Order,
  OrderLine,
  Policy,
  Product,
  Quote,
  RECEIPT_NUMBER_SQL,
  Sector,
  Subscription,
  SubscriptionPlan,
  Transaction,
} from './entities';
import { migrationDataSourceOptions } from './data-source';
import { addDays, checkAnswers, lagosToday } from '../modules/quotes/answers';
import { insurerPriced, instalments, QUOTE_HOLD_MS, rate, type PayPlan } from '../modules/quotes/rating';

config({ path: resolve(__dirname, '../../../../.env') });

/**
 * Fills an empty local database with a small, believable world: insurers, products, one staff account per role,
 * customers who can sign in, and orders in every state the console shows. Running it again changes nothing.
 *
 *   npm run db:seed:demo
 *   npm run db:seed:demo -- --reset    empties every table first, for a clean run of the browser tests
 *
 * The dev server's deploy runs the compiled copy (node apps/api/dist/db/seed-demo.js) with ALLOW_DEMO_SEED=true.
 *
 * Every account uses DEMO_PASSWORD (default below). Staff set up two-step verification on first sign-in.
 */
const PASSWORD = process.env.DEMO_PASSWORD ?? 'demo-password-2026';
// A password set for a server stays out of the output, which ends up in deploy logs.
const SHOWN_PASSWORD = process.env.DEMO_PASSWORD ? 'the DEMO_PASSWORD value' : PASSWORD;
const DAY = 86_400_000;
const daysFromNow = (n: number) => new Date(Date.now() + n * DAY);

async function main(): Promise<void> {
  // A shared server (the dev deploy) opts in by name, and production refuses without it. Its demo password must not
  // be the default in this file: staff set up their authenticator on first sign-in, so whoever signs in first owns
  // the account.
  const sharedServer = process.env.ALLOW_DEMO_SEED === 'true';
  if (process.env.NODE_ENV === 'production' && !sharedServer) {
    throw new Error('Refusing to seed demo data in production. A test server opts in with ALLOW_DEMO_SEED=true.');
  }
  if (sharedServer && !process.env.DEMO_PASSWORD) {
    throw new Error('Set DEMO_PASSWORD to seed demo data on a shared server.');
  }

  if (PASSWORD.length < 12) throw new Error('DEMO_PASSWORD must be at least 12 characters');

  const dataSource = await new DataSource(migrationDataSourceOptions).initialize();

  try {
    if (process.argv.includes('--reset')) await emptyDatabase(dataSource);

    const passwordHash = await hash(PASSWORD);
    const ordersAdded = await dataSource.transaction((manager) => seed(manager, passwordHash));

    console.log(`
Demo data ${ordersAdded ? 'seeded' : 'checked: anything missing from the catalogue was added, orders were already there'}.

Staff console (password: ${SHOWN_PASSWORD})
  super admin   vpi-demo-kemi@yopmail.com
  approver      vpi-demo-tolu@yopmail.com
  operations    vpi-demo-sade@yopmail.com
  insurer       vpi-demo-leadway-desk@yopmail.com (Leadway)

Customers (password: ${SHOWN_PASSWORD})
  vpi-demo-ada@yopmail.com     issued Term Life policy, active weather cover
  vpi-demo-musa@yopmail.com    paid order waiting for the insurer
  vpi-demo-ngozi@yopmail.com   declined line with a refund waiting for approval
  vpi-demo-tunde@yopmail.com   order waiting for payment, quote priced by the insurer

Browser tests use their own accounts (same password): vpi-e2e-super-admin, -approver, -operations, -insurer,
-buyer and -other, all @yopmail.com.

Read any of their emails at https://yopmail.com (inboxes there are public: demo data only).

Products the website sells online: Motor, Term Life, Property, Group Life, Personal Accident, HMII crop
cover and Weather Index Cover. Also a quote waiting for an insurer price, a draft and an external-link product.
`);
  } finally {
    await dataSource.destroy();
  }
}

/** Deletes every row in every table except the migration history, and restarts the invoice and receipt numbers. */
async function emptyDatabase(dataSource: DataSource): Promise<void> {
  const tables: { tablename: string }[] = await dataSource.query(
    `select tablename from pg_tables where schemaname = 'public' and tablename <> 'migrations'`,
  );
  if (tables.length) {
    await dataSource.query(
      `truncate table ${tables.map((t) => `"${t.tablename}"`).join(', ')} restart identity cascade`,
    );
  }
  await dataSource.query('alter sequence order_invoice_number_seq restart');
  await dataSource.query('alter sequence order_receipt_number_seq restart');
  console.log('Emptied the database.');
  await clearRateLimits();
}

/** Forgets the sign-in attempts counted in Redis, so repeated test runs from one machine are not refused. */
async function clearRateLimits(): Promise<void> {
  if (!process.env.REDIS_URL) return;
  const redis = new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    const keys = await redis.keys('vpi:rl:*');
    if (keys.length) await redis.del(...keys);
    console.log(`Cleared ${keys.length} rate-limit counters.`);
  } catch {
    console.log('Redis is not reachable; rate-limit counters were left as they are.');
  } finally {
    redis.disconnect();
  }
}

/** Returns whether the demo orders were added on this run. */
async function seed(manager: EntityManager, passwordHash: string): Promise<boolean> {
  const life = await upsertTerm(manager, Category, { name: 'Life', slug: 'life', sortOrder: 1 });
  const climate = await upsertTerm(manager, Category, { name: 'Climate', slug: 'climate', sortOrder: 2 });
  const general = await upsertTerm(manager, Category, { name: 'General', slug: 'general', sortOrder: 3 });
  const individuals = await upsertTerm(manager, Sector, { name: 'Individuals', slug: 'individuals', sortOrder: 1 });
  const agriculture = await upsertTerm(manager, Sector, { name: 'Agriculture', slug: 'agriculture', sortOrder: 2 });
  const business = await upsertTerm(manager, Sector, { name: 'Business', slug: 'business', sortOrder: 3 });

  const partners = manager.getRepository(InsurancePartner);
  const leadway = await upsert(partners, { slug: 'leadway' }, {
    name: 'Leadway Assurance',
    contactEmail: 'vpi-demo-leadway@yopmail.com',
    contactPhone: '+2348000000001',
    isActive: true,
  });
  const rex = await upsert(partners, { slug: 'rex' }, {
    name: 'Rex Insurance',
    contactEmail: 'vpi-demo-rex@yopmail.com',
    isActive: true,
  });
  const verdure = await upsert(partners, { slug: 'verdure-trace' }, {
    name: 'Verdure Trace',
    contactEmail: 'vpi-demo-verdure@yopmail.com',
    isActive: true,
  });

  const admins = manager.getRepository(AdminUser);
  const staff = async (email: string, name: string, role: AdminUser['role'], partnerId: string | null = null) =>
    upsert(admins, { email }, { name, role, partnerId, passwordHash, isActive: true });

  const superAdmin = await staff('vpi-demo-kemi@yopmail.com', 'Kemi Adeyemi', 'super_admin');
  const approver = await staff('vpi-demo-tolu@yopmail.com', 'Tolu Bakare', 'approver');
  const operations = await staff('vpi-demo-sade@yopmail.com', 'Sade Nwosu', 'operations');
  await staff('vpi-demo-leadway-desk@yopmail.com', 'Leadway Desk', 'insurer', leadway.id);

  // The browser tests' own accounts, one per role, so a test run never sets up two-step verification on a
  // demo account someone else uses. The tests keep their authenticator secrets on the machine that runs them.
  await staff('vpi-e2e-super-admin@yopmail.com', 'E2E Super Admin', 'super_admin');
  await staff('vpi-e2e-approver@yopmail.com', 'E2E Approver', 'approver');
  await staff('vpi-e2e-operations@yopmail.com', 'E2E Operations', 'operations');
  await staff('vpi-e2e-insurer@yopmail.com', 'E2E Leadway Desk', 'insurer', leadway.id);

  const products = manager.getRepository(Product);
  const live = { status: 'published' as const, publishedAt: daysFromNow(-60), createdByAdminId: superAdmin.id };

  const termLife = await upsert(products, { slug: 'individual-life' }, {
    ...live,
    title: 'Term Life',
    fulfilmentType: 'one_off_policy',
    ctaType: 'request_quote',
    priceMinor: null,
    currency: 'NGN',
    partnerId: leadway.id,
    categoryId: life.id,
    sectorId: individuals.id,
    shortDescription: 'One-year term life cover from Leadway, renewable each year.',
    coveragePeriodValue: 1,
    coveragePeriodUnit: 'year',
    sortOrder: 1,
    content: {
      overview: ['A lump sum for the people you choose if you die during the year of cover.'],
      covered: ['Death from any cause after the first 30 days', 'Accidental death from day one'],
      notCovered: ['Suicide in the first year', 'Hazardous sports unless declared'],
      needs: ['Your date of birth', 'A beneficiary and their phone number'],
      steps: ['Answer a few questions', 'See your price', 'Pay and get your policy from Leadway'],
      faqs: [{ q: 'Can I renew?', a: 'Yes. Leadway offers renewal before the year ends.' }],
    },
  });

  // The rest of what the website sells online. Each slug matches a question set, so the backend can price it.
  const online = (slug: string, values: Partial<Product>) =>
    upsert(products, { slug }, { ...live, fulfilmentType: 'one_off_policy', currency: 'NGN', coveragePeriodValue: 1, coveragePeriodUnit: 'year', ...values });

  await online('motor', {
    title: 'Motor insurance',
    ctaType: 'buy_insurance',
    priceMinor: 300_000,
    partnerId: leadway.id,
    categoryId: general.id,
    sectorId: individuals.id,
    shortDescription: 'Third-party, fire and theft, or comprehensive cover for your vehicle from Leadway.',
    sortOrder: 5,
  });
  await online('personal-accident', {
    title: 'Personal accident insurance',
    ctaType: 'buy_insurance',
    priceMinor: 425_000,
    partnerId: rex.id,
    categoryId: general.id,
    sectorId: individuals.id,
    shortDescription: 'Pays out for accidental death, disability and medical costs. From NGN 4,250 a year.',
    sortOrder: 6,
  });
  await online('property', {
    title: 'Property insurance',
    ctaType: 'request_quote',
    partnerId: rex.id,
    categoryId: general.id,
    sectorId: business.id,
    shortDescription: 'Cover for your building and contents, priced by Rex from your proposal.',
    sortOrder: 7,
  });
  await online('group-life', {
    title: 'Group life insurance',
    ctaType: 'request_quote',
    partnerId: leadway.id,
    categoryId: life.id,
    sectorId: business.id,
    shortDescription: 'Life cover for your staff, priced by Leadway from your employee register.',
    sortOrder: 8,
  });
  await online('hmii', {
    title: 'HMII crop insurance',
    ctaType: 'request_quote',
    partnerId: rex.id,
    categoryId: climate.id,
    sectorId: agriculture.id,
    shortDescription: 'Hybrid multi-peril cover for one crop on one farm, priced by Rex for the season.',
    coveragePeriodValue: 6,
    coveragePeriodUnit: 'month',
    sortOrder: 9,
  });

  const weather = await upsert(products, { slug: 'weather-cover' }, {
    ...live,
    title: 'Weather Index Cover',
    fulfilmentType: 'subscription',
    ctaType: 'subscribe',
    currency: 'NGN',
    partnerId: verdure.id,
    categoryId: climate.id,
    sectorId: agriculture.id,
    shortDescription: 'Pays out automatically when rainfall at your farm drops below the trigger.',
    sortOrder: 2,
  });

  await upsert(products, { slug: 'fleet-cover' }, {
    ...live,
    title: 'Fleet Cover',
    fulfilmentType: 'external_link',
    ctaType: 'external_link',
    ctaDestination: 'https://example.com/fleet-cover',
    currency: 'NGN',
    partnerId: leadway.id,
    shortDescription: 'Cover for ten vehicles or more, arranged with the insurer directly.',
    sortOrder: 3,
  });

  await upsert(products, { slug: 'crop-cover-draft' }, {
    title: 'Crop Cover (draft)',
    status: 'draft',
    fulfilmentType: 'one_off_policy',
    ctaType: 'request_quote',
    currency: 'NGN',
    partnerId: leadway.id,
    categoryId: climate.id,
    sectorId: agriculture.id,
    shortDescription: 'Multi-peril crop cover. Still being written.',
    createdByAdminId: operations.id,
    sortOrder: 4,
  });

  const plans = manager.getRepository(SubscriptionPlan);
  const monthly = await upsert(plans, { productId: weather.id, name: 'Monthly' }, {
    description: 'Cover renews every month.',
    priceMinor: 250_000,
    currency: 'NGN',
    durationValue: 1,
    durationUnit: 'month',
    isActive: true,
    sortOrder: 1,
  });
  await upsert(plans, { productId: weather.id, name: 'Season' }, {
    description: 'One payment for the six-month growing season.',
    priceMinor: 1_350_000,
    currency: 'NGN',
    durationValue: 6,
    durationUnit: 'month',
    isActive: true,
    sortOrder: 2,
  });

  const customers = manager.getRepository(Customer);
  const customer = (email: string, firstName: string, lastName: string, phone: string, extra: Partial<Customer> = {}) =>
    upsert(customers, { email }, {
      firstName,
      lastName,
      phone,
      accountType: 'individual',
      passwordHash,
      emailVerifiedAt: daysFromNow(-90),
      ...extra,
    });

  const ada = await customer('vpi-demo-ada@yopmail.com', 'Ada', 'Obi', '+2348031110001');
  const musa = await customer('vpi-demo-musa@yopmail.com', 'Musa', 'Bello', '+2348031110002');
  const ngozi = await customer('vpi-demo-ngozi@yopmail.com', 'Ngozi', 'Eze', '+2348031110003', {
    accountType: 'corporate',
    companyName: 'Greenfields Agro Ltd',
  });
  const tunde = await customer('vpi-demo-tunde@yopmail.com', 'Tunde', 'Ade', '+2348031110004');
  await customer('vpi-e2e-buyer@yopmail.com', 'Ebere', 'Test', '+2348031119001');
  await customer('vpi-e2e-other@yopmail.com', 'Obinna', 'Test', '+2348031119002');

  if (await manager.getRepository(Order).exists({ where: { reference: 'ORD-DEMO-0001' } })) return false;

  const ctx: Ctx = { manager, termLife };

  const adaOrder = await placeOrder(ctx, ada, 1, {
    plan: 'lw1000', pay: 'once', beneficiary: 'Chinedu Obi', paidDaysAgo: 30, line: 'issued',
  });
  await placeSubscriptionOrder(manager, ada, weather, monthly, 2, 20);
  await placeOrder(ctx, musa, 3, { plan: 'lw500', pay: 'half', beneficiary: 'Hauwa Bello', paidDaysAgo: 2, line: 'awaiting_insurer' });
  const declined = await placeOrder(ctx, ngozi, 4, {
    plan: 'lw1000', pay: 'once', beneficiary: 'Emeka Eze', paidDaysAgo: 6, line: 'declined',
  });
  await placeOrder(ctx, tunde, 5, { plan: 'lw500', pay: 'monthly', beneficiary: 'Bola Ade', paidDaysAgo: null, line: 'pending' });

  await manager.getRepository(ApprovalRequest).save({
    reference: 'APR-DEMO-0001',
    kind: 'order_line_refund',
    status: 'pending',
    entityType: 'order_line',
    entityId: declined.line.id,
    objectLabel: declined.order.reference,
    title: 'Refund a declined line',
    beforeText: `Term Life declined by Leadway Assurance; ${ngn(declined.line.todayMinor)} held`,
    afterText: `Refund ${ngn(declined.line.todayMinor)} to the customer; other lines unchanged`,
    reason: 'Leadway declined the proposal after reviewing the medical answers.',
    partnerReference: 'LW-DEC-2291',
    amountMinor: declined.line.todayMinor,
    payload: { orderId: declined.order.id, line: 'Term Life' },
    requestedById: operations.id,
  });

  await reviewQuote(ctx, 'QTE-DEMO-REVIEW', 'vpi-demo-kunle@yopmail.com', null);
  await reviewQuote(ctx, 'QTE-DEMO-PRICED', 'vpi-demo-tunde@yopmail.com', { by: approver.id, customerId: tunde.id, amount: 18_500 });

  console.log(`Issued policy on ${adaOrder.order.reference}; ${declined.order.reference} has a refund awaiting approval.`);
  return true;
}

interface Ctx {
  manager: EntityManager;
  termLife: Product;
}

type LineState = 'issued' | 'awaiting_insurer' | 'declined' | 'pending';

/** One Term Life order, priced by the same code as the website's checkout. */
async function placeOrder(
  { manager, termLife }: Ctx,
  buyer: Customer,
  n: number,
  spec: { plan: 'lw500' | 'lw1000'; pay: PayPlan; beneficiary: string; paidDaysAgo: number | null; line: LineState },
): Promise<{ order: Order; line: OrderLine }> {
  const placedAt = daysFromNow(-(spec.paidDaysAgo ?? 0) - 1);
  const start = addDays(lagosToday(), spec.line === 'pending' ? 5 : -(spec.paidDaysAgo ?? 0) + 2);
  const checked = checkAnswers(
    termLife.slug,
    { lifeAssured: 'me', hazardous: 'no' },
    {
      plan: spec.plan,
      marital: 'Married',
      smoking: 'Never',
      existing: 'None',
      beneficiary: spec.beneficiary,
      relationship: 'Spouse',
      beneficiaryPhone: '0803 123 4567',
      start: addDays(lagosToday(), 3),
    },
  );

  if (!checked.ok) throw new Error(`Demo answers no longer pass the question set: ${JSON.stringify(checked.errors)}`);

  const name = [buyer.firstName, buyer.lastName].filter(Boolean).join(' ');
  const rating = rate(termLife.slug, 'Leadway Assurance', checked.eligibility, checked.answers, name);
  if (rating.result !== 'quote') throw new Error('Demo Term Life answers did not produce an online price');

  const length = rating.quote.lengths[0];
  const premiumMinor = length.amount * 100;
  const plan = instalments(premiumMinor, spec.pay);
  const paid = spec.paidDaysAgo !== null;
  const paidAt = paid ? daysFromNow(-spec.paidDaysAgo!) : null;

  const quote = await manager.getRepository(Quote).save({
    reference: `QTE-DEMO-${String(n).padStart(4, '0')}`,
    productId: termLife.id,
    customerId: buyer.id,
    eligibility: checked.eligibility,
    answers: { ...checked.answers, start },
    result: 'quote',
    summary: rating.quote.summary,
    lengths: rating.quote.lengths.map((l) => ({ months: l.months, amountMinor: l.amount * 100 })),
    payPlans: rating.quote.payPlans,
    excessMinor: rating.quote.excess === null ? null : rating.quote.excess * 100,
    details: rating.quote.details,
    startDate: start,
    termsVersion: 1,
    heldUntil: new Date(placedAt.getTime() + QUOTE_HOLD_MS),
    status: 'ordered',
    createdAt: placedAt,
  });

  const order = await manager.getRepository(Order).save({
    reference: `ORD-DEMO-${String(n).padStart(4, '0')}`,
    customerId: buyer.id,
    status: paid ? 'paid' : 'pending_payment',
    currency: 'NGN',
    totalTodayMinor: plan.today,
    contact: { name, email: buyer.email, phone: buyer.phone, organisation: buyer.companyName },
    paidAt,
    createdAt: placedAt,
  });

  const transaction = await manager.getRepository(Transaction).save({
    reference: `TXN-DEMO-${String(n).padStart(4, '0')}`,
    customerId: buyer.id,
    purpose: 'order',
    orderId: order.id,
    productId: termLife.id,
    amountMinor: plan.today,
    currency: 'NGN',
    paymentStatus: paid ? 'paid' : 'pending',
    provider: 'mock',
    providerReference: `mock_${randomUUID().slice(0, 12)}`,
    paidAt,
    createdAt: placedAt,
  });

  let policyId: string | null = null;

  if (paid) {
    const startsAt = new Date(`${start}T00:00:00+01:00`);
    const issued = spec.line === 'issued';
    const policy = await manager.getRepository(Policy).save({
      policyNumber: issued ? `LW-TL-2026-${4100 + n}` : null,
      customerId: buyer.id,
      productId: termLife.id,
      transactionId: transaction.id,
      partnerId: termLife.partnerId,
      status: issued ? 'issued' : spec.line === 'declined' ? 'cancelled' : 'pending',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 365 * DAY),
      issuedAt: issued ? daysFromNow(-spec.paidDaysAgo! + 1) : null,
      details: {
        orderReference: order.reference,
        quoteReference: quote.reference,
        summary: rating.quote.summary,
        months: length.months,
        payPlan: spec.pay,
        premiumMinor,
        instalmentCount: plan.count,
        instalmentMinor: plan.each,
        eligibility: quote.eligibility,
        answers: quote.answers,
        schedule: quote.details,
        contact: order.contact,
      },
    });
    policyId = policy.id;

    await manager
      .createQueryBuilder()
      .update(Order)
      .set({ receiptNumber: () => RECEIPT_NUMBER_SQL, receiptIssuedAt: paidAt, receiptSentAt: paidAt })
      .where('id = :id', { id: order.id })
      .execute();
  }

  const line = await manager.getRepository(OrderLine).save({
    orderId: order.id,
    kind: 'policy',
    productId: termLife.id,
    quoteId: quote.id,
    description: `${termLife.title}: ${rating.quote.summary}`.slice(0, 500),
    months: length.months,
    payPlan: spec.pay,
    premiumMinor,
    instalmentCount: plan.count,
    instalmentMinor: plan.each,
    totalMinor: plan.total,
    todayMinor: plan.today,
    startDate: start,
    status: spec.line,
    policyId,
    insurerReference: spec.line === 'issued' ? `LW-Q-${7000 + n}` : spec.line === 'declined' ? 'LW-DEC-2291' : null,
    declineReason: spec.line === 'declined' ? 'Leadway needs a medical report before it can offer this cover.' : null,
    chasedAt: spec.line === 'awaiting_insurer' ? daysFromNow(-1) : null,
    decidedAt: spec.line === 'issued' || spec.line === 'declined' ? daysFromNow(-spec.paidDaysAgo! + 1) : null,
    currency: 'NGN',
  });

  return { order, line };
}

async function placeSubscriptionOrder(
  manager: EntityManager,
  buyer: Customer,
  product: Product,
  plan: SubscriptionPlan,
  n: number,
  paidDaysAgo: number,
): Promise<void> {
  const paidAt = daysFromNow(-paidDaysAgo);
  const name = [buyer.firstName, buyer.lastName].filter(Boolean).join(' ');

  const subscription = await manager.getRepository(Subscription).save({
    reference: `SUB-DEMO-${String(n).padStart(4, '0')}`,
    customerId: buyer.id,
    productId: product.id,
    planId: plan.id,
    status: 'active',
    activationStatus: 'activated',
    startsAt: paidAt,
    endsAt: daysFromNow(30 - paidDaysAgo),
    activatedAt: paidAt,
    externalRef: `TRACE-${randomUUID().slice(0, 8)}`,
  });

  const order = await manager.getRepository(Order).save({
    reference: `ORD-DEMO-${String(n).padStart(4, '0')}`,
    customerId: buyer.id,
    status: 'paid',
    currency: 'NGN',
    totalTodayMinor: plan.priceMinor,
    contact: { name, email: buyer.email, phone: buyer.phone },
    paidAt,
    createdAt: paidAt,
  });

  await manager.getRepository(Transaction).save({
    reference: `TXN-DEMO-${String(n).padStart(4, '0')}`,
    customerId: buyer.id,
    purpose: 'order',
    orderId: order.id,
    subscriptionId: subscription.id,
    productId: product.id,
    planId: plan.id,
    amountMinor: plan.priceMinor,
    currency: 'NGN',
    paymentStatus: 'paid',
    provider: 'mock',
    providerReference: `mock_${randomUUID().slice(0, 12)}`,
    paidAt,
  });

  await manager
    .createQueryBuilder()
    .update(Order)
    .set({ receiptNumber: () => RECEIPT_NUMBER_SQL, receiptIssuedAt: paidAt, receiptSentAt: paidAt })
    .where('id = :id', { id: order.id })
    .execute();

  await manager.getRepository(OrderLine).save({
    orderId: order.id,
    kind: 'subscription',
    productId: product.id,
    planId: plan.id,
    subscriptionId: subscription.id,
    description: `${product.title}: ${plan.name}`,
    premiumMinor: plan.priceMinor,
    instalmentCount: 1,
    instalmentMinor: plan.priceMinor,
    totalMinor: plan.priceMinor,
    todayMinor: plan.priceMinor,
    status: 'active',
    currency: 'NGN',
  });
}

/** A Term Life proposal the rules sent to Leadway; with `priced`, Leadway has sent its price back. */
async function reviewQuote(
  { manager, termLife }: Ctx,
  reference: string,
  contactEmail: string,
  priced: { by: string; customerId: string; amount: number } | null,
): Promise<void> {
  const checked = checkAnswers(
    termLife.slug,
    { lifeAssured: 'me', hazardous: 'yes' },
    {
      plan: 'lw1000',
      marital: 'Single',
      smoking: 'Never',
      existing: 'None',
      beneficiary: 'Funke Akin',
      relationship: 'Sibling',
      beneficiaryPhone: '0805 555 0101',
      start: addDays(lagosToday(), 7),
    },
  );
  if (!checked.ok) throw new Error(`Demo review answers no longer pass: ${JSON.stringify(checked.errors)}`);

  const rating = rate(termLife.slug, 'Leadway Assurance', checked.eligibility, checked.answers, null);
  if (rating.result !== 'review') throw new Error('Demo hazardous answers no longer go to the insurer for review');

  const schedule = priced
    ? insurerPriced(termLife.slug, checked.answers, null, rating.summary, priced.amount, null)
    : null;

  await manager.getRepository(Quote).save({
    reference,
    productId: termLife.id,
    customerId: priced?.customerId ?? null,
    contactEmail,
    eligibility: checked.eligibility,
    answers: checked.answers,
    result: schedule ? 'quote' : 'review',
    reason: schedule ? null : rating.reason,
    summary: rating.summary,
    lengths: schedule ? schedule.lengths.map((l) => ({ months: l.months, amountMinor: l.amount * 100 })) : [],
    payPlans: schedule?.payPlans ?? [],
    excessMinor: null,
    details: schedule?.details ?? [],
    startDate: checked.answers.start,
    termsVersion: 1,
    heldUntil: new Date(Date.now() + QUOTE_HOLD_MS),
    status: 'open',
    insurerReference: priced ? 'LW-Q-8812' : null,
    pricedAt: priced ? daysFromNow(-1) : null,
    pricedById: priced?.by ?? null,
  });
}

async function upsertTerm<T extends Category | Sector>(
  manager: EntityManager,
  entity: new () => T,
  values: { name: string; slug: string; sortOrder: number },
): Promise<T> {
  return upsert(manager.getRepository(entity), { slug: values.slug } as Partial<T>, {
    ...values,
    isActive: true,
  } as Partial<T>);
}

/** Finds the row by `where`, or creates it with `values`. Existing rows are left as they are. */
async function upsert<T extends object>(
  repo: import('typeorm').Repository<T>,
  where: Partial<T>,
  values: Partial<T>,
): Promise<T> {
  const existing = await repo.findOne({ where: where as never });
  if (existing) return existing;
  return repo.save(repo.create({ ...where, ...values } as T));
}

const ngn = (minor: number) => `NGN ${(minor / 100).toLocaleString('en-NG')}`;

main().catch((error: unknown) => {
  console.error('Demo seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
