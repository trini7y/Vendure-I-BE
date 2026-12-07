# Decisions

Every decision taken while building the VPI backend, and why. Newest step last.
Anything still open is listed at the end.

Scope reference: `VPI_Architecture.docx` and `VPI_Dashboard_Cost_Proposal`.

---

## Scope

| | |
|---|---|
| **In** | Backend API only. No dashboard client is built in this repository. |
| **Out** | Real payment provider integration, policy template population and numbering, multiple-policy cart, USSD/SMS purchase journeys. |
| **Mocked behind interfaces** | Payments, email, SMS, Verdure Trace, object storage. |

The Angular dashboard was dropped partway through step 2 at your instruction.
Design choices that only mattered for a browser client (SSR guarding, token
storage) still shaped the auth API, which is noted where relevant.

---

## Stack changes from the original brief

### D1 — TypeORM *(superseded the original choice of Drizzle)*
Originally Drizzle, for its clean fit with transaction pooling. Changed to
TypeORM at your instruction after step 9, and the whole data layer was rewritten
— 15 entities, 21 services, the seeds and the test helpers.

TypeORM is safe under PgBouncer transaction pooling, but only with the settings
in `db/database.module.ts`, and they are the reason that file is commented the
way it is:
  - `synchronize: false`, always. Schema changes go through migrations.
  - **No `schema` option.** TypeORM issues a session-level `SET search_path`
    when one is set, and transaction pooling hands the server connection back
    after each transaction, so that setting would not survive.
  - No query result cache: TypeORM's cache opens its own connection and keeps
    session state.
  - A small client pool, because PgBouncer does the real pooling.
  - Migrations over `DIRECT_DATABASE_URL`, as before.

The rewrite was verified to leave the database identical: 180 columns, 23 check
constraints and 25 foreign keys matched exactly against a dump of the previous
schema. See D74.

### D2 — SeaweedFS locally, not MinIO
MinIO's images are no longer anonymously pullable from Docker Hub or quay.io —
verified against both registries and several pinned tags. SeaweedFS speaks the
same S3 API, so application code and production are unaffected. Local
development only; production points at any S3-compatible service.

### D3 — No SSR, and tokens are not kept in browser storage
Originally for the Angular app, now a constraint on the API: the refresh token
is issued as an httpOnly cookie rather than returned in a body for a client to
store. Any dashboard that consumes this API inherits that.

### D4 — Money is integer minor units
`priceMinor`, `amountMinor` — bigint, with an explicit currency column. Never
floats, never a decimal passed through JavaScript numbers. `integer` would have
overflowed at about NGN 21m once expressed in kobo.

### D5 — npm workspaces monorepo
`apps/api` plus `packages/shared` for the status vocabularies. No Nx: the
overhead is not earned at this size.

### D6 — Status vocabularies are `text` + `CHECK`, not PostgreSQL enums
`ALTER TYPE ... ADD VALUE` cannot run inside a transaction, which makes native
enums awkward to ship as ordinary migrations — more so under a transaction
pooler. The allowed values come from `@vpi/shared`, so one definition feeds the
database constraint, request validation and any client.

### D7 — Dependency advisories are checked, not assumed
The drizzle version originally pinned carried a high-severity SQL-injection
advisory (GHSA-gpj5-g38j-94v9) and was upgraded before it shipped. Drizzle is
gone now, but the practice stands: `npm audit --omit=dev` must report nothing.

### D8 — `incremental` removed from the API tsconfig
Combined with nest-cli's `deleteOutDir` it produced silently incomplete builds:
`dist` was wiped, then tsc consulted a stale `tsbuildinfo` and emitted only
changed files. It caused two separate failures before being traced.

---

## Data model

### D9 — `Product.fulfilmentType` decides what a purchase produces
`subscription` | `one_off_policy` | `external_link`. One product table rather
than separate tables per kind, so the catalogue and admin list stay single
queries. *(Your decision.)*

### D10 — Subscription plans belong to one product
Each parametric product defines its own tiers, prices and durations. *(Your
decision.)*

### D11 — `InsurancePartner` is a first-class table
Claims are routed to a partner and products are attributed to one, so both need
a real contact rather than a free-text name. *(Your decision.)*

