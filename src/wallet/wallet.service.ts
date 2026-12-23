import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, TransactionStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  centsToDbString,
  centsToNumber,
  decimalToCents,
  DecimalInput,
  InvalidAmountError,
  parseAmountToCents,
} from './money.js';
import { AccountFunds, AccountRecord, UserRecord } from './wallet.records.js';
import {
  DepositInput,
  MonthlyStatsType,
  TransactionType,
  TransferInput,
  WithdrawInput,
} from './wallet.types.js';

interface AccountFundsRow {
  id: number;
  balance: DecimalInput;
  held: DecimalInput;
}

interface FundsRow {
  balance: DecimalInput;
  held: DecimalInput;
}

interface MonthlyStatsRow {
  userId: number;
  month: string;
  currency: string;
  income: DecimalInput;
  expense: DecimalInput;
  count: number | string;
}

interface LockedAccountRow {
  id: number;
  currency: string;
  user_id: number;
}

interface TransactionRecord {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: DecimalInput;
  status: TransactionStatus;
  parentId: number | null;
  createdAt: Date;
}

const MAX_INT32 = 2_147_483_647;

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  async findUser(name: string): Promise<UserRecord | null> {
    return this.prisma.user.findFirst({
      where: { name },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
  }

  async findAccountsByUserIds(
    userIds: readonly number[],
  ): Promise<AccountRecord[]> {
    if (userIds.length === 0) {
      return [];
    }
    return this.prisma.account.findMany({
      where: { userId: { in: [...userIds] } },
      orderBy: { id: 'asc' },
      select: { id: true, userId: true, currency: true },
    });
  }

  async loadAccountFunds(
    accountIds: readonly number[],
  ): Promise<Map<number, AccountFunds>> {
    const fundsByAccountId = new Map<number, AccountFunds>();
    if (accountIds.length === 0) {
      return fundsByAccountId;
    }

    // One aggregate query computes the derived fields for every requested
    // account. Numeric sums stay exact in PostgreSQL and are converted to
    // integer cents only in the application layer.
    const rows = await this.prisma.$queryRaw<AccountFundsRow[]>`
      SELECT
        a."id" AS "id",
        COALESCE(SUM(
          CASE
            WHEN t."status" = 'COMPLETED' THEN
              (CASE WHEN t."account_to" = a."id" THEN t."amount" ELSE 0 END) -
              (CASE WHEN t."account_from" = a."id" THEN t."amount" ELSE 0 END)
            ELSE 0
          END
        ), 0) AS "balance",
        COALESCE(SUM(
          CASE
            WHEN t."status" = 'HELD'
              AND t."account_from" = a."id"
              AND NOT EXISTS (
                SELECT 1
                FROM "transactions" c
                WHERE c."parent_id" = t."id"
                  AND c."status" IN ('COMPLETED', 'FAILED')
              )
            THEN t."amount"
            ELSE 0
          END
        ), 0) AS "held"
      FROM "accounts" a
      LEFT JOIN "transactions" t
        ON t."account_from" = a."id" OR t."account_to" = a."id"
      WHERE a."id" IN (${Prisma.join([...accountIds])})
      GROUP BY a."id"
    `;

    for (const row of rows) {
      fundsByAccountId.set(row.id, {
        balanceCents: decimalToCents(row.balance),
        heldCents: decimalToCents(row.held),
      });
    }
    return fundsByAccountId;
  }

  async loadTransactionsByAccountIds(
    accountIds: readonly number[],
  ): Promise<Map<number, TransactionType[]>> {
    const transactionsByAccount = new Map<number, TransactionType[]>();
    for (const accountId of accountIds) {
      transactionsByAccount.set(accountId, []);
    }
    if (accountIds.length === 0) {
      return transactionsByAccount;
    }

    const transactions = await this.prisma.transaction.findMany({
      where: {
        OR: [
          { accountFromId: { in: [...accountIds] } },
          { accountToId: { in: [...accountIds] } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    for (const tx of transactions) {
      const view = this.toTransactionType(tx);
      if (tx.accountFromId !== null) {
        transactionsByAccount.get(tx.accountFromId)?.push(view);
      }
      if (tx.accountToId !== null && tx.accountToId !== tx.accountFromId) {
        transactionsByAccount.get(tx.accountToId)?.push(view);
      }
    }

    return transactionsByAccount;
  }

  async deposit(input: DepositInput): Promise<TransactionType> {
    const accountId = this.parseAccountId(input.accountId, 'accountId');
    const amountCents = this.parseAmount(input.amount);

    const created = await this.prisma.$transaction(
      async (db) => {
        await this.lockAccount(db, accountId);
        return db.transaction.create({
          data: {
            accountFromId: null,
            accountToId: accountId,
            amount: centsToDbString(amountCents),
            status: 'COMPLETED',
          },
        });
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return this.toTransactionType(created);
  }

  async withdraw(input: WithdrawInput): Promise<TransactionType> {
    const accountId = this.parseAccountId(input.accountId, 'accountId');
    const amountCents = this.parseAmount(input.amount);

    const created = await this.prisma.$transaction(
      async (db) => {
        await this.lockAccount(db, accountId);
        const funds = await this.getAccountFunds(db, accountId);
        const availableCents = funds.balanceCents - funds.heldCents;
        if (availableCents < amountCents) {
          throw new BadRequestException('Insufficient available funds');
        }

        return db.transaction.create({
          data: {
            accountFromId: accountId,
            accountToId: null,
            amount: centsToDbString(amountCents),
            status: 'COMPLETED',
          },
        });
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return this.toTransactionType(created);
  }

  async transfer(input: TransferInput): Promise<TransactionType> {
    const fromAccountId = this.parseAccountId(
      input.fromAccountId,
      'fromAccountId',
    );
    const toAccountId = this.parseAccountId(input.toAccountId, 'toAccountId');
    if (fromAccountId === toAccountId) {
      throw new BadRequestException(
        'Source and destination accounts must differ',
      );
    }
    const amountCents = this.parseAmount(input.amount);

    const created = await this.prisma.$transaction(
      async (db) => {
        // Lock rows in ascending id order so concurrent transfers in opposite
        // directions cannot deadlock each other.
        const locked = new Map<number, LockedAccountRow>();
        const ids = [fromAccountId, toAccountId].sort((a, b) => a - b);
        for (const id of ids) {
          locked.set(id, await this.lockAccount(db, id));
        }

        const source = locked.get(fromAccountId);
        const destination = locked.get(toAccountId);
        if (!source || !destination) {
          throw new BadRequestException('Account not found');
        }
        if (source.currency !== destination.currency) {
          throw new BadRequestException(
            'Transfer accounts must use the same currency',
          );
        }

        const funds = await this.getAccountFunds(db, fromAccountId);
        const availableCents = funds.balanceCents - funds.heldCents;
        if (availableCents < amountCents) {
          throw new BadRequestException('Insufficient available funds');
        }

        return db.transaction.create({
          data: {
            accountFromId: fromAccountId,
            accountToId: toAccountId,
            amount: centsToDbString(amountCents),
            status: 'COMPLETED',
          },
        });
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return this.toTransactionType(created);
  }

  private parseAmount(amount: number): bigint {
    try {
      return parseAmountToCents(amount);
    } catch (error) {
      if (error instanceof InvalidAmountError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  private parseAccountId(value: number, field: string): number {
    if (!Number.isInteger(value) || value <= 0 || value > MAX_INT32) {
      throw new BadRequestException(
        `${field} must be a positive 32-bit integer`,
      );
    }
    return value;
  }

  async loadMonthlyStatsByUserIds(
    userIds: readonly number[],
  ): Promise<Map<number, MonthlyStatsType[]>> {
    const uniqueUserIds = [...new Set(userIds)];
    const statsByUserId = new Map<number, MonthlyStatsType[]>();
    for (const userId of uniqueUserIds) {
      statsByUserId.set(userId, []);
    }
    if (uniqueUserIds.length === 0) {
      return statsByUserId;
    }

    // Calendar months are cut in UTC. Internal transfers between the user's
    // own accounts are excluded. A child transaction that moves money in the
    // opposite direction of its parent is treated as a reversal/refund: it
    // reduces the original category (expense for an inbound refund, income for
    // an outbound chargeback/return) instead of inflating the other category.
    // The requested users are expanded per transaction so a transfer between
    // two requested users contributes the correct side to each of them.
    const rows = await this.prisma.$queryRaw<MonthlyStatsRow[]>`
      WITH requested AS (
        SELECT unnest(ARRAY[${Prisma.join(uniqueUserIds)}]::int[]) AS "user_id"
      ),
      scoped AS (
        SELECT
          r."user_id" AS "user_id",
          t."id",
          t."amount",
          t."parent_id",
          t."account_from",
          t."account_to",
          t."created_at",
          af."user_id" AS "from_user_id",
          at."user_id" AS "to_user_id",
          af."currency" AS "from_currency",
          at."currency" AS "to_currency",
          p."account_from" AS "parent_from",
          p."account_to" AS "parent_to"
        FROM requested r
        JOIN "transactions" t ON t."status" = 'COMPLETED'
        LEFT JOIN "accounts" af ON af."id" = t."account_from"
        LEFT JOIN "accounts" at ON at."id" = t."account_to"
        LEFT JOIN "transactions" p ON p."id" = t."parent_id"
        WHERE af."user_id" = r."user_id" OR at."user_id" = r."user_id"
      ),
      external AS (
        SELECT
          s."user_id" AS "user_id",
          to_char(s."created_at" AT TIME ZONE 'UTC', 'YYYY-MM') AS "month",
          CASE
            WHEN s."to_user_id" = s."user_id" THEN s."to_currency"
            ELSE s."from_currency"
          END AS "currency",
          CASE
            WHEN s."to_user_id" = s."user_id" THEN 'inflow'
            ELSE 'outflow'
          END AS "direction",
          COALESCE(
            s."parent_id" IS NOT NULL
            AND s."parent_from" IS NOT DISTINCT FROM s."account_to"
            AND s."parent_to" IS NOT DISTINCT FROM s."account_from",
            false
          ) AS "is_reversal",
          s."amount"
        FROM scoped s
        WHERE s."from_user_id" IS DISTINCT FROM s."user_id"
           OR s."to_user_id" IS DISTINCT FROM s."user_id"
      )
      SELECT
        "user_id" AS "userId",
        "month" AS "month",
        "currency" AS "currency",
        COALESCE(SUM(
          CASE
            WHEN "direction" = 'inflow' AND NOT "is_reversal" THEN "amount"
            WHEN "direction" = 'outflow' AND "is_reversal" THEN (0 - "amount")
            ELSE 0
          END
        ), 0) AS "income",
        COALESCE(SUM(
          CASE
            WHEN "direction" = 'outflow' AND NOT "is_reversal" THEN "amount"
            WHEN "direction" = 'inflow' AND "is_reversal" THEN (0 - "amount")
            ELSE 0
          END
        ), 0) AS "expense",
        COUNT(*) AS "count"
      FROM external
      GROUP BY "user_id", "month", "currency"
      ORDER BY "user_id" ASC, "month" ASC, "currency" ASC
    `;

    for (const row of rows) {
      const stats = statsByUserId.get(row.userId) ?? [];
      stats.push({
        month: row.month,
        currency: row.currency,
        income: centsToNumber(decimalToCents(row.income)),
        expense: centsToNumber(decimalToCents(row.expense)),
        count: Number(row.count),
      });
      statsByUserId.set(row.userId, stats);
    }

    return statsByUserId;
  }

  private async lockAccount(
    db: Prisma.TransactionClient,
    accountId: number,
  ): Promise<LockedAccountRow> {
    const rows = await db.$queryRaw<LockedAccountRow[]>`
      SELECT "id", "currency", "user_id"
      FROM "accounts"
      WHERE "id" = ${accountId}
      FOR UPDATE
    `;
    const account = rows[0];
    if (!account) {
      throw new BadRequestException(`Account ${accountId} not found`);
    }
    return account;
  }

  private async getAccountFunds(
    db: Prisma.TransactionClient,
    accountId: number,
  ): Promise<{ balanceCents: bigint; heldCents: bigint }> {
    const rows = await db.$queryRaw<FundsRow[]>`
      SELECT
        COALESCE(SUM(
          CASE
            WHEN t."status" = 'COMPLETED' THEN
              (CASE WHEN t."account_to" = a."id" THEN t."amount" ELSE 0 END) -
              (CASE WHEN t."account_from" = a."id" THEN t."amount" ELSE 0 END)
            ELSE 0
          END
        ), 0) AS "balance",
        COALESCE(SUM(
          CASE
            WHEN t."status" = 'HELD'
              AND t."account_from" = a."id"
              AND NOT EXISTS (
                SELECT 1
                FROM "transactions" c
                WHERE c."parent_id" = t."id"
                  AND c."status" IN ('COMPLETED', 'FAILED')
              )
            THEN t."amount"
            ELSE 0
          END
        ), 0) AS "held"
      FROM "accounts" a
      LEFT JOIN "transactions" t
        ON t."account_from" = a."id" OR t."account_to" = a."id"
      WHERE a."id" = ${accountId}
      GROUP BY a."id"
    `;
    const row = rows[0];
    if (!row) {
      throw new BadRequestException(`Account ${accountId} not found`);
    }
    return {
      balanceCents: decimalToCents(row.balance),
      heldCents: decimalToCents(row.held),
    };
  }

  private toTransactionType(tx: TransactionRecord): TransactionType {
    return {
      id: tx.id,
      amount: centsToNumber(decimalToCents(tx.amount)),
      status: tx.status,
      createdAt: tx.createdAt,
      accountFromId: tx.accountFromId,
      accountToId: tx.accountToId,
      parentId: tx.parentId,
    };
  }
}
