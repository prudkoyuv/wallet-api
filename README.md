# Wallet GraphQL API

Backend for a wallet: NestJS, Apollo GraphQL, Prisma and PostgreSQL. Two
application replicas run behind an nginx round-robin proxy, and a one-shot
migration service prepares the database before they start.

## Quick start

Requirements: Docker Engine with Docker Compose v2 or newer. `make` is
optional.

### With `make`

```bash
make up                    # build and run in the foreground
make up background=yes     # build and run detached
make down                  # remove containers, volumes and local images
```

### With Docker Compose

```bash
docker compose up --build        # foreground
docker compose up --build -d     # detached
docker compose down -v           # stop and remove the database volume
```

Once the containers are healthy:

- GraphQL endpoint: <http://localhost:3000/graphql> (HTTP `POST`)
- Health endpoint: <http://localhost:3000/health>

The Compose stack contains:

| Service | Purpose |
| --- | --- |
| `db` | PostgreSQL 19 with a persistent named volume |
| `migrate` | One-shot image that runs `prisma migrate deploy` and exits |
| `app-1`, `app-2` | Two identical NestJS replicas listening on port `3917` |
| `nginx` | Listens on host port `3000` and round-robins to both app replicas on port `3917` |

Both app replicas wait for `migrate` to exit successfully; nginx starts after
both replicas are healthy.

## Local development

Node.js 24 and a reachable PostgreSQL database are required.

```bash
cp .env.example .env
npm ci
npx prisma migrate deploy
npm run start:dev
```

Checks:

```bash
npm run lint
npm test
npm run build
```

The Prisma client is generated into `src/generated/prisma` and committed
with the schema and migrations. `npm run start:prod` runs the compiled
`dist/main.js` on port `3917` by default.

## GraphQL API

### User query

```graphql
query {
  user(name: "Alice") {
    name
    accounts {
      currency
      balance
      available
      transactions {
        amount
        createdAt
      }
    }
    monthlyStats {
      month
      income
      expense
      count
    }
  }
}
```

`user` returns `null` when no user has that name. Accounts are ordered by
account id and transactions are ordered newest first (`createdAt` descending,
then `id` descending). Transactions include every status (`HELD`, `COMPLETED`
and `FAILED`); only the balance rules exclude non-completed rows.

`monthlyStats` additionally exposes a `currency` field. The required query
above still works unchanged; when a user has accounts in more than one
currency, selecting `currency` distinguishes rows that share the same UTC
month.

### Mutations

```graphql
mutation Deposit($input: DepositInput!) {
  deposit(input: $input) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
    parentId
  }
}

mutation Withdraw($input: WithdrawInput!) {
  withdraw(input: $input) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
    parentId
  }
}

mutation Transfer($input: TransferInput!) {
  transfer(input: $input) {
    id
    amount
    status
    createdAt
    accountFromId
    accountToId
    parentId
  }
}
```

Input types:

- `DepositInput!`: `{ accountId: Int!, amount: Float! }`
- `WithdrawInput!`: `{ accountId: Int!, amount: Float! }`
- `TransferInput!`: `{ fromAccountId: Int!, toAccountId: Int!, amount: Float! }`

Example request:

```bash
curl -s http://localhost:3000/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"mutation($input: DepositInput!) { deposit(input: $input) { id amount status createdAt accountToId } }","variables":{"input":{"accountId":101,"amount":100.5}}}'
```

Mutation rules:

- `amount` must be a finite positive number with at most two decimal places
  and at most `1,000,000,000,000.00`.
- `accountId`, `fromAccountId` and `toAccountId` must be positive 32-bit
  integers naming existing accounts.
- A withdrawal or transfer requires sufficient `available` funds.
- A transfer must use two different accounts with the same currency.
- Invalid input is returned as a GraphQL error with extension code
  `BAD_REQUEST`.
- New transactions are stored as `COMPLETED` and use the database defaults
  for `createdAt` and the sequence id.

## Query results