### D12 — Customers are auth-ready but have no authentication
`passwordHash`, `emailVerifiedAt` and `phoneVerifiedAt` exist so customer login
can be added without a migration, but nothing reads or writes them and no
customer auth endpoints exist. Nothing in the documented flows needs a customer
login: policies are delivered by secure link, and claims are submitted with a
policy number. Whether VPI owns customer identity or provisions into Verdure
Trace is still open. *(Your decision.)*

### D13 — `admin_refresh_tokens` added to the schema
Not one of the eight entities in the brief; auth infrastructure, not a domain
entity. Without it, logout and "revoke all sessions" cannot revoke anything,
because a stateless refresh JWT stays valid until it expires.

### D14 — Transactions point at subscriptions; policies point at transactions
Avoids a circular foreign key between `transactions` and `policies`. A
transaction carries `subscriptionId`; a policy carries `transactionId`.

### D15 — `webhook_events` has a unique index on `(provider, event_id)`
This is the idempotency mechanism the architecture document requires. Landed in
the first migration so the payment work needs no schema change mid-flight.

### D16 — Subscription status and activation status are separate columns
A subscription can be paid for and active in billing terms while Verdure Trace
activation is still pending or has failed. This is the "automatic vs. pending"
tracking the proposal asks for, and it is the column staff chase.

### D17 — Claims store `policyNumber` as free text with an optional `policyId`
Customers may quote an insurer policy that predates the platform or was issued
outside it. The claim must be accepted whether or not it resolves locally.

### D18 — Categories and sectors are lookup tables
So staff can add an insurance type or industry tag without a deployment, which
is the point of the dashboard.

---

## Behaviour

### D19 — Migrations bypass PgBouncer
The application connects to PgBouncer on 6432; migrations connect directly to
PostgreSQL on 5432. The migrator takes a session-level advisory lock and runs
DDL across several statements, neither of which survives transaction pooling.

### D20 — Endpoints are authenticated by default
Both guards are global and ordered authenticate-then-authorise. A new endpoint
is protected unless someone deliberately marks it `@Public()`.

### D21 — The auth guard re-reads the admin row on every request
Deactivating an account, changing its role or changing its password takes effect
immediately rather than lingering until the access token expires. Costs one
indexed primary-key read per request.

### D22 — Refresh tokens are opaque, hashed and rotated
32 random bytes, stored only as a SHA-256 digest, rotated on every exchange.
Presenting an already-exchanged token is treated as a leak and revokes every
session for that admin.

### D23 — Login timing does not reveal whether an account exists
The unknown-email path performs real argon2 work against a throwaway hash.
Deactivation is reported only after the password check, so accounts cannot be
enumerated through the deactivation message.

### D24 — Lockout guards on admin management
An admin cannot deactivate themselves or change their own role, and the last
active super admin cannot be demoted or deactivated.

### D25 — Publishing is gated; creating is not
A draft may be incomplete. Publishing checks what a buyer would need: a short
description always, a price for `one_off_policy`, a destination for
`external_link`, and at least one active plan for `subscription` — otherwise the
product would sit on the catalogue with nothing to buy.

### D26 — `DELETE` on a product archives it
Transactions, policies and subscriptions reference products, so removing the row
would destroy readable history. Archived products leave the catalogue, and
coming back is a deliberate two-step act: restore to draft, then publish.
Publishing an archived product directly is refused — a guard the code comment
had claimed since step 3 but which was only actually enforced once a test went
looking for it. **Open to change if you want a hard delete for products that
were never transacted.**

### D27 — Fulfilment type freezes once a product has transactions
Changing it would invalidate what was already sold under it.

### D28 — Uploaded images are verified by their leading bytes
The declared content type is not trusted, so a text file renamed `.png` is
rejected. JPEG, PNG and WebP only, 5 MB cap, held in memory and sent straight to
object storage. Replacing an image deletes the object it replaced.

### D29 — Public image reads are scoped to the `products/` prefix
Anonymous bucket listing and objects outside that prefix stay denied. The
policy needs a trailing `/*`: SeaweedFS treats a bare prefix as an exact key
match, and anonymous reads silently return 403 without it.

### D30 — Partners, categories and sectors deactivate rather than delete
Products, policies and claims reference them.

### D31 — A plan price change applies to future purchases only
Existing subscriptions keep the period they were sold on, and the amount
actually paid lives on the transaction. No plan versioning is needed.

### D32 — `DELETE` on a plan deletes if unused, deactivates if sold
A subscription references the plan it was bought on, so the row cannot always
go. The response body says which happened, rather than silently doing different
things.

