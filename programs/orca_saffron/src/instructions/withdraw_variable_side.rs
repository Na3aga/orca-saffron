use anchor_lang::prelude::InterfaceAccount;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked},
};
use spl_token_2022::extension::StateWithExtensions;

use crate::{
    constants::{FACTORY_SEED, VAULT_SEED},
    errors::VaultError,
    state::{Factory, Vault},
};

pub fn handler(ctx: Context<WithdrawVariableSide>) -> Result<()> {
    require_keys_eq!(
        ctx.accounts.vault.factory,
        ctx.accounts.factory.key(),
        VaultError::Unauthorized
    );

    let variable_key = ctx
        .accounts
        .vault
        .variable_depositor
        .ok_or(VaultError::VariableDepositorNotSet)?;
    require_keys_eq!(
        variable_key,
        ctx.accounts.variable_depositor.key(),
        VaultError::Unauthorized
    );

    require!(
        ctx.accounts.vault.fees_collected,
        VaultError::FeesNotCollected
    );

    require_keys_eq!(
        ctx.accounts.token_mint_a.key(),
        ctx.accounts.vault.token_mint_a,
        VaultError::InvalidPool
    );
    require_keys_eq!(
        ctx.accounts.token_mint_b.key(),
        ctx.accounts.vault.token_mint_b,
        VaultError::InvalidPool
    );

    let vault_id_bytes = ctx.accounts.vault.vault_id.to_le_bytes();
    let bump_seed = [ctx.accounts.vault.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, vault_id_bytes.as_ref(), &bump_seed]];

    let amount_a = ctx.accounts.vault_token_account_a.amount;
    let amount_b = ctx.accounts.vault_token_account_b.amount;

    {
        let mint_a_decimals = StateWithExtensions::<spl_token_2022::state::Mint>::unpack(
            &ctx.accounts.token_mint_a.to_account_info().data.borrow(),
        )?
        .base
        .decimals;
        let mint_b_decimals = StateWithExtensions::<spl_token_2022::state::Mint>::unpack(
            &ctx.accounts.token_mint_b.to_account_info().data.borrow(),
        )?
        .base
        .decimals;

        let reserve_a =
            if ctx.accounts.vault.usdc_is_token_a && !ctx.accounts.vault.fixed_claimed_upfront {
                ctx.accounts.vault.variable_capacity
            } else {
                0
            };
        let reserve_b =
            if !ctx.accounts.vault.usdc_is_token_a && !ctx.accounts.vault.fixed_claimed_upfront {
                ctx.accounts.vault.variable_capacity
            } else {
                0
            };

        let payout_a = amount_a.saturating_sub(reserve_a);
        let payout_b = amount_b.saturating_sub(reserve_b);

        if payout_a > 0 {
            let cpi_accounts = TransferChecked {
                from: ctx.accounts.vault_token_account_a.to_account_info(),
                to: ctx.accounts.variable_token_account_a.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.token_mint_a.to_account_info(),
            };
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    cpi_accounts,
                    signer_seeds,
                ),
                payout_a,
                mint_a_decimals,
            )?;
        }

        if payout_b > 0 {
            let cpi_accounts = TransferChecked {
                from: ctx.accounts.vault_token_account_b.to_account_info(),
                to: ctx.accounts.variable_token_account_b.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.token_mint_b.to_account_info(),
            };
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    cpi_accounts,
                    signer_seeds,
                ),
                payout_b,
                mint_b_decimals,
            )?;
        }
    }

    Ok(())
}

#[derive(Accounts)]
pub struct WithdrawVariableSide<'info> {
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
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub variable_depositor: Signer<'info>,
    #[account(
        init_if_needed,
        payer = variable_depositor,
        associated_token::mint = token_mint_a,
        associated_token::authority = vault,
        associated_token::token_program = token_program,
    )]
    pub vault_token_account_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = variable_depositor,
        associated_token::mint = token_mint_b,
        associated_token::authority = vault,
        associated_token::token_program = token_program,
    )]
    pub vault_token_account_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = variable_depositor,
        associated_token::mint = token_mint_a,
        associated_token::authority = variable_depositor,
        associated_token::token_program = token_program,
    )]
    pub variable_token_account_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = variable_depositor,
        associated_token::mint = token_mint_b,
        associated_token::authority = variable_depositor,
        associated_token::token_program = token_program,
    )]
    pub variable_token_account_b: InterfaceAccount<'info, TokenAccount>,
    pub token_mint_a: InterfaceAccount<'info, Mint>,
    pub token_mint_b: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}
