use anchor_lang::prelude::*;

#[account]
pub struct Vault {
    pub factory: Pubkey,
    pub vault_id: u64,
    pub fixed_side_depositor: Pubkey,
    pub orca_position_mint: Pubkey,
    pub orca_position_token_account: Pubkey,
    pub whirlpool: Pubkey,
    pub token_mint_a: Pubkey,
    pub token_mint_b: Pubkey,
    pub usdc_is_token_a: bool,
    pub variable_capacity: u64,
    pub variable_depositor: Option<Pubkey>,
    pub lock_start_time: i64,
    pub lock_duration: i64,
    pub status: VaultStatus,
    pub fixed_claimed_upfront: bool,
    pub total_fees_collected_a: u64,
    pub total_fees_collected_b: u64,
    pub fees_collected: bool,
    pub bump: u8,
    pub padding: [u8; 202],
}

impl Vault {
    pub const LEN: usize = 512;

    pub fn space() -> usize {
        8 + Self::LEN
    }
}

impl Default for Vault {
    fn default() -> Self {
        Self {
            factory: Pubkey::default(),
            vault_id: 0,
            fixed_side_depositor: Pubkey::default(),
            orca_position_mint: Pubkey::default(),
            orca_position_token_account: Pubkey::default(),
            whirlpool: Pubkey::default(),
            token_mint_a: Pubkey::default(),
            token_mint_b: Pubkey::default(),
            usdc_is_token_a: true,
            variable_capacity: 0,
            variable_depositor: None,
            lock_start_time: 0,
            lock_duration: 0,
            status: VaultStatus::Created,
            fixed_claimed_upfront: false,
            total_fees_collected_a: 0,
            total_fees_collected_b: 0,
            fees_collected: false,
            bump: 0,
            padding: [0u8; 202],
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum VaultStatus {
    Created,
    Active,
    Locked,
    Completed,
}