The results below were captured against a fresh seeded database
(`docker compose down -v && docker compose up --build -d`) through nginx at
`http://localhost:3000/graphql`, using the `user` query shown above.

### Alice

```json
{
  "data": {
    "user": {
      "name": "Alice",
      "accounts": [
        {
          "currency": "USD",
          "balance": 5723.68,
          "available": 5423.68,
          "transactions": [
            {
              "amount": 9.97,
              "createdAt": "2026-12-01T08:00:00.000Z"
            },
            {
              "amount": 200,
              "createdAt": "2026-04-01T12:00:00.000Z"
            },
            {
              "amount": 500,
              "createdAt": "2026-03-20T12:00:00.000Z"
            },
            {
              "amount": 2500.1,
              "createdAt": "2026-03-12T09:00:00.000Z"
            },
            {
              "amount": 1000,
              "createdAt": "2026-03-10T10:00:00.000Z"
            },
            {
              "amount": 25,
              "createdAt": "2026-03-09T10:00:00.000Z"
            },
            {
              "amount": 25,
              "createdAt": "2026-03-08T10:00:00.000Z"
            },
            {
              "amount": 64.5,
              "createdAt": "2026-03-07T10:00:00.000Z"
            },
            {
              "amount": 80,
              "createdAt": "2026-03-06T10:00:00.000Z"
            },
            {
              "amount": 300,
              "createdAt": "2026-03-05T10:00:00.000Z"
            },
            {
              "amount": 100,
              "createdAt": "2026-02-28T22:00:00.000Z"
            },
            {
              "amount": 1100,
              "createdAt": "2026-02-20T12:00:00.000Z"
            },
            {
              "amount": 75.25,
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": 150,
              "createdAt": "2026-02-14T10:00:00.000Z"
            },
            {
              "amount": 33.33,
              "createdAt": "2026-02-12T10:00:00.000Z"
            },
            {
              "amount": 33.33,
              "createdAt": "2026-02-11T10:00:00.000Z"
            },
            {
              "amount": 33.33,
              "createdAt": "2026-02-10T10:00:00.000Z"
            },
            {
              "amount": 49.99,
              "createdAt": "2026-02-03T11:00:00.000Z"
            },
            {
              "amount": 12.34,
              "createdAt": "2026-02-01T04:30:00.000Z"
            },
            {
              "amount": 0.3,
              "createdAt": "2026-02-01T00:00:00.000Z"
            },
            {
              "amount": 20,
              "createdAt": "2026-01-31T23:59:59.999Z"
            },
            {
              "amount": 50,
              "createdAt": "2026-01-25T11:00:00.000Z"
            },
            {
              "amount": 199.99,
              "createdAt": "2026-01-20T14:00:00.000Z"
            },
            {
              "amount": 2500.1,
              "createdAt": "2026-01-15T09:00:00.000Z"
            },
            {
              "amount": 1000,
              "createdAt": "2026-01-10T12:00:00.000Z"
            },
            {
              "amount": 45.67,
              "createdAt": "2026-01-06T03:00:00.000Z"
            },
            {
              "amount": 45.67,
              "createdAt": "2026-01-05T18:00:00.000Z"
            },
            {
              "amount": 0.2,
              "createdAt": "2026-01-02T10:05:00.000Z"
            },
            {
              "amount": 0.1,
              "createdAt": "2026-01-02T10:00:00.000Z"
            },
            {
              "amount": 2500.1,
              "createdAt": "2025-12-15T09:00:00.000Z"
            }
          ]
        },
        {
          "currency": "USD",
          "balance": 501.23,
          "available": 301.23,
          "transactions": [
            {
              "amount": 200,
              "createdAt": "2026-04-01T12:00:00.000Z"
            },
            {
              "amount": 500,
              "createdAt": "2026-03-20T12:00:00.000Z"
            },
            {
              "amount": 1.23,
              "createdAt": "2026-02-01T00:00:01.000Z"
            },
            {
              "amount": 1000,
              "createdAt": "2026-01-10T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": 972.62,
          "available": 972.62,
          "transactions": [
            {
              "amount": 500,
              "createdAt": "2026-04-02T10:00:00.000Z"
            },
            {
              "amount": 0.1,
              "createdAt": "2026-03-26T10:00:00.000Z"
            },
            {
              "amount": 0.7,
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": 19.99,
              "createdAt": "2026-03-03T10:00:00.000Z"
            },
            {
              "amount": 19.99,
              "createdAt": "2026-02-24T10:00:00.000Z"
            },
            {
              "amount": 19.99,
              "createdAt": "2026-02-23T10:00:00.000Z"
            },
            {
              "amount": 19.99,
              "createdAt": "2026-02-22T10:00:00.000Z"
            },
            {
              "amount": 1012,
              "createdAt": "2026-02-20T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": 0,
          "available": 0,
          "transactions": []
        }
      ],
      "monthlyStats": [
        {
          "month": "2025-12",
          "income": 2500.1,
          "expense": 0,
          "count": 1
        },
        {
          "month": "2026-01",
          "income": 2500.4,
          "expense": 215.66,
          "count": 7
        },
        {
          "month": "2026-02",
          "income": 1012,
          "expense": 59.97,
          "count": 4
        },
        {
          "month": "2026-02",
          "income": 76.78,
          "expense": 1062.34,
          "count": 10
        },
        {
          "month": "2026-03",
          "income": 0.7,
          "expense": -19.89,
          "count": 3
        },
        {
          "month": "2026-03",
          "income": 2500.1,
          "expense": 64.5,
          "count": 2
        },
        {
          "month": "2026-12",
          "income": 0,
          "expense": 9.97,
          "count": 1
        }
      ]
    }
  }
}
```

