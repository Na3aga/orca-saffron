use anchor_lang::prelude::*;

use crate::{
    constants::{FACTORY_SEED, LOCK_DURATION, VAULT_SEED},
    errors::VaultError,
    orca::Whirlpool,
    state::{Factory, Vault, VaultStatus},
};

pub fn handler(
    ctx: Context<CreateVault>,
    variable_capacity: u64,
    usdc_is_token_a: bool,
) -> Result<()> {
    let factory = &mut ctx.accounts.factory;
    let vault = &mut ctx.accounts.vault;

    require_keys_eq!(
        factory.authority,
        ctx.accounts.creator.key(),
        VaultError::Unauthorized
    );

    let vault_id = factory.vault_count;

    vault.factory = factory.key();
    vault.vault_id = vault_id;
    vault.fixed_side_depositor = Pubkey::default();
    vault.orca_position_mint = Pubkey::default();
    vault.orca_position_token_account = Pubkey::default();
    vault.whirlpool = ctx.accounts.orca_whirlpool.key();
    vault.token_mint_a = ctx.accounts.orca_whirlpool.token_mint_a;
    vault.token_mint_b = ctx.accounts.orca_whirlpool.token_mint_b;
    vault.usdc_is_token_a = usdc_is_token_a;
    vault.variable_capacity = variable_capacity;
    vault.variable_depositor = None;
    vault.lock_start_time = 0;
    vault.lock_duration = LOCK_DURATION;
    vault.status = VaultStatus::Created;
    vault.fixed_claimed_upfront = false;
    vault.total_fees_collected_a = 0;
    vault.total_fees_collected_b = 0;
    vault.fees_collected = false;
    vault.bump = ctx.bumps.vault;
    vault.padding = [0u8; 202];

    factory.vault_count = factory
        .vault_count
        .checked_add(1)
        .ok_or(VaultError::NumericalOverflow)?;

    Ok(())
}

#[derive(Accounts)]
pub struct CreateVault<'info> {
    #[account(
        mut,
        seeds = [FACTORY_SEED],
        bump = factory.bump,
    )]
    pub factory: Box<Account<'info, Factory>>,
    #[account(
        init,
        payer = creator,
        space = Vault::space(),
        seeds = [VAULT_SEED, &factory.vault_count.to_le_bytes()],
        bump
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: Whirlpool account verified via CPI state deserialization
    pub orca_whirlpool: Box<Account<'info, Whirlpool>>,
    pub system_program: Program<'info, System>,
}
