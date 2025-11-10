use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::{FACTORY_SEED, MAX_TICK_INDEX, MIN_TICK_INDEX, POSITION_VAULT_SEED, VAULT_SEED},
    errors::VaultError,
    orca::{Position, Whirlpool},
    state::{Factory, Vault, VaultStatus},
};

pub fn handler(ctx: Context<DepositFixedSide>) -> Result<()> {
    let vault = &mut ctx.accounts.vault;

    require_keys_eq!(
        vault.factory,
        ctx.accounts.factory.key(),
        VaultError::Unauthorized
    );
    require!(
        matches!(vault.status, VaultStatus::Created),
        VaultError::InvalidVaultStatus
    );
    require_keys_eq!(
        vault.fixed_side_depositor,
        Pubkey::default(),
        VaultError::Unauthorized
    );

    require_keys_eq!(
        ctx.accounts.orca_position.position_mint,
        ctx.accounts.position_mint.key(),
        VaultError::InvalidOrcaPosition
    );
    require_keys_eq!(
        ctx.accounts.orca_position.whirlpool,
        ctx.accounts.orca_whirlpool.key(),
        VaultError::InvalidOrcaPosition
    );
    require_keys_eq!(
        vault.whirlpool,
        ctx.accounts.orca_whirlpool.key(),
        VaultError::InvalidPool
    );
    require_keys_eq!(
        vault.token_mint_a,
        ctx.accounts.orca_whirlpool.token_mint_a,
        VaultError::InvalidPool
    );
    require_keys_eq!(
        vault.token_mint_b,
        ctx.accounts.orca_whirlpool.token_mint_b,
        VaultError::InvalidPool
    );
    require!(
        ctx.accounts.orca_position.liquidity > 0,
        VaultError::InvalidOrcaPosition
    );

    require!(
        is_full_range_position(
            ctx.accounts.orca_position.tick_lower_index,
            ctx.accounts.orca_position.tick_upper_index,
            ctx.accounts.orca_whirlpool.tick_spacing,
        ),
        VaultError::NotFullRange
    );

    let transfer_context = CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        TransferChecked {
            from: ctx.accounts.position_token_account.to_account_info(),
            to: ctx.accounts.vault_position_token_account.to_account_info(),
            authority: ctx.accounts.fixed_depositor.to_account_info(),
            mint: ctx.accounts.position_mint.to_account_info(),
        },
    );

    token_interface::transfer_checked(transfer_context, 1, ctx.accounts.position_mint.decimals)?;

    vault.fixed_side_depositor = ctx.accounts.fixed_depositor.key();
    vault.orca_position_mint = ctx.accounts.position_mint.key();
    vault.orca_position_token_account = ctx.accounts.vault_position_token_account.key();
    vault.status = VaultStatus::Active;

    Ok(())
}

pub fn is_full_range_position(lower_tick: i32, upper_tick: i32, tick_spacing: u16) -> bool {
    let spacing = tick_spacing as i32;
    let min_tick = (MIN_TICK_INDEX / spacing) * spacing;
    let max_tick = (MAX_TICK_INDEX / spacing) * spacing;

    lower_tick == min_tick && upper_tick == max_tick
}

#[derive(Accounts)]
pub struct DepositFixedSide<'info> {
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
    pub fixed_depositor: Signer<'info>,
    pub position_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        constraint = position_token_account.mint == position_mint.key(),
        constraint = position_token_account.owner == fixed_depositor.key(),
    )]
    pub position_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = fixed_depositor,
        seeds = [position_mint.key().as_ref(), POSITION_VAULT_SEED.as_bytes()],
        bump,
        token::mint = position_mint,
        token::authority = vault,
        token::token_program = token_program,
    )]
    pub vault_position_token_account: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Orca position account deserialized in handler
    pub orca_position: Box<Account<'info, Position>>,
    /// CHECK: Orca whirlpool account deserialized in handler
    pub orca_whirlpool: Box<Account<'info, Whirlpool>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}
