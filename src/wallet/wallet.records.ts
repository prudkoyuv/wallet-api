export interface UserRecord {
  id: number;
  name: string;
}

export interface AccountRecord {
  id: number;
  userId: number;
  currency: string;
}

export interface AccountFunds {
  balanceCents: bigint;
  heldCents: bigint;
}
