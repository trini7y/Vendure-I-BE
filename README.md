# VPI Platform

Admin dashboard and backend for **Verdure Partnering Insurtech** — product
catalogue, subscription plans, transactions, claims and policy records.

Backend only: this repository contains the API. Any dashboard or website
consumes it over HTTP.

Every design decision and its reasoning is recorded in
**[DECISIONS.md](DECISIONS.md)**, including what is still open.

## Layout

```
apps/api         NestJS + Drizzle backend
packages/shared  Status vocabularies, shared with any dashboard client
infra/           PgBouncer and object-store container configuration
```

## Requirements

Node 22 or newer, and Docker.

## Setup

```bash
cp .env.example .env     # the development defaults work as they are
npm install
npm run build            # compiles @vpi/shared, which the API imports
npm run infra:up         # postgres, pgbouncer, redis, object store
npm run db:migrate       # applies migrations over a direct connection
npm run api:dev          # http://localhost:3000/api
```

Create the first administrator. A password is generated and printed once if you
do not supply one:

```bash
npm run db:seed:admin -- --email=you@verdure.ng --name="Your Name"
```

Check it is alive:

```bash
curl localhost:3000/api/health        # the process is up
curl localhost:3000/api/health/ready  # the database is reachable through PgBouncer
```

Optionally load demo data into an empty database: insurers, products, one staff
account per role, customers who can sign in, and orders in every state the console
shows (issued, waiting for the insurer, declined with a refund awaiting approval,
waiting for payment), plus quotes waiting for and priced by the insurer. Running it
again changes nothing, and it refuses to run when `NODE_ENV=production`:

```bash
npm run db:seed:demo
```

Every demo account uses the password in `DEMO_PASSWORD` (default
`demo-password-2026`); the script prints the sign-in emails. Staff set up two-step
verification on first sign-in.

The dev server's deploy (`.github/workflows/deploy.yml`, on every push to `dev`)
runs the migrations, starts the new API, then runs this seeder from the built image
with `ALLOW_DEMO_SEED=true`. It needs the repository secret `DEMO_PASSWORD`: a
shared server never uses the default above, because staff set up their authenticator
on first sign-in and whoever signs in first would own the account. The seeder adds
what is missing on each run and leaves orders alone once they exist.

To run the API in a container rather than on the host:

```bash
docker compose --profile app up -d --build
```

## Local services

| Service | Host port | Notes |
|---|---|---|
| API | 3000 | |
| PgBouncer | 6432 | Transaction pooling. The application connects here. |
| PostgreSQL | 5433 | Direct connection. Migrations and seeds only. |
| Redis | 6379 | BullMQ queues. |
| Object store | 8333 | SeaweedFS, S3-compatible. Bucket `vpi-local`. |
| Mailpit | 1025, 8025 | Catches email over SMTP. Read it at http://localhost:8025. |

### Email

`MAILER_DRIVER=console` (the default) writes each email to the API log.
`MAILER_DRIVER=smtp` sends it through `SMTP_HOST`:

| Setting | |
|---|---|
| `SMTP_HOST` | the mail server; required with `smtp` |
| `SMTP_PORT` | default 587 |
| `SMTP_SECURE` | `true` for TLS from the start (port 465). Unset: on for 465, otherwise STARTTLS when offered, which production requires |
| `SMTP_USER`, `SMTP_PASSWORD` | the provider's sign-in, set together or not at all |
| `MAIL_FROM` | the sender, e.g. `VPI <no-reply@your-domain>` |

Locally, set `MAILER_DRIVER=smtp` with `SMTP_HOST=localhost` and `SMTP_PORT=1025`
to see every email in Mailpit. A send that fails is logged and never holds up the
request: the mail server gets 10 seconds to answer. At start-up the API checks it
can reach the server, and warns if not.

## Commands

| | |
|---|---|
| `npm run api:dev` | the API with reload |
| `npm run build` | compile both workspaces |
| `npm test` | unit tests |
| `npm run test:e2e` | integration tests (needs `infra:up`) |
| `npm run test:all` | both |
| `npm run db:generate -- src/db/migrations/<Name>` | generate a migration from the entities |
| `npm run db:migrate` | apply pending migrations |
| `npm run db:revert` | roll the last migration back |
| `npm run db:seed:admin` | create an administrator |
| `npm run db:seed:demo` | load sample data (development only) |
| `npm run infra:up` / `infra:down` | start or stop the local services |
| `npm run infra:reset` | stop and delete the volumes |

