import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { TransactionStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  centsToDbString,
  decimalToCents,
  InvalidAmountError,
  parseAmountToCents,
} from './money.js';
import {
  AccountType,
  DepositInput,
  MonthlyStatsType,
  TransactionType,
  TransferInput,
  UserType,
  WithdrawInput,
} from './wallet.types.js';
import {
  buildAccounts,
  buildMonthlyStats,
  toTransactionType,
} from './wallet.ledger.js';

const MAX_INT32 = 2_147_483_647;

interface LockedAccountRow {
  id: number;
  currency: string;
}

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  findUser(name: string): Promise<Pick<UserType, 'id' | 'name'> | null> {
    return this.prisma.user.findFirst({
      where: { name },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
  }

  async deposit(input: DepositInput): Promise<TransactionType> {
    const accountId = this.parseAccountId(input.accountId, 'accountId');
    const amountCents = this.parseAmount(input.amount);

    const created = await this.prisma.$transaction(
      async (db) => {
        await this.lockAccount(db, accountId);
        return this.createTransaction(db, null, accountId, amountCents);
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return toTransactionType(created);
  }

  async withdraw(input: WithdrawInput): Promise<TransactionType> {
    const accountId = this.parseAccountId(input.accountId, 'accountId');
    const amountCents = this.parseAmount(input.amount);

    const created = await this.prisma.$transaction(
      async (db) => {
        await this.lockAccount(db, accountId);
        await this.assertAvailableFunds(db, accountId, amountCents);
        return this.createTransaction(db, accountId, null, amountCents);
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return toTransactionType(created);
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
        const [firstId, secondId] = [fromAccountId, toAccountId].sort(
          (a, b) => a - b,
        );
        const first = await this.lockAccount(db, firstId);
        const second = await this.lockAccount(db, secondId);
        const source = fromAccountId === firstId ? first : second;
        const destination = toAccountId === firstId ? first : second;
        if (source.currency !== destination.currency) {
          throw new BadRequestException(
            'Transfer accounts must use the same currency',
          );
        }

        await this.assertAvailableFunds(db, fromAccountId, amountCents);
        return this.createTransaction(
          db,
          fromAccountId,
          toAccountId,
          amountCents,
        );
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return toTransactionType(created);
  }

  async loadAccounts(userId: number): Promise<AccountType[]> {
    const accounts = await this.prisma.account.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
      select: { id: true, currency: true },
    });
    if (accounts.length === 0) {
      return [];
    }

    const accountIds = accounts.map((account) => account.id);
    const transactions = await this.prisma.transaction.findMany({
      where: {
        OR: [
          { accountFromId: { in: accountIds } },
          { accountToId: { in: accountIds } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { children: { select: { status: true } } },
    });

    return buildAccounts(accounts, transactions);
  }

  async loadMonthlyStats(userId: number): Promise<MonthlyStatsType[]> {
    const transactions = await this.prisma.transaction.findMany({
      where: {
        status: TransactionStatus.COMPLETED,
        OR: [
          { accountFrom: { is: { userId } } },
          { accountTo: { is: { userId } } },
        ],
      },
      select: {
        amount: true,
        accountFromId: true,
        accountToId: true,
        parentId: true,
        createdAt: true,
        accountFrom: { select: { userId: true, currency: true } },
        accountTo: { select: { userId: true, currency: true } },
        parent: { select: { accountFromId: true, accountToId: true } },
      },
    });

    return buildMonthlyStats(userId, transactions);
  }

  private async lockAccount(
    db: Prisma.TransactionClient,
    accountId: number,
  ): Promise<LockedAccountRow> {
    const rows = await db.$queryRaw<LockedAccountRow[]>`
      SELECT "id", "currency"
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

  private async assertAvailableFunds(
    db: Prisma.TransactionClient,
    accountId: number,
    amountCents: bigint,
  ): Promise<void> {
    const balanceCents =
      (await this.sumAmount(db, {
        accountToId: accountId,
        status: TransactionStatus.COMPLETED,
      })) -
      (await this.sumAmount(db, {
        accountFromId: accountId,
        status: TransactionStatus.COMPLETED,
      }));
    const heldCents = await this.sumAmount(db, {
      accountFromId: accountId,
      status: TransactionStatus.HELD,
      children: {
        none: {
          status: {
            in: [TransactionStatus.COMPLETED, TransactionStatus.FAILED],
          },
        },
      },
    });
    if (balanceCents - heldCents < amountCents) {
      throw new BadRequestException('Insufficient available funds');
    }
  }

  private async sumAmount(
    db: Prisma.TransactionClient,
    where: Prisma.TransactionWhereInput,
  ): Promise<bigint> {
    const result = await db.transaction.aggregate({
      _sum: { amount: true },
      where,
    });
    return decimalToCents(result._sum.amount ?? '0');
  }

  private createTransaction(
    db: Prisma.TransactionClient,
    accountFromId: number | null,
    accountToId: number | null,
    amountCents: bigint,
  ) {
    return db.transaction.create({
      data: {
        accountFromId,
        accountToId,
        amount: centsToDbString(amountCents),
        status: TransactionStatus.COMPLETED,
      },
    });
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
}
