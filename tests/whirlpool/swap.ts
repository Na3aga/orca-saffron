import { swapInstructions, setWhirlpoolsConfig } from '@orca-so/whirlpools';
import {
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  type Address,
  type KeyPairSigner,
} from '@solana/kit';
import { Connection, PublicKey } from '@solana/web3.js';

import { sendTransaction } from '../utils/sendTransaction';

export type SwapResult = {
  tokenEstOut: bigint;
  tokenIn: bigint;
  tokenMinOut: bigint;
  tradeFee: bigint;
};

export const buildWalletSigner = async (secretKey: Uint8Array): Promise<KeyPairSigner> => {
  return createKeyPairSignerFromBytes(secretKey);
};

export const performSwap = async (
  wallet: KeyPairSigner,
  whirlpoolConfig: Address,
  whirlpool: PublicKey,
  inputAmount: bigint,
  mint: Address,
  endpoint: string,
  slippageBps: number = 1_000,
): Promise<SwapResult> => {
  const rpc = createSolanaRpc(endpoint);
  const connection = new Connection(endpoint, 'confirmed');

  await setWhirlpoolsConfig(whirlpoolConfig);

  const whirlpoolAddress = address(whirlpool.toBase58());
  const { instructions, quote } = await swapInstructions(
    rpc,
    { inputAmount, mint },
    whirlpoolAddress,
    slippageBps,
    wallet,
  );

  console.log('Performing swap', {
    mint: mint.toString(),
    inputAmount: inputAmount.toString(),
    tokenEstOut: quote.tokenEstOut.toString(),
    tradeFee: quote.tradeFee.toString(),
  });

  await sendTransaction(connection, instructions, wallet);

  return {
    tokenEstOut: quote.tokenEstOut,
    tokenIn: quote.tokenIn,
    tokenMinOut: quote.tokenMinOut,
    tradeFee: quote.tradeFee,
  };
};
