import * as anchor from '@coral-xyz/anchor';
import { Program } from '@coral-xyz/anchor';
import { OrcaSaffron } from '../target/types/orca_saffron';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import {
  mintTo,
  createMint,
  createAssociatedTokenAccount,
  getAccount,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { BN } from 'bn.js';
import { initializeWhirlpoolConfigs } from './whirlpool/initializeWhirlpoolConfigs';
import {
  collectProtocolFeesAuthorityPubkey,
  defaultFeeRatePer1000000,
  defaultProtocolFeeRatePer10000,
  feeAuthorityPubkey,
  tickSpacing,
  rewardEmissionsSuperAuthorityPubkey,
  INITIAL_POSITION_LIQUIDITY,
  WHIRLPOOL_TOKEN_MINT_AMOUNT,
  PAYER_USDC_MINT_AMOUNT,
  VAULT_CAPACITY_USDC,
  USDC_DECIMALS,
  SOL_DECIMALS,
} from './utils/constants';
import { createWhirlpool } from './whirlpool/createWhirlpool';
import { openPosition } from './whirlpool/openPosition';
import { Address, address, ProgramDerivedAddress } from '@solana/kit';
import { waitForAccountChange, waitForAccountInitialization } from './utils/waitForConfirmation';
import {
  ORCA_WHIRLPOOL_PROGRAM_ID,
  WHIRLPOOL_IDL,
  WhirlpoolContext,
} from '@orca-so/whirlpools-sdk';
import { Whirlpool } from '@orca-so/whirlpools-sdk/dist/artifacts/whirlpool';
import fs from 'fs';
import {
  getFactoryPDA,
  getVaultPDA,
  getVaultPositionTokenPDA as deriveVaultPositionTokenPDA,
} from './utils/pda';
import { program as workspaceProgram, provider as sharedProvider } from './utils/provider';

/**
 * Helper class to manage test state and common operations for Orca Saffron
 */
export class TestContext {
  program: Program<OrcaSaffron>;
  provider: anchor.AnchorProvider;
  whirlpoolProgram: Program<Whirlpool>;
  whirlpoolCtx: WhirlpoolContext;
  payer: anchor.web3.Keypair;
  fixedDepositor: anchor.web3.Keypair;
  variableDepositor: anchor.web3.Keypair;

  // PDAs and accounts
  factory: PublicKey;
  factoryBump: number;

  // Token mints
  usdcMint: PublicKey;
  solMint: PublicKey; // Wrapped SOL
  tokenMint1: PublicKey;
  tokenMint2: PublicKey;

  // Whirlpool
  whirlpool: PublicKey;
  whirlpoolConfig: PublicKey;

  // Position
  positionPda: ProgramDerivedAddress;
  positionMint: Address;

  // ATAs
  payerUsdcAta: PublicKey;
  fixedDepositorUsdcAta: PublicKey;
  variableDepositorUsdcAta: PublicKey;
  fixedDepositorPositionAta: PublicKey;

  constructor() {
    this.provider = sharedProvider;
    anchor.setProvider(sharedProvider);

    // Load user wallet
    const keyPairBytes = new Uint8Array(
      JSON.parse(fs.readFileSync('./keys/TEST_WALLET.json', 'utf8')),
    );
    this.payer = anchor.web3.Keypair.fromSecretKey(keyPairBytes);

    // Initialize programs
    this.program = workspaceProgram as Program<OrcaSaffron>;
    this.whirlpoolProgram = new anchor.Program(
      WHIRLPOOL_IDL,
      ORCA_WHIRLPOOL_PROGRAM_ID,
      this.provider,
    ) as Program<Whirlpool>;
    this.whirlpoolCtx = WhirlpoolContext.fromWorkspace(this.provider, this.whirlpoolProgram);

    // Derive the factory PDA
    const [factory, factoryBump] = getFactoryPDA(this.program.programId);
    this.factory = factory;
    this.factoryBump = factoryBump;

    // Generate test users
    this.fixedDepositor = anchor.web3.Keypair.generate();
    this.variableDepositor = anchor.web3.Keypair.generate();
  }

  async fundKeypair(pubkey: anchor.web3.PublicKey, amount = 10) {
    const lamports = amount * anchor.web3.LAMPORTS_PER_SOL;
    const signature = await this.provider.connection.requestAirdrop(pubkey, lamports);

    const latestBlockHash = await this.provider.connection.getLatestBlockhash();
    await this.provider.connection.confirmTransaction({
      blockhash: latestBlockHash.blockhash,
      lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
      signature: signature,
    });
  }

  /**
   * Create a new Token2022 mint and associated token account
   */
  async createToken2022Mint(decimals = 9): Promise<[PublicKey, PublicKey]> {
    // Create mint
    const mint = await createMint(
      this.provider.connection,
      this.payer,
      this.payer.publicKey,
      undefined,
      decimals,
      undefined,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    // Create ATA
    const ata = await createAssociatedTokenAccount(
      this.provider.connection,
      this.payer,
      mint,
      this.payer.publicKey,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    return [mint, ata];
  }

  /**
   * Set up USDC token (used for vault capacity payment)
   */
  async setupUSDC(): Promise<void> {
    console.log('🔹 Setting up USDC...');
    const [mint, payerAta] = await this.createToken2022Mint(USDC_DECIMALS);
    this.usdcMint = mint;
    this.payerUsdcAta = payerAta;

    // Mint USDC to payer
    await mintTo(
      this.provider.connection,
      this.payer,
      this.usdcMint,
      this.payerUsdcAta,
      this.payer,
      PAYER_USDC_MINT_AMOUNT,
      undefined,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    // Create ATAs for test users
    this.fixedDepositorUsdcAta = await createAssociatedTokenAccount(
      this.provider.connection,
      this.payer,
      this.usdcMint,
      this.fixedDepositor.publicKey,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    this.variableDepositorUsdcAta = await createAssociatedTokenAccount(
      this.provider.connection,
      this.payer,
      this.usdcMint,
      this.variableDepositor.publicKey,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    // Give variable depositor enough USDC for capacity
    await mintTo(
      this.provider.connection,
      this.payer,
      this.usdcMint,
      this.variableDepositorUsdcAta,
      this.payer,
      VAULT_CAPACITY_USDC * 10,
      undefined,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );
  }

  /**
   * Set up the SOL/USDC Whirlpool
   */
  async setupWhirlpool(): Promise<void> {
    console.log('🔹 Setting up Whirlpool...');

    // Create a new WhirlpoolContext with proper commitment
    this.whirlpoolCtx = WhirlpoolContext.withProvider(this.provider, ORCA_WHIRLPOOL_PROGRAM_ID);

    // Initialize Whirlpool config
    const whirlpoolConfigKeypair = anchor.web3.Keypair.generate();

    console.log('🔹 Initializing Whirlpool config...');

    const initResult = await initializeWhirlpoolConfigs(
      this.whirlpoolCtx,
      whirlpoolConfigKeypair,
      this.payer.publicKey, // Use payer as fee authority
      this.payer.publicKey, // Use payer as protocol fees authority
      this.payer.publicKey, // Use payer as reward emissions authority
      defaultProtocolFeeRatePer10000,
      tickSpacing,
      defaultFeeRatePer1000000,
    );
    this.whirlpoolConfig = initResult.whirlpoolsConfigPubkey;

    console.log('🔹 Creating token mint for SOL...');

    // Create token mint for SOL (tokenMint1)
    // Reuse existing USDC mint (this.usdcMint) as tokenMint2
    const [tokenMint1, tokenAta1] = await this.createToken2022Mint(SOL_DECIMALS);

    this.tokenMint1 = tokenMint1;
    this.tokenMint2 = this.usdcMint; // Reuse USDC from setupUSDC

    console.log('🔹 Ensuring SOL token mint is fully initialized...');
    // Ensure SOL token mint is fully initialized
    await waitForAccountInitialization(this.provider.connection, this.tokenMint1, 30000);

    console.log('🔹 Minting SOL tokens to payer...');
    // Mint SOL tokens to payer
    await mintTo(
      this.provider.connection,
      this.payer,
      this.tokenMint1,
      tokenAta1,
      this.payer,
      WHIRLPOOL_TOKEN_MINT_AMOUNT,
      undefined,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    // USDC was already minted in setupUSDC, no need to mint again

    console.log('🔹 Creating Whirlpool...');
    // Create Whirlpool
    try {
      const createWhirlpoolResult = await createWhirlpool(
        this.whirlpoolCtx,
        address(this.whirlpoolConfig.toBase58()),
        this.tokenMint1,
        this.tokenMint2,
        tickSpacing,
        undefined,
      );
      console.log('🔹 Whirlpool created...');
      this.whirlpool = createWhirlpoolResult.whirlpoolPda;
    } catch (error) {
      console.log('🔹 Error creating Whirlpool...');
      const errorString = error.toString();
      if (errorString.includes('Token order needs to be flipped')) {
        console.log('🔹 Token order needs to be flipped...');
        const createWhirlpoolResult = await createWhirlpool(
          this.whirlpoolCtx,
          address(this.whirlpoolConfig.toBase58()),
          this.tokenMint2,
          this.tokenMint1,
          tickSpacing,
          undefined,
        );
        this.whirlpool = createWhirlpoolResult.whirlpoolPda;
        // Swap the token mints
        const tmpToken = this.tokenMint2;
        this.tokenMint2 = this.tokenMint1;
        this.tokenMint1 = tmpToken;
      } else {
        throw error;
      }
    }

    // Wait for Whirlpool account to be initialized
    await waitForAccountInitialization(this.provider.connection, this.whirlpool, 30000);
  }

  /**
   * Open full-range Whirlpool position for fixed depositor
   */
  async openFullRangePosition(): Promise<void> {
    console.log('🔹 Opening Full-Range Position...');

    // Open a full-range position
    const openPositionResult = await openPosition(
      address(this.whirlpoolConfig.toBase58()),
      this.whirlpool,
      tickSpacing,
      this.tokenMint1,
      this.tokenMint2,
      INITIAL_POSITION_LIQUIDITY,
      true, // full range
      null,
      null,
      false,
      false,
    );

    this.positionPda = openPositionResult.positionPda;
    this.positionMint = openPositionResult.positionMintAddress;

    // Set up fixed depositor position ATA
    this.fixedDepositorPositionAta = getAssociatedTokenAddressSync(
      new PublicKey(this.positionMint),
      this.fixedDepositor.publicKey,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    // Transfer the position NFT to fixed depositor
    // First we need to get the payer's position ATA
    const payerPositionAta = getAssociatedTokenAddressSync(
      new PublicKey(this.positionMint),
      this.payer.publicKey,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    // Create the fixed depositor's position ATA
    await createAssociatedTokenAccount(
      this.provider.connection,
      this.payer,
      new PublicKey(this.positionMint),
      this.fixedDepositor.publicKey,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );

    // Transfer position NFT from payer to fixed depositor
    const { transfer } = await import('@solana/spl-token');
    await transfer(
      this.provider.connection,
      this.payer,
      payerPositionAta,
      this.fixedDepositorPositionAta,
      this.payer,
      1,
      undefined,
      undefined,
      TOKEN_2022_PROGRAM_ID,
    );
  }

  /**
   * Set up the complete test environment
   */
  async setupTestEnvironment(): Promise<void> {
    console.log('🚀 Setting up test environment...');

    // Fund payer first (needed for all subsequent transactions)
    await this.fundKeypair(this.payer.publicKey, 100);

    // Fund test users
    await this.fundKeypair(this.fixedDepositor.publicKey, 10);
    await this.fundKeypair(this.variableDepositor.publicKey, 10);

    // Set up USDC
    await this.setupUSDC();

    // Set up Whirlpool
    await this.setupWhirlpool();

    // Open full-range position
    await this.openFullRangePosition();

    console.log('✅ Test environment setup complete');
  }

  /**
   * Get a vault PDA
   */
  getVaultPDA(vaultId: bigint): [PublicKey, number] {
    return getVaultPDA(this.factory, vaultId, this.program.programId);
  }

  getVaultPositionTokenPDA(positionMint: PublicKey): [PublicKey, number] {
    return deriveVaultPositionTokenPDA(positionMint, this.program.programId);
  }
}
