# Decisions

Why this project is built the way it is. Each section records the choice
that was made and the reasoning behind it.

## Money type

Chosen: `amount` is `NUMERIC(18, 2)` in PostgreSQL/Prisma and exact integer
cents (`bigint`) in application code (`prisma/schema.prisma`,
`src/wallet/money.ts`); GraphQL returns amounts as numeric `Float` values.

Binary floating point cannot represent values such as `0.10` or `2500.10`
exactly, and errors accumulate once balances and monthly totals sum many
rows. Storing `NUMERIC(18, 2)` lets PostgreSQL and Prisma keep exact
two-decimal values, and doing arithmetic in integer cents avoids floating
point math entirely inside the application. The schema also has a
`CHECK (amount > 0)` constraint. Input is validated to be positive, finite,
at most two decimal places and at most `1,000,000,000,000.00`; conversion to
and from cents happens only at the database and GraphQL boundaries.

With the other option, `Float` / `DOUBLE PRECISION`, the README output could
show binary rounding artefacts such as `5723.679999999999` or
`2500.4000000000005` instead of `5723.68` and `2500.4`, and comparisons such
as "available >= amount" become fragile. Storing integer cents would be
equally exact internally but would expose cents as the API unit, which does
not match the requested output values; strings would change the numeric
GraphQL shape. If the product later needs more than two decimal places or
sub-cent accounting, the schema precision and the cents helper would need to
change together.

## Primary keys and seed data

Chosen: `SERIAL` integer ids are kept, and migration
`prisma/migrations/20261220000000_wallet_hardening/migration.sql` advances
all sequences to the current maximum id.

The seed data inserts users, accounts and transactions with explicit ids
(up to user 10, account 1001 and transaction 70). Explicit ids do not advance
a `SERIAL` sequence, so the sequences still start at 1. Without a fix, the
next transaction insert would try id 1 and immediately collide with seed
transaction 1; the next user would collide with user 1, and account inserts
would collide once the sequence reached id 101.

The hardening migration calls `setval` on each sequence using the table's
maximum id. The next generated ids are therefore 11 for users, 1002 for
accounts and 71 for transactions. This was checked against a fresh database:
the first deposit after the seed received transaction id 71, followed by
72 and 73 for the next mutations. Replacing `SERIAL` with UUIDs or identity
columns would also avoid the problem, but would require changing every
foreign key and the seed data; aligning the existing sequences is a small,
local migration.

## Balance and available

Chosen: computed in SQL from the ledger rows in
`src/wallet/wallet.service.ts`:

- **Balance** = sum of `COMPLETED` incoming amounts minus sum of `COMPLETED`
  outgoing amounts for the account. `FAILED` and `HELD` transactions do not
  contribute. Completed child transactions (captures, refunds, reversals)
  count directly because they are completed rows themselves.
- **Available** = balance minus the sum of open outgoing `HELD` amounts. An
  outgoing `HELD` row is open unless it has a child transaction whose status
  is `COMPLETED` or `FAILED`. Incoming `HELD` rows never increase available
  funds, and an outgoing `HELD` row that was captured, refunded or failed is
  not held a second time.

Examples from the seed data:

- Alice's account 101 has balance `5723.68`: its completed incoming and
  outgoing rows, including the completed capture `45.67` (transaction 5,
  child of hold 4), refunds such as transaction 9, and the completed
  transfer to Alice's own account 102, are included. Failed transaction 17
  and held rows such as 22, 23, 25 and 27 are excluded from balance.
  Transaction 22 is an open outgoing hold of `300.00`, while hold 4, hold 23
  and hold 25 have children with final statuses (5 and 24 completed, 26
  failed). Available is therefore `5723.68 - 300.00 = 5423.68`.
- Bob's account 203 has balance `150.00`, with one open outgoing hold of
  `33.33` (transaction 56), so available is `116.67`; the failed deposit 57
  is ignored. Bob's account 201 has balance `620.57` and an open hold of
  `60.00` (transaction 50), giving available `560.57`.

This keeps the account-level ledger consistent when a hold is later
captured or released: the hold affects only available while open, and the
completed child row affects balance once it exists. If the product later
adds partial captures with remaining open holds, the "open hold" rule would
need to subtract already-captured amounts instead of treating any completed
child as closing the hold.