## Admin authentication

| Method | Path | Role |
|---|---|---|
| POST | `/api/admin/auth/login` | public |
| POST | `/api/admin/auth/refresh` | public (presents a refresh token) |
| POST | `/api/admin/auth/logout` | public (presents a refresh token) |
| POST | `/api/admin/auth/logout-all` | any admin |
| GET | `/api/admin/auth/me` | any admin |
| POST | `/api/admin/users/me/password` | any admin |
| GET | `/api/admin/users` | `super_admin`, `admin` |
| POST | `/api/admin/users` | `super_admin` |
| PATCH | `/api/admin/users/:id` | `super_admin` |
| POST | `/api/admin/users/:id/password` | `super_admin` |

Roles, strongest first: `super_admin`, `admin`, `operations`, `viewer`.

**Token handling.** Login returns a short-lived access token in the response
body, for the client to hold in memory, and sets the refresh token in an
httpOnly cookie scoped to `/api/admin/auth`. The refresh token never appears in
a response body, so a cross-site scripting bug in a dashboard can steal at most
a 15-minute access token. Clients must send `credentials: 'include'`.

Refresh tokens are opaque random strings stored only as SHA-256 digests, and
every refresh rotates them. Presenting an already-exchanged token is treated as
a leak and revokes every session for that admin. Deactivating an account,
changing its role or changing its password revokes its sessions immediately —
the guard re-reads the admin row on each request, so none of these wait for the
access token to expire.

## Products and the public catalogue

