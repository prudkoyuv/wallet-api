import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { UserRecord } from './wallet.records.js';
import { WalletService } from './wallet.service.js';
import {
  DepositInput,
  TransactionType,
  TransferInput,
  UserType,
  WithdrawInput,
} from './wallet.types.js';

@Resolver(() => UserType)
export class WalletResolver {
  constructor(private readonly wallet: WalletService) {}

  @Query(() => UserType, { name: 'user', nullable: true })
  user(
    @Args('name', { type: () => String }) name: string,
  ): Promise<UserRecord | null> {
    return this.wallet.findUser(name);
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