### D33 — The last active plan of a published product is protected
Removing or deactivating it is refused: it would leave the product on the
catalogue with nothing to buy, which is the state D25 refuses to create. The two
rules hold each other consistent from both directions. Unpublish first.

### D34 — The catalogue returns a narrower shape than the admin view
No audit columns, no draft fields, no internal identifiers beyond what a
purchase needs. Plans are attached in one query rather than one per product.

### D35 — Transaction and subscription views are read-only
The proposal describes them as views. Payments are created by the payment layer,
and activation is performed by a background job — not by hand from a list
screen.

### D36 — The transactions list reports a `totalPaidMinor` for the filtered set
Staff reconciling a filtered list need what the list adds up to, not just the
current page.

### D37 — Every transaction row carries a resolved `access` object
`kind`, `status`, `activationStatus` and a reference, resolved from the
subscription or policy behind the payment. A paid transaction with
`kind: "none"` is the case worth chasing: money in, nothing issued.

### D38 — Audit writes never fail the action they describe
`ActivityService` logs and swallows its own errors. An audit trail that can
break a publish is worse than a gap in the audit trail.

### D39 — Nothing in the application names a payment vendor
`PaymentProvider` is an abstract class with one registered implementation,
resolved by the `PAYMENT_PROVIDER` setting. Adding Paystack, Flutterwave or the
IconSoft option means writing a class and adding it to one map. The mock
provider refuses to load in production.

### D40 — The mock provider behaves like a real one in the ways that matter
It signs its webhook with an HMAC over the raw body and reuses a stable event
id on a retry. Idempotency and signature handling tested against it exercise
the same code a real provider will take.

### D41 — Signatures are verified over the raw request bytes
Nest is created with `rawBody: true`. Re-serialising parsed JSON would change
the bytes and break verification against every real provider. Comparison is
constant-time, with a length check first because `timingSafeEqual` throws on a
length mismatch.

### D42 — The webhook does three things and replies
Verify, record, queue. Everything else happens in a background job, so a slow
Verdure Trace call or a slow notification can never make the provider time out
and retry.

### D43 — Idempotency has three layers
The unique index on `(provider, event_id)` is the authority: a repeated delivery
loses the insert race and is acknowledged without being queued. The BullMQ job
id repeats the same key, collapsing a queue-level replay. The job itself re-reads
state and skips work already done, so a *different* event id for the same
transaction still cannot activate twice.

### D44 — If queueing fails, the ledger row is rolled back
Otherwise the row would exist with nothing to process it, and its existence
would make the provider's retry look like a duplicate — the payment would be
permanently stuck. The delivery record is deleted and the request fails loudly
so the retry is treated as fresh.

### D45 — The webhook answers 200 for duplicates and ignored events, 401 only for a bad signature
A provider reading anything but 2xx retries a delivery that was in fact handled.
A bad signature is the one case that must not read as success, or a wrong shared
secret looks like a working integration.

### D46 — Unverified and unmatched deliveries are recorded, never dropped
A forged request, a misconfigured secret or a webhook for an unknown reference
is something staff need to see. Unverified deliveries get a synthetic event id,
because the payload cannot be trusted to supply one.

### D47 — A late failure event never undoes a payment already marked paid
That is a reconciliation question for a human, not an automatic reversal.

### D48 — Activation failure leaves the payment confirmed
Only `activationStatus` moves to `failed`, with the error recorded. This is what
puts the subscription in the dashboard's "paid, no access" list, and BullMQ
retries with exponential backoff before giving up.

### D49 — Staff can re-queue a failed activation
`POST /api/admin/subscriptions/:id/retry-activation` re-runs only the fulfilment
half, leaving the confirmed payment untouched. Without it a failed activation
had no recovery path. Allowed for `operations` as well as the admin roles —
the first thing that role can do that a viewer cannot.

### D50 — Policy records are created `pending`, with no number
Template population and number-range allocation are out of scope, so the record
exists for staff to complete rather than pretending issuance happened. Checkout
details (vehicle data and the like) are carried onto the policy's `details`.

### D51 — Subscriptions exist from checkout, not from payment
A subscription row is created `pending`/`pending` when checkout starts, so an
abandoned payment is visible rather than invisible.

### D52 — Month arithmetic is calendar-aware
Adding one month to 31 January gives 28 February, not 3 March. A subscription
sold as "one month" should not drift.

