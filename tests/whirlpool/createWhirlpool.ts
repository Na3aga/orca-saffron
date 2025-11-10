import { Keypair, PublicKey } from '@solana/web3.js';
import { sendTransaction } from '../utils/sendTransaction';
import {
  createConcentratedLiquidityPoolInstructions,
  setWhirlpoolsConfig,
} from '@orca-so/whirlpools';
import {
  createSolanaRpc,
  devnet,
  address,
  createKeyPairSignerFromBytes,
  Address,
} from '@solana/kit';

export const createWhirlpool = async (
  ctx: any,
  whirlpoolConfigPubkey: Address,
  tokenMint0Pubkey: PublicKey,
  tokenMint1Pubkey: PublicKey,
  tickSpacing: number,
  initTickIndex: number,
): Promise<{
  whirlpoolPda: PublicKey;
  whirlpoolConfigPubkey: PublicKey;
}> => {
  const wallet = await createKeyPairSignerFromBytes(ctx.wallet.payer.secretKey);

  // Create Solana RPC using devnet
  const rpc = createSolanaRpc(devnet(ctx.provider.connection.rpcEndpoint));
  await setWhirlpoolsConfig(whirlpoolConfigPubkey);

  console.log('ctx.provider.connection.rpcEndpoint', ctx.provider.connection.rpcEndpoint);
  console.log('rpc', rpc);

  const { poolAddress, instructions, initializationCost } =
    await createConcentratedLiquidityPoolInstructions(
      rpc,
      address(tokenMint0Pubkey.toBase58()),
      address(tokenMint1Pubkey.toBase58()),
      tickSpacing,
      0.01,
      wallet,
    );

  await sendTransaction(ctx.provider.connection, instructions, wallet).catch(error => {
    console.error('❌ Whirlpool creation transaction failed:', error);
    throw error; // Re-throw to stop execution
  });

  const whirlpoolPda = new PublicKey(poolAddress);

  return {
    whirlpoolPda,
    whirlpoolConfigPubkey: new PublicKey(whirlpoolConfigPubkey),
  };
};
