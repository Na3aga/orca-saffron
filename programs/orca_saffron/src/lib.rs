use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod instructions;
pub mod orca;
pub mod state;

pub use instructions::claim_upfront_payment::ClaimUpfrontPayment;
pub(crate) use instructions::claim_upfront_payment::__client_accounts_claim_upfront_payment;
pub use instructions::collect_fees_for_variable::CollectFeesForVariable;
pub(crate) use instructions::collect_fees_for_variable::__client_accounts_collect_fees_for_variable;
pub use instructions::create_vault::CreateVault;
pub(crate) use instructions::create_vault::__client_accounts_create_vault;
pub use instructions::deposit_fixed_side::DepositFixedSide;
pub(crate) use instructions::deposit_fixed_side::__client_accounts_deposit_fixed_side;
pub use instructions::deposit_variable_side::DepositVariableSide;
pub(crate) use instructions::deposit_variable_side::__client_accounts_deposit_variable_side;
pub use instructions::initialize_factory::InitializeFactory;
pub(crate) use instructions::initialize_factory::__client_accounts_initialize_factory;
pub use instructions::withdraw_fixed_side::WithdrawFixedSide;
pub(crate) use instructions::withdraw_fixed_side::__client_accounts_withdraw_fixed_side;
pub use instructions::withdraw_variable_side::WithdrawVariableSide;
pub(crate) use instructions::withdraw_variable_side::__client_accounts_withdraw_variable_side;

declare_id!("9FHie4jXPsXLsnF7SrLzcPFyJAXYayrFNY8MHcB9cLCx");

#[program]
pub mod orca_saffron {
    use super::*;

    pub fn initialize_factory(ctx: Context<InitializeFactory>) -> Result<()> {
        instructions::initialize_factory::handler(ctx)
    }

    pub fn create_vault(
        ctx: Context<CreateVault>,
        variable_capacity: u64,
        usdc_is_token_a: bool,
    ) -> Result<()> {
        instructions::create_vault::handler(ctx, variable_capacity, usdc_is_token_a)
    }

    pub fn deposit_fixed_side(ctx: Context<DepositFixedSide>) -> Result<()> {
        instructions::deposit_fixed_side::handler(ctx)
    }

    pub fn deposit_variable_side(ctx: Context<DepositVariableSide>) -> Result<()> {
        instructions::deposit_variable_side::handler(ctx)
    }

    pub fn claim_upfront_payment(ctx: Context<ClaimUpfrontPayment>) -> Result<()> {
        instructions::claim_upfront_payment::handler(ctx)
    }

    pub fn withdraw_fixed_side(ctx: Context<WithdrawFixedSide>) -> Result<()> {
        instructions::withdraw_fixed_side::handler(ctx)
    }

    pub fn collect_fees_for_variable(ctx: Context<CollectFeesForVariable>) -> Result<()> {
        instructions::collect_fees_for_variable::handler(ctx)
    }

    pub fn withdraw_variable_side(ctx: Context<WithdrawVariableSide>) -> Result<()> {
        instructions::withdraw_variable_side::handler(ctx)
    }
}
