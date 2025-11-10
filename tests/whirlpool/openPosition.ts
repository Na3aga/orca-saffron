import { PublicKey, Transaction } from '@solana/web3.js';
import {
  openFullRangePositionInstructions,
  openPositionInstructions,
  setWhirlpoolsConfig,
} from '@orca-so/whirlpools';
import { IGNORE_CACHE, PriceMath, TickUtil } from '@orca-so/whirlpools-sdk';
import {
  createSolanaRpc,
  devnet,
  address,
  type Address,
  ProgramDerivedAddress,
  KeyPairSigner,
} from '@solana/kit';
import { getPositionAddress } from '@orca-so/whirlpools-client';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import type Decimal from 'decimal.js';
import { ctx } from '../utils/provider';
import { sendTransaction } from '../utils/sendTransaction';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import fs from 'fs';

/**
 * Opens a new position in a Whirlpool using the newer Orca SDK
 *
 * This function is a simplified version of the original openPosition function,
 * using the new SDK which handles much of the complexity automatically.
 */
export const openPosition = async (
  whirlpoolConfigPubkey: Address,
  whirlpoolPubkey: PublicKey,
  tickSpacing: number,
  tokenMintAPubkey: PublicKey,
  tokenMintBPubkey: PublicKey,
  liquidity: bigint = 1n,
  fullRange?: boolean,
  lowerPrice?: Decimal,
  upperPrice?: Decimal,
  withMetadata?: boolean,
  withoutTokenExtensions?: boolean,
  otherWallet?: KeyPairSigner,
): Promise<{
  initializedTickArrays: PublicKey[];
  lowerTickIndex: number;
  upperTickIndex: number;
  positionMintAddress: Address;
  positionPda: ProgramDerivedAddress;
}> => {
  let wallet: KeyPairSigner;
  if (otherWallet) {
    wallet = otherWallet;
  } else {
    const keyPairBytes = new Uint8Array(
      JSON.parse(fs.readFileSync('./keys/TEST_WALLET.json', 'utf8')),
    );
    wallet = await createKeyPairSignerFromBytes(keyPairBytes);
  }

  // Create Solana RPC using devnet
  const rpc = createSolanaRpc(devnet(ctx.provider.connection.rpcEndpoint));
  await setWhirlpoolsConfig(whirlpoolConfigPubkey);

  // Get mint info for decimal calculations from the connection directly
  const { getMint } = await import('@solana/spl-token');
  const { TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token');

  const mintA = await getMint(
    ctx.provider.connection,
    tokenMintAPubkey,
    'confirmed',
    TOKEN_2022_PROGRAM_ID,
  );
  const mintB = await getMint(
    ctx.provider.connection,
    tokenMintBPubkey,
    'confirmed',
    TOKEN_2022_PROGRAM_ID,
  );

  if (!mintA || !mintB) {
    throw new Error('mintA or mintB not found');
  }

  const decimalsA = mintA.decimals;
  const decimalsB = mintB.decimals;

  let lowerTickIndex: number;
  let upperTickIndex: number;
  let positionMintAddress: Address;

  if (fullRange) {
    // Get the full range tick indexes
    const [minTickIndex, maxTickIndex] = TickUtil.getFullRangeTickIndex(tickSpacing);

    lowerTickIndex = minTickIndex;
    upperTickIndex = maxTickIndex;

    // Use the simplified full range position opening
    const whirlpoolAddress = address(whirlpoolPubkey.toBase58());
    const { quote, instructions, initializationCost, positionMint } =
      await openFullRangePositionInstructions(
        rpc,
        whirlpoolAddress,
        { liquidity },
        tickSpacing,
        wallet,
      );

    await sendTransaction(ctx.provider.connection, instructions, wallet).catch(error => {
      console.error('❌ Transaction failed cause:', error.cause);
    });

    positionMintAddress = positionMint;
  } else {
    // For concentrated positions with specific price range
    if (!lowerPrice || !upperPrice) {
      throw new Error('lowerPrice and upperPrice must be provided for concentrated positions');
    }

    // Calculate the tick indexes from prices
    lowerTickIndex = PriceMath.priceToInitializableTickIndex(
      lowerPrice,
      decimalsA,
      decimalsB,
      tickSpacing,
    );
    upperTickIndex = PriceMath.priceToInitializableTickIndex(
      upperPrice,
      decimalsA,
      decimalsB,
      tickSpacing,
    );

    // Use the concentrated position opening with specified price range
    const whirlpoolAddress = address(whirlpoolPubkey.toBase58());
    const { quote, instructions, initializationCost, positionMint } =
      await openPositionInstructions(
        rpc,
        whirlpoolAddress,
        { liquidity },
        lowerPrice.toNumber(),
        upperPrice.toNumber(),
        100,
        wallet,
      );

    await sendTransaction(ctx.provider.connection, instructions, wallet).catch(error => {
      console.error('❌ Transaction failed cause:', error.cause);
    });

    positionMintAddress = positionMint;
  }

  // In the new SDK, tick arrays are automatically initialized as needed
  // For compatibility with the old API, we return an empty array
  const initializedTickArrays: PublicKey[] = [];

  return {
    initializedTickArrays,
    lowerTickIndex,
    upperTickIndex,
    positionMintAddress,
    positionPda: await getPositionAddress(positionMintAddress),
  };
};
