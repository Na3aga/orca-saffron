import {
  type IInstruction,
  pipe,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  type KeyPairSigner,
  signTransactionMessageWithSigners,
  getSignatureFromTransaction,
  getBase64EncodedWireTransaction,
} from '@solana/kit';
import { Connection } from '@solana/web3.js';

export async function sendTransaction(
  connection: Connection,
  instructions: IInstruction[],
  feePayer: KeyPairSigner,
) {
  const latestBlockhash = await connection.getLatestBlockhash();

  const transactionMessage = pipe(
    createTransactionMessage({ version: 0 }),
    tx => setTransactionMessageFeePayer(feePayer.address, tx),
    tx =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: latestBlockhash.blockhash,
          lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
        },
        tx,
      ),
    tx => appendTransactionMessageInstructions(instructions, tx),
  );

  const signedTransaction = await signTransactionMessageWithSigners(transactionMessage);
  const signature = getSignatureFromTransaction(signedTransaction);
  const rawTransaction = Buffer.from(getBase64EncodedWireTransaction(signedTransaction), 'base64');

  await connection.sendRawTransaction(rawTransaction, {
    skipPreflight: false,
    maxRetries: 0,
  });

  try {
    await connection.confirmTransaction(
      {
        signature,
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
      },
      'confirmed',
    );
  } catch (error) {
    const simulation = await connection.simulateTransaction(signedTransaction, {
      commitment: 'confirmed',
    });
    if (simulation?.value?.logs) {
      console.error('Simulation logs:');
      simulation.value.logs.forEach(log => console.error(`  ${log}`));
    }

    const txDetails = await connection.getTransaction(signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    });

    if (txDetails?.meta?.logMessages) {
      console.error('Transaction logs:');
      txDetails.meta.logMessages.forEach(log => console.error(`  ${log}`));
    } else {
      console.error('Transaction logs not available');
    }

    throw error;
  }

  return signature;
}
