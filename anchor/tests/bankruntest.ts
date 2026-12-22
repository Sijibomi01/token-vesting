// Runs against the compiled program in tests/fixtures, which is a copy of the one
// deployed on devnet. After changing the program, run `anchor build` and replace
// the fixtures, or these tests keep checking the deployed version.
import assert from "node:assert/strict";
import { BN, Program, web3, type Idl } from "@coral-xyz/anchor";
import NodeWallet from "@coral-xyz/anchor/dist/cjs/nodewallet";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { BankrunProvider } from "anchor-bankrun";
import { before, describe, it } from "mocha";
import { Clock, startAnchor, type ProgramTestContext } from "solana-bankrun";
import { createMint, getAccount, mintTo } from "spl-token-bankrun";
import IDL from "./fixtures/vesting.json";

const { Keypair, PublicKey, SystemProgram } = web3;

const COMPANY = "company name";
const TOTAL = 1_000;
const DAY = 86_400;

describe("vesting program", () => {
  const beneficiary = Keypair.generate();
  let context: ProgramTestContext;
  let employer: web3.Keypair;
  let asEmployer: Program;
  let asBeneficiary: Program;
  let mint: web3.PublicKey;
  let vestingAccount: web3.PublicKey;
  let treasury: web3.PublicKey;
  let employeeAccount: web3.PublicKey;
  let beneficiaryTokens: web3.PublicKey;
  let start: number;

  const pda = (...seeds: Uint8Array[]) =>
    PublicKey.findProgramAddressSync(seeds, new PublicKey(IDL.address))[0];

  async function moveTo(timestamp: number) {
    const clock = await context.banksClient.getClock();
    context.setClock(
      new Clock(
        clock.slot,
        clock.epochStartTimestamp,
        clock.epoch,
        clock.leaderScheduleEpoch,
        BigInt(timestamp),
      ),
    );
    // A new blockhash keeps a repeated claim from being an identical transaction.
    context.warpToSlot(clock.slot + 100n);
    const after = await context.banksClient.getClock();
    context.setClock(
      new Clock(
        after.slot,
        after.epochStartTimestamp,
        after.epoch,
        after.leaderScheduleEpoch,
        BigInt(timestamp),
      ),
    );
  }

  const claim = () =>
    asBeneficiary.methods
      .claimTokens(COMPANY)
      .accountsPartial({
        beneficiary: beneficiary.publicKey,
        mint,
        treasuryTokenAccount: treasury,
        vestingAccount,
        employeeAccount,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

  const balance = async () =>
    Number((await getAccount(context.banksClient, beneficiaryTokens)).amount);

  before(async () => {
    context = await startAnchor(
      ".",
      [{ name: "vesting", programId: new PublicKey(IDL.address) }],
      [
        {
          address: beneficiary.publicKey,
          info: {
            lamports: 1_000_000_000,
            data: Buffer.alloc(0),
            owner: SystemProgram.programId,
            executable: false,
          },
        },
      ],
    );

    const employerProvider = new BankrunProvider(context);
    const beneficiaryProvider = new BankrunProvider(
      context,
      new NodeWallet(beneficiary),
    );
    employer = context.payer;
    asEmployer = new Program(IDL as Idl, employerProvider);
    asBeneficiary = new Program(IDL as Idl, beneficiaryProvider);

    mint = await createMint(
      context.banksClient,
      employer,
      employer.publicKey,
      null,
      2,
    );
    vestingAccount = pda(Buffer.from(COMPANY));
    treasury = pda(Buffer.from("vesting_treasury"), Buffer.from(COMPANY));
    // The seed is misspelled in the deployed program, so it has to stay that way.
    employeeAccount = pda(
      Buffer.from("emplyee_vesting"),
      beneficiary.publicKey.toBuffer(),
      vestingAccount.toBuffer(),
    );
    beneficiaryTokens = getAssociatedTokenAddressSync(
      mint,
      beneficiary.publicKey,
    );
    start = Number((await context.banksClient.getClock()).unixTimestamp);
  });

  it("creates a company vesting account", async () => {
    await asEmployer.methods
      .createVestingAccount(COMPANY)
      .accountsPartial({
        signer: employer.publicKey,
        mint,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const { data } = (await context.banksClient.getAccount(vestingAccount))!;
    const account = asEmployer.coder.accounts.decode(
      "vestingAccount",
      Buffer.from(data),
    );
    assert.equal(account.owner.toBase58(), employer.publicKey.toBase58());
    assert.equal(account.mint.toBase58(), mint.toBase58());

    await mintTo(
      context.banksClient,
      employer,
      mint,
      treasury,
      employer,
      TOTAL,
    );
  });

  it("creates an employee schedule", async () => {
    await asEmployer.methods
      .createEmployeeAccount(
        new BN(start),
        new BN(start + 100 * DAY),
        new BN(start + 10 * DAY),
        new BN(TOTAL),
        new BN(0),
        "Ada",
      )
      .accountsPartial({
        owner: employer.publicKey,
        beneficiary: beneficiary.publicKey,
        vestingAccount,
      })
      .rpc();

    const { data } = (await context.banksClient.getAccount(employeeAccount))!;
    const account = asEmployer.coder.accounts.decode(
      "employeeAccount",
      Buffer.from(data),
    );
    assert.equal(account.totalAmount.toNumber(), TOTAL);
    assert.equal(account.endTime.toNumber(), start + 100 * DAY);
    assert.equal(account.cliffTime.toNumber(), start + 10 * DAY);
  });

  it("refuses a claim before the cliff", async () => {
    await moveTo(start + 5 * DAY);
    await assert.rejects(claim, /0x1770|not available yet/i);
  });

  it("pays out the vested share after the cliff", async () => {
    await moveTo(start + 25 * DAY);
    await claim();
    assert.equal(await balance(), TOTAL / 4);
  });

  it("pays only the remainder once vesting ends, then nothing more", async () => {
    await moveTo(start + 101 * DAY);
    await claim();
    assert.equal(await balance(), TOTAL);

    await moveTo(start + 102 * DAY);
    await assert.rejects(claim, /0x1773|no tokens to claim/i);
  });
});
