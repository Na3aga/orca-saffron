use anchor_lang::prelude::*;

use crate::{constants::FACTORY_SEED, state::Factory};

pub fn handler(ctx: Context<InitializeFactory>) -> Result<()> {
    let factory = &mut ctx.accounts.factory;

    factory.authority = ctx.accounts.authority.key();
    factory.vault_count = 0;
    factory.bump = ctx.bumps.factory;
    factory.padding = [0u8; 255];

    Ok(())
}

#[derive(Accounts)]
pub struct InitializeFactory<'info> {
    #[account(
        init,
        payer = authority,
        space = Factory::space(),
        seeds = [FACTORY_SEED],
        bump
    )]
    pub factory: Account<'info, Factory>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