### D53 — References are human-quotable
`TXN-20261012-K3F9QW`. The random part omits 0/O/1/I/L so a reference read over
the phone to support is unambiguous.

### D54 — Notification failures never undo a successful activation
They are logged and swallowed, like audit writes.

### D55 — The claim workflow is an explicit transition map
`received → routed → in_review` is the documented path, but the map is declared
rather than derived from an ordering: a claim may be rejected straight from
`received` without ever being routed, and nothing may move backwards. The map is
exposed at `GET /api/admin/claims/workflow` so a client can render only the
buttons that will work.

### D56 — `closed` is final
Reopening would need a separate decision about what it means for an outcome
already communicated to the claimant. **Open to change if you want reopening.**

### D57 — A claim cannot enter review without a partner
Routing is what assigns the partner, so moving `received → in_review` directly
is refused when no partner is set. It would otherwise produce a claim under
review that nobody has been told about.

### D58 — Claim submission never depends on resolving the policy number
It is stored as given. If it happens to match a local policy the claim is linked
and inherits that policy's partner, which makes routing one click. If it does
not — a policy issued before the platform, or outside it — the claim is accepted
all the same.

### D59 — Re-routing an already-routed claim is allowed
Partners change hands mid-claim. Re-routing updates the partner and re-notifies
without moving the status backwards.

### D60 — Claims are the `operations` role's job
`operations` can list, route, assign and move claims, and re-queue a failed
activation, but cannot touch products, plans or admin users. `viewer` is
read-only everywhere. This answers what previously had no distinct permissions.

### D61 — Every status change is recorded on a timeline
`claim_events` holds from, to, note and actor for each move, so the dashboard
shows who did what and why, not just the current status.

### D62 — Claim search covers the description
Staff search for what happened as often as for who it happened to.

### D63 — The public submission response is narrow
Reference, status, timestamp and a message. No internal identifiers, no partner,
no indication of whether the policy number matched anything locally.

### D64 — The overview is grouped queries, run concurrently
Each figure is one `GROUP BY` rather than a count per status, and they all run
in parallel. Adding a status never adds a round trip.

### D65 — Money figures are reported per currency, never summed across them
A single total over mixed currencies would be meaningless. Everything is NGN
today, but the shape does not quietly assume it.

### D66 — The overview carries an `attention` list
The four headline counts say what exists; the attention list says what will not
resolve itself — failed activations, subscriptions paid but not active, open
claims not yet routed, payment notifications that could not be processed, and
payments started but never confirmed. Only non-zero items are listed, so an
empty array genuinely means nothing is waiting, and each carries the filter that
shows the underlying records.

### D67 — The activity actor prefers the joined admin name
`coalesce(adminUsers.name, activityLog.actorLabel)`: the stored label survives
the admin row being deleted, while the join reflects a rename.

### D68 — Activity action filtering is a prefix match
`claim.` selects the whole family, `product.published` one action.

### D69 — Integration tests run through PgBouncer, against a real database
A `vpi_test` database is created and migrated automatically on first run.
Tests reach it over the pooled path, because that is the path production uses —
testing a direct connection would not exercise what actually runs.

### D70 — The queue is replaced by a recording double in webhook tests
The webhook's job is to verify, record and queue. Whether the worker then does
its work is a separate question, tested by driving the processor directly. This
keeps both deterministic and lets the tests assert exactly how many jobs a
replayed delivery produces.

### D71 — BullMQ workers start explicitly, not at module init
`manualRegistration` plus one call in `main.ts`. A process that only serves HTTP
— or a test — no longer starts consuming the queue as a side effect of building
the module, and workers start after the application is otherwise ready.

### D72 — PgBouncer declares a wildcard database entry
So the test database is reachable through the pooler under the same
credentials, rather than tests quietly falling back to a direct connection.

### D73 — ts-jest does not type-check
Whole-project type-checking cost roughly three minutes per run against
drizzle's types. `tsc --noEmit` already guards types in the build, so tests
transpile only; the suite now runs in about thirteen seconds. `isolatedModules`
is set in the tsconfig, which also catches unmarked type-only re-exports.

### D74 — The ORM change kept the database byte-identical
The TypeORM entities were written to reproduce the existing schema, then proved
against a dump of it: 180 columns, 23 check constraints and 25 foreign keys all
matched exactly. Only two differences were accepted, both deliberate:
  - Four `created_at DESC` indexes became plain ascending ones. PostgreSQL scans
    a btree backwards just as efficiently, so an explicit DESC index buys
    nothing for a single-column `ORDER BY`.
  - TypeORM generates hash constraint names (`UQ_dcd0c8a4…`). Unique constraints
    were named explicitly instead, because constraint names surface in database
    errors and in ops work.

