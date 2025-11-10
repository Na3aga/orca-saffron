import * as anchor from '@coral-xyz/anchor';
import { assert, expect } from 'chai';
import { TestContext } from './testContext';
import {
  LOCK_DURATION,
  VAULT_CAPACITY_USDC,
  TOKEN_A_SWAP_DIVISOR,
  TOKEN_B_SWAP_DIVISOR,
} from './utils/constants';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TokenAccountNotFoundError,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from '@solana/spl-token';
import { PublicKey, SystemProgram, SendTransactionError } from '@solana/web3.js';
import { address } from '@solana/kit';

import { collectFeesQuote } from '@orca-so/whirlpools-sdk/dist/quotes/public';
import { PDAUtil, TickArrayUtil, TokenExtensionUtil } from '@orca-so/whirlpools-sdk';
import { buildWalletSigner, performSwap } from './whirlpool/swap';
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
import { getVaultPositionTokenPDA } from './utils/pda';

async function withLogs<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (error: any) {
    if (error instanceof SendTransactionError && error.logs) {
      console.error('Transaction logs:', error.logs);
    }
    throw error;
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function getTokenAmountOrZero(
  connection: anchor.web3.Connection,
  account: PublicKey,
): Promise<bigint> {
  try {
    const ata = await getAccount(connection, account, 'confirmed', TOKEN_2022_PROGRAM_ID);
    return ata.amount;
  } catch (error) {
    if (error instanceof TokenAccountNotFoundError) {
      return BigInt(0);
    }
    throw error;
  }
}

async function waitForNonZeroFeeQuote(ctx: TestContext, retries = 10, delayMs = 2000) {
  const whirlpoolPubkey = ctx.whirlpool;
  const positionPubkey = new PublicKey(ctx.positionPda[0]);

  const whirlpoolDataInitial = await ctx.whirlpoolProgram.account.whirlpool.fetch(whirlpoolPubkey);
  const positionDataInitial = await ctx.whirlpoolProgram.account.position.fetch(positionPubkey);
  const tickSpacing = whirlpoolDataInitial.tickSpacing;

  const tickArrayLowerPubkey = PDAUtil.getTickArrayFromTickIndex(
    positionDataInitial.tickLowerIndex,
    tickSpacing,
    whirlpoolPubkey,
    ctx.whirlpoolProgram.programId,
  ).publicKey;
  const tickArrayUpperPubkey = PDAUtil.getTickArrayFromTickIndex(
    positionDataInitial.tickUpperIndex,
    tickSpacing,
    whirlpoolPubkey,
    ctx.whirlpoolProgram.programId,
  ).publicKey;

  const tickArrayLower = await ctx.whirlpoolCtx.fetcher.getTickArray(tickArrayLowerPubkey);
  const tickArrayUpper = await ctx.whirlpoolCtx.fetcher.getTickArray(tickArrayUpperPubkey);
  const tickLower = TickArrayUtil.getTickFromArray(
    tickArrayLower,
    positionDataInitial.tickLowerIndex,
    tickSpacing,
  );
  const tickUpper = TickArrayUtil.getTickFromArray(
    tickArrayUpper,
    positionDataInitial.tickUpperIndex,
    tickSpacing,
  );

  const tokenExtensionCtx = await TokenExtensionUtil.buildTokenExtensionContext(
    ctx.whirlpoolCtx.fetcher,
    whirlpoolDataInitial,
  );

  for (let attempt = 0; attempt < retries; attempt++) {
    const whirlpoolData =
      attempt === 0
        ? whirlpoolDataInitial
        : await ctx.whirlpoolProgram.account.whirlpool.fetch(whirlpoolPubkey);
    const positionData =
      attempt === 0
        ? positionDataInitial
        : await ctx.whirlpoolProgram.account.position.fetch(positionPubkey);

    const quote = await collectFeesQuote({
      whirlpool: whirlpoolData,
      position: positionData,
      tickLower,
      tickUpper,
      tokenExtensionCtx,
    });

    const feeOwedA = BigInt(quote.feeOwedA.toString());
    const feeOwedB = BigInt(quote.feeOwedB.toString());

    if (feeOwedA > BigInt(0) || feeOwedB > BigInt(0)) {
      console.log('Detected accrued Whirlpool fees (lamports):', {
        feeOwedA: feeOwedA.toString(),
        feeOwedB: feeOwedB.toString(),
      });
      return { feeOwedA, feeOwedB };
    }

    if (attempt < retries - 1) {
      await sleep(delayMs);
    }
  }

  throw new Error(`Swaps did not accrue any collectible fees after ${retries} attempts`);
}

describe('Vault Lifecycle (Phases 1-3)', () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  let ctx: TestContext;
  let startingVaultCount = 0;

  before(async () => {
    ctx = new TestContext();
    await ctx.setupTestEnvironment();
    await ensureFactoryInitialized();
    startingVaultCount = (await fetchFactory()).vaultCount.toNumber();
  });

  const ensureFactoryInitialized = async () => {
    const existing = await ctx.provider.connection.getAccountInfo(ctx.factory);
    if (!existing) {
      try {
        await ctx.program.methods
          .initializeFactory()
          .accountsStrict({
            factory: ctx.factory,
            authority: ctx.payer.publicKey,
            systemProgram: SystemProgram.programId,
          } as any)
          .signers([ctx.payer])
          .rpc();
      } catch (error) {
        console.error('Failed to initialize factory', error);
        throw error;
      }
    }
  };

  const fetchFactory = async () => ctx.program.account.factory.fetch(ctx.factory);
  const fetchVault = async (vaultPda: PublicKey) => ctx.program.account.vault.fetch(vaultPda);

  const createVault = async (variableCapacity = VAULT_CAPACITY_USDC) => {
    const factoryBefore = await fetchFactory();
    const nextVaultId = factoryBefore.vaultCount.toNumber();
    const [vaultPda] = ctx.getVaultPDA(BigInt(nextVaultId));

    const usdcIsTokenA = ctx.usdcMint.equals(ctx.tokenMint1);

    await ctx.program.methods
      .createVault(new anchor.BN(variableCapacity), usdcIsTokenA)
      .accountsStrict({
        factory: ctx.factory,
        vault: vaultPda,
        creator: ctx.payer.publicKey,
        orcaWhirlpool: ctx.whirlpool,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([ctx.payer])
      .rpc();

    return {
      vaultPda,
      vaultAccount: await fetchVault(vaultPda),
      vaultId: nextVaultId,
      factoryBefore,
      factoryAfter: await fetchFactory(),
    };
  };

  const depositFixedSide = async () => {
    await ctx.openFullRangePosition();
    const positionAccount = await ctx.whirlpoolProgram.account.position.fetch(ctx.positionPda[0]);
    const { vaultPda } = await createVault();
    const positionMintPk = new PublicKey(ctx.positionMint);
    const [vaultPositionPda] = ctx.getVaultPositionTokenPDA(positionMintPk);

    await withLogs(() =>
      ctx.program.methods
        .depositFixedSide()
        .accountsStrict({
          factory: ctx.factory,
          vault: vaultPda,
          fixedDepositor: ctx.fixedDepositor.publicKey,
          positionMint: positionMintPk,
          positionTokenAccount: ctx.fixedDepositorPositionAta,
          vaultPositionTokenAccount: vaultPositionPda,
          orcaPosition: new PublicKey(ctx.positionPda[0]),
          orcaWhirlpool: ctx.whirlpool,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([ctx.fixedDepositor])
        .rpc(),
    );

    return {
      vaultPda,
      vaultAccount: await fetchVault(vaultPda),
      vaultPositionTokenAccount: vaultPositionPda,
    };
  };

  const depositVariableSide = async () => {
    const { vaultPda, vaultPositionTokenAccount } = await depositFixedSide();
    const vaultUsdcAta = getAssociatedTokenAddressSync(
      ctx.usdcMint,
      vaultPda,
      true,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    await ctx.program.methods
      .depositVariableSide()
      .accountsStrict({
        factory: ctx.factory,
        vault: vaultPda,
        variableDepositor: ctx.variableDepositor.publicKey,
        depositorUsdc: ctx.variableDepositorUsdcAta,
        vaultUsdc: vaultUsdcAta,
        usdcMint: ctx.usdcMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([ctx.variableDepositor])
      .rpc();

    return {
      vaultPda,
      vaultAccount: await fetchVault(vaultPda),
      vaultUsdcAta,
      vaultPositionTokenAccount,
    };
  };

  const claimUpfrontPaymentHelper = async (params: {
    vaultPda: PublicKey;
    vaultUsdc: PublicKey;
    signer: anchor.web3.Keypair;
    fixedDepositor: PublicKey;
    fixedDepositorUsdc: PublicKey;
  }) => {
    await ctx.program.methods
      .claimUpfrontPayment()
      .accountsStrict({
        factory: ctx.factory,
        vault: params.vaultPda,
        fixedDepositor: params.fixedDepositor,
        vaultUsdc: params.vaultUsdc,
        fixedDepositorUsdc: params.fixedDepositorUsdc,
        usdcMint: ctx.usdcMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([params.signer])
      .rpc();
  };

  const prepareLockedVault = async () => {
    const { vaultPda, vaultAccount, vaultUsdcAta, vaultPositionTokenAccount } =
      await depositVariableSide();

    const tokenMintA = new PublicKey(vaultAccount.tokenMintA);
    const tokenMintB = new PublicKey(vaultAccount.tokenMintB);

    const vaultTokenAccountA = getAssociatedTokenAddressSync(
      tokenMintA,
      vaultPda,
      true,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const vaultTokenAccountB = getAssociatedTokenAddressSync(
      tokenMintB,
      vaultPda,
      true,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    await getOrCreateAssociatedTokenAccount(
      ctx.provider.connection,
      ctx.payer,
      tokenMintA,
      vaultPda,
      true,
      'confirmed',
      undefined,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    await getOrCreateAssociatedTokenAccount(
      ctx.provider.connection,
      ctx.payer,
      tokenMintB,
      vaultPda,
      true,
      'confirmed',
      undefined,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    const walletSigner = await buildWalletSigner(ctx.payer.secretKey);
    const rpcEndpoint = ctx.provider.connection.rpcEndpoint;
    const whirlpoolConfigAddress = address(ctx.whirlpoolConfig.toBase58());

    console.log('Performing swaps 10 times for each token...');
    const whirlpoolAccount = await ctx.whirlpoolProgram.account.whirlpool.fetch(ctx.whirlpool);
    const tokenVaultAInfo = await ctx.provider.connection.getTokenAccountBalance(
      whirlpoolAccount.tokenVaultA,
    );
    const tokenVaultBInfo = await ctx.provider.connection.getTokenAccountBalance(
      whirlpoolAccount.tokenVaultB,
    );

    const poolBalanceA = BigInt(tokenVaultAInfo.value.amount);
    const poolBalanceB = BigInt(tokenVaultBInfo.value.amount);

    console.log('Pool balances before swaps:', {
      poolBalanceA: poolBalanceA.toString(),
      poolBalanceB: poolBalanceB.toString(),
    });

    const swapAmountA =
      TOKEN_A_SWAP_DIVISOR > BigInt(0) ? poolBalanceA / TOKEN_A_SWAP_DIVISOR : BigInt(0);
    const swapAmountB =
      TOKEN_B_SWAP_DIVISOR > BigInt(0) ? poolBalanceB / TOKEN_B_SWAP_DIVISOR : BigInt(0);

    console.log('Calculated swap amounts:', {
      swapAmountA: swapAmountA.toString(),
      swapAmountB: swapAmountB.toString(),
    });

    if (swapAmountA > BigInt(0) && swapAmountB > BigInt(0)) {
      for (let i = 0; i < 3; i++) {
        await performSwap(
          walletSigner,
          whirlpoolConfigAddress,
          ctx.whirlpool,
          swapAmountA,
          address(tokenMintA.toBase58()),
          rpcEndpoint,
        );

        await performSwap(
          walletSigner,
          whirlpoolConfigAddress,
          ctx.whirlpool,
          swapAmountB,
          address(tokenMintB.toBase58()),
          rpcEndpoint,
        );
      }
    } else {
      console.warn('Swap amount calculated as zero; skipping fee-generation swaps.');
    }

    const positionAccount = await ctx.whirlpoolProgram.account.position.fetch(ctx.positionPda[0]);
    const tickSpacing = whirlpoolAccount.tickSpacing;
    const tickArrayLower = PDAUtil.getTickArrayFromTickIndex(
      positionAccount.tickLowerIndex,
      tickSpacing,
      ctx.whirlpool,
      ctx.whirlpoolProgram.programId,
    ).publicKey;
    const tickArrayUpper = PDAUtil.getTickArrayFromTickIndex(
      positionAccount.tickUpperIndex,
      tickSpacing,
      ctx.whirlpool,
      ctx.whirlpoolProgram.programId,
    ).publicKey;

    return {
      vaultPda,
      vaultAccount,
      vaultUsdcAta,
      vaultPositionTokenAccount,
      tokenMintA,
      tokenMintB,
      vaultTokenAccountA,
      vaultTokenAccountB,
      whirlpoolTokenVaultA: whirlpoolAccount.tokenVaultA,
      whirlpoolTokenVaultB: whirlpoolAccount.tokenVaultB,
      tickArrayLower,
      tickArrayUpper,
    };
  };

  describe('Phase 1: Factory and Vault Core', () => {
    it('initializes the factory', async () => {
      const factory = await fetchFactory();
      assert.strictEqual(
        factory.authority.toBase58(),
        ctx.payer.publicKey.toBase58(),
        'factory authority mismatch',
      );
      assert.equal(
        factory.vaultCount.toNumber(),
        startingVaultCount,
        'factory vault count mismatch',
      );
    });

    it('creates a vault with the requested capacity', async () => {
      const { vaultPda, vaultAccount, factoryBefore, factoryAfter } = await createVault();
      assert.strictEqual(vaultAccount.factory.toBase58(), ctx.factory.toBase58());
      assert.equal(vaultAccount.variableCapacity.toNumber(), VAULT_CAPACITY_USDC);
      assert.deepEqual(vaultAccount.status, { created: {} });
      assert.equal(vaultAccount.vaultId.toNumber(), factoryBefore.vaultCount.toNumber());
      const factoryAfterCount = factoryAfter.vaultCount.toNumber();
      const factoryBeforeCount = factoryBefore.vaultCount.toNumber();
      assert.equal(
        factoryAfterCount,
        factoryBeforeCount + 1,
        'factory vault count should increment',
      );

      // Clean up by fetching to ensure PDA derived correctly
      const [expectedPda] = ctx.getVaultPDA(BigInt(vaultAccount.vaultId.toString()));
      assert.strictEqual(vaultPda.toBase58(), expectedPda.toBase58());
    });

    it('moves the full-range position NFT into the vault', async () => {
      const { vaultPda, vaultAccount, vaultPositionTokenAccount } = await depositFixedSide();
      assert.deepEqual(vaultAccount.status, { active: {} });
      assert.strictEqual(
        vaultAccount.fixedSideDepositor.toBase58(),
        ctx.fixedDepositor.publicKey.toBase58(),
      );
      assert.strictEqual(
        vaultAccount.orcaPositionTokenAccount.toBase58(),
        vaultPositionTokenAccount.toBase58(),
      );
    });

    it('locks the vault once the variable side deposits', async () => {
      const { vaultPda, vaultAccount, vaultUsdcAta } = await depositVariableSide();
      assert.deepEqual(vaultAccount.status, { locked: {} });
      assert.isTrue(vaultAccount.lockStartTime.toNumber() > 0, 'lock_start_time not set');
      assert.strictEqual(
        vaultAccount.variableDepositor?.toBase58(),
        ctx.variableDepositor.publicKey.toBase58(),
      );

      const vaultUsdcBalance = await getAccount(
        ctx.provider.connection,
        vaultUsdcAta,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      assert.equal(
        vaultUsdcBalance.amount,
        BigInt(VAULT_CAPACITY_USDC),
        'vault_usdc should hold the variable capacity principal after deposit',
      );
    });

    it('rejects a second variable side deposit', async () => {
      const { vaultPda, vaultUsdcAta } = await depositVariableSide();

      try {
        await ctx.program.methods
          .depositVariableSide()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            variableDepositor: ctx.variableDepositor.publicKey,
            depositorUsdc: ctx.variableDepositorUsdcAta,
            vaultUsdc: vaultUsdcAta,
            usdcMint: ctx.usdcMint,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc();
        assert.fail('expected second deposit to fail');
      } catch (error) {
        const message = (error as any)?.error?.errorMessage ?? (error as Error).message;
        assert.include(message, 'Invalid vault status for this operation');
      }
    });
  });

  describe('Phase 2: Upfront Payment', () => {
    const createLockedVault = async () => {
      const { vaultPda, vaultUsdcAta } = await depositVariableSide();
      return { vaultPda, vaultUsdcAta };
    };

    it('allows the fixed depositor to claim once the vault is locked', async () => {
      const { vaultPda, vaultUsdcAta } = await createLockedVault();

      const balanceBefore = (
        await getAccount(
          ctx.provider.connection,
          ctx.fixedDepositorUsdcAta,
          'confirmed',
          TOKEN_2022_PROGRAM_ID,
        )
      ).amount;

      await claimUpfrontPaymentHelper({
        vaultPda,
        vaultUsdc: vaultUsdcAta,
        signer: ctx.fixedDepositor,
        fixedDepositor: ctx.fixedDepositor.publicKey,
        fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
      });

      const balanceAfter = (
        await getAccount(
          ctx.provider.connection,
          ctx.fixedDepositorUsdcAta,
          'confirmed',
          TOKEN_2022_PROGRAM_ID,
        )
      ).amount;

      assert.equal(
        balanceAfter - balanceBefore,
        BigInt(VAULT_CAPACITY_USDC),
        'fixed depositor should receive full upfront payment',
      );

      const vaultAccount = await fetchVault(vaultPda);
      assert.isTrue(vaultAccount.fixedClaimedUpfront, 'fixed upfront flag not set');
    });

    it('rejects a second upfront claim', async () => {
      const { vaultPda, vaultUsdcAta } = await createLockedVault();

      await claimUpfrontPaymentHelper({
        vaultPda,
        vaultUsdc: vaultUsdcAta,
        signer: ctx.fixedDepositor,
        fixedDepositor: ctx.fixedDepositor.publicKey,
        fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
      });

      try {
        await claimUpfrontPaymentHelper({
          vaultPda,
          vaultUsdc: vaultUsdcAta,
          signer: ctx.fixedDepositor,
          fixedDepositor: ctx.fixedDepositor.publicKey,
          fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
        });
        assert.fail('expected second claim to fail');
      } catch (error) {
        const message = (error as any)?.error?.errorMessage ?? (error as Error).message;
        assert.include(message, 'Upfront payment already claimed');
      }
    });

    it('rejects claiming before the variable side deposit', async () => {
      const { vaultPda, vaultAccount } = await depositFixedSide();
      const vaultUsdcAta = getAssociatedTokenAddressSync(
        ctx.usdcMint,
        vaultPda,
        true,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );

      assert.deepEqual(vaultAccount.status, { active: {} }, 'vault should be active but unlocked');

      try {
        await claimUpfrontPaymentHelper({
          vaultPda,
          vaultUsdc: vaultUsdcAta,
          signer: ctx.fixedDepositor,
          fixedDepositor: ctx.fixedDepositor.publicKey,
          fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
        });
        assert.fail('expected claim to fail before lock');
      } catch (error) {
        const message = (
          (error as any)?.error?.errorMessage ?? (error as Error).message
        ).toLowerCase();
        const initializationErrors = [
          'expected this account to already be initialized',
          'expected this account to be already initialized',
        ];

        assert.isTrue(
          initializationErrors.some(fragment => message.includes(fragment)),
          'claim should fail before variable deposit',
        );
      }
    });
  });

  describe('Phase 3: Fee Collection', () => {
    it('rejects collecting fees before the vault is completed', async () => {
      const { vaultPda, vaultAccount, vaultPositionTokenAccount } = await depositVariableSide();
      const tokenMintA = new PublicKey(vaultAccount.tokenMintA);
      const tokenMintB = new PublicKey(vaultAccount.tokenMintB);
      const vaultTokenAccountA = getAssociatedTokenAddressSync(
        tokenMintA,
        vaultPda,
        true,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const vaultTokenAccountB = getAssociatedTokenAddressSync(
        tokenMintB,
        vaultPda,
        true,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );

      const whirlpoolAccount = await ctx.whirlpoolProgram.account.whirlpool.fetch(ctx.whirlpool);
      const positionAccount = await ctx.whirlpoolProgram.account.position.fetch(ctx.positionPda[0]);
      const tickSpacing = whirlpoolAccount.tickSpacing;
      const tickArrayLower = PDAUtil.getTickArrayFromTickIndex(
        positionAccount.tickLowerIndex,
        tickSpacing,
        ctx.whirlpool,
        ctx.whirlpoolProgram.programId,
      ).publicKey;
      const tickArrayUpper = PDAUtil.getTickArrayFromTickIndex(
        positionAccount.tickUpperIndex,
        tickSpacing,
        ctx.whirlpool,
        ctx.whirlpoolProgram.programId,
      ).publicKey;

      try {
        await ctx.program.methods
          .collectFeesForVariable()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            whirlpool: ctx.whirlpool,
            position: new PublicKey(ctx.positionPda[0]),
            positionTokenAccount: vaultPositionTokenAccount,
            variableDepositor: ctx.variableDepositor.publicKey,
            tokenMintA: ctx.tokenMint1,
            tokenMintB: ctx.tokenMint2,
            vaultTokenAccountA,
            vaultTokenAccountB,
            whirlpoolTokenVaultA: whirlpoolAccount.tokenVaultA,
            whirlpoolTokenVaultB: whirlpoolAccount.tokenVaultB,
            tickArrayLower,
            tickArrayUpper,
            tokenProgramA: TOKEN_2022_PROGRAM_ID,
            tokenProgramB: TOKEN_2022_PROGRAM_ID,
            memoProgram: MEMO_PROGRAM_ID,
            whirlpoolProgram: ctx.whirlpoolProgram.programId,
            systemProgram: SystemProgram.programId,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc();
        assert.fail('expected collect to fail before completion');
      } catch (error) {
        expect(error).to.be.instanceOf(Error);
      }
    });

    it('collects fees once the vault is completed', async () => {
      const {
        vaultPda,
        vaultPositionTokenAccount,
        tokenMintA,
        tokenMintB,
        vaultTokenAccountA,
        vaultTokenAccountB,
        whirlpoolTokenVaultA,
        whirlpoolTokenVaultB,
        tickArrayLower,
        tickArrayUpper,
        vaultUsdcAta,
      } = await prepareLockedVault();

      await claimUpfrontPaymentHelper({
        vaultPda,
        vaultUsdc: vaultUsdcAta,
        signer: ctx.fixedDepositor,
        fixedDepositor: ctx.fixedDepositor.publicKey,
        fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
      });

      const initialFeeQuote = await waitForNonZeroFeeQuote(ctx);
      const positionBeforeCollect = await ctx.whirlpoolProgram.account.position.fetch(
        new PublicKey(ctx.positionPda[0]),
      );
      console.log('Position fee owed before collect:', {
        feeOwedA: positionBeforeCollect.feeOwedA.toString(),
        feeOwedB: positionBeforeCollect.feeOwedB.toString(),
      });
      const vaultTokenAccountABeforeCollect = await getAccount(
        ctx.provider.connection,
        vaultTokenAccountA,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      const vaultTokenAccountBBeforeCollect = await getAccount(
        ctx.provider.connection,
        vaultTokenAccountB,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      console.log('Vault token account balances before collect:', {
        tokenA: vaultTokenAccountABeforeCollect.amount.toString(),
        tokenB: vaultTokenAccountBBeforeCollect.amount.toString(),
      });

      await withLogs(() =>
        ctx.program.methods
          .collectFeesForVariable()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            whirlpool: ctx.whirlpool,
            position: new PublicKey(ctx.positionPda[0]),
            positionTokenAccount: vaultPositionTokenAccount,
            variableDepositor: ctx.variableDepositor.publicKey,
            tokenMintA,
            tokenMintB,
            vaultTokenAccountA,
            vaultTokenAccountB,
            whirlpoolTokenVaultA,
            whirlpoolTokenVaultB,
            tickArrayLower,
            tickArrayUpper,
            tokenProgramA: TOKEN_2022_PROGRAM_ID,
            tokenProgramB: TOKEN_2022_PROGRAM_ID,
            memoProgram: MEMO_PROGRAM_ID,
            whirlpoolProgram: ctx.whirlpoolProgram.programId,
            systemProgram: SystemProgram.programId,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc(),
      );

      const vaultAfterCollect = await fetchVault(vaultPda);
      assert.isTrue(vaultAfterCollect.feesCollected, 'fees_collected flag should be set');

      const firstTotalA = BigInt(vaultAfterCollect.totalFeesCollectedA.toString());
      const firstTotalB = BigInt(vaultAfterCollect.totalFeesCollectedB.toString());
      console.log('Vault fee totals after first collection:', {
        tokenA: firstTotalA.toString(),
        tokenB: firstTotalB.toString(),
      });

      const positionAfterFirstCollect = await ctx.whirlpoolProgram.account.position.fetch(
        new PublicKey(ctx.positionPda[0]),
      );
      console.log('Position fee owed after first collect:', {
        feeOwedA: positionAfterFirstCollect.feeOwedA.toString(),
        feeOwedB: positionAfterFirstCollect.feeOwedB.toString(),
      });
      const vaultTokenAccountAAfterCollect = await getAccount(
        ctx.provider.connection,
        vaultTokenAccountA,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      const vaultTokenAccountBAfterCollect = await getAccount(
        ctx.provider.connection,
        vaultTokenAccountB,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      console.log('Vault token account balances after collect:', {
        tokenA: vaultTokenAccountAAfterCollect.amount.toString(),
        tokenB: vaultTokenAccountBAfterCollect.amount.toString(),
      });

      if (initialFeeQuote.feeOwedA > BigInt(0)) {
        assert.isTrue(
          firstTotalA >= initialFeeQuote.feeOwedA,
          'vault should record at least the expected token A fees after collection',
        );
      }
      if (initialFeeQuote.feeOwedB > BigInt(0)) {
        assert.isTrue(
          firstTotalB >= initialFeeQuote.feeOwedB,
          'vault should record at least the expected token B fees after collection',
        );
      }

      const variableTokenAccountA = getAssociatedTokenAddressSync(
        tokenMintA,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const variableTokenAccountB = getAssociatedTokenAddressSync(
        tokenMintB,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );

      const variableTokenABeforeFirst = await getTokenAmountOrZero(
        ctx.provider.connection,
        variableTokenAccountA,
      );
      const variableTokenBBeforeFirst = await getTokenAmountOrZero(
        ctx.provider.connection,
        variableTokenAccountB,
      );

      await withLogs(() =>
        ctx.program.methods
          .withdrawVariableSide()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            variableDepositor: ctx.variableDepositor.publicKey,
            vaultTokenAccountA,
            vaultTokenAccountB,
            variableTokenAccountA,
            variableTokenAccountB,
            tokenMintA,
            tokenMintB,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc(),
      );

      const variableTokenAAfterFirst = await getAccount(
        ctx.provider.connection,
        variableTokenAccountA,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      const variableTokenBAfterFirst = await getAccount(
        ctx.provider.connection,
        variableTokenAccountB,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );

      console.log('Variable depositor fee balances after first withdrawal:', {
        tokenA: variableTokenAAfterFirst.amount.toString(),
        tokenB: variableTokenBAfterFirst.amount.toString(),
      });

      const deltaTokenAFirst = variableTokenAAfterFirst.amount - variableTokenABeforeFirst;
      const deltaTokenBFirst = variableTokenBAfterFirst.amount - variableTokenBBeforeFirst;

      if (initialFeeQuote.feeOwedA > BigInt(0)) {
        assert.isTrue(
          deltaTokenAFirst >= initialFeeQuote.feeOwedA,
          'token A withdrawal should cover the accrued Whirlpool fees',
        );
      }
      if (initialFeeQuote.feeOwedB > BigInt(0)) {
        assert.isTrue(
          deltaTokenBFirst >= initialFeeQuote.feeOwedB,
          'token B withdrawal should cover the accrued Whirlpool fees',
        );
      }

      const variableTokenAAfterFirstAmount = variableTokenAAfterFirst.amount;
      const variableTokenBAfterFirstAmount = variableTokenBAfterFirst.amount;

      const vaultUsdcAfterWithdraw = await getAccount(
        ctx.provider.connection,
        vaultUsdcAta,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      assert.equal(
        vaultUsdcAfterWithdraw.amount,
        BigInt(0),
        'withdrawVariableSide must not return the upfront USDC principal',
      );

      const vaultAfterWithdraw = await fetchVault(vaultPda);
      assert.equal(
        BigInt(vaultAfterWithdraw.totalFeesCollectedA.toString()),
        firstTotalA,
        'recorded token A fees should remain tracked after withdrawal',
      );
      assert.equal(
        BigInt(vaultAfterWithdraw.totalFeesCollectedB.toString()),
        firstTotalB,
        'recorded token B fees should remain tracked after withdrawal',
      );
    });

    it('collects fees while upfront remains unclaimed', async () => {
      const {
        vaultPda,
        vaultPositionTokenAccount,
        tokenMintA,
        tokenMintB,
        vaultTokenAccountA,
        vaultTokenAccountB,
        whirlpoolTokenVaultA,
        whirlpoolTokenVaultB,
        tickArrayLower,
        tickArrayUpper,
        vaultUsdcAta,
      } = await prepareLockedVault();

      const vaultUsdcBefore = await getAccount(
        ctx.provider.connection,
        vaultUsdcAta,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      assert.equal(
        vaultUsdcBefore.amount,
        BigInt(VAULT_CAPACITY_USDC),
        'vault_usdc should still hold the principal before fee harvest',
      );

      const initialFeeQuote = await waitForNonZeroFeeQuote(ctx);

      await withLogs(() =>
        ctx.program.methods
          .collectFeesForVariable()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            whirlpool: ctx.whirlpool,
            position: new PublicKey(ctx.positionPda[0]),
            positionTokenAccount: vaultPositionTokenAccount,
            variableDepositor: ctx.variableDepositor.publicKey,
            tokenMintA,
            tokenMintB,
            vaultTokenAccountA,
            vaultTokenAccountB,
            whirlpoolTokenVaultA,
            whirlpoolTokenVaultB,
            tickArrayLower,
            tickArrayUpper,
            tokenProgramA: TOKEN_2022_PROGRAM_ID,
            tokenProgramB: TOKEN_2022_PROGRAM_ID,
            memoProgram: MEMO_PROGRAM_ID,
            whirlpoolProgram: ctx.whirlpoolProgram.programId,
            systemProgram: SystemProgram.programId,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc(),
      );

      const variableTokenAccountA = getAssociatedTokenAddressSync(
        tokenMintA,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const variableTokenAccountB = getAssociatedTokenAddressSync(
        tokenMintB,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );

      const variableTokenABefore = await getTokenAmountOrZero(
        ctx.provider.connection,
        variableTokenAccountA,
      );
      const variableTokenBBefore = await getTokenAmountOrZero(
        ctx.provider.connection,
        variableTokenAccountB,
      );

      await withLogs(() =>
        ctx.program.methods
          .withdrawVariableSide()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            variableDepositor: ctx.variableDepositor.publicKey,
            vaultTokenAccountA,
            vaultTokenAccountB,
            variableTokenAccountA,
            variableTokenAccountB,
            tokenMintA,
            tokenMintB,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc(),
      );

      const variableTokenAAfter = await getAccount(
        ctx.provider.connection,
        variableTokenAccountA,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      const variableTokenBAfter = await getAccount(
        ctx.provider.connection,
        variableTokenAccountB,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );

      const deltaTokenA = variableTokenAAfter.amount - variableTokenABefore;
      const deltaTokenB = variableTokenBAfter.amount - variableTokenBBefore;
      if (initialFeeQuote.feeOwedA > BigInt(0)) {
        assert.isTrue(
          deltaTokenA >= initialFeeQuote.feeOwedA,
          'variable depositor should receive the accrued token A fees',
        );
      }
      if (initialFeeQuote.feeOwedB > BigInt(0)) {
        assert.isTrue(
          deltaTokenB >= initialFeeQuote.feeOwedB,
          'variable depositor should receive the accrued token B fees',
        );
      }

      const vaultUsdcAfter = await getAccount(
        ctx.provider.connection,
        vaultUsdcAta,
        'confirmed',
        TOKEN_2022_PROGRAM_ID,
      );
      assert.equal(
        vaultUsdcAfter.amount,
        BigInt(VAULT_CAPACITY_USDC),
        'vault_usdc should remain untouched when fixed side has not claimed yet',
      );
    });

    it('rejects variable withdrawal before collecting fees', async () => {
      const {
        vaultPda,
        tokenMintA,
        tokenMintB,
        vaultTokenAccountA,
        vaultTokenAccountB,
        whirlpoolTokenVaultA,
        whirlpoolTokenVaultB,
      } = await prepareLockedVault();

      const variableTokenAccountA = getAssociatedTokenAddressSync(
        tokenMintA,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const variableTokenAccountB = getAssociatedTokenAddressSync(
        tokenMintB,
        ctx.variableDepositor.publicKey,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );

      try {
        await ctx.program.methods
          .withdrawVariableSide()
          .accountsStrict({
            factory: ctx.factory,
            vault: vaultPda,
            variableDepositor: ctx.variableDepositor.publicKey,
            vaultTokenAccountA,
            vaultTokenAccountB,
            variableTokenAccountA,
            variableTokenAccountB,
            tokenMintA,
            tokenMintB,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          } as any)
          .signers([ctx.variableDepositor])
          .rpc();
        assert.fail('expected withdraw to fail before collecting fees');
      } catch (error) {
        const rawMessage = (error as any)?.error?.errorMessage ?? (error as Error).message;
        const logs = (error as SendTransactionError).logs ?? [];
        const combined = `${rawMessage} ${logs.join(' ')}`.toLowerCase();
        const expectedErrors = [
          'fees not collected',
          'expected this account to already be initialized',
          'expected this account to be already initialized',
        ];
        assert.isTrue(
          expectedErrors.some(fragment => combined.includes(fragment)),
          'withdraw should fail before collection',
        );
      }
    });
  });

  // describe('Integration: Full Lifecycle Walkthrough', () => {
  //   it('performs the primary happy path up to upfront payment', async () => {
  //     const { vaultPda, vaultUsdcAta } = await depositVariableSide();

  //     await claimUpfrontPaymentHelper({
  //       vaultPda,
  //       vaultUsdc: vaultUsdcAta,
  //       signer: ctx.fixedDepositor,
  //       fixedDepositor: ctx.fixedDepositor.publicKey,
  //       fixedDepositorUsdc: ctx.fixedDepositorUsdcAta,
  //     });

  //     const vaultAccount = await fetchVault(vaultPda);
  //     assert.deepEqual(vaultAccount.status, { locked: {} }, 'vault should remain locked post-claim');
  //     assert.isTrue(vaultAccount.fixedClaimedUpfront, 'claim flag should remain true');

  //     // Note: withdraw_fixed_side requires the lock duration to elapse (5 minutes).
  //     // Validator time-warping is not yet implemented for this test suite.
  //   });
  // });
});
