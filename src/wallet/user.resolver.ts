import { Context, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type { AccountRecord, UserRecord } from './wallet.records.js';
import type { WalletContext } from './wallet.loaders.js';
import { AccountType, MonthlyStatsType, UserType } from './wallet.types.js';

@Resolver(() => UserType)
export class UserResolver {
  @ResolveField(() => [AccountType])
  accounts(
    @Parent() user: UserRecord,
    @Context() context: WalletContext,
  ): Promise<AccountRecord[]> {
    return context.loaders.accountsByUser.load(user.id);
  }

  @ResolveField(() => [MonthlyStatsType])
  monthlyStats(
    @Parent() user: UserRecord,
    @Context() context: WalletContext,
  ): Promise<MonthlyStatsType[]> {
    return context.loaders.monthlyStatsByUser.load(user.id);
  }
}
