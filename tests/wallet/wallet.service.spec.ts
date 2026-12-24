import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { WalletService } from '../../src/wallet/wallet.service.js';

const createdAt = new Date('2026-01-15T12:00:00.000Z');

function accountTransaction(overrides: {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: string;
  status: 'HELD' | 'COMPLETED' | 'FAILED';
  parentId?: number | null;
  children?: { status: string }[];
}) {
  return {
    id: overrides.id,
    accountFromId: overrides.accountFromId,
    accountToId: overrides.accountToId,
    amount: overrides.amount,
    status: overrides.status,
    parentId: overrides.parentId ?? null,
    createdAt,
    children: overrides.children ?? [],
  };
}

function statsTransaction(overrides: {
  amount: string;
  accountFromId: number | null;
  accountToId: number | null;
  accountFrom: { userId: number; currency: string } | null;
  accountTo: { userId: number; currency: string } | null;
  createdAt?: Date;
  parentId?: number | null;
  parent?: { accountFromId: number | null; accountToId: number | null } | null;
}) {
  return {
    amount: overrides.amount,
    accountFromId: overrides.accountFromId,
    accountToId: overrides.accountToId,
    parentId: overrides.parentId ?? null,
    createdAt: overrides.createdAt ?? createdAt,
    accountFrom: overrides.accountFrom,
    accountTo: overrides.accountTo,
    parent: overrides.parent ?? null,
  };
}

