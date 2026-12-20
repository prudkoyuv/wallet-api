import {
  Field,
  Float,
  InputType,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { TransactionStatus } from '../generated/prisma/enums.js';

registerEnumType(TransactionStatus, {
  name: 'TransactionStatus',
  description: 'Lifecycle state of a ledger transaction.',
});

@ObjectType('User')
export class UserType {
  @Field(() => Int)
  id!: number;

  @Field(() => String)
  name!: string;

  @Field(() => [AccountType])
  accounts!: AccountType[];

  @Field(() => [MonthlyStatsType])
  monthlyStats!: MonthlyStatsType[];
}

@ObjectType('Account')
export class AccountType {
  @Field(() => Int)
  id!: number;

  @Field(() => String)
  currency!: string;

  @Field(() => Float)
  balance!: number;

  @Field(() => Float)
  available!: number;

  @Field(() => [TransactionType])
  transactions!: TransactionType[];
}

@ObjectType('Transaction')
export class TransactionType {
  @Field(() => Int)
  id!: number;

  @Field(() => Float)
  amount!: number;

  @Field(() => TransactionStatus)
  status!: TransactionStatus;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Int, { nullable: true })
  accountFromId!: number | null;

  @Field(() => Int, { nullable: true })
  accountToId!: number | null;

  @Field(() => Int, { nullable: true })
  parentId!: number | null;
}

@ObjectType('MonthlyStats')
export class MonthlyStatsType {
  /** Calendar month in UTC, formatted as YYYY-MM. */
  @Field(() => String)
  month!: string;

  /** ISO 4217 currency code of the accounts aggregated in this row. */
  @Field(() => String)
  currency!: string;

  @Field(() => Float)
  income!: number;

  @Field(() => Float)
  expense!: number;

  @Field(() => Int)
  count!: number;
}

@InputType('DepositInput')
export class DepositInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => Float)
  amount!: number;
}

@InputType('WithdrawInput')
export class WithdrawInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => Float)
  amount!: number;
}

@InputType('TransferInput')
export class TransferInput {
  @Field(() => Int)
  fromAccountId!: number;

  @Field(() => Int)
  toAccountId!: number;

  @Field(() => Float)
  amount!: number;
}