Admin endpoints are under `/api/admin`; reads are open to any signed-in admin,
writes need `super_admin` or `admin`.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/products` | filter by status, fulfilment type, category, sector, partner, search; paginated |
| POST | `/api/admin/products` | slug derived from the title when omitted, deduplicated |
| PATCH | `/api/admin/products/:id` | |
| POST | `/api/admin/products/:id/publish` | validates before going live |
| POST | `/api/admin/products/:id/unpublish` | back to draft |
| DELETE | `/api/admin/products/:id` | archives; see below |
| POST | `/api/admin/products/:id/restore` | archived back to draft |
| POST | `/api/admin/products/:id/image` | multipart, field `image` |
| DELETE | `/api/admin/products/:id/image` | |

Partners live at `/api/admin/partners`, categories and sectors at
`/api/admin/categories` and `/api/admin/sectors`. All three deactivate rather
than delete, since products, policies and claims reference them.

The public catalogue needs no authentication:

| Method | Path |
|---|---|
| GET | `/api/catalogue/products` |
| GET | `/api/catalogue/products/:slug` |
| GET | `/api/catalogue/filters` |

Publishing a product is what puts it on the catalogue — no developer
involvement, which is the point of the dashboard.

**Publishing is gated.** A draft may be incomplete, but publishing checks what
a buyer would need: a short description always; a price for `one_off_policy`
products; a destination for `external_link` products; and at least one active
plan for `subscription` products, since otherwise there is nothing to buy.

**Delete means archive.** Transactions, policies and subscriptions reference
products, so removing the row would destroy readable history. An archived
product leaves the catalogue and can be restored to draft.

**Images.** JPEG, PNG or WebP, up to 5 MB, held in memory and sent straight to
object storage under the publicly readable `products/` prefix. The declared
content type is not trusted: the leading bytes are checked, so a text file
renamed `.png` is rejected. Replacing an image deletes the object it replaced.

## Subscription plans

Plans belong to one product, and only to products whose fulfilment type is
`subscription`. Name, price and duration are all editable — nothing is
hard-coded.

| Method | Path |
|---|---|
| GET | `/api/admin/products/:productId/plans` |
| POST | `/api/admin/products/:productId/plans` |
| GET | `/api/admin/plans/:id` |
| PATCH | `/api/admin/plans/:id` |
| DELETE | `/api/admin/plans/:id` |

Plan names are unique per product. Prices are integer minor units and durations
are a value plus a unit (`day`, `week`, `month`, `year`).

**A price change applies to future purchases only.** Existing subscriptions keep
the period they were sold on, and the amount actually paid lives on the
transaction, so past records never move.

**`DELETE` removes an unused plan but deactivates one with subscriptions
behind it**, since a subscription records the plan it was bought on. The
response says which happened: `{"action":"deleted"}` or
`{"action":"deactivated"}`.

**The last active plan of a published product is protected.** Removing or
deactivating it is refused, because it would leave the product on the catalogue
with nothing to buy — the same condition publish gating refuses to create.
Unpublish the product first.

## Transactions and subscriptions

Read-only views. Payments are created by the payment layer (step 6) and
activation by a background job, not by hand from a list screen.

| Method | Path | Filters |
|---|---|---|
| GET | `/api/admin/transactions` | `paymentStatus`, `purpose`, `customerId`, `productId`, `provider`, `search`, `dateFrom`, `dateTo` |
| GET | `/api/admin/transactions/:id` | adds the provider payload and webhook deliveries |
| GET | `/api/admin/subscriptions` | `status`, `activationStatus`, `customerId`, `productId`, `planId`, `search`, `expiringBefore`, `awaitingActivation` |
| GET | `/api/admin/subscriptions/:id` | adds the payments behind it |
| GET | `/api/admin/subscriptions/activation-breakdown` | counts by activation status |
| GET | `/api/admin/customers` | `accountType`, `search` |
| GET | `/api/admin/customers/:id` | adds their subscriptions, transactions and policies |

Every transaction row carries a resolved `access` object — the "resulting
access/policy status" column:

```json
{ "kind": "subscription", "status": "active", "activationStatus": "failed", "reference": "SUB-DEMO-3" }
```

`kind: "none"` on a paid transaction is the case worth chasing: money in,
nothing issued. `awaitingActivation=true` on subscriptions narrows to the same
problem from the other side — paid, but the customer still has no access.

The transactions list also returns `totalPaidMinor` for the **filtered** set,
not just the current page.

## Payments

No payment vendor is named anywhere in the application. `PaymentProvider` is an
interface with a mock implementation registered against `PAYMENT_PROVIDER=mock`;
adding a real provider means writing a class and adding it to one map. The mock
refuses to load in production.

| Method | Path | |
|---|---|---|
| POST | `/api/checkout` | public — starts a purchase, returns where to send the buyer |
| POST | `/api/payments/webhook` | public — the provider's confirmation endpoint |
| GET | `/api/admin/webhook-events` | which deliveries arrived, were rejected, or failed |
| POST | `/api/admin/subscriptions/:id/retry-activation` | re-queue a failed activation |
| POST | `/api/dev/payments/simulate` | development only; mock provider only |

### Running a payment end to end

```bash
# 1. Start a purchase. Returns a reference.
curl -s localhost:3000/api/checkout -H 'content-type: application/json' -d '{
  "productSlug": "crop-weather-index",
  "planId": "<a plan id from /api/catalogue/products/crop-weather-index>",
  "customer": { "email": "buyer@example.ng", "firstName": "Ada", "phone": "+2348012345678" }
}'

# 2. Simulate the provider confirming it. Signs a real webhook and feeds it
#    through the real handler, signature check included.
curl -s localhost:3000/api/dev/payments/simulate -H 'content-type: application/json' \
  -d '{ "reference": "TXN-...", "eventId": "evt_test_1" }'

# 3. Replay the same eventId as many times as you like — the outcome is
#    "duplicate" and nothing is activated twice.
```

Pass `"outcome": "failed"` to simulate a decline. Set `TRACE_FAIL_EMAILS` to a
comma-separated list to make Verdure Trace activation fail for those customers,
so the failure and retry paths can be exercised without an outage.

### How the webhook behaves

It does three things and replies: verify the signature over the raw bytes,
record the delivery, queue a job. Everything else runs in the background, so a
slow activation can never make the provider time out.

Idempotency has three layers. The unique index on `(provider, event_id)` is the
authority — a repeated delivery loses the insert race and is acknowledged
without being queued. The BullMQ job id repeats the same key. And the job
re-reads state before acting, so even a *different* event id for the same
transaction cannot activate twice.

A duplicate or an ignored event answers **200**: a provider reading anything
else retries a delivery that was in fact handled. A bad signature answers
**401** — the one case that must not look like success.

Activation failure leaves the payment confirmed and moves only
`activationStatus` to `failed`, which is what puts the subscription in the
"paid, no access" list. BullMQ retries with exponential backoff, and staff can
re-queue it afterwards.

## Claims

| Method | Path | Role |
|---|---|---|
| POST | `/api/claims` | public — "Register a Claim" |
| GET | `/api/admin/claims` | any admin |
| GET | `/api/admin/claims/workflow` | any admin — the legal moves |
| GET | `/api/admin/claims/status-breakdown` | any admin |
| GET | `/api/admin/claims/:id` | any admin — includes the timeline |
| PATCH | `/api/admin/claims/:id/status` | `operations` and above |
| POST | `/api/admin/claims/:id/route` | `operations` and above |
| PATCH | `/api/admin/claims/:id/assignee` | `operations` and above |

Filters: `status`, `openOnly`, `partnerId`, `assignedAdminId`, `search`,
`dateFrom`, `dateTo`. Search covers the reference, policy number, claimant and
the description.

### The workflow

```
received ──┬─> routed ──┬─> in_review ──┬─> approved ──> closed
           │            │               ├─> rejected ──> closed
           │            │               └─> closed
           ├─> in_review (only if a partner is already set)
           ├─> rejected ──> closed
           └─> closed                        closed is final
