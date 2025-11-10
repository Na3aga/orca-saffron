import { Connection, PublicKey } from '@solana/web3.js';

/**
 * Waits for an account to be initialized or updated on the blockchain
 * @param connection Solana connection
 * @param accountAddress The account to monitor
 * @param timeout Maximum time to wait in milliseconds
 * @returns Promise that resolves when the account data is available
 */
export async function waitForAccountInitialization(
  connection: Connection,
  accountAddress: PublicKey,
  timeout: number = 30000,
): Promise<boolean> {
  const startTime = Date.now();

  // Initial check
  let accountInfo = await connection.getAccountInfo(accountAddress);

  if (accountInfo) {
    return new Promise(resolve => resolve(true));
  }

  return new Promise(resolve => {
    const intervalId = setInterval(async () => {
      // Check if we've exceeded the timeout
      if (Date.now() - startTime > timeout) {
        clearInterval(intervalId);
        resolve(false);
        return;
      }

      // Check account again
      accountInfo = await connection.getAccountInfo(accountAddress);
      if (accountInfo) {
        clearInterval(intervalId);
        resolve(true);
        return;
      }
    }, 1000); // Check every second
  });
}

/**
 * Waits for account data to change from its initial state
 * @param connection Solana connection
 * @param accountAddress The account to monitor
 * @param timeout Maximum time to wait in milliseconds
 * @returns Promise that resolves when the account data changes
 */
export async function waitForAccountChange(
  connection: Connection,
  accountAddress: PublicKey,
  timeout: number = 30000,
): Promise<boolean> {
  const startTime = Date.now();

  // Get initial account data to compare against
  const initialAccountInfo = await connection.getAccountInfo(accountAddress);
  if (!initialAccountInfo) {
    throw new Error(`Account ${accountAddress.toBase58()} does not exist`);
  }

  const initialDataHash = Buffer.from(initialAccountInfo.data).toString('base64');

  return new Promise(resolve => {
    const intervalId = setInterval(async () => {
      // Check if we've exceeded the timeout
      if (Date.now() - startTime > timeout) {
        clearInterval(intervalId);
        resolve(false);
        return;
      }

      // Check for account data changes
      const currentAccountInfo = await connection.getAccountInfo(accountAddress);
      if (currentAccountInfo) {
        const currentDataHash = Buffer.from(currentAccountInfo.data).toString('base64');
        if (currentDataHash !== initialDataHash) {
          clearInterval(intervalId);
          resolve(true);
          return;
        }
      }
    }, 1000); // Check every second
  });
}