### Bob

```json
{
  "data": {
    "user": {
      "name": "Bob",
      "accounts": [
        {
          "currency": "USD",
          "balance": 620.57,
          "available": 560.57,
          "transactions": [
            {
              "amount": 400,
              "createdAt": "2026-04-20T10:00:00.000Z"
            },
            {
              "amount": 400,
              "createdAt": "2026-04-05T10:00:00.000Z"
            },
            {
              "amount": 10,
              "createdAt": "2026-03-19T10:00:00.000Z"
            },
            {
              "amount": 60,
              "createdAt": "2026-03-18T10:00:00.000Z"
            },
            {
              "amount": 0.1,
              "createdAt": "2026-03-17T10:00:00.000Z"
            },
            {
              "amount": 0.1,
              "createdAt": "2026-03-16T10:00:00.000Z"
            },
            {
              "amount": 0.1,
              "createdAt": "2026-03-15T10:00:00.000Z"
            },
            {
              "amount": 400,
              "createdAt": "2026-03-10T10:00:00.000Z"
            },
            {
              "amount": 88.88,
              "createdAt": "2026-03-01T07:59:59.999Z"
            },
            {
              "amount": 500,
              "createdAt": "2026-02-18T12:00:00.000Z"
            },
            {
              "amount": 75.25,
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": 150,
              "createdAt": "2026-02-14T10:00:00.000Z"
            },
            {
              "amount": 125,
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": 250,
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": 1800,
              "createdAt": "2026-01-15T09:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": 309.4,
          "available": 309.4,
          "transactions": [
            {
              "amount": 0.1,
              "createdAt": "2026-03-26T10:00:00.000Z"
            },
            {
              "amount": 0.7,
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": 50,
              "createdAt": "2026-03-01T10:00:00.000Z"
            },
            {
              "amount": 200,
              "createdAt": "2026-02-19T10:00:00.000Z"
            },
            {
              "amount": 460,
              "createdAt": "2026-02-18T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": 150,
          "available": 116.67,
          "transactions": [
            {
              "amount": 100,
              "createdAt": "2026-03-04T10:00:00.000Z"
            },
            {
              "amount": 33.33,
              "createdAt": "2026-03-02T10:00:00.000Z"
            },
            {
              "amount": 50,
              "createdAt": "2026-03-01T10:00:00.000Z"
            },
            {
              "amount": 200,
              "createdAt": "2026-02-19T10:00:00.000Z"
            }
          ]
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": 1800,
          "expense": 250,
          "count": 2
        },
        {
          "month": "2026-02",
          "income": 460,
          "expense": 0,
          "count": 1
        },
        {
          "month": "2026-02",
          "income": 125,
          "expense": 575.25,
          "count": 3
        },
        {
          "month": "2026-03",
          "income": 0.1,
          "expense": 0.7,
          "count": 2
        },
        {
          "month": "2026-03",
          "income": 10,
          "expense": 489.18,
          "count": 6
        },
        {
          "month": "2026-04",
          "income": -400,
          "expense": -400,
          "count": 2
        }
      ]
    }
  }
}
```

