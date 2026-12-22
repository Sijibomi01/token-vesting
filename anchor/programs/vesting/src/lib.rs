use anchor_lang::prelude::*;
use anchor_spl::{associated_token::AssociatedToken, token_interface::*};

declare_id!("EfARhmvRtpzbuGCBHBtnFxLtYFbH2FnBcKKmKVg31Ucs");

#[program]
pub mod vesting {
    use anchor_spl::token_interface;

    use super::*;

    pub fn create_vesting_account(
        ctx: Context<CreateVestingAccount>,
        company_name: String,
    ) -> Result<()> {
        (*ctx.accounts.vesting_account) = VestingAccount {
            owner: ctx.accounts.signer.key(),
            mint: ctx.accounts.mint.key(),
            treasury_token_account: ctx.accounts.treasury_token_account.key(),
            company_name,
            treasury_bump: ctx.bumps.treasury_token_account,
            bump: ctx.bumps.vesting_account,
        };
        Ok(())
    }

    pub fn create_employee_account(
        ctx: Context<CreateEmployeeAccount>,
        start_time: i64,
        end_time: i64,
        cliff_time: i64,
        total_amount: u64,
        total_withdrawn: u64,
        name: String,
    ) -> Result<()> {
        validate_schedule(start_time, cliff_time, end_time)?;
        require!(total_amount > 0, ErrorCode::InvalidAmount);
        // Kept as an argument so existing clients still work, but a new schedule
        // cannot start with tokens already withdrawn.
        require!(total_withdrawn == 0, ErrorCode::InvalidAmount);

        (*ctx.accounts.employee_account) = EmployeeAccount {
            beneficiary: ctx.accounts.beneficiary.key(),
            start_time,
            end_time,
            cliff_time,
            vesting_account: ctx.accounts.vesting_account.key(),
            total_amount,
            total_withdrawn,
            name,
            bump: ctx.bumps.employee_account,
        };
        Ok(())
    }

    pub fn claim_tokens(ctx: Context<ClaimTokens>, _company_name: String) -> Result<()> {
        let employee_account = &mut ctx.accounts.employee_account;

        let now = Clock::get()?.unix_timestamp;
        if now < employee_account.cliff_time {
            return Err(ErrorCode::ClaimNotAvailableYet.into());
        }

        let vested_amount = vested_amount(
            employee_account.total_amount,
            employee_account.start_time,
            employee_account.end_time,
            now,
        )?;

        let claimable_amount = vested_amount.saturating_sub(employee_account.total_withdrawn);
        if claimable_amount == 0 {
            return Err(ErrorCode::NoTokensToClaim.into());
        }

        //Transfer
        let transfer_cpi_accounts = TransferChecked {
            from: ctx.accounts.treasury_token_account.to_account_info(),
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.employee_token_account.to_account_info(),
            authority: ctx.accounts.treasury_token_account.to_account_info(),
        };
        let transfer_cpi_program = ctx.accounts.token_program.to_account_info();

        let signer_seeds: &[&[&[u8]]] = &[&[
            b"vesting_treasury",
            ctx.accounts.vesting_account.company_name.as_ref(),
            &[ctx.accounts.vesting_account.treasury_bump],
        ]];
        let cpi_context =
            CpiContext::new(transfer_cpi_program, transfer_cpi_accounts).with_signer(signer_seeds);
        let decimals = ctx.accounts.mint.decimals;
        token_interface::transfer_checked(cpi_context, claimable_amount, decimals)?;

        employee_account.total_withdrawn += claimable_amount;

        Ok(())
    }
}

/// The cliff must fall within a vesting period that has a positive length.
fn validate_schedule(start: i64, cliff: i64, end: i64) -> Result<()> {
    require!(start < end, ErrorCode::InvalidVestingPeriod);
    require!(
        start <= cliff && cliff <= end,
        ErrorCode::InvalidVestingPeriod
    );
    Ok(())
}

/// Tokens vested at `now`, growing linearly from `start` to `end`.
fn vested_amount(total: u64, start: i64, end: i64, now: i64) -> Result<u64> {
    require!(start < end, ErrorCode::InvalidVestingPeriod);
    if now <= start {
        return Ok(0);
    }
    if now >= end {
        return Ok(total);
    }
    // 128-bit arithmetic, because total * elapsed can exceed u64 for ordinary
    // token amounts and would block claims until the period ended.
    let elapsed = (now as i128 - start as i128) as u128;
    let duration = (end as i128 - start as i128) as u128;
    let vested = total as u128 * elapsed / duration;
    u64::try_from(vested).map_err(|_| error!(ErrorCode::CalculationOverflow))
}

