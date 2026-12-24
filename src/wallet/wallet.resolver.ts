import {
  Args,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { WalletService } from './wallet.service.js';
import {
  AccountType,
  DepositInput,
  MonthlyStatsType,
  TransactionType,
  TransferInput,
  UserType,
  WithdrawInput,
} from './wallet.types.js';

type UserParent = Pick<UserType, 'id' | 'name'>;

@Resolver(() => UserType)
export class WalletResolver {
  constructor(private readonly wallet: WalletService) {}

  @Query(() => UserType, { name: 'user', nullable: true })
  user(
    @Args('name', { type: () => String }) name: string,
  ): Promise<UserParent | null> {
    return this.wallet.findUser(name);
  }

  @ResolveField(() => [AccountType])
  accounts(@Parent() user: UserParent): Promise<AccountType[]> {
    return this.wallet.loadAccounts(user.id);
  }

  @ResolveField(() => [MonthlyStatsType])
  monthlyStats(@Parent() user: UserParent): Promise<MonthlyStatsType[]> {
    return this.wallet.loadMonthlyStats(user.id);
  }

  @Mutation(() => TransactionType)
  deposit(
    @Args('input', { type: () => DepositInput }) input: DepositInput,
  ): Promise<TransactionType> {
    return this.wallet.deposit(input);
  }

  @Mutation(() => TransactionType)
  withdraw(
    @Args('input', { type: () => WithdrawInput }) input: WithdrawInput,
  ): Promise<TransactionType> {
    return this.wallet.withdraw(input);
  }

  @Mutation(() => TransactionType)
  transfer(
    @Args('input', { type: () => TransferInput }) input: TransferInput,
  ): Promise<TransactionType> {
    return this.wallet.transfer(input);
  }
}
