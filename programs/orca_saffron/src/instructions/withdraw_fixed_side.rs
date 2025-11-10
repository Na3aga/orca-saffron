use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::{FACTORY_SEED, VAULT_SEED},
    errors::VaultError,
    state::{Factory, Vault, VaultStatus},
};

pub fn handler(ctx: Context<WithdrawFixedSide>) -> Result<()> {
    let factory_key = ctx.accounts.factory.key();
    require_keys_eq!(
        ctx.accounts.vault.factory,
        factory_key,
        VaultError::Unauthorized
    );
    require!(
        matches!(ctx.accounts.vault.status, VaultStatus::Locked),
        VaultError::InvalidVaultStatus
    );
    require_keys_eq!(
        ctx.accounts.vault.fixed_side_depositor,
        ctx.accounts.fixed_depositor.key(),
        VaultError::Unauthorized
    );

    let clock = Clock::get()?;
    let unlock_time = ctx
        .accounts
        .vault
        .lock_start_time
        .checked_add(ctx.accounts.vault.lock_duration)
        .ok_or(VaultError::NumericalOverflow)?;
    require!(
        clock.unix_timestamp >= unlock_time,
        VaultError::LockPeriodNotEnded
    );

    let vault_id_bytes = ctx.accounts.vault.vault_id.to_le_bytes();
    let bump_bytes = [ctx.accounts.vault.bump];
    let seeds: [&[u8]; 3] = [
        crate::constants::VAULT_SEED,
        vault_id_bytes.as_ref(),
        bump_bytes.as_ref(),
    ];

    let token_program = ctx.accounts.token_program.to_account_info();
    let cpi_accounts = TransferChecked {
        from: ctx.accounts.vault_position_token_account.to_account_info(),
        to: ctx
            .accounts
            .depositor_position_token_account
            .to_account_info(),
        authority: ctx.accounts.vault.to_account_info(),
        mint: ctx.accounts.position_mint.to_account_info(),
    };

    token_interface::transfer_checked(
        CpiContext::new_with_signer(token_program, cpi_accounts, &[&seeds]),
        1,
        ctx.accounts.position_mint.decimals,
    )?;

    let vault = &mut ctx.accounts.vault;
    vault.status = VaultStatus::Completed;

    Ok(())
}

#[derive(Accounts)]
pub struct WithdrawFixedSide<'info> {
    #[account(
        seeds = [FACTORY_SEED],
        bump = factory.bump,
    )]
    pub factory: Box<Account<'info, Factory>>,
    #[account(
        mut,
        seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()],
        bump = vault.bump,
        has_one = factory @ VaultError::Unauthorized,
        constraint = vault.orca_position_mint == position_mint.key() @ VaultError::InvalidOrcaPosition,
        constraint = vault.orca_position_token_account == vault_position_token_account.key() @ VaultError::InvalidOrcaPosition,
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub fixed_depositor: Signer<'info>,
    pub position_mint: InterfaceAccount<'info, Mint>,
    #[account(mut)]
    pub vault_position_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor_position_token_account.mint == position_mint.key(),
        constraint = depositor_position_token_account.owner == fixed_depositor.key(),
    )]
    pub depositor_position_token_account: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}
