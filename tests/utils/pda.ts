import { PublicKey } from '@solana/web3.js';
import { FACTORY_SEED, POSITION_VAULT_SEED, VAULT_SEED } from './seedConstants';

/**
 * Get the Factory PDA
 * @param programId The program ID
 * @returns The factory address and bump
 */
export function getFactoryPDA(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from(FACTORY_SEED)], programId);
}

/**
 * Get the Vault PDA
 * @param factory The factory address
 * @param vaultId The vault ID
 * @param programId The program ID
 * @returns The vault address and bump
 */
export function getVaultPDA(
  _factory: PublicKey,
  vaultId: bigint,
  programId: PublicKey,
): [PublicKey, number] {
  const vaultIdBuffer = Buffer.alloc(8);
  vaultIdBuffer.writeBigUInt64LE(vaultId);

  return PublicKey.findProgramAddressSync([Buffer.from(VAULT_SEED), vaultIdBuffer], programId);
}

export function getVaultPositionTokenPDA(
  positionMint: PublicKey,
  programId: PublicKey,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [positionMint.toBuffer(), Buffer.from(POSITION_VAULT_SEED)],
    programId,
  );
}
