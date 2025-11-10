use anchor_lang::prelude::*;

#[account]
pub struct Factory {
    pub authority: Pubkey,
    pub vault_count: u64,
    pub bump: u8,
    pub padding: [u8; 255],
}

impl Factory {
    pub const LEN: usize = 32 + 8 + 1 + 255;

    pub fn space() -> usize {
        8 + Self::LEN
    }
}

impl Default for Factory {
    fn default() -> Self {
        Self {
            authority: Pubkey::default(),
            vault_count: 0,
            bump: 0,
            padding: [0u8; 255],
        }
    }
}
