import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { AccountResolver } from '../../src/wallet/account.resolver.js';
import { UserResolver } from '../../src/wallet/user.resolver.js';
import {
  createWalletLoaders,
  type WalletContext,
} from '../../src/wallet/wallet.loaders.js';
import type { AccountRecord } from '../../src/wallet/wallet.records.js';
import { WalletService } from '../../src/wallet/wallet.service.js';

function createContext(prisma: PrismaService): WalletContext {
  return { loaders: createWalletLoaders(new WalletService(prisma)) };
}

describe('field resolvers', () => {
  it('resolves balance and available through one batched accountFunds query', async () => {
    let queryCalls = 0;
    const prisma = {
      $queryRaw: () => {
        queryCalls += 1;
        return Promise.resolve([
          { id: 2, balance: '0.00', held: '0.00' },
          { id: 1, balance: '5723.68', held: '300.00' },
        ]);
      },
    } as unknown as PrismaService;

    const resolver = new AccountResolver();
    const context = createContext(prisma);
    const account1: AccountRecord = { id: 1, userId: 10, currency: 'USD' };
    const account2: AccountRecord = { id: 2, userId: 10, currency: 'GBP' };

    const [balance1, available1, balance2, available2] = await Promise.all([
      resolver.balance(account1, context),
      resolver.available(account1, context),
      resolver.balance(account2, context),
      resolver.available(account2, context),
    ]);

    expect(queryCalls).toBe(1);
    expect(balance1).toBe(5723.68);
    expect(available1).toBe(5423.68);
    expect(balance2).toBe(0);
    expect(available2).toBe(0);
  });

  it('resolves transactions including an empty list for accounts without transactions', async () => {
    const prisma = {
      transaction: {
        findMany: () =>
          Promise.resolve([
            {
              id: 7,
              accountFromId: null,
              accountToId: 1,
              amount: '25.00',
              status: 'COMPLETED',
              parentId: null,
              createdAt: new Date('2026-03-09T10:00:00.000Z'),
            },
          ]),
      },
    } as unknown as PrismaService;

    const resolver = new AccountResolver();
    const context = createContext(prisma);
    const account1: AccountRecord = { id: 1, userId: 10, currency: 'USD' };
    const account2: AccountRecord = { id: 2, userId: 10, currency: 'GBP' };

    const [transactions1, transactions2] = await Promise.all([
      resolver.transactions(account1, context),
      resolver.transactions(account2, context),
    ]);

    expect(transactions1).toHaveLength(1);
    expect(transactions1[0]).toMatchObject({ id: 7, amount: 25 });
    expect(transactions2).toEqual([]);
  });

  it('resolves user accounts and monthly stats including empty results', async () => {
    const prisma = {
      account: {
        findMany: () => Promise.resolve([]),
      },
      $queryRaw: () => Promise.resolve([]),
    } as unknown as PrismaService;

    const resolver = new UserResolver();
    const context = createContext(prisma);
    const user = { id: 1, name: 'Alice' };

    const [accounts, monthlyStats] = await Promise.all([
      resolver.accounts(user, context),
      resolver.monthlyStats(user, context),
    ]);

    expect(accounts).toEqual([]);
    expect(monthlyStats).toEqual([]);
  });
});
