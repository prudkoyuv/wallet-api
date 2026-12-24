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
const MAX_SERIALIZABLE_ATTEMPTS = 30;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSerializationFailure(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2034'
  ) {
    return true;
  }
  if (!isRecord(error) || error.name !== 'DriverAdapterError') {
    return false;
  }
  const cause = error.cause;
  return isRecord(cause) && cause.kind === 'TransactionWriteConflict';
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
        const account = await db.account.findUnique({
          where: { id: accountId },
          select: { id: true },
        });
        if (!account) {
          throw new BadRequestException(`Account ${accountId} not found`);
        }
        return this.createTransaction(db, null, accountId, amountCents);
      },
      { maxWait: 10_000, timeout: 10_000 },
    );

    return toTransactionType(created);
  }

  async withdraw(input: WithdrawInput): Promise<TransactionType> {
    const accountId = this.parseAccountId(input.accountId, 'accountId');
    const amountCents = this.parseAmount(input.amount);

    const created = await this.runSerializable(async (db) => {
      const account = await db.account.findUnique({
        where: { id: accountId },
        select: { id: true },
      });
      if (!account) {
        throw new BadRequestException(`Account ${accountId} not found`);
      }

      await this.assertAvailableFunds(db, accountId, amountCents);
      return this.createTransaction(db, accountId, null, amountCents);
    });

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

    const created = await this.runSerializable(async (db) => {
      const accounts = await db.account.findMany({
        where: { id: { in: [fromAccountId, toAccountId] } },
        select: { id: true, currency: true },
      });
      const source = accounts.find((account) => account.id === fromAccountId);
      const destination = accounts.find(
        (account) => account.id === toAccountId,
      );
      if (!source || !destination) {
        const missingId = [fromAccountId, toAccountId]
          .sort((a, b) => a - b)
          .find((id) => !accounts.some((account) => account.id === id));
        throw new BadRequestException(`Account ${missingId} not found`);
      }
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
    });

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

  private async runSerializable<T>(
    fn: (db: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.prisma.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10_000,
          timeout: 10_000,
        });
      } catch (error) {
        if (
          !isSerializationFailure(error) ||
          attempt >= MAX_SERIALIZABLE_ATTEMPTS
        ) {
          throw error;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, 5 * attempt + Math.random() * 20),
        );
      }
    }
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