//Vesting Account
#[derive(Accounts)]
#[instruction(company_name: String)]
pub struct CreateVestingAccount<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(
        init,
        payer = signer,
        seeds = [company_name.as_ref()],
        space = 8 + VestingAccount::INIT_SPACE,
        bump
    )]
    pub vesting_account: Account<'info, VestingAccount>,
    pub mint: InterfaceAccount<'info, Mint>,

    #[account(
        init,
        token::mint = mint,
        token::authority = treasury_token_account,
        payer = signer,
        seeds = [ b"vesting_treasury", company_name.as_bytes(),],
        bump
    )]
    pub treasury_token_account: InterfaceAccount<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Interface<'info, TokenInterface>,
}

//Employee Account
#[derive(Accounts)]
pub struct CreateEmployeeAccount<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub beneficiary: SystemAccount<'info>,

    #[account(has_one = owner)]
    pub vesting_account: Account<'info, VestingAccount>,

    #[account(
        init,
        space = 8 + EmployeeAccount::INIT_SPACE,
        payer = owner,
        seeds = [ b"emplyee_vesting", 
        beneficiary.key().as_ref(), vesting_account.key().as_ref()],
        bump
    )]
    pub employee_account: Account<'info, EmployeeAccount>,
    pub system_program: Program<'info, System>,
}

//Claim Tokens
#[derive(Accounts)]
#[instruction(company_name: String)]
pub struct ClaimTokens<'info> {
    #[account(mut)]
    pub beneficiary: Signer<'info>,
    #[account(
        mut,
        seeds = [ b"emplyee_vesting", 
        beneficiary.key().as_ref(), vesting_account.key().as_ref()],
        bump = employee_account.bump,
        has_one = beneficiary,
        has_one = vesting_account,
    )]
    pub employee_account: Account<'info, EmployeeAccount>,

    //Ensure Vesting Account is passed
    #[account(
        mut,
        seeds = [company_name.as_ref()],
        bump = vesting_account.bump,
        has_one = treasury_token_account,
        has_one = mint,
    )]
    pub vesting_account: Account<'info, VestingAccount>,
    pub mint: InterfaceAccount<'info, Mint>,

    #[account(mut)]
    pub treasury_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = beneficiary,
        associated_token::mint = mint,
        associated_token::authority = beneficiary,
        associated_token::token_program = token_program,
    )]
    pub employee_token_account: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct VestingAccount {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub treasury_token_account: Pubkey,
    #[max_len(50)]
    pub company_name: String,
    pub treasury_bump: u8,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct EmployeeAccount {
    pub beneficiary: Pubkey,
    pub start_time: i64,
    pub end_time: i64,
    pub cliff_time: i64,
    pub vesting_account: Pubkey,
    pub total_amount: u64,
    pub total_withdrawn: u64,
    #[max_len(50)]
    pub name: String,
    pub bump: u8,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Claim not available yet")]
    ClaimNotAvailableYet,
    #[msg("Invalid vesting period")]
    InvalidVestingPeriod,
    #[msg("Calculation overflow")]
    CalculationOverflow,
    #[msg("No tokens to claim")]
    NoTokensToClaim,
    #[msg("The amount must be above zero, with nothing withdrawn yet")]
    InvalidAmount,
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 86_400;

    #[test]
    fn nothing_is_vested_at_or_before_the_start() {
        assert_eq!(vested_amount(1_000, 100, 200, 50).unwrap(), 0);
        assert_eq!(vested_amount(1_000, 100, 200, 100).unwrap(), 0);
    }

    #[test]
    fn vests_linearly_and_rounds_down() {
        assert_eq!(vested_amount(1_000, 0, 100, 25).unwrap(), 250);
        assert_eq!(vested_amount(10, 0, 3, 1).unwrap(), 3);
    }

    #[test]
    fn everything_is_vested_from_the_end() {
        assert_eq!(vested_amount(1_000, 0, 100, 100).unwrap(), 1_000);
        assert_eq!(vested_amount(1_000, 0, 100, 5_000).unwrap(), 1_000);
    }

    #[test]
    fn large_amounts_do_not_overflow() {
        let year = 365 * DAY;
        let half = vested_amount(u64::MAX, 0, 2 * year, year).unwrap();
        assert_eq!(half, u64::MAX / 2);
    }

    #[test]
    fn accepts_a_cliff_within_the_period() {
        assert!(validate_schedule(0, 0, 100).is_ok());
        assert!(validate_schedule(0, 50, 100).is_ok());
        assert!(validate_schedule(0, 100, 100).is_ok());
    }

    #[test]
    fn rejects_impossible_schedules() {
        assert!(validate_schedule(100, 100, 100).is_err());
        assert!(validate_schedule(200, 150, 100).is_err());
        assert!(validate_schedule(100, 50, 200).is_err());
        assert!(validate_schedule(100, 250, 200).is_err());
    }
}