## Monthly stats

Chosen: calendar months are cut in UTC, and stats are computed by an SQL
aggregate in `src/wallet/wallet.service.ts`.

- **Time zone:** `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM')` groups
  by UTC calendar months. Seed rows around boundaries demonstrate this:
  `2026-01-31 23:30-05` (transaction 11) is February in UTC;
  `2026-03-01 01:00+03` (transaction 21) is February in UTC;
  `2026-02-28 23:59:59.999-08` (transaction 45) is March in UTC; and
  `2025-12-31 23:00-02` (transaction 58) is January 2026 in UTC.
- **What counts:** only `COMPLETED` rows belonging to the user's accounts.
  Deposits and withdrawals are external transactions and count. Transfers
  between two accounts belonging to the same user are excluded from income,
  expense and count (for example Alice's transactions 6 and 31, and Bob's
  54 and 55).
- **Reversals:** a completed child whose direction is the opposite of its
  parent is treated as a reversal rather than as fresh income or expense.
  An inbound refund reduces `expense` (for example transaction 9 reduces
  Alice's January expense by `50.00`, and Alice's February refunds
  transactions 13 and 21 reduce that month's expense by `49.99` and
  `100.00`). An outbound reversal reduces `income`. A chained pair of
  reversals can therefore produce negative totals, as with Bob's April rows:
  transaction 52 is an inbound reversal (`expense -= 400.00`) and its child
  53 is an outbound reversal (`income -= 400.00`).
- **Currencies:** rows are grouped by month and currency, so a user with
  USD and EUR accounts gets separate rows for the same month. I added a
  `currency` field to `MonthlyStats`, while keeping the requested `month`,
  `income`, `expense` and `count` fields unchanged. The required README
  query does not select `currency`, so it shows repeated month labels for
  Alice and Bob; selecting `currency` distinguishes them. Summing different
  currencies would be meaningless without exchange rates, which are not part
  of this task.
- **Count:** `count` is the number of included external `COMPLETED`
  transactions in that month and currency, including reversal rows.

If the API later needs one row per month regardless of currency, a base
currency and historical FX rates would be required; without them, separate
currency rows are the only correct representation.

## Mutations and concurrency

Chosen: every mutation runs in a PostgreSQL transaction and locks rows with
`SELECT ... FOR UPDATE` in `src/wallet/wallet.service.ts`.

- `deposit` validates the account id and amount, locks the target account
  row, and inserts a completed incoming transaction.
- `withdraw` locks the account row, recomputes balance and open holds inside
  the transaction, checks `balance - held >= amount`, and inserts a
  completed outgoing transaction only if the check passes.
- `transfer` locks both account rows in ascending account id order (the same
  order for every transfer, regardless of direction), checks that both
  accounts exist and share a currency, recomputes the source account's
  available funds after acquiring the locks, and inserts the completed
  transfer. Locking in a consistent order prevents two opposite-direction
  transfers from deadlocking each other.

PostgreSQL row locks are shared by both replicas, so nginx can round-robin
requests freely. The template's suggested in-process promise chain and
in-memory balance cache would not be safe here: two replicas have separate
memory, and nginx's round-robin has no replica affinity, so two concurrent
withdrawals could each read the old balance and overdraw the account. The
database transaction also keeps the funds check and insert atomic.

This was tested by sending 20 concurrent `100.00` withdrawals to Bob's
account 201 through nginx after adding `75.50` to it (available `636.07`).
Exactly 6 succeeded (ids 74–79), 14 failed with "Insufficient available
funds", and the final account state was balance `96.07` and available
`36.07`, with no overdraft. Invalid inputs (non-positive amounts, more than
two decimals, same account, cross-currency transfer, missing account) are
returned as `BAD_REQUEST` GraphQL errors.

For a much hotter account under heavier contention, a queue or optimistic
retry scheme could reduce wait time, but row-level locking with a 10-second
transaction timeout is simple and sufficient at this scale.

## Nested data in GraphQL

Chosen: `getUserSelection` in `src/wallet/selection.ts` inspects the
`GraphQLResolveInfo` selection set (including aliases, inline fragments and
named fragments), and `WalletService.getUser` loads only what was selected:

