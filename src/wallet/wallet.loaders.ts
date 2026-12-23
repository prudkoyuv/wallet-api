import DataLoader from 'dataloader';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccountFunds, AccountRecord } from './wallet.records.js';
import { WalletService } from './wallet.service.js';
import { MonthlyStatsType, TransactionType } from './wallet.types.js';

export interface WalletLoaders {
  accountsByUser: DataLoader<number, AccountRecord[]>;
  accountFunds: DataLoader<number, AccountFunds>;
  transactionsByAccount: DataLoader<number, TransactionType[]>;
  monthlyStatsByUser: DataLoader<number, MonthlyStatsType[]>;
}

export interface WalletContext {
  loaders: WalletLoaders;
}

/**
 * Creates a fresh set of DataLoaders for one GraphQL request context.
 * DataLoader caches results per instance, so loaders must never be shared
 * between requests.
 */
export function createWalletLoaders(prisma: PrismaService): WalletLoaders {
  const wallet = new WalletService(prisma);

  const accountsByUser = new DataLoader<number, AccountRecord[]>(
    async (userIds) => {
      const accounts = await wallet.findAccountsByUserIds(userIds);
      const accountsByUserId = new Map<number, AccountRecord[]>();
      for (const userId of userIds) {
        accountsByUserId.set(userId, []);
      }
      for (const account of accounts) {
        accountsByUserId.get(account.userId)?.push(account);
      }
      return userIds.map((userId) => accountsByUserId.get(userId) ?? []);
    },
  );

  const accountFunds = new DataLoader<number, AccountFunds>(
    async (accountIds) => {
      const fundsByAccountId = await wallet.loadAccountFunds(accountIds);
      return accountIds.map((accountId) => {
        const funds = fundsByAccountId.get(accountId);
        if (!funds) {
          throw new Error(`Account ${accountId} not found`);
        }
        return funds;
      });
    },
  );

  const transactionsByAccount = new DataLoader<number, TransactionType[]>(
    async (accountIds) => {
      const transactionsByAccountId =
        await wallet.loadTransactionsByAccountIds(accountIds);
      return accountIds.map(
        (accountId) => transactionsByAccountId.get(accountId) ?? [],
      );
    },
  );

  const monthlyStatsByUser = new DataLoader<number, MonthlyStatsType[]>(
    async (userIds) => {
      return Promise.all(
        userIds.map((userId) => wallet.loadMonthlyStats(userId)),
      );
    },
  );

  return {
    accountsByUser,
    accountFunds,
    transactionsByAccount,
    monthlyStatsByUser,
  };
}
