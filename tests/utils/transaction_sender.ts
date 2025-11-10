import type { AddressLookupTableAccount, Keypair, VersionedTransaction } from '@solana/web3.js';
import { ComputeBudgetProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { DecimalUtil, TransactionBuilder, estimateComputeBudgetLimit } from '@orca-so/common-sdk';
import Decimal from 'decimal.js';
import base58 from 'bs58';

export async function sendTransaction(
  builder: TransactionBuilder,
  defaultPriorityFeeInLamports?: number,
  alts?: AddressLookupTableAccount[],
): Promise<boolean> {
  // Add this at the top of the function
  const connection = builder.connection;
  if (!connection.commitment || connection.commitment === 'processed') {
    Object.defineProperty(connection, 'commitment', { value: 'confirmed' });
  }

  const instructions = builder.compressIx(true);
  // HACK: to clone TransactionBuilder
  const signers = builder['signers'] as Keypair[];

  const estimatedComputeUnits = await estimateComputeBudgetLimit(
    builder.connection,
    [instructions],
    undefined,
    builder.wallet.publicKey,
    0.1, // + 10%
  );

  let useDefaultPriorityFeeInLamports = defaultPriorityFeeInLamports !== undefined;

  let landed = false;
  let success = false;
  while (true) {
    let priorityFeeInLamports = 0;

    if (useDefaultPriorityFeeInLamports) {
      priorityFeeInLamports = defaultPriorityFeeInLamports!;
      useDefaultPriorityFeeInLamports = false;
    } else {
      priorityFeeInLamports = 1_000_000; // 0.001 SOL
    }

    const builderWithPriorityFee = new TransactionBuilder(
      builder.connection,
      builder.wallet,
      builder.opts,
    );
    if (priorityFeeInLamports > 0) {
      const setComputeUnitPriceIx = ComputeBudgetProgram.setComputeUnitPrice({
        microLamports: Math.floor((priorityFeeInLamports * 1_000_000) / estimatedComputeUnits),
      });
      const setComputeUnitLimitIx = ComputeBudgetProgram.setComputeUnitLimit({
        units: estimatedComputeUnits,
      });

      builderWithPriorityFee.addInstruction({
        instructions: [setComputeUnitLimitIx, setComputeUnitPriceIx],
        cleanupInstructions: [],
        signers: [],
      });
    }
    builderWithPriorityFee.addInstruction(instructions);
    signers.forEach(s => builderWithPriorityFee.addSigner(s));

    while (true) {
      const result = await send(builderWithPriorityFee, alts);
      landed = result.landed;
      success = result.success;
      if (landed) break;
    }

    if (landed) break;
  }

  return landed && success;
}

async function send(
  builder: TransactionBuilder,
  alts: AddressLookupTableAccount[] = [],
): Promise<{ landed: boolean; success: boolean }> {
  const connection = builder.connection;
  const wallet = builder.wallet;

  // manual build
  const built = await builder.build({
    maxSupportedTransactionVersion: 0,
    lookupTableAccounts: alts,
  });

  const blockhash = await connection.getLatestBlockhashAndContext('confirmed');
  const blockHeight = await connection.getBlockHeight({
    commitment: 'confirmed',
    minContextSlot: await blockhash.context.slot,
  });

  // why 151: https://solana.com/docs/core/transactions/confirmation#how-does-transaction-expiration-work
  const transactionTTL = blockHeight + 151;

  const notSigned = built.transaction as VersionedTransaction;
  notSigned.message.recentBlockhash = blockhash.value.blockhash;

  if (built.signers.length > 0) notSigned.sign(built.signers);
  const signed = await wallet.signTransaction(notSigned);
  const signature = base58.encode(signed.signatures[0]);

  // manual send and confirm
  const waitToConfirm = () => new Promise(resolve => setTimeout(resolve, 5000));
  const waitToRetry = () => new Promise(resolve => setTimeout(resolve, 3000));

  const numTry = 100; // break by expiration
  let landed = false;
  let success = false;
  for (let i = 0; i < numTry; i++) {
    // check transaction TTL
    const blockHeight = await connection.getBlockHeight('confirmed');
    if (blockHeight > transactionTTL) {
      // check signature status (to avoid false negative)
      const sigStatus = await connection.getSignatureStatus(signature);
      if (sigStatus.value?.confirmationStatus === 'confirmed') {
        success = sigStatus.value.err === null;

        if (!success) {
          console.error('🚨 Error message:', sigStatus.value.err);

          // Fetch transaction logs on failure
          const txDetails = await connection.getTransaction(signature, {
            maxSupportedTransactionVersion: 0,
            commitment: 'confirmed',
          });

          if (txDetails?.meta?.logMessages) {
            console.error('🚨 Transaction logs:');
            txDetails.meta.logMessages.forEach(log => console.error(`  ${log}`));
          } else {
            console.error('🚨 Transaction logs not found');
          }
        }

        landed = true;
        break;
      }

      break;
    }

    // send without retry on RPC server
    await connection.sendRawTransaction(signed.serialize(), {
      skipPreflight: true,
      maxRetries: 0,
    });

    await waitToConfirm();

    // check signature status
    const sigStatus = await connection.getSignatureStatus(signature);
    if (sigStatus.value?.confirmationStatus === 'confirmed') {
      success = sigStatus.value.err === null;

      if (!success) {
        console.error('🚨 Error message:', sigStatus.value.err);

        // Fetch transaction logs on failure
        const txDetails = await connection.getTransaction(signature, {
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        });

        if (txDetails?.meta?.logMessages) {
          console.error('🚨 Transaction logs:');
          txDetails.meta.logMessages.forEach(log => console.error(`  ${log}`));
        } else {
          console.error('🚨 Transaction logs not found');
        }
      }

      landed = true;
      break;
    }

    await waitToRetry();
  }

  return { landed, success };
}
