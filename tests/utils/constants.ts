import { PublicKey } from '@solana/web3.js';

// Whirlpool configuration
export const feeAuthorityPubkey = new PublicKey('HQtN68sDjRTUFZtSLg7NJ76NDrUt2mTXRuck27YX9Lp9');
export const collectProtocolFeesAuthorityPubkey = new PublicKey(
  'HQtN68sDjRTUFZtSLg7NJ76NDrUt2mTXRuck27YX9Lp9',
);
export const rewardEmissionsSuperAuthorityPubkey = new PublicKey(
  'HQtN68sDjRTUFZtSLg7NJ76NDrUt2mTXRuck27YX9Lp9',
);

export const tickSpacing = 64;
export const defaultProtocolFeeRatePer10000 = 300; // 3%
export const defaultFeeRatePer1000000 = 3000; // 0.3%
export const initTickIndex = 0;

// Time constants
export const SECONDS_PER_DAY = 86400;
export const DAYS_PER_YEAR = 365;

// Vault constants
export const LOCK_DURATION = 300; // 5 minutes in seconds
export const INITIAL_POSITION_LIQUIDITY = BigInt(50_000_000);
export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;

// Test amounts
export const VAULT_CAPACITY_USDC = 1_000_000; // 1 USDC in lamports (6 decimals)
export const WHIRLPOOL_TOKEN_MINT_AMOUNT = 1_000_000_000_000;
export const PAYER_USDC_MINT_AMOUNT = 1_000_000_000_000;

export const TOKEN_A_SWAP_DIVISOR = BigInt(4); // 25% of token A balance
export const TOKEN_B_SWAP_DIVISOR = BigInt(4); // 25% of token B balance