```

Nothing moves backwards, and `closed` is final. A claim cannot enter review
without an insurance partner, because routing is what assigns one — otherwise
a claim would be under review that nobody had been told about.

**Submission never depends on the policy number resolving.** It is stored as
given. If it matches a local policy the claim is linked and inherits that
policy's partner, making routing one click; if it does not — a policy issued
before or outside the platform — the claim is accepted all the same.

**Routing notifies the partner's recorded contact**, which is why partners are
a table with contact details rather than a name on a product. Every status
change is recorded on the claim's timeline with actor, note and timestamp.

## Dashboard overview

| Method | Path |
|---|---|
| GET | `/api/admin/dashboard/overview` |
| GET | `/api/admin/dashboard/activity` |

`overview` returns the four headline counts the proposal asks for — active
products, pending payments, open claims, active subscriptions — alongside full
breakdowns, per-currency payment totals, and the ten most recent activity
entries.

It also returns an **`attention`** list: not what exists, but what will not
resolve itself.

```json
[
  { "kind": "failed_activations", "count": 1,
    "label": "paid subscriptions whose activation failed",
    "filter": "/admin/subscriptions?activationStatus=failed" }
]
```

Only non-zero items appear, so an empty array means nothing is waiting, and each
item carries the filter that shows the records behind it.

`activity` is the full feed, filterable by `action` (prefix match, so `claim.`
selects the family), `entityType` and `actorType`.

## Testing

```bash
npm run infra:up     # the integration tests need PostgreSQL and Redis
npm run test:all
```

Unit tests cover the claim transition map, calendar duration arithmetic, and
the payment provider's signature verification and event parsing.

Integration tests run against a real `vpi_test` database, created and migrated
automatically on first run, and reached **through PgBouncer** — the pooled path
is the one that runs in production, so it is the one worth testing. They cover:

- **Authentication.** Wrong password, unknown email and deactivated account all
  answer identically until the password is proven, so accounts cannot be
  enumerated. The refresh token never appears in a response body and its cookie
  is httpOnly and path-scoped. Rotation, reuse detection, logout, logout-all,
  password change, and the fact that deactivating an account or changing a role
  takes effect on the next request rather than at token expiry.
- **Authorisation**, as a matrix: every role against every guarded endpoint, so
  adding a role or an endpoint without deciding its permissions fails rather
  than passing silently. Plus privilege-escalation attempts, the lockout guards,
  and the rule that a refused request performs nothing.

- **Webhook idempotency.** A replayed event id is a duplicate that queues
  nothing; five simultaneous deliveries of one event produce exactly one
  accepted response and one ledger row; re-running the fulfilment job leaves one
  activation, one policy record and one confirmed payment; a late failure event
  does not undo a payment already confirmed.
- **Signature verification.** Missing, forged, and — the one that matters — a
  body altered after signing are all rejected, with nothing queued and nothing
  paid.
- **The claim workflow.** Every legal move, backwards moves, skipped stages,
  moving to the current status, the finality of `closed`, the rule that a claim
  cannot enter review without a partner, and that a refused transition writes
  nothing to the timeline.

- **Products.** Slug derivation and deduplication, every creation rule, publish
  gating, that a draft is invisible to the public by slug and by search, that
  the catalogue leaks no audit fields, the archive and restore cycle, the
  fulfilment-type freeze once something has been sold, and image validation
  against real PNG and JPEG bytes plus a text file claiming to be one.
- **Subscription plans.** Rejection on non-subscription products, duplicate
  names, invalid durations and prices, catalogue propagation of edits, the
  last-active-plan guard in both directions, and that `DELETE` deletes an unused
  plan but deactivates one with subscriptions behind it.

Roughly two thirds of the suite asserts a rejection rather than a success. The
authorisation matrix was itself checked by removing a guard and confirming it
failed.

The integration tests need the local stack running (`npm run infra:up`); the
setup says so explicitly rather than failing with a connection error.

The job queue is replaced in tests by a recording double. The webhook's job is
to verify, record and queue; whether the worker then does its work is tested
separately by driving the processor directly, which keeps both deterministic.

## Deployment

### What has to exist

PostgreSQL with point-in-time recovery, Redis, an S3-compatible bucket, and
somewhere to run Node 22. PgBouncer is only needed if the managed database does
not already pool connections — check before adding it.

### Configuration

Every variable in `.env.example` must be set. The ones that are not optional:

| | |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | through the pooler |
| `DIRECT_DATABASE_URL` | bypassing it, for migrations |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | distinct values, `openssl rand -base64 48` |
| `PAYMENT_WEBHOOK_SECRET` | the shared secret agreed with the provider |
| `PAYMENT_PROVIDER` | **not** `mock` — the application refuses to start |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAMESITE` | `lax` across subdomains of one site, `none` if genuinely cross-site |
| `CORS_ORIGINS` | the dashboard origin, exactly |

