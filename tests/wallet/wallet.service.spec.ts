import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { WalletService } from '../../src/wallet/wallet.service.js';

describe('WalletService.getUser', () => {
  it('returns null when the user does not exist', async () => {
    let queryCalls = 0;
    const prisma = {
      user: {
        findFirst: () => Promise.resolve(null),
      },
      $queryRaw: () => {
        queryCalls += 1;
        return Promise.resolve([]);
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).getUser('Nobody');

    expect(result).toBeNull();
    expect(queryCalls).toBe(0);
  });

  it('loads the full fixed user payload with accounts, transactions and stats', async () => {
    const createdAt = new Date('2026-03-02T00:00:00.000Z');
    let queryCalls = 0;
    const prisma = {
      user: {
        findFirst: () => Promise.resolve({ id: 1, name: 'Alice' }),
      },
      $queryRaw: (query: TemplateStringsArray) => {
        queryCalls += 1;
        const text = query.join(' ');
        if (text.includes('FROM "accounts" a')) {
          return Promise.resolve([
            {
              id: 101,
              currency: 'USD',
              balance: '5723.68',
              held: '300.00',
            },
          ]);
        }
        return Promise.resolve([
          {
            month: '2026-01',
            currency: 'USD',
            income: '100.00',
            expense: '20.00',
            count: 2,
          },
        ]);
      },
      transaction: {
        findMany: () =>
          Promise.resolve([
            {
              id: 5,
              accountFromId: null,
              accountToId: 101,
              amount: '10.00',
              status: 'COMPLETED',
              parentId: null,
              createdAt,
            },
          ]),
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).getUser('Alice');

    expect(queryCalls).toBe(2);
    expect(result).toEqual({
      id: 1,
      name: 'Alice',
      accounts: [
        {
          id: 101,
          currency: 'USD',
          balance: 5723.68,
          available: 5423.68,
          transactions: [
            {
              id: 5,
              amount: 10,
              status: 'COMPLETED',
              createdAt,
              accountFromId: null,
              accountToId: 101,
              parentId: null,
            },
          ],
        },
      ],
      monthlyStats: [
        {
          month: '2026-01',
          currency: 'USD',
          income: 100,
          expense: 20,
          count: 2,
        },
      ],
    });
  });

  it('returns empty collections without querying transactions for a user without accounts', async () => {
    let transactionCalls = 0;
    const prisma = {
      user: {
        findFirst: () => Promise.resolve({ id: 2, name: 'Bob' }),
      },
      $queryRaw: () => Promise.resolve([]),
      transaction: {
        findMany: () => {
          transactionCalls += 1;
          return Promise.resolve([]);
        },
      },
    } as unknown as PrismaService;

    const result = await new WalletService(prisma).getUser('Bob');

    expect(transactionCalls).toBe(0);
    expect(result).toEqual({
      id: 2,
      name: 'Bob',
      accounts: [],
      monthlyStats: [],
    });
  });
});
