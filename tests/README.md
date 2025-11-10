# Orca Saffron Test Suite

Comprehensive test suite for the Orca CLMM Interest Rate Swap Vault program.

## Structure

### Test Context (`testContext.ts`)

The `TestContext` class provides a complete testing environment that automatically sets up:

- ✅ Solana connection and Anchor provider
- ✅ Orca Whirlpool program integration
- ✅ SOL/USDC Whirlpool pool
- ✅ Full-range position NFT
- ✅ Test users (fixed and variable depositors)
- ✅ Token mints (USDC for vault capacity)
- ✅ PDA derivation helpers

### Utilities

#### `utils/constants.ts`

- Whirlpool configuration (tick spacing, fee rates)
- Test amounts (vault capacity, liquidity)
- Time constants (lock duration)

#### `utils/pda.ts`

- Factory PDA derivation
- Vault PDA derivation (with vault ID)

#### `utils/waitForConfirmation.ts`

- Account initialization monitoring
- Account change detection

#### `utils/sendTransaction.ts`

- Transaction sending helpers for new Solana SDK

### Whirlpool Helpers

#### `whirlpool/initializeWhirlpoolConfigs.ts`

- Initialize Orca Whirlpool config
- Set up config extension
- Initialize fee tier

#### `whirlpool/createWhirlpool.ts`

- Create concentrated liquidity pool
- Handle token ordering

#### `whirlpool/openPosition.ts`

- Open full-range positions (MIN_TICK to MAX_TICK)
- Open concentrated positions (specific price ranges)
- Automatic tick array initialization

## Test Phases

### Phase 1: Factory and Vault Core (`phase1-factory-vault.test.ts`)

Tests the core vault functionality:

- Factory initialization
- Vault creation with capacity
- Fixed side position deposit (full-range validation)
- Variable side USDC deposit (single depositor constraint)
- Fixed side withdrawal (time-lock enforcement)

### Phase 2: Upfront Payment (`phase2-upfront-payment.test.ts`)

Tests the upfront payment mechanism:

- Fixed side claiming USDC payment
- Authorization checks
- Double-claim prevention

### Phase 3: Fee Collection (`phase3-fee-collection.test.ts`)

Tests fee collection and distribution:

- CPI to Orca Whirlpool for fee collection
- Fee tracking (SOL + USDC)
- Variable side fee withdrawal
- Authorization and sequencing

### Full Lifecycle (`full-lifecycle.test.ts`)

End-to-end test of complete vault lifecycle:

1. Initialize factory
2. Create vault
3. Fixed side deposits position
4. Variable side deposits USDC
5. Fixed side claims upfront payment
6. Wait for lock period (300 seconds)
7. Fixed side withdraws position
8. Collect fees via CPI
9. Variable side withdraws fees

## Usage

### Setup

Install dependencies:

```bash
yarn install
```

### Run Tests

Run all tests:

```bash
anchor test
```

Run specific phase:

```bash
anchor test --skip-build -- --grep "Phase 1"
```

Run lifecycle test:

```bash
anchor test --skip-build -- --grep "Full Lifecycle"
```

### Test Development

When implementing a new instruction:

1. Update the program code in `programs/orca_saffron/src/`
2. Build the program: `anchor build`
3. Replace `// TODO` comments in the corresponding test file
4. Run the test to verify functionality

Example:

```typescript
// In phase1-factory-vault.test.ts
it('should initialize the factory', async () => {
  await ctx.program.methods
    .initializeFactory()
    .accountsStrict({
      factory: ctx.factory,
      authority: ctx.payer.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([ctx.payer])
    .rpc();

  const factoryAccount = await ctx.program.account.factory.fetch(ctx.factory);
  assert.equal(factoryAccount.vaultCount.toNumber(), 0);
  assert.equal(factoryAccount.authority.toBase58(), ctx.payer.publicKey.toBase58());
});
```

## Key Test Validations

### Full-Range Position Validation

- Position must have `tick_lower_index == MIN_TICK_INDEX`
- Position must have `tick_upper_index == MAX_TICK_INDEX`
- Position must be from SOL/USDC pool

### Single Variable Depositor

- Vault can only accept one variable side deposit
- Must pay exact capacity amount

### Time-Lock Enforcement

- Fixed side cannot withdraw before `lock_start_time + lock_duration`
- Lock starts immediately when variable depositor pays

### CPI to Orca

- Uses vault PDA as signer
- Collects both SOL and USDC fees
- Stores fee amounts in vault state

## Development Checklist

- [ ] Phase 1: Core Instructions

  - [ ] initialize_factory
  - [ ] create_vault
  - [ ] deposit_fixed_side (with full-range validation)
  - [ ] deposit_variable_side (with single depositor constraint)
  - [ ] withdraw_fixed_side (with time-lock)

- [ ] Phase 2: Upfront Payment

  - [ ] claim_upfront_payment

- [ ] Phase 3: Fee Collection

  - [ ] collect_fees_for_variable (CPI to Orca)
  - [ ] withdraw_variable_side

- [ ] Test Coverage
  - [ ] All positive test cases
  - [ ] All negative test cases (rejections)
  - [ ] Edge cases (zero fees, timing boundaries)
  - [ ] Full lifecycle integration

## Notes

- Tests use Token-2022 program for all tokens
- Whirlpool setup uses local Orca program copy (`whirlpool-20250306.so`)
- Lock duration is 300 seconds (5 minutes) for quick testing
- All test users are funded with 10 SOL via airdrop
- Variable depositor receives 10x vault capacity in USDC for testing