### Deploying

```bash
npm ci
npm run build
npm run db:migrate          # over DIRECT_DATABASE_URL, before starting
node apps/api/dist/main.js
```

Or build the image, which carries the migration SQL so `db:migrate` can run as a
release step:

```bash
docker build -f apps/api/Dockerfile --target production -t vpi-api .
```

Run migrations **before** the new version starts, and never through the pooler:
the migrator takes a session-level advisory lock that transaction pooling does
not preserve.

### Edge configuration

Per the architecture document: bypass caching for `/api/*`, and exempt
`/api/payments/webhook` from aggressive bot and WAF rules, or confirmations will
be blocked and payments will sit unfulfilled.

### Health checks

`/api/health` for liveness and `/api/health/ready` for readiness. Point the
load balancer at readiness, which proves the pooled database path works.

### Before going live

- Change the seeded administrator password, or seed with a supplied one.
- Set `PAYMENT_PROVIDER` to a real provider and register its class — see
  **Payments** above. The mock refuses to load in production.
- Set `MAILER_DRIVER=smtp` with your provider's SMTP settings (see **Email**), and
  replace the console SMS implementation.
- Confirm backup retention and restore-test the database.
- `npm audit --omit=dev` should report nothing.

## Working on this

**Connections.** The application always goes through PgBouncer in transaction
pooling mode. Migrations always bypass it (`DIRECT_DATABASE_URL`), because the
migrator takes a session-level advisory lock that transaction pooling does not
preserve. Query code must avoid session-scoped features: `LISTEN`/`NOTIFY`,
session advisory locks, `SET` outside a transaction, temporary tables, `WITH
HOLD` cursors and server-side named prepared statements.

**Money.** Amounts are stored as integers in minor units (kobo for NGN) with an
explicit currency column. Never floats.

**Schema changes.** Entities live in `apps/api/src/db/entities/`, migrations in
`apps/api/src/db/migrations/`. Change an entity, run
`npm run db:generate -- src/db/migrations/<Name>`, review the generated SQL and
commit it. Migrations are applied with `npm run db:migrate`, always over the
direct connection.

**ORM constraints.** TypeORM is configured for transaction pooling in
`db/database.module.ts`: `synchronize: false`, no `schema` option (it would
issue a session-level `SET search_path`), no query cache, and a small client
pool. Those settings are load-bearing, not incidental.

**Status vocabularies** live in `packages/shared`. One definition feeds the
database CHECK constraint, request validation and any client, so adding a status
means editing one array and regenerating the migration.

**Adding an integration.** Payments, email, SMS, object storage and Verdure
Trace are all abstract classes with a mock or console implementation registered
against them. A real one is a class plus one line in the owning module; nothing
else refers to a vendor.
