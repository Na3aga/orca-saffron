import * as anchor from '@coral-xyz/anchor';
import { WhirlpoolContext } from '@orca-so/whirlpools-sdk';
import fs from 'fs';
import { OrcaSaffron } from '../../target/types/orca_saffron';

// Create and export the provider context
const envProvider = anchor.AnchorProvider.env();
export const provider = new anchor.AnchorProvider(envProvider.connection, envProvider.wallet, {
  commitment: 'confirmed',
  preflightCommitment: 'confirmed',
});

anchor.setProvider(provider);

// Load the default wallet
const keyPairBytes = new Uint8Array(JSON.parse(fs.readFileSync('./keys/TEST_WALLET.json', 'utf8')));
export const defaultWallet = anchor.web3.Keypair.fromSecretKey(keyPairBytes);

// Export the program
const idl = require('../../target/idl/orca_saffron.json');
export const programId = new anchor.web3.PublicKey('9FHie4jXPsXLsnF7SrLzcPFyJAXYayrFNY8MHcB9cLCx');
export const program = new anchor.Program(idl as OrcaSaffron, programId, provider);

// Create Whirlpool context
export const ctx = {
  provider,
  wallet: { publicKey: defaultWallet.publicKey, payer: defaultWallet },
  connection: provider.connection,
  fetcher: null as any, // Will be initialized when needed
};
