import { Keypair, PublicKey } from '@solana/web3.js';
import { PDAUtil, WhirlpoolIx } from '@orca-so/whirlpools-sdk';
import { TransactionBuilder } from '@orca-so/common-sdk';
import { sendTransaction } from '../utils/transaction_sender';
import { waitForAccountInitialization } from '../utils/waitForConfirmation';

export async function initializeWhirlpoolConfigs(
  ctx: any,
  whirlpoolConfigKeypair: Keypair,
  feeAuthorityPubkey: PublicKey,
  collectProtocolFeesAuthorityPubkey: PublicKey,
  rewardEmissionsSuperAuthorityPubkey: PublicKey,
  defaultProtocolFeeRatePer10000: number,
  tickSpacing: number,
  defaultFeeRatePer1000000: number,
): Promise<{
  whirlpoolsConfigPubkey: PublicKey;
  whirlpoolsConfigExtensionPda: PublicKey;
  feeTierPda: PublicKey;
}> {
  const connection = ctx.connection;

  // Force the connection to use 'confirmed' commitment
  if (!connection.commitment || connection.commitment === 'processed') {
    Object.defineProperty(connection, 'commitment', { value: 'confirmed' });
  }

  const builderInitWhirlpoolsConfig = new TransactionBuilder(connection, ctx.wallet);
  builderInitWhirlpoolsConfig.addInstruction(
    WhirlpoolIx.initializeConfigIx(ctx.program, {
      whirlpoolsConfigKeypair: whirlpoolConfigKeypair,
      funder: ctx.wallet.publicKey,
      feeAuthority: feeAuthorityPubkey,
      collectProtocolFeesAuthority: collectProtocolFeesAuthorityPubkey,
      rewardEmissionsSuperAuthority: rewardEmissionsSuperAuthorityPubkey,
      defaultProtocolFeeRate: defaultProtocolFeeRatePer10000,
    }),
  );

  const landedInitWhirlpoolsConfig = await sendTransaction(builderInitWhirlpoolsConfig);
  if (!landedInitWhirlpoolsConfig) {
    throw new Error('WhirlpoolsConfig initialization failed');
  }

  const whirlpoolsConfigPubkey = whirlpoolConfigKeypair.publicKey;

  if (!(await waitForAccountInitialization(connection, whirlpoolsConfigPubkey, 10000))) {
    throw new Error('Failed to confirm WhirlpoolsConfig initialization');
  }

  // Initialize WhirlpoolsConfigExtension
  const whirlpoolsConfigExtensionPda = PDAUtil.getConfigExtension(
    ctx.program.programId,
    whirlpoolsConfigPubkey,
  );

  const whirlpoolsConfigAfterInit = await ctx.fetcher.getConfig(whirlpoolsConfigPubkey);

  if (!whirlpoolsConfigAfterInit) {
    throw new Error('whirlpoolsConfig not found');
  }

  // Skip fee authority check for localnet testing
  // In production, verify: whirlpoolsConfigAfterInit.feeAuthority.equals(ctx.wallet.publicKey)

  console.log({
    whirlpoolsConfigPubkey,
    whirlpoolsConfigExtensionPda,
    feeAuthority: whirlpoolsConfigAfterInit.feeAuthority,
    funder: ctx.wallet.publicKey,
  });
  console.log('Wallet balance:', await connection.getBalance(ctx.wallet.publicKey));
  const builderInitWhirlpoolsConfigExtension = new TransactionBuilder(connection, ctx.wallet);
  builderInitWhirlpoolsConfigExtension.addInstruction(
    WhirlpoolIx.initializeConfigExtensionIx(ctx.program, {
      whirlpoolsConfig: whirlpoolsConfigPubkey,
      whirlpoolsConfigExtensionPda: whirlpoolsConfigExtensionPda,
      feeAuthority: whirlpoolsConfigAfterInit.feeAuthority,
      funder: ctx.wallet.publicKey,
    }),
  );

  const landedInitWhirlpoolsConfigExtension = await sendTransaction(
    builderInitWhirlpoolsConfigExtension,
  );
  if (!landedInitWhirlpoolsConfigExtension) {
    throw new Error('WhirlpoolsConfigExtension initialization failed');
  }

  const isConfigExtensionReady = await waitForAccountInitialization(
    connection,
    whirlpoolsConfigExtensionPda.publicKey,
    10000,
  );

  if (!isConfigExtensionReady) {
    throw new Error('Failed to confirm WhirlpoolsConfigExtension initialization');
  }

  // Initialize FeeTier
  const feeTierPda = PDAUtil.getFeeTier(ctx.program.programId, whirlpoolsConfigPubkey, tickSpacing);

  const whirlpoolsConfigAfterExtension = await ctx.fetcher.getConfig(whirlpoolsConfigPubkey);

  if (!whirlpoolsConfigAfterExtension) {
    throw new Error('whirlpoolsConfig not found');
  }

  // Skip fee authority check for localnet testing
  // In production, verify: whirlpoolsConfigAfterExtension.feeAuthority.equals(ctx.wallet.publicKey)

  const builderInitFeeTier = new TransactionBuilder(connection, ctx.wallet);
  builderInitFeeTier.addInstruction(
    WhirlpoolIx.initializeFeeTierIx(ctx.program, {
      feeTierPda: feeTierPda,
      funder: ctx.wallet.publicKey,
      whirlpoolsConfig: whirlpoolsConfigPubkey,
      feeAuthority: whirlpoolsConfigAfterExtension.feeAuthority,
      tickSpacing,
      defaultFeeRate: defaultFeeRatePer1000000,
    }),
  );

  const landedInitFeeTier = await sendTransaction(builderInitFeeTier);
  if (!landedInitFeeTier) {
    throw new Error('FeeTier initialization failed');
  }

  return {
    whirlpoolsConfigPubkey,
    whirlpoolsConfigExtensionPda: whirlpoolsConfigExtensionPda.publicKey,
    feeTierPda: feeTierPda.publicKey,
  };
}
