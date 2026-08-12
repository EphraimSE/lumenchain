'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Blockchain = require('../src/Blockchain');
const Wallet = require('../src/Wallet');
const Transaction = require('../src/Transaction');

/** A chain with one wallet pre-funded and pre-staked, ready to forge immediately. */
function chainWithGenesisValidator(balance = 1000, stake = 100) {
  const validator = new Wallet();
  const chain = new Blockchain([{ address: validator.address, amount: balance, stake }]);
  return { chain, validator };
}

test('genesis block applies balance and stake allocations', () => {
  const { chain, validator } = chainWithGenesisValidator(1000, 100);
  assert.equal(chain.getBalanceOfAddress(validator.address), 1000);
  assert.equal(chain.getStakeOfAddress(validator.address), 100);
  assert.deepEqual(chain.getValidators(), [[validator.address, 100]]);
});

test('with a single validator, that validator is always selected', () => {
  const { chain, validator } = chainWithGenesisValidator();
  assert.equal(chain.selectNextValidator(), validator.address);
});

test('forging pays the reward and clears the mempool', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const block = chain.forgeBlock(validator);
  assert.equal(block.forgerAddress, validator.address);
  assert.equal(chain.getBalanceOfAddress(validator.address), 1000 + chain.forgingReward);
  assert.equal(chain.pendingTransactions.length, 0);
});

test('forgeBlock rejects a wallet that was not selected', () => {
  const { chain } = chainWithGenesisValidator();
  const outsider = new Wallet();
  assert.throws(() => chain.forgeBlock(outsider), /Not this validator's turn/);
});

test('forgeBlock refuses to run before anyone has staked', () => {
  const chain = new Blockchain([]);
  const someone = new Wallet();
  assert.throws(() => chain.forgeBlock(someone), /No validators have staked/);
});

test('a stake transaction moves coins from balance into the stake pool once forged', () => {
  const { chain, validator } = chainWithGenesisValidator(1000, 100);
  const stakeTx = validator.createStakeTransaction(200);
  chain.addTransaction(stakeTx);
  chain.forgeBlock(validator);

  assert.equal(chain.getStakeOfAddress(validator.address), 300);
  // balance = 1000 - 200 staked + forging reward
  assert.equal(chain.getBalanceOfAddress(validator.address), 1000 - 200 + chain.forgingReward);
});

test('an unstake transaction moves coins back to spendable balance once forged', () => {
  const { chain, validator } = chainWithGenesisValidator(1000, 100);
  const unstakeTx = validator.createUnstakeTransaction(40);
  chain.addTransaction(unstakeTx);
  chain.forgeBlock(validator);

  assert.equal(chain.getStakeOfAddress(validator.address), 60);
  assert.equal(chain.getBalanceOfAddress(validator.address), 1000 + 40 + chain.forgingReward);
});

test('rejects unstaking more than is currently staked', () => {
  const { chain, validator } = chainWithGenesisValidator(1000, 100);
  const tx = validator.createUnstakeTransaction(500);
  assert.throws(() => chain.addTransaction(tx), /Not enough staked balance/);
});

test('rejects a transaction forged with the wrong private key', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const bob = new Wallet();
  const mallory = new Wallet();

  const forged = new Transaction(validator.address, bob.address, 10, Date.now(), 'transfer');
  forged.signTransaction(mallory.privateKey, mallory.publicKey);

  assert.throws(() => chain.addTransaction(forged), /invalid or unsigned/);
});

test('rejects a genesis_stake transaction injected outside the genesis block', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const sneaky = new Transaction(validator.address, Transaction.STAKE_POOL, 50, Date.now(), 'genesis_stake');
  // No signature at all, and even if it had one, genesis_stake is only valid at blockIndex 0.
  assert.throws(() => chain.addTransaction(sneaky));
});

test('validator selection is weighted: a much larger stake wins far more often', () => {
  const whale = new Wallet();
  const shrimp = new Wallet();
  const chain = new Blockchain([
    { address: whale.address, amount: 0, stake: 990 },
    { address: shrimp.address, amount: 0, stake: 10 },
  ]);

  let whaleWins = 0;
  const validators = chain.getValidators();
  for (let i = 0; i < 200; i++) {
    // Simulate 200 distinct "next block" seeds without actually forging 200 blocks.
    const { sha256 } = require('../src/crypto');
    const seed = sha256('fake-previous-hash-' + i);
    if (Blockchain.pickValidator(validators, seed) === whale.address) whaleWins++;
  }
  assert.ok(whaleWins > 150, `expected whale (99% stake) to win most rounds, won ${whaleWins}/200`);
});

test('isChainValid passes for a chain forged by legitimate validators', () => {
  const { chain, validator } = chainWithGenesisValidator();
  chain.forgeBlock(validator);
  chain.forgeBlock(validator);
  assert.equal(chain.isChainValid(), true);
});

test('isChainValid detects a tampered transaction amount', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const bob = new Wallet();
  chain.addTransaction(validator.createTransaction(bob.address, 10));
  chain.forgeBlock(validator);

  assert.equal(chain.isChainValid(), true);
  chain.chain[chain.chain.length - 1].transactions[0].amount = 999999;
  assert.equal(chain.isChainValid(), false);
});

test('isChainValid detects a relinked block with a bad previousHash', () => {
  const { chain, validator } = chainWithGenesisValidator();
  chain.forgeBlock(validator);
  chain.forgeBlock(validator);

  assert.equal(chain.isChainValid(), true);
  chain.chain[1].previousHash = 'f'.repeat(64);
  assert.equal(chain.isChainValid(), false);
});

test('isChainValid detects a block forged by an unselected validator', () => {
  const whale = new Wallet();
  const shrimp = new Wallet();
  const chain = new Blockchain([
    { address: whale.address, amount: 0, stake: 990 },
    { address: shrimp.address, amount: 0, stake: 10 },
  ]);

  // Whichever of the two is legitimately selected, forge with the other instead.
  const selected = chain.selectNextValidator();
  const impostor = selected === whale.address ? shrimp : whale;

  // Bypass forgeBlock's own check to simulate a malicious node forging out of turn.
  const Block = require('../src/Block');
  const block = new Block(chain.chain.length, Date.now(), [], chain.getLatestBlock().hash, impostor.address);
  block.signBlock(impostor.privateKey, impostor.publicKey);
  chain.chain.push(block);

  assert.equal(chain.isChainValid(), false);
});

test('isChainValid detects a forged block signature', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const block = chain.forgeBlock(validator);
  block.forgerSignature = 'ff'.repeat(64); // garbage signature
  assert.equal(chain.isChainValid(), false);
});

test('serialization round-trip preserves balances, stakes, and validity', () => {
  const { chain, validator } = chainWithGenesisValidator();
  const bob = new Wallet();
  chain.addTransaction(validator.createTransaction(bob.address, 5));
  chain.forgeBlock(validator);

  const restored = Blockchain.fromJSON(JSON.parse(JSON.stringify(chain.toJSON())));
  assert.equal(restored.isChainValid(), true);
  assert.equal(restored.getBalanceOfAddress(bob.address), 5);
  assert.equal(restored.chain.length, chain.chain.length);
});
