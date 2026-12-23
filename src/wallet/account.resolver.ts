import {
  Context,
  Float,
  Parent,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { centsToNumber } from './money.js';
import type { AccountRecord } from './wallet.records.js';
import type { WalletContext } from './wallet.loaders.js';
import { AccountType, TransactionType } from './wallet.types.js';

@Resolver(() => AccountType)
export class AccountResolver {
  @ResolveField(() => Float)
  async balance(
    @Parent() account: AccountRecord,
    @Context() context: WalletContext,
  ): Promise<number> {
    const funds = await context.loaders.accountFunds.load(account.id);
    return centsToNumber(funds.balanceCents);
  }

  @ResolveField(() => Float)
  async available(
    @Parent() account: AccountRecord,
    @Context() context: WalletContext,
  ): Promise<number> {
    const funds = await context.loaders.accountFunds.load(account.id);
    return centsToNumber(funds.balanceCents - funds.heldCents);
  }

  @ResolveField(() => [TransactionType])
  transactions(
    @Parent() account: AccountRecord,
    @Context() context: WalletContext,
  ): Promise<TransactionType[]> {
    return context.loaders.transactionsByAccount.load(account.id);
  }
}
