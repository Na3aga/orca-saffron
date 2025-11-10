use anchor_lang::prelude::*;

#[error_code]
pub enum VaultError {
    #[msg("Invalid vault status for this operation")]
    InvalidVaultStatus,

    #[msg("Lock period has not ended yet")]
    LockPeriodNotEnded,

    #[msg("Unauthorized")]
    Unauthorized,

    #[msg("Invalid Orca position")]
    InvalidOrcaPosition,

    #[msg("Position must be from SOL/USDC pool")]
    InvalidPool,

    #[msg("Position must be full-range")]
    NotFullRange,

    #[msg("Incorrect deposit amount")]
    IncorrectDepositAmount,

    #[msg("Variable side already deposited")]
    VariableAlreadyDeposited,

    #[msg("Fees already collected")]
    FeesAlreadyCollected,

    #[msg("Fees not collected yet")]
    FeesNotCollected,

    #[msg("Already claimed")]
    AlreadyClaimed,

    #[msg("Variable depositor not set")]
    VariableDepositorNotSet,

    #[msg("Upfront payment already claimed")]
    UpfrontAlreadyClaimed,

    #[msg("Numerical overflow")]
    NumericalOverflow,

    #[msg("Unsupported token program")]
    InvalidTokenProgram,
}
