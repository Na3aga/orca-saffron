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

pub fn handler(ctx: Context<ClaimUpfrontPayment>) -> Result<()> {
    let factory_key = ctx.accounts.factory.key();

    {
        let vault = &ctx.accounts.vault;
        require_keys_eq!(vault.factory, factory_key, VaultError::Unauthorized);
        require_keys_eq!(
            vault.fixed_side_depositor,
            ctx.accounts.fixed_depositor.key(),
            VaultError::Unauthorized
        );
        require!(
            matches!(vault.status, VaultStatus::Locked),
            VaultError::InvalidVaultStatus
        );
        require!(
            vault.variable_depositor.is_some(),
            VaultError::VariableDepositorNotSet
        );
        require!(
            !vault.fixed_claimed_upfront,
            VaultError::UpfrontAlreadyClaimed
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
    }

    let amount = ctx.accounts.vault.variable_capacity;
    let decimals = ctx.accounts.usdc_mint.decimals;
    let vault_bump = ctx.accounts.vault.bump;
    let vault_id_bytes = ctx.accounts.vault.vault_id.to_le_bytes();
    let bump_seed = [vault_bump];
    let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, vault_id_bytes.as_ref(), &bump_seed]];

    let transfer_context = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        TransferChecked {
            from: ctx.accounts.vault_usdc.to_account_info(),
            to: ctx.accounts.fixed_depositor_usdc.to_account_info(),
            authority: ctx.accounts.vault.to_account_info(),
            mint: ctx.accounts.usdc_mint.to_account_info(),
        },
        signer_seeds,
    );

    token_interface::transfer_checked(transfer_context, amount, decimals)?;

    let vault = &mut ctx.accounts.vault;
    vault.fixed_claimed_upfront = true;

    Ok(())
}

#[derive(Accounts)]
pub struct ClaimUpfrontPayment<'info> {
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
    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = vault,
        token::token_program = token_program,
    )]
    pub vault_usdc: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = fixed_depositor,
        associated_token::mint = usdc_mint,
        associated_token::authority = fixed_depositor,
        associated_token::token_program = token_program,
    )]
    pub fixed_depositor_usdc: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
