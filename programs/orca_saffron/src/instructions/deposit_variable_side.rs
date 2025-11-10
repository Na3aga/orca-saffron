use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked},
};

use crate::{
    constants::{FACTORY_SEED, VAULT_SEED},
    errors::VaultError,
    state::{Factory, Vault, VaultStatus},
};

pub fn handler(ctx: Context<DepositVariableSide>) -> Result<()> {
    let vault = &mut ctx.accounts.vault;

    require_keys_eq!(
        vault.factory,
        ctx.accounts.factory.key(),
        VaultError::Unauthorized
    );
    require!(
        matches!(vault.status, VaultStatus::Active),
        VaultError::InvalidVaultStatus
    );
    if vault.usdc_is_token_a {
        require_keys_eq!(
            ctx.accounts.usdc_mint.key(),
            vault.token_mint_a,
            VaultError::InvalidPool
        );
    } else {
        require_keys_eq!(
            ctx.accounts.usdc_mint.key(),
            vault.token_mint_b,
            VaultError::InvalidPool
        );
    }
    require!(
        vault.variable_depositor.is_none(),
        VaultError::VariableAlreadyDeposited
    );

    let amount = vault.variable_capacity;

    let transfer_context = CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        TransferChecked {
            from: ctx.accounts.depositor_usdc.to_account_info(),
            to: ctx.accounts.vault_usdc.to_account_info(),
            authority: ctx.accounts.variable_depositor.to_account_info(),
            mint: ctx.accounts.usdc_mint.to_account_info(),
        },
    );

    token_interface::transfer_checked(transfer_context, amount, ctx.accounts.usdc_mint.decimals)?;

    vault.variable_depositor = Some(ctx.accounts.variable_depositor.key());
    vault.lock_start_time = Clock::get()?.unix_timestamp;
    vault.status = VaultStatus::Locked;

    Ok(())
}

#[derive(Accounts)]
pub struct DepositVariableSide<'info> {
    #[account(
        mut,
        seeds = [FACTORY_SEED],
        bump = factory.bump,
    )]
    pub factory: Box<Account<'info, Factory>>,
    #[account(
        mut,
        seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()],
        bump = vault.bump,
        has_one = factory @ VaultError::Unauthorized,
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub variable_depositor: Signer<'info>,
    #[account(
        mut,
        constraint = depositor_usdc.mint == usdc_mint.key(),
        constraint = depositor_usdc.owner == variable_depositor.key(),
    )]
    pub depositor_usdc: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = variable_depositor,
        associated_token::mint = usdc_mint,
        associated_token::authority = vault,
        associated_token::token_program = token_program,
    )]
    pub vault_usdc: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
