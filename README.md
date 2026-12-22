# Token Vesting

A Solana program that releases tokens to employees over time, with a Next.js
interface for creating schedules and claiming tokens. It runs on devnet.

## How it works

1. An employer creates a vesting account for a company and a token mint. The
   program creates a treasury token account that only the program can spend from.
2. The employer sends tokens to the treasury.
3. The employer adds employees, each with a start time, an end time, a cliff and
   a total amount.
4. Once the cliff has passed, the employee can claim whatever has vested so far.
   Vesting is linear from the start time to the end time.

The program is in `anchor/programs/vesting/src/lib.rs` and has three
instructions: `create_vesting_account`, `create_employee_account` and
`claim_tokens`.

Program ID on devnet: `EfARhmvRtpzbuGCBHBtnFxLtYFbH2FnBcKKmKVg31Ucs`

## Run the interface

Requires Node.js 22 and a Solana wallet set to devnet.

```shell
npm ci
npm run dev
```

Open <http://localhost:3000>. To use a different RPC endpoint, set
`NEXT_PUBLIC_RPC_URL` and `NEXT_PUBLIC_WSS_URL` in `.env.local`.

## Tests

```shell
npm test                  # create, claim, cliff and final payout on a local bank
cd anchor && cargo test   # vesting calculation and schedule checks
```

`npm test` runs the compiled program in `anchor/tests/fixtures`, which is a copy
of the program deployed on devnet. After changing the program, run
`npm run anchor-build` and replace the files in that folder.

## Change the program

Requires Rust, the Solana CLI and Anchor 0.32.1.

```shell
npm run setup   # builds the program and regenerates the client in app/generated
```

## Limitations

- The program has not been audited. Use it on devnet only.
- The source is ahead of the deployed program. The checks on schedule dates and
  amounts, and the fix for overflow with large amounts, take effect on devnet
  only after the program is deployed again.
- Amounts are entered in the token's smallest unit, not adjusted for decimals.
- Schedules can't be edited or cancelled.
- The treasury isn't checked against the total promised to employees, so the
  employer has to fund it with enough tokens.
- A company name can be used only once.
- The `emplyee_vesting` seed is misspelled. Existing accounts depend on it, so it
  has to stay.
