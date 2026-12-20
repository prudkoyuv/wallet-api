-- Store money as exact two-decimal values instead of binary floating point.
ALTER TABLE "transactions"
  ALTER COLUMN "amount" TYPE NUMERIC(18, 2) USING "amount"::NUMERIC(18, 2);

-- The ledger only accepts positive transaction amounts.
ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_amount_positive" CHECK ("amount" > 0);

-- Let PostgreSQL stamp newly created transactions so all replicas share one clock.
ALTER TABLE "transactions"
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

-- Indexes for ledger reads and aggregate queries.
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");
CREATE INDEX "transactions_account_from_idx" ON "transactions"("account_from");
CREATE INDEX "transactions_account_to_idx" ON "transactions"("account_to");
CREATE INDEX "transactions_parent_id_idx" ON "transactions"("parent_id");
CREATE INDEX "transactions_created_at_idx" ON "transactions"("created_at");

-- Seed rows use explicit ids, which does not move the SERIAL sequences.
-- Advance them to the current maximum so the next insert does not collide
-- with existing seed data (next user 11, account 1002, transaction 71).
SELECT setval(
  pg_get_serial_sequence('users', 'id'),
  COALESCE((SELECT MAX("id") FROM "users"), 1),
  true
);
SELECT setval(
  pg_get_serial_sequence('accounts', 'id'),
  COALESCE((SELECT MAX("id") FROM "accounts"), 1),
  true
);
SELECT setval(
  pg_get_serial_sequence('transactions', 'id'),
  COALESCE((SELECT MAX("id") FROM "transactions"), 1),
  true
);