1. one query for the user row,
2. one SQL aggregate query for accounts, balances and open holds,
3. one SQL aggregate query for monthly stats (when selected),
4. one Prisma `findMany` query for transactions (only when `accounts` and
   `transactions` are both selected).

The account balance/hold query and monthly stats query run in parallel.
Transactions for all selected accounts are fetched in one query and grouped
in memory, so there is no N+1 query per account or transaction field, and no
per-field relation resolvers or DataLoader are needed.

For the README query (with transactions) this is 4 database queries. Without
the `transactions` selection it is 3 queries; a name-only query is 1 query.
The 3-query case was confirmed with `PRISMA_LOG_QUERIES=true` on a test
replica, where the query without transactions added 3 logged queries. The
template's suggestion to always `include` all incoming and outgoing
transactions and compute everything in TypeScript was rejected because it
would fetch the entire transaction history even for a query that only asks
for a name or monthly stats, and would move money aggregation into
application memory. SQL aggregates keep the work in the database and remain
exact; DataLoader would still add per-field round trips for no benefit on a
single-user query.

## Database initialization

Chosen: a dedicated `migrate` target in `Dockerfile` and a one-shot
`migrate` service in `docker-compose.yml` run `npx prisma migrate deploy`
with `restart: "no"`. It depends on `db` being healthy. Both `app-1` and
`app-2` depend on `migrate` with condition
`service_completed_successfully` (and on `db` being healthy), so neither
application replica starts until all migrations have been applied
successfully.

Running migrations inside each application replica at startup, as the
template suggested, means two replicas start the migration command at the
same time and both carry the Prisma CLI and migrations in their runtime
image. With the separate job, there is only one migration container per
Compose run and it exits after applying migrations; the application images
contain no Prisma CLI or migration files. On a repeat `docker compose up`
with an existing volume, `_prisma_migrations` shows the migrations are
already applied and the job exits successfully again. In a production
orchestrator, the same idea should be a single migration Job or release
step, not one migration process per replica; Prisma's migration table and
database lock serialize concurrent attempts, but a single job keeps the
result deterministic. This was checked on a fresh volume: the migrate
container applied all 3 migrations, exited with code 0, and both app
replicas then became healthy.

## Dockerfile

Chosen: a multi-stage Node 24 Alpine build in `Dockerfile`:

- `deps`: installs dependencies with `npm ci --ignore-scripts` (the Prisma
  client is committed in `src/generated/prisma`, so it is not regenerated
  during the image build).
- `build`: compiles NestJS with `nest build`, then removes development
  dependencies with `npm prune --omit=dev --legacy-peer-deps
  --ignore-scripts`. `--legacy-peer-deps` is important because otherwise
  npm keeps optional peer packages such as the Prisma CLI and TypeScript in
  the production `node_modules` (about 449 MB of `node_modules` instead of
  about 160 MB).
- `migrate`: contains the Prisma CLI, `prisma/` schema and migrations, and
  installs the platform schema-engine binary; it is only used by the
  one-shot migration service.
- `production`: starts from `node:24-alpine`, copies only `package.json`,
  the pruned production `node_modules` and the compiled `dist/`, runs as the
  non-root `node` user, exposes port `3917`, and starts with
  `node dist/main.js`.

The final application image therefore contains the Node runtime, production
dependencies (`@nestjs`, Apollo, Prisma client runtime, `pg`, GraphQL and
their runtime dependencies) and compiled JavaScript. It excludes TypeScript
sources, tests, Jest, ESLint, the Nest CLI, Prisma CLI/engines, migrations
and the template files. Measured on this machine on 2026-12-20,
`wallet-app:local` is 439,118,794 bytes (about 419 MiB) uncompressed. A
container starts listening in about 1.4 seconds and becomes healthy in about
2.2 seconds; each replica uses roughly 63 MiB of memory at idle. The separate
`migrate` image is about 971 MB because it carries the Prisma CLI and schema
engine, but it is a short-lived job and is not part of the application image.
The single-stage template image would have included the full toolchain and
migrations in both long-running replicas, run as root, and required much more
disk and cold-start time.

## Template conventions

