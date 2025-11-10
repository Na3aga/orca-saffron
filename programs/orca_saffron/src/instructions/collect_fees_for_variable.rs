use anchor_lang::prelude::InterfaceAccount;
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};
use whirlpool_cpi::{
    cpi::{
        accounts::{CollectFeesV2, UpdateFeesAndRewards},
        collect_fees_v2, update_fees_and_rewards,
    },
    state::{Position as WhirlpoolPosition, RemainingAccountsInfo, Whirlpool as WhirlpoolState},
    ID as WHIRLPOOL_PROGRAM_ID,
};

use crate::{
    constants::{FACTORY_SEED, VAULT_SEED},
    errors::VaultError,
    state::{Factory, Vault, VaultStatus},
};

pub fn handler(ctx: Context<CollectFeesForVariable>) -> Result<()> {
    let factory_key = ctx.accounts.factory.key();
    let vault = &mut ctx.accounts.vault;

    require_keys_eq!(vault.factory, factory_key, VaultError::Unauthorized);
    require!(
        matches!(vault.status, VaultStatus::Locked | VaultStatus::Completed),
        VaultError::InvalidVaultStatus
    );
    require!(
        vault.variable_depositor.is_some(),
        VaultError::VariableDepositorNotSet
    );
    require_keys_eq!(
        vault.variable_depositor.unwrap(),
        ctx.accounts.variable_depositor.key(),
        VaultError::Unauthorized
    );

    require_keys_eq!(
        vault.whirlpool,
        ctx.accounts.whirlpool.key(),
        VaultError::InvalidPool
    );
    require_keys_eq!(
        vault.orca_position_token_account,
        ctx.accounts.position_token_account.key(),
        VaultError::InvalidOrcaPosition
    );
    require_keys_eq!(
        vault.orca_position_mint,
        ctx.accounts.position.position_mint,
        VaultError::InvalidOrcaPosition
    );
    require_keys_eq!(
        vault.token_mint_a,
        ctx.accounts.token_mint_a.key(),
        VaultError::InvalidPool
    );
    require_keys_eq!(
        vault.token_mint_b,
        ctx.accounts.token_mint_b.key(),
        VaultError::InvalidPool
    );

    update_fees_and_rewards(CpiContext::new(
        ctx.accounts.whirlpool_program.to_account_info(),
        UpdateFeesAndRewards {
            whirlpool: ctx.accounts.whirlpool.to_account_info(),
            position: ctx.accounts.position.to_account_info(),
            tick_array_lower: ctx.accounts.tick_array_lower.to_account_info(),
            tick_array_upper: ctx.accounts.tick_array_upper.to_account_info(),
        },
    ))?;

    let before_a = ctx.accounts.vault_token_account_a.amount;
    let before_b = ctx.accounts.vault_token_account_b.amount;

    let vault_id_bytes = vault.vault_id.to_le_bytes();
    let bump_seed = [vault.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, vault_id_bytes.as_ref(), &bump_seed]];

    let cpi_accounts = CollectFeesV2 {
        whirlpool: ctx.accounts.whirlpool.to_account_info(),
        position_authority: vault.to_account_info(),
        position: ctx.accounts.position.to_account_info(),
        position_token_account: ctx.accounts.position_token_account.to_account_info(),
        token_mint_a: ctx.accounts.token_mint_a.to_account_info(),
        token_mint_b: ctx.accounts.token_mint_b.to_account_info(),
        token_owner_account_a: ctx.accounts.vault_token_account_a.to_account_info(),
        token_vault_a: ctx.accounts.whirlpool_token_vault_a.to_account_info(),
        token_owner_account_b: ctx.accounts.vault_token_account_b.to_account_info(),
        token_vault_b: ctx.accounts.whirlpool_token_vault_b.to_account_info(),
        token_program_a: ctx.accounts.token_program_a.to_account_info(),
        token_program_b: ctx.accounts.token_program_b.to_account_info(),
        memo_program: ctx.accounts.memo_program.to_account_info(),
    };

    msg!("Collecting Whirlpool fees for vault {}", vault.key());
    let remaining_accounts_info = RemainingAccountsInfo { slices: vec![] };

    collect_fees_v2(
        CpiContext::new_with_signer(
            ctx.accounts.whirlpool_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        ),
        Some(remaining_accounts_info),
    )?;

    ctx.accounts.vault_token_account_a.reload()?;
    ctx.accounts.vault_token_account_b.reload()?;

    let collected_a = ctx
        .accounts
        .vault_token_account_a
        .amount
        .checked_sub(before_a)
        .ok_or(VaultError::NumericalOverflow)?;
    let collected_b = ctx
        .accounts
        .vault_token_account_b
        .amount
        .checked_sub(before_b)
        .ok_or(VaultError::NumericalOverflow)?;

    msg!(
        "Collected fees: token_a={}, token_b={}",
        collected_a,
        collected_b
    );

    vault.total_fees_collected_a = vault
        .total_fees_collected_a
        .checked_add(collected_a)
        .ok_or(VaultError::NumericalOverflow)?;
    vault.total_fees_collected_b = vault
        .total_fees_collected_b
        .checked_add(collected_b)
        .ok_or(VaultError::NumericalOverflow)?;
    vault.fees_collected = true;

    Ok(())
}

#[derive(Accounts)]
pub struct CollectFeesForVariable<'info> {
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
        constraint = vault.whirlpool == whirlpool.key() @ VaultError::InvalidPool,
        constraint = vault.orca_position_token_account == position_token_account.key() @ VaultError::InvalidOrcaPosition,
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub whirlpool: Box<Account<'info, WhirlpoolState>>,
    #[account(mut)]
    pub position: Box<Account<'info, WhirlpoolPosition>>,
    /// CHECK: tick array is validated against whirlpool and position tick indices in CPI
    #[account(mut)]
    pub tick_array_lower: AccountInfo<'info>,
    /// CHECK: tick array is validated against whirlpool and position tick indices in CPI
    #[account(mut)]
    pub tick_array_upper: AccountInfo<'info>,
    #[account(mut)]
    pub position_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub variable_depositor: Signer<'info>,
    pub token_mint_a: Box<InterfaceAccount<'info, Mint>>,
    pub token_mint_b: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        constraint = vault_token_account_a.mint == token_mint_a.key() @ VaultError::InvalidPool,
        constraint = vault_token_account_a.owner == vault.key() @ VaultError::Unauthorized,
    )]
    pub vault_token_account_a: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = vault_token_account_b.mint == token_mint_b.key() @ VaultError::InvalidPool,
        constraint = vault_token_account_b.owner == vault.key() @ VaultError::Unauthorized,
    )]
    pub vault_token_account_b: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = whirlpool.token_vault_a)]
    pub whirlpool_token_vault_a: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = whirlpool.token_vault_b)]
    pub whirlpool_token_vault_b: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    /// CHECK: Memo program is only proxied to the Whirlpool CPI
    pub memo_program: UncheckedAccount<'info>,
    /// CHECK: Whirlpool program ID is compared against the known CPI target
    #[account(address = WHIRLPOOL_PROGRAM_ID)]
    pub whirlpool_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
