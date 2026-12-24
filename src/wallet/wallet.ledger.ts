import { TransactionStatus } from '../generated/prisma/enums.js';
import { centsToNumber, decimalToCents, DecimalInput } from './money.js';
import {
  AccountType,
  MonthlyStatsType,
  TransactionType,
} from './wallet.types.js';

export interface TransactionRecord {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: DecimalInput;
  status: TransactionStatus;
  parentId: number | null;
  createdAt: Date;
}

interface TransactionWithChildren extends TransactionRecord {
  children: { status: TransactionStatus }[];
}

interface AccountWithCurrency {
  id: number;
  currency: string;
}

interface StatsTransaction {
  amount: DecimalInput;
  accountFromId: number | null;
  accountToId: number | null;
  parentId: number | null;
  createdAt: Date;
  accountFrom: { userId: number; currency: string } | null;
  accountTo: { userId: number; currency: string } | null;
  parent: {
    accountFromId: number | null;
    accountToId: number | null;
  } | null;
}

interface MonthlyStatsAccumulator {
  month: string;
  currency: string;
  incomeCents: bigint;
  expenseCents: bigint;
  count: number;
}

export function toTransactionType(tx: TransactionRecord): TransactionType {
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

export function buildAccounts(
  accounts: AccountWithCurrency[],
  transactions: TransactionWithChildren[],
): AccountType[] {
  const balanceByAccount = new Map(accounts.map((a) => [a.id, 0n]));
  const heldByAccount = new Map(accounts.map((a) => [a.id, 0n]));
  const transactionsByAccount = new Map(
    accounts.map((a) => [a.id, [] as TransactionType[]]),
  );

  for (const tx of transactions) {
    const view = toTransactionType(tx);
    const cents = decimalToCents(tx.amount);

    if (tx.status === TransactionStatus.COMPLETED) {
      addCents(balanceByAccount, tx.accountFromId, -cents);
      addCents(balanceByAccount, tx.accountToId, cents);
    } else if (tx.status === TransactionStatus.HELD && !isClosedHold(tx)) {
      addCents(heldByAccount, tx.accountFromId, cents);
    }

    if (tx.accountFromId !== null) {
      transactionsByAccount.get(tx.accountFromId)?.push(view);
    }
    if (tx.accountToId !== null && tx.accountToId !== tx.accountFromId) {
      transactionsByAccount.get(tx.accountToId)?.push(view);
    }
  }

  return accounts.map((account) => {
    const balanceCents = balanceByAccount.get(account.id) ?? 0n;
    const heldCents = heldByAccount.get(account.id) ?? 0n;
    return {
      id: account.id,
      currency: account.currency,
      balance: centsToNumber(balanceCents),
      available: centsToNumber(balanceCents - heldCents),
      transactions: transactionsByAccount.get(account.id) ?? [],
    };
  });
}

export function buildMonthlyStats(
  userId: number,
  transactions: StatsTransaction[],
): MonthlyStatsType[] {
  // Calendar months are cut in UTC. Internal transfers between the user's
  // own accounts are excluded. A child transaction that moves money in the
  // opposite direction of its parent is treated as a reversal/refund: it
  // reduces the original category instead of inflating the other category.
  const statsByKey = new Map<string, MonthlyStatsAccumulator>();

  for (const tx of transactions) {
    const fromUserId = tx.accountFrom?.userId;
    const toUserId = tx.accountTo?.userId;
    if (fromUserId === userId && toUserId === userId) {
      continue;
    }

    const isIncoming = toUserId === userId;
    if (!isIncoming && fromUserId !== userId) {
      continue;
    }
    const account = isIncoming ? tx.accountTo : tx.accountFrom;
    if (!account) {
      continue;
    }

    const isReversal =
      tx.parentId !== null &&
      tx.parent !== null &&
      tx.parent.accountFromId === tx.accountToId &&
      tx.parent.accountToId === tx.accountFromId;
    const cents = decimalToCents(tx.amount);
    const month = tx.createdAt.toISOString().slice(0, 7);
    const key = `${month}|${account.currency}`;
    const stats = statsByKey.get(key) ?? {
      month,
      currency: account.currency,
      incomeCents: 0n,
      expenseCents: 0n,
      count: 0,
    };

    if (isIncoming) {
      if (isReversal) {
        stats.expenseCents -= cents;
      } else {
        stats.incomeCents += cents;
      }
    } else if (isReversal) {
      stats.incomeCents -= cents;
    } else {
      stats.expenseCents += cents;
    }
    stats.count += 1;
    statsByKey.set(key, stats);
  }

  return [...statsByKey.values()]
    .sort(
      (a, b) =>
        compareStrings(a.month, b.month) ||
        compareStrings(a.currency, b.currency),
    )
    .map((stats) => ({
      month: stats.month,
      currency: stats.currency,
      income: centsToNumber(stats.incomeCents),
      expense: centsToNumber(stats.expenseCents),
      count: stats.count,
    }));
}

function addCents(
  map: Map<number, bigint>,
  accountId: number | null,
  delta: bigint,
): void {
  if (accountId !== null && map.has(accountId)) {
    map.set(accountId, (map.get(accountId) ?? 0n) + delta);
  }
}

function isClosedHold(tx: TransactionWithChildren): boolean {
  return tx.children.some(
    (child) =>
      child.status === TransactionStatus.COMPLETED ||
      child.status === TransactionStatus.FAILED,
  );
}

function compareStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}
