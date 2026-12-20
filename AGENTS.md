# Agent guide

- TypeScript strict mode, no `any`. Code, comments and docs in English.
- Money is stored as `NUMERIC(18, 2)` and calculated in integer cents
  (`src/wallet/money.ts`); never use binary floating point for ledger math.
- Ledger semantics, concurrency and loading rules are described in
  `README.md` and `DECISIONS.md`. Read them before changing wallet code.
- The Prisma client is generated into `src/generated/prisma` and committed
  together with schema and migration changes.
- `npm run lint`, `npm test` and `npm run build` must pass before a commit.
- Commit subjects are imperative and capitalized; every commit ends with a
  `Changelog:` trailer (`added`, `changed`, `fixed`, `removed` or `none`).
