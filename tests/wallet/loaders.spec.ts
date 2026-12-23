import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createWalletLoaders,
  type WalletLoaders,
} from '../../src/wallet/wallet.loaders.js';
import { WalletService } from '../../src/wallet/wallet.service.js';

function createLoaders(prisma: PrismaService): WalletLoaders {
  return createWalletLoaders(new WalletService(prisma));
}

describe('wallet DataLoaders', () => {
  it('batches accounts by user, preserves key order and returns empty arrays', async () => {
    let findManyCalls = 0;
    const prisma = {
      account: {
        findMany: () => {
          findManyCalls += 1;
          return Promise.resolve([
            { id: 11, userId: 1, currency: 'USD' },
            { id: 21, userId: 2, currency: 'EUR' },
            { id: 12, userId: 1, currency: 'GBP' },
          ]);
        },
      },
    } as unknown as PrismaService;

    const loaders = createLoaders(prisma);
    const [user2, user1, user3] = await Promise.all([
      loaders.accountsByUser.load(2),
      loaders.accountsByUser.load(1),
      loaders.accountsByUser.load(3),
    ]);

    expect(findManyCalls).toBe(1);
    expect(user2.map((account) => account.id)).toEqual([21]);
    expect(user1.map((account) => account.id)).toEqual([11, 12]);
    expect(user3).toEqual([]);
  });

  it('maps account funds by id, preserves requested order and deduplicates keys', async () => {
    let queryCalls = 0;
    const prisma = {
      $queryRaw: () => {
        queryCalls += 1;
        return Promise.resolve([
          { id: 22, balance: '100.50', held: '0.50' },
          { id: 11, balance: '0.00', held: '0.00' },
        ]);
      },
    } as unknown as PrismaService;

    const loaders = createLoaders(prisma);
    const [funds22, funds11, funds22Again] = await Promise.all([
      loaders.accountFunds.load(22),
      loaders.accountFunds.load(11),
      loaders.accountFunds.load(22),
    ]);

    expect(queryCalls).toBe(1);
    expect(funds22).toEqual({ balanceCents: 10050n, heldCents: 50n });
    expect(funds11).toEqual({ balanceCents: 0n, heldCents: 0n });
    expect(funds22Again).toBe(funds22);
  });

  it('groups transactions by account and preserves key order', async () => {
    let findManyCalls = 0;
    const prisma = {
      transaction: {
        findMany: () => {
          findManyCalls += 1;
          return Promise.resolve([
            {
              id: 5,
              accountFromId: 1,
              accountToId: 2,
              amount: '10.00',
              status: 'COMPLETED',
              parentId: null,
              createdAt: new Date('2026-03-02T00:00:00.000Z'),
            },
            {
              id: 4,
              accountFromId: null,
              accountToId: 1,
              amount: '5.00',
              status: 'COMPLETED',
              parentId: null,
              createdAt: new Date('2026-03-01T00:00:00.000Z'),
            },
            {
              id: 3,
              accountFromId: 2,
              accountToId: 1,
              amount: '2.50',
              status: 'COMPLETED',
              parentId: null,
              createdAt: new Date('2026-02-01T00:00:00.000Z'),
            },
          ]);
        },
      },
    } as unknown as PrismaService;

    const loaders = createLoaders(prisma);
    const [account3, account1, account2] = await Promise.all([
      loaders.transactionsByAccount.load(3),
      loaders.transactionsByAccount.load(1),
      loaders.transactionsByAccount.load(2),
    ]);

    expect(findManyCalls).toBe(1);
    expect(account3).toEqual([]);
    expect(account1.map((tx) => tx.id)).toEqual([5, 4, 3]);
    expect(account2.map((tx) => tx.id)).toEqual([5, 3]);
    expect(account1[0]).toMatchObject({
      id: 5,
      amount: 10,
      status: 'COMPLETED',
      accountFromId: 1,
      accountToId: 2,
      parentId: null,
      createdAt: new Date('2026-03-02T00:00:00.000Z'),
    });
  });

  it('batches monthly stats for all requested users in one query and preserves key order', async () => {
    let queryCalls = 0;
    const prisma = {
      $queryRaw: () => {
        queryCalls += 1;
        return Promise.resolve([
          {
            userId: 1,
            month: '2026-01',
            currency: 'USD',
            income: '100.00',
            expense: '20.00',
            count: 3,
          },
          {
            userId: 2,
            month: '2026-02',
            currency: 'EUR',
            income: '0.00',
            expense: '0.00',
            count: 0,
          },
        ]);
      },
    } as unknown as PrismaService;

    const loaders = createLoaders(prisma);
    const [stats3, stats2, stats1, stats2Again] = await Promise.all([
      loaders.monthlyStatsByUser.load(3),
      loaders.monthlyStatsByUser.load(2),
      loaders.monthlyStatsByUser.load(1),
      loaders.monthlyStatsByUser.load(2),
    ]);

    expect(queryCalls).toBe(1);
    expect(stats3).toEqual([]);
    expect(stats1).toEqual([
      {
        month: '2026-01',
        currency: 'USD',
        income: 100,
        expense: 20,
        count: 3,
      },
    ]);
    expect(stats2).toEqual([
      {
        month: '2026-02',
        currency: 'EUR',
        income: 0,
        expense: 0,
        count: 0,
      },
    ]);
    expect(stats2Again).toBe(stats2);
  });

  it('does not query the database when monthly stats are requested for no users', async () => {
    let queryCalls = 0;
    const prisma = {
      $queryRaw: () => {
        queryCalls += 1;
        return Promise.resolve([]);
      },
    } as unknown as PrismaService;

    const stats = await new WalletService(prisma).loadMonthlyStatsByUserIds([]);

    expect(stats.size).toBe(0);
    expect(queryCalls).toBe(0);
  });

  it('creates independent loader instances with separate caches per request', async () => {
    let findManyCalls = 0;
    const prisma = {
      account: {
        findMany: () => {
          findManyCalls += 1;
          return Promise.resolve([]);
        },
      },
    } as unknown as PrismaService;
    const wallet = new WalletService(prisma);

    const firstRequest = createWalletLoaders(wallet);
    const secondRequest = createWalletLoaders(wallet);

    await firstRequest.accountsByUser.load(1);
    await firstRequest.accountsByUser.load(1);
    expect(findManyCalls).toBe(1);

    await secondRequest.accountsByUser.load(1);
    expect(findManyCalls).toBe(2);
    expect(firstRequest).not.toBe(secondRequest);
    expect(firstRequest.accountsByUser).not.toBe(secondRequest.accountsByUser);
  });
});
