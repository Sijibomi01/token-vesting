import {
  getProgramDerivedAddress,
  getUtf8Encoder,
  parseBase64RpcAccount,
  type Base58EncodedBytes,
} from "@solana/kit";
import { rpc } from "../config/solana";
import {
  VESTING_PROGRAM_ADDRESS,
  decodeEmployeeAccount,
  type EmployeeAccount,
} from "../generated/vesting";

export type EmployeeRecord = { address: string; data: EmployeeAccount };

// 8 discriminator + 32 beneficiary + 8 start + 8 end + 8 cliff
const VESTING_ACCOUNT_OFFSET = 64n;

/** Loads every employee schedule that belongs to a company, sorted by name. */
export async function fetchCompanyEmployees(
  companyName: string,
): Promise<EmployeeRecord[]> {
  const [vestingAccount] = await getProgramDerivedAddress({
    programAddress: VESTING_PROGRAM_ADDRESS,
    seeds: [getUtf8Encoder().encode(companyName)],
  });

  const accounts = await rpc
    .getProgramAccounts(VESTING_PROGRAM_ADDRESS, {
      filters: [
        {
          memcmp: {
            offset: VESTING_ACCOUNT_OFFSET,
            bytes: vestingAccount as unknown as Base58EncodedBytes,
            encoding: "base58",
          },
        },
      ],
      encoding: "base64",
    })
    .send();

  const employees: EmployeeRecord[] = [];
  for (const { pubkey, account } of accounts) {
    try {
      const encoded = parseBase64RpcAccount(pubkey, account);
      employees.push({
        address: pubkey,
        data: decodeEmployeeAccount(encoded).data,
      });
    } catch (error) {
      // Accounts written by an earlier version of the program don't decode.
      console.warn("Skipping an account that could not be decoded:", pubkey, error);
    }
  }

  return employees.sort((a, b) => a.data.name.localeCompare(b.data.name));
}