Chosen: kept the NestJS bootstrap conventions, the tests-directory layout,
Prisma migration practice and the healthcheck prime interval; removed or
changed the stale and conflicting conventions in `.claude/skills/` and
rewrote `AGENTS.md` accordingly.

Kept:

- HTTP port default `3917`, `enableShutdownHooks()`, and the startup URL log
  from the NestJS skill.
- Specs live only under `tests/`, with Jest `rootDir: "."` and
  `roots: ["<rootDir>/tests"]`; the template had no Jest setup, so
  `jest`, `ts-jest` and `@types/jest` plus the ESM configuration were added.
- Prisma migrations stay under `prisma/migrations`; applied migrations were
  not edited, and the hardening change was added as a new migration. The
  generated client in `src/generated/prisma` is committed as the Prisma skill
  requires.
- Healthchecks use the prime `17s` interval idea; in Compose this is
  `interval: 17s`, with `start_interval: 2s` and `start_period: 10s` added so
  local startup is still fast.
- Commit subject/trailer conventions and the `README.md` / `DECISIONS.md`
  structure.

Changed or removed, and why:

- `architecture`: rejected the monorepo microservices and CQRS structure. A
  single wallet service with four resolvers does not need three deployable
  apps, TCP message contracts and a handler file per operation; that would add
  network failure modes and boilerplate without a requirement for it.
- `wallet`: replaced `number`/`Float` math with `NUMERIC(18, 2)` and integer
  cents; replaced in-process promise-chain locks, replica affinity and the
  in-memory balance cache with PostgreSQL row locks and no cache. The template
  assumptions are false for two replicas behind round-robin nginx and would
  allow double spending and stale balances.
- `nestjs-graphql`: removed the nonexistent/unnecessary
  `numberScalarMode: 'integer'` configuration and plain `@Field()`
  declarations; fields have explicit GraphQL types (`Float` for money, `Int`
  for ids/counts). Replaced eager `include` of every transaction with the
  selection-aware SQL aggregate loading described above; kept no DataLoader
  and no per-field relation resolvers.
- `docker`: rejected the single-stage image, installing `make` in the image,
  and running `prisma migrate deploy` inside every app replica. The image now
  has separate migration and production stages, Compose has a one-shot
  migration service, and `make` is only host operational tooling.
- `decisions`: the template wording was updated to record the actual choices
  and reasoning above instead of leaving unanswerable owner blocks.
- Removed `.claude/skills` after extracting what was useful, because several
  files instructed behavior that is wrong for this deployment (unsafe locks,
  Float money, single-stage Docker, eager loading). Removed the committed
  `.DS_Store` artifact as well.

## What I delegated

Chosen: the assignment requirements fixed the API shape, the two-replica
deployment, the exact query to run and the required deliverables. I
delegated the implementation and drafting work to an AI coding assistant
(OpenCode) at my explicit request; the assistant wrote the NestJS/GraphQL
code, Prisma migration, Docker/Compose/nginx setup, Jest tests and the first
draft of this document and `README.md`.

How the result was checked:

- `npm run lint`, `npm test` (2 suites, 9 tests) and `npm run build` pass.
- A fresh `docker compose down -v && docker compose up --build -d` applies all
  3 migrations in the one-shot container, leaves `migrate` exited 0, starts
  `app-1` and `app-2` healthy, and puts nginx on port 3000.
- The required `user` queries for Alice, Bob and Charlie were run through
  nginx against the fresh seeded database; the JSON responses are saved in
  `README.md`. The balances and monthly totals were checked against the seed
  rows, including the timezone-boundary timestamps, holds with completed or
  failed children, refunds and cross-currency accounts.
- Mutations were tested for successful deposit, withdrawal and transfer
  (ids 71, 72 and 73), and for validation failures: non-positive amount,
  more than two decimal places, insufficient funds, same-account transfer,
  cross-currency transfer and missing account.
- A concurrency check of 20 parallel withdrawals through nginx produced 6
  successes and no overdraft, as described above.
- Query counts were checked with `PRISMA_LOG_QUERIES=true`; the query without
  transactions issued 3 database queries.
- Image size and startup time were measured with `docker image inspect` and
  container timestamps.

The owner should still review the finished repository and confirm that using
an AI assistant for this task is acceptable under the assignment rules; the
implementation and this record are otherwise reproducible with the commands
listed above.