All 56 tests passed unchanged afterwards, which is what made the rewrite
reviewable rather than a leap of faith.

### D75 — `gen_random_uuid()`, not the uuid-ossp extension
`uuidExtension: 'pgcrypto'` on the DataSource. PostgreSQL 13+ provides
`gen_random_uuid()` natively, and it is what the previous schema used.

### D76 — bigint columns carry an explicit transformer
The driver returns `bigint` as a string, because the range exceeds a safe
JavaScript number. Every bigint here is a minor currency unit, far inside the
safe range, so a `ValueTransformer` converts it — explicitly, rather than
leaving a string to leak into arithmetic.

### D77 — jsonb writes go through a `jsonColumn` helper
TypeORM's `QueryDeepPartialEntity` rejects an index-signature object such as
`Record<string, unknown>`. The helper is a single documented cast at the write
site, rather than typing every jsonb column as `any`.

### D78 — The TypeORM CLI runs through tsx
`tsx` is already a dependency for the seeds; adding `ts-node` alongside it for
the CLI would buy nothing.

### D79 — PgBouncer declares a wildcard database entry
Originally added so the test database was reachable through the pooler; it
remains for the same reason. Tests exercise the pooled path, not a direct
connection.

### D80 — Authorisation is tested as a matrix, not case by case
Every role is asserted against every guarded endpoint. A role regression is
silent — nothing breaks, the wrong people simply gain access — so the test is
built to fail when an endpoint or a role is added without its permissions being
decided. It was verified by removing a guard and confirming the matrix caught
it, naming exactly the two roles that leaked.

### D81 — The auth tests assert the absence of things
That the refresh token is not in any response body, that no password hash
appears, that a wrong password and an unknown email give identical answers, and
that a refused request performed nothing. These are the properties that fail
quietly, so they are asserted explicitly rather than inferred from a status code.

### D82 — PgBouncer clears a stale pidfile at startup
A container stopped ungracefully leaves its pidfile behind, and PgBouncer then
refuses to start — the service restart-loops with "pidfile exists, another
instance running?" and every database-backed test fails with a connection error
that looks nothing like the cause. Nothing else runs in that container, so a
pidfile found at startup is always stale. Found when Docker Desktop stopped
mid-test-run; verified by SIGKILLing the container and restarting it.

### D83 — Product and plan rules are tested through HTTP, not through the service
Publish gating, the archive/restore cycle, the fulfilment-type freeze, image
validation and the last-active-plan guard are all asserted against the running
application. They are rules about what the API refuses, so they are tested where
a client would meet them.

### D84 — Uploaded images are tested with real image bytes
A genuine 1×1 PNG and JPEG, and a text file that claims to be a PNG. A
magic-number check cannot be meaningfully tested with a fabricated buffer.

### D85 — The test suite needs the local stack, and says so
`globalSetup` fails with an explicit message naming the connection it tried and
telling you to run `npm run infra:up`. Jest reports a failed global setup as a
bare `AggregateError`, which looks nothing like its cause; during this build
that error appeared four times from Docker Desktop stopping on its own, and each
time it read like an application failure.

---

## Still open

Carried from the architecture document, or raised during the build. None block
the remaining steps.

| | |
|---|---|
| Payment provider and how it reports confirmed payments | Integration is behind an interface; a mock provider lands in step 6. |
| How registration and subscription status connect to Verdure Trace | Determines whether D12 stays as it is or customer identity moves to Trace. |
| Email and SMS providers | Console implementations behind interfaces for now. |
| Insurer policy templates, numbering, per-product field lists | `Policy.policyNumber` and `documentKey` are nullable in anticipation. |
| Managed Postgres provider and hosting platform | Affects step 9's deploy notes. |
| Backup retention and RPO/RTO | Verdure to set. |
| Number of admin users and roles | Four roles implemented. `operations` now owns claims handling and activation retries (D60); confirm that is the right boundary. |
| Multi-currency | `CURRENCIES` allows NGN and USD; everything defaults to NGN. No conversion anywhere. |
| Subscription renewals | Not modelled. A repurchase extends the period; there is no auto-renewal. |