describe('WalletService', () => {
  it('returns null when the user does not exist', async () => {
    const prisma = {
      user: { findFirst: () => Promise.resolve(null) },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).findUser('Nobody');

    expect(result).toBeNull();
  });

  it('finds a user by name ordered by id', async () => {
    let receivedArgs: unknown;
    const prisma = {
      user: {
        findFirst: (args: unknown) => {
          receivedArgs = args;
          return Promise.resolve({ id: 1, name: 'Alice' });
        },
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).findUser('Alice');

    expect(result).toEqual({ id: 1, name: 'Alice' });
    expect(receivedArgs).toEqual({
      where: { name: 'Alice' },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
  });

  it('loads accounts with balances, open holds and grouped transactions', async () => {
    const rows = [
      accountTransaction({
        id: 1,
        accountFromId: null,
        accountToId: 101,
        amount: '6000.00',
        status: 'COMPLETED',
      }),
      accountTransaction({
        id: 2,
        accountFromId: 101,
        accountToId: null,
        amount: '276.32',
        status: 'COMPLETED',
      }),
      accountTransaction({
        id: 3,
        accountFromId: 101,
        accountToId: null,
        amount: '300.00',
        status: 'HELD',
      }),
      accountTransaction({
        id: 4,
        accountFromId: 101,
        accountToId: null,
        amount: '50.00',
        status: 'HELD',
        children: [{ status: 'FAILED' }],
      }),
      accountTransaction({
        id: 5,
        accountFromId: 102,
        accountToId: null,
        amount: '20.00',
        status: 'HELD',
        children: [{ status: 'COMPLETED' }],
      }),
      accountTransaction({
        id: 6,
        accountFromId: null,
        accountToId: 102,
        amount: '10.00',
        status: 'COMPLETED',
      }),
    ];
    const prisma = {
      account: {
        findMany: () =>
          Promise.resolve([
            { id: 101, currency: 'USD' },
            { id: 102, currency: 'EUR' },
          ]),
      },
      transaction: {
        findMany: () => Promise.resolve(rows),
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).loadAccounts(1);

    expect(result).toMatchObject([
      {
        id: 101,
        currency: 'USD',
        balance: 5723.68,
        available: 5423.68,
      },
      {
        id: 102,
        currency: 'EUR',
        balance: 10,
        available: 10,
      },
    ]);
    expect(result[0].transactions.map((tx) => tx.id)).toEqual([1, 2, 3, 4]);
    expect(result[0].transactions[0]).toEqual({
      id: 1,
      amount: 6000,
      status: 'COMPLETED',
      createdAt,
      accountFromId: null,
      accountToId: 101,
      parentId: null,
    });
    expect(result[1].transactions.map((tx) => tx.id)).toEqual([5, 6]);
  });

  it('returns no accounts and skips transactions for a user without accounts', async () => {
    let transactionCalls = 0;
    const prisma = {
      account: { findMany: () => Promise.resolve([]) },
      transaction: {
        findMany: () => {
          transactionCalls += 1;
          return Promise.resolve([]);
        },
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).loadAccounts(2);

    expect(result).toEqual([]);
    expect(transactionCalls).toBe(0);
  });

  it('aggregates monthly stats with UTC months, currencies, reversals and internal transfers', async () => {
    const rows = [
      statsTransaction({
        amount: '100.00',
        accountFromId: null,
        accountToId: 101,
        accountFrom: null,
        accountTo: { userId: 1, currency: 'USD' },
      }),
      statsTransaction({
        amount: '20.00',
        accountFromId: 101,
        accountToId: null,
        accountFrom: { userId: 1, currency: 'USD' },
        accountTo: null,
      }),
      statsTransaction({
        amount: '999.00',
        accountFromId: 101,
        accountToId: 102,
        accountFrom: { userId: 1, currency: 'USD' },
        accountTo: { userId: 1, currency: 'USD' },
      }),
      statsTransaction({
        amount: '10.00',
        accountFromId: 201,
        accountToId: 101,
        accountFrom: { userId: 2, currency: 'USD' },
        accountTo: { userId: 1, currency: 'USD' },
        parentId: 9,
        parent: { accountFromId: 101, accountToId: 201 },
      }),
      statsTransaction({
        amount: '5.00',
        accountFromId: 101,
        accountToId: 201,
        accountFrom: { userId: 1, currency: 'USD' },
        accountTo: { userId: 2, currency: 'USD' },
        parentId: 8,
        parent: { accountFromId: 201, accountToId: 101 },
      }),
      statsTransaction({
        amount: '7.50',
        accountFromId: null,
        accountToId: 103,
        accountFrom: null,
        accountTo: { userId: 1, currency: 'EUR' },
        createdAt: new Date('2026-02-01T01:00:00+03:00'),
      }),
      statsTransaction({
        amount: '3.00',
        accountFromId: null,
        accountToId: 101,
        accountFrom: null,
        accountTo: { userId: 1, currency: 'USD' },
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      }),
    ];
    const prisma = {
      transaction: {
        findMany: () => Promise.resolve(rows),
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).loadMonthlyStats(1);

    expect(result).toEqual([
      {
        month: '2026-01',
        currency: 'EUR',
        income: 7.5,
        expense: 0,
        count: 1,
      },
      {
        month: '2026-01',
        currency: 'USD',
        income: 95,
        expense: 10,
        count: 4,
      },
      {
        month: '2026-02',
        currency: 'USD',
        income: 3,
        expense: 0,
        count: 1,
      },
    ]);
  });

  it('rejects invalid mutation inputs before starting a transaction', async () => {
    let transactionCalls = 0;
    const prisma = {
      $transaction: () => {
        transactionCalls += 1;
        return Promise.resolve();
      },
    } as unknown as PrismaService;
    const service = new WalletService(prisma);

    await expect(
      service.withdraw({ accountId: 0, amount: 10 }),
    ).rejects.toThrow('accountId must be a positive 32-bit integer');
    await expect(
      service.withdraw({ accountId: 101, amount: 0 }),
    ).rejects.toThrow('Amount must be greater than zero');
    await expect(
      service.transfer({ fromAccountId: 101, toAccountId: 101, amount: 10 }),
    ).rejects.toThrow('Source and destination accounts must differ');
    expect(transactionCalls).toBe(0);
  });

  it('completes a withdrawal in a serializable transaction and returns its payload', async () => {
    let receivedOptions: unknown;
    const completedAt = new Date('2026-01-15T12:05:00.000Z');
    const aggregates = [
      { _sum: { amount: '100.00' } },
      { _sum: { amount: null } },
      { _sum: { amount: null } },
    ];
    let aggregateCall = 0;
    const db = {
      account: {
        findUnique: () => Promise.resolve({ id: 101 }),
      },
      transaction: {
        aggregate: () => {
          const result = aggregates[aggregateCall];
          aggregateCall += 1;
          return Promise.resolve(result);
        },
        create: () =>
          Promise.resolve({
            id: 42,
            accountFromId: 101,
            accountToId: null,
            amount: '10.00',
            status: 'COMPLETED',
            parentId: null,
            createdAt: completedAt,
          }),
      },
    };
    const prisma = {
      $transaction: (
        fn: (client: unknown) => Promise<unknown>,
        options: unknown,
      ) => {
        receivedOptions = options;
        return fn(db);
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).withdraw({
      accountId: 101,
      amount: 10,
    });

    expect(receivedOptions).toEqual({
      isolationLevel: 'Serializable',
      maxWait: 10_000,
      timeout: 10_000,
    });
    expect(result).toEqual({
      id: 42,
      amount: 10,
      status: 'COMPLETED',
      createdAt: completedAt,
      accountFromId: 101,
      accountToId: null,
      parentId: null,
    });
  });

  it('retries a serializable transaction after a write conflict', async () => {
    const conflict = Object.assign(new Error('TransactionWriteConflict'), {
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionWriteConflict' },
    });
    const aggregates = [
      { _sum: { amount: '100.00' } },
      { _sum: { amount: null } },
      { _sum: { amount: null } },
    ];
    let aggregateCall = 0;
    let transactionCalls = 0;
    const db = {
      account: {
        findUnique: () => Promise.resolve({ id: 101 }),
      },
      transaction: {
        aggregate: () => {
          const result = aggregates[aggregateCall];
          aggregateCall += 1;
          return Promise.resolve(result);
        },
        create: () =>
          Promise.resolve({
            id: 42,
            accountFromId: 101,
            accountToId: null,
            amount: '10.00',
            status: 'COMPLETED',
            parentId: null,
            createdAt,
          }),
      },
    };
    const prisma = {
      $transaction: (fn: (client: unknown) => Promise<unknown>) => {
        transactionCalls += 1;
        if (transactionCalls === 1) {
          return Promise.reject(conflict);
        }
        return fn(db);
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).withdraw({
      accountId: 101,
      amount: 10,
    });

    expect(transactionCalls).toBe(2);
    expect(result.id).toBe(42);
    expect(result.amount).toBe(10);
  });

  it('rejects a withdrawal when available funds are insufficient', async () => {
    let transactionCreated = false;
    let aggregateCall = 0;
    const aggregates = [
      { _sum: { amount: '100.00' } },
      { _sum: { amount: '20.00' } },
      { _sum: { amount: '80.00' } },
    ];
    const db = {
      account: {
        findUnique: () => Promise.resolve({ id: 101 }),
      },
      transaction: {
        aggregate: () => {
          const result = aggregates[aggregateCall];
          aggregateCall += 1;
          return Promise.resolve(result);
        },
        create: () => {
          transactionCreated = true;
          return Promise.resolve({});
        },
      },
    };
    const prisma = {
      $transaction: (fn: (client: unknown) => Promise<unknown>) => fn(db),
    } as unknown as PrismaService;

    await expect(
      new WalletService(prisma).withdraw({ accountId: 101, amount: 10 }),
    ).rejects.toThrow('Insufficient available funds');
    expect(aggregateCall).toBe(3);
    expect(transactionCreated).toBe(false);
  });
});
