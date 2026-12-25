# Wallet GraphQL API

Бэкенд кошелька: NestJS, Apollo GraphQL, Prisma и PostgreSQL. Два экземпляра
приложения работают за nginx с балансировкой round-robin, а одноразовый
сервис миграций подготавливает базу данных перед их запуском.

## Быстрый запуск

Требуется Docker Engine с Docker Compose v2 или новее. `make`
необязателен. Пошаговый план запуска и проверки — в
[`RUNBOOK.md`](RUNBOOK.md).

### Через `make`

```bash
make up                    # сборка и запуск на переднем плане
make up background=yes     # сборка и запуск в фоне
make down                  # удалить контейнеры, тома и локальные образы
```

### Через Docker Compose

```bash
docker compose up --build        # на переднем плане
docker compose up --build -d     # в фоне
docker compose down -v           # остановить и удалить том базы данных
```

Когда контейнеры станут healthy:

- GraphQL: <http://localhost:3000/graphql> (HTTP `POST`)
- Проверка состояния: <http://localhost:3000/health>

В Compose-стек входят:

| Сервис | Назначение |
| --- | --- |
| `db` | PostgreSQL 19 с постоянным именованным томом |
| `migrate` | Одноразовый образ, выполняет `prisma migrate deploy` и завершается |
| `app-1`, `app-2` | Два одинаковых экземпляра NestJS, слушают порт `3917` |
| `nginx` | Слушает порт `3000` на хосте и распределяет запросы между экземплярами на порту `3917` |

Оба экземпляра приложения ждут успешного завершения `migrate`; nginx
запускается после того, как оба экземпляра станут healthy.

## Локальная разработка

Нужны Node.js 24 и доступная база PostgreSQL.

```bash
cp .env.example .env
npm ci
npx prisma migrate deploy
npm run start:dev
```

Проверки:

```bash
npm run lint
npm test
npm run build
```

Клиент Prisma генерируется в `src/generated/prisma` и коммитится вместе
со схемой и миграциями. `npm run start:prod` запускает собранный
`dist/main.js` на порту `3917` по умолчанию.

## GraphQL API

### Запрос пользователя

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

`user` возвращает `null`, если пользователь с таким именем не найден.
Аккаунты упорядочены по id, транзакции — от новых к старым (`createdAt`
по убыванию, затем `id` по убыванию). В транзакциях возвращаются все
статусы (`HELD`, `COMPLETED` и `FAILED`); только правила расчёта баланса
исключают незавершённые строки.

В `monthlyStats` дополнительно есть поле `currency`. Запрос из задания
выше работает без изменений; если у пользователя есть счета в нескольких
валютах, выбор `currency` позволяет различить строки, относящиеся к
одному и тому же месяцу UTC.

### Мутации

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

Входные типы:

- `DepositInput!`: `{ accountId: Int!, amount: Float! }`
- `WithdrawInput!`: `{ accountId: Int!, amount: Float! }`
- `TransferInput!`: `{ fromAccountId: Int!, toAccountId: Int!, amount: Float! }`

Пример запроса:

```bash
curl -s http://localhost:3000/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"mutation($input: DepositInput!) { deposit(input: $input) { id amount status createdAt accountToId } }","variables":{"input":{"accountId":101,"amount":100.5}}}'
```

Правила мутаций:

- `amount` — конечное положительное число не более чем с двумя знаками
  после запятой и не больше `1 000 000 000 000.00`.
- `accountId`, `fromAccountId` и `toAccountId` — положительные 32-битные
  целые числа, соответствующие существующим счетам.
- Для списания и перевода должно хватать `available`.
- Для перевода нужны два разных счёта в одной валюте.
- Некорректный ввод возвращается как GraphQL-ошибка с кодом расширения
  `BAD_REQUEST`.
- Новые транзакции сохраняются со статусом `COMPLETED`; `createdAt` и id
  берутся из значений базы данных по умолчанию.

## Результаты запросов

Результаты ниже получены на чистой базе с тестовыми данными
(`docker compose down -v && docker compose up --build -d`) через nginx по
адресу `http://localhost:3000/graphql` с помощью запроса `user`,
показанного выше.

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

## Правила учёта

- **Баланс** — сумма входящих `COMPLETED` минус сумма исходящих
  `COMPLETED` по счёту. Строки `HELD` и `FAILED` на него не влияют, а
  завершённые дочерние операции (списания, возвраты) влияют напрямую.
- **Заблокировано (`blocked`)** — сумма открытых исходящих `HELD`.
  Исходящая заморозка считается закрытой, если у неё есть дочерняя
  транзакция со статусом `COMPLETED` или `FAILED`; закрытая заморозка
  целиком исключается из `blocked`. Входящие `HELD` и `FAILED` в
  `blocked` не входят.
- **Доступно** — `balance - blocked`. Входящие `HELD` никогда не
  увеличивают доступные средства.
- **Ошибка в тестовых данных** — транзакция `23` (`HELD`, `80.00`,
  `101 → 801`) и её дочерняя транзакция `24` (`COMPLETED`, `64.50`,
  `101 → 801`) имеют разные суммы. Для `HELD` сумма дочерней операции
  должна совпадать с родительской: блокировка не может сниматься или
  завершаться неудачей наполовину. Это ошибка в seed-данных, а не правило
  расчёта: строка `24` напрямую уменьшает `balance` на `64.50`, строка
  `23` считается закрытой и в `blocked` не входит. Поэтому в примерах
  ниже у Alice `balance` и `available` рассчитаны по фактическим строкам
  базы с этой ошибкой.
- **Месячная статистика** использует календарные месяцы UTC (`YYYY-MM`).
  Учитываются только внешние `COMPLETED`-транзакции; переводы между двумя
  счетами одного пользователя исключаются. Пополнения и списания —
  внешние операции. Реверсы (дочерняя операция в противоположную сторону
  от родительской) уменьшают исходную категорию: входящий возврат
  уменьшает `expense`, исходящий реверс уменьшает `income`. Строки
  группируются по месяцу и валюте; `count` — количество включённых
  внешних завершённых транзакций за этот месяц и валюту.
- **Конкурентность** обеспечивается транзакциями PostgreSQL через Prisma:
  `deposit`, `withdraw` и `transfer` блокируют строки счетов через
  `SELECT ... FOR UPDATE` внутри транзакции (`transfer` — в порядке
  возрастания id). `withdraw` и `transfer` проверяют `available` после
  блокировки до вставки. Raw SQL используется только для блокировки
  строк, остальные запросы идут через Prisma Client.

Обоснование этих правил и остальных решений записано в
[`DECISIONS.md`](DECISIONS.md).

## Структура проекта

- `src/wallet/money.ts` — точное преобразование десятичных значений и
  центов, проверка сумм
- `src/wallet/wallet.service.ts` — Prisma-запросы, транзакции и мутации
- `src/wallet/wallet.ledger.ts` — расчёты балансов и статистики в целых
  центах
- `src/wallet/wallet.resolver.ts`, `wallet.types.ts` — GraphQL-резолвер
  с резолверами полей и схема
- `src/health/health.controller.ts` — проверка базы через `GET /health`
- `prisma/schema.prisma`, `prisma/migrations/` — схема и миграции
- `tests/` — модульные тесты Jest
- `Dockerfile`, `docker-compose.yml`, `nginx.conf`, `Makefile` — настройка
  развёртывания
