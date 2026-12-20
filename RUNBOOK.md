# План запуска и проверки

Пошаговая проверка проекта на Windows PowerShell. Все команды выполняются
из корня репозитория.

## 1. Требования

- Docker Desktop или Docker Engine с Docker Compose v2+.
- Свободный порт `3000` на хосте.
- Для локальных проверок кода — Node.js 24.
- `make` необязателен; на Windows проще использовать Docker Compose напрямую.

## 2. Клонировать и запустить

```powershell
git clone https://github.com/prudkoyuv/wallet-api.git
cd wallet-api
docker compose down -v --remove-orphans
docker compose up --build -d
```

Если установлен `make`, вместо последних двух команд можно выполнить:

```bash
make up background=yes
```

## 3. Проверить контейнеры и миграции

```powershell
docker compose ps -a
```

Ожидаемое состояние:

- `db` — `Up (healthy)`
- `migrate` — `Exited (0)`
- `app-1` и `app-2` — `Up (healthy)`
- `nginx` — `Up`, порт `0.0.0.0:3000->80/tcp`

Посмотреть, что миграции применились:

```powershell
docker compose logs migrate --tail 40
```

В логе должно быть три миграции и строка
`All migrations have been successfully applied.`

Проверить HTTP health endpoint:

```powershell
Invoke-RestMethod http://localhost:3000/health
```

Ожидаемый ответ:

```text
status
------
ok
```

## 4. Проверить обязательный запрос

```powershell
$query = @'
query {
  user(name: "Alice") {
    name
    accounts {
      currency
      balance
      available
      transactions { amount createdAt }
    }
    monthlyStats { month income expense count }
  }
}
'@
$body = @{ query = $query } | ConvertTo-Json -Compress
$response = Invoke-RestMethod -Uri http://localhost:3000/graphql `
  -Method Post -ContentType 'application/json' -Body $body
$response.data.user | ConvertTo-Json -Depth 20
```

Ключевые ожидаемые значения на чистой базе:

| Пользователь | Счёт | Валюта | Баланс | Доступно |
| --- | ---: | --- | ---: | ---: |
| Alice | 101 | USD | 5723.68 | 5423.68 |
| Alice | 102 | USD | 501.23 | 301.23 |
| Alice | 103 | EUR | 972.62 | 972.62 |
| Bob | 201 | USD | 620.57 | 560.57 |
| Bob | 202 | EUR | 309.40 | 309.40 |
| Bob | 203 | EUR | 150.00 | 116.67 |
| Charlie | 301 | USD | 1047.23 | 1047.23 |
| Charlie | 302 | GBP | 0.00 | 0.00 |

Полные JSON-ответы для Alice, Bob и Charlie сохранены в
[`README.md`](README.md). Если в `monthlyStats` нужны отдельные строки по
валютам, добавьте в выборку поле `currency`: в обязательном запросе его
нет, поэтому одинаковые месяцы могут повторяться.

## 5. Проверить мутации

На чистой базе первые три мутации должны получить id `71`, `72` и `73`.

```powershell
function Invoke-Gql($query) {
  $body = @{ query = $query } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri http://localhost:3000/graphql `
    -Method Post -ContentType 'application/json' -Body $body
}

Invoke-Gql 'mutation { deposit(input: { accountId: 101, amount: 100.50 }) { id amount status } }'
Invoke-Gql 'mutation { withdraw(input: { accountId: 101, amount: 50.25 }) { id amount status } }'
Invoke-Gql 'mutation { transfer(input: { fromAccountId: 101, toAccountId: 201, amount: 75.50 }) { id amount status } }'
```

Проверить новые балансы:

```powershell
$query = 'query { user(name: "Alice") { accounts { id currency balance available } } }'
Invoke-Gql $query | ConvertTo-Json -Depth 10
```

После этих операций база изменена. Чтобы вернуть исходные тестовые данные:

```powershell
docker compose down -v
docker compose up -d
```

## 6. Проверить обработку ошибок

```powershell
Invoke-Gql 'mutation { withdraw(input: { accountId: 101, amount: 999999 }) { id } }'
Invoke-Gql 'mutation { transfer(input: { fromAccountId: 101, toAccountId: 103, amount: 1 }) { id } }'
Invoke-Gql 'mutation { deposit(input: { accountId: 101, amount: 1.005 }) { id } }'
Invoke-Gql 'mutation { deposit(input: { accountId: 9999, amount: 5 }) { id } }'
```

Ожидаемые сообщения:

- `Insufficient available funds`
- `Transfer accounts must use the same currency`
- `Amount must have at most two decimal places`
- `Account 9999 not found` (код `BAD_REQUEST`)

## 7. Проверить конкурентность (необязательно)

Скрипт ниже отправляет 20 параллельных списаний по `100.00` со счёта Bob
201. Сначала на счёт добавляется `75.50`, чтобы доступно стало `636.07`.
На чистой базе должны пройти ровно 6 списаний, остальные — с ошибкой
нехватки средств.

```powershell
@'
const endpoint = 'http://localhost:3000/graphql';
async function gql(query, variables) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
}
const deposit = `mutation($input: DepositInput!) { deposit(input: $input) { id } }`;
const withdraw = `mutation($input: WithdrawInput!) { withdraw(input: $input) { id } }`;
await gql(deposit, { input: { accountId: 201, amount: 75.5 } });
const results = await Promise.all(
  Array.from({ length: 20 }, () => gql(withdraw, { input: { accountId: 201, amount: 100 } })),
);
console.log('успешно:', results.filter((r) => r.data?.withdraw).length);
console.log('ошибок:', results.filter((r) => !r.data?.withdraw).length);
const user = await gql(`query { user(name: "Bob") { accounts { id balance available } } }`);
console.log(user.data.user.accounts.find((a) => a.id === 201));
'@ | node --input-type=module
```

Ожидаемо: `успешно: 6`, `ошибок: 14`, итоговый баланс `96.07`,
доступно `36.07`. После проверки перезапустите чистую базу:

```powershell
docker compose down -v
docker compose up -d
```

## 8. Проверить код локально

```powershell
npm ci
npm run lint
npm test
npm run build
```

Ожидаемо: линтер без ошибок, 9 тестов пройдены, сборка завершена.
Тесты не требуют запущенной базы данных.

## 9. Проверить два экземпляра приложения

```powershell
docker compose ps
docker compose logs app-1 --tail 20
docker compose logs app-2 --tail 20
```

Оба контейнера должны быть `healthy`, а в логах обоих должно быть
`Wallet GraphQL API listening on http://localhost:3917/graphql`. Nginx
распределяет запросы между ними; отдельной настройки sticky session нет.

## 10. Остановить проект

Остановить контейнеры, сохранив базу:

```powershell
docker compose down
```

Полностью удалить контейнеры и данные базы:

```powershell
docker compose down -v
```