### Charlie

```json
{
  "data": {
    "user": {
      "name": "Charlie",
      "accounts": [
        {
          "currency": "USD",
          "balance": 1047.23,
          "available": 1047.23,
          "transactions": [
            {
              "amount": 5000,
              "createdAt": "2026-03-03T10:00:00.000Z"
            },
            {
              "amount": 120,
              "createdAt": "2026-03-02T10:00:00.000Z"
            },
            {
              "amount": 120,
              "createdAt": "2026-02-06T10:00:00.000Z"
            },
            {
              "amount": 120,
              "createdAt": "2026-02-05T10:00:00.000Z"
            },
            {
              "amount": 125,
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": 77.77,
              "createdAt": "2026-01-22T10:00:00.000Z"
            },
            {
              "amount": 250,
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": 1000,
              "createdAt": "2026-01-01T01:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": 0,
          "available": 0,
          "transactions": [
            {
              "amount": 300,
              "createdAt": "2026-03-05T10:00:00.000Z"
            },
            {
              "amount": 300,
              "createdAt": "2026-03-04T10:00:00.000Z"
            }
          ]
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": 1250,
          "expense": 77.77,
          "count": 3
        },
        {
          "month": "2026-02",
          "income": 0,
          "expense": 245,
          "count": 2
        },
        {
          "month": "2026-03",
          "income": 0,
          "expense": -120,
          "count": 1
        }
      ]
    }
  }
}
```

## Ledger rules in brief

- **Balance** is the sum of `COMPLETED` incoming amounts minus `COMPLETED`
  outgoing amounts for the account. `HELD` and `FAILED` rows do not affect
  it, while completed children (captures, refunds) affect it directly.
- **Available** is `balance` minus the sum of open outgoing `HELD` amounts.
  An outgoing hold is closed once it has a child with status `COMPLETED` or
  `FAILED`. Incoming holds never add to available funds.
- **Monthly stats** use UTC calendar months (`YYYY-MM`). Only `COMPLETED`
  external transactions count; transfers between two accounts of the same
  user are excluded. Deposits and withdrawals are external transactions.
  Reversals (a child moving money in the opposite direction of its parent)
  reduce the original category: an inbound refund reduces `expense`, and an
  outbound reversal reduces `income`. Rows are grouped by month and currency;
  `count` is the number of external completed transactions included for that
  month and currency.
- **Concurrency** is handled in PostgreSQL: mutations run in a transaction,
  lock the affected account rows with `SELECT ... FOR UPDATE` (transfer locks
  in ascending account id order), re-check available funds, and insert the
  transaction before committing.

The reasoning behind these rules and the other trade-offs is recorded in
[`DECISIONS.md`](DECISIONS.md).

## Project layout

- `src/wallet/money.ts` — exact decimal/cents conversion and amount validation
- `src/wallet/wallet.service.ts` — user aggregates, monthly stats and mutations
- `src/wallet/wallet.resolver.ts`, `wallet.types.ts` — GraphQL schema and resolvers
- `src/wallet/selection.ts` — selection-aware loading for the `user` query
- `src/health/health.controller.ts` — `GET /health` database probe
- `prisma/schema.prisma`, `prisma/migrations/` — schema and migrations
- `tests/` — Jest unit tests
- `Dockerfile`, `docker-compose.yml`, `nginx.conf`, `Makefile` — deployment setup
