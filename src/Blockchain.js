'use strict';

const { sha256 } = require('./crypto');
const Block = require('./Block');
const Transaction = require('./Transaction');

const FORGING_REWARD = 10;

class Blockchain {
  /**
   * @param {{address: string, amount?: number, stake?: number}[]} genesisAllocations
   *   Initial balances (`amount`) and, optionally, initial stake (`stake`)
   *   minted directly in the genesis block. This solves a real bootstrapping
   *   problem: under proof-of-stake, nobody can be selected to forge a block
   *   until *someone* already has stake, but staking itself normally happens
   *   via a transaction that needs a block to be forged to take effect. Real
   *   PoS chains solve this by configuring one or more validators directly
   *   in genesis — this does the same thing instead of relying on
   *   proof-of-work to bootstrap new coins out of thin air.
   */
  constructor(genesisAllocations = []) {
    this.chain = [this.createGenesisBlock(genesisAllocations)];
    this.pendingTransactions = [];
    this.forgingReward = FORGING_REWARD;
  }

  createGenesisBlock(allocations) {
    const txs = [];
    for (const a of allocations) {
      if (a.amount) txs.push(new Transaction(null, a.address, a.amount, 0, 'reward'));
      if (a.stake) txs.push(new Transaction(a.address, Transaction.STAKE_POOL, a.stake, 0, 'genesis_stake'));
    }
    return new Block(0, 0, txs, '0'.repeat(64), null);
  }

  getLatestBlock() {
    return this.chain[this.chain.length - 1];
  }

  /**
   * Replays the whole chain into a { balances, stakes } snapshot.
   * balances = spendable LMN per address. stakes = LMN currently locked
   * in the stake pool per address (only staked coins count toward being
   * selected as a validator).
   */
  getState() {
    const balances = {};
    const stakes = {};
    const bump = (obj, key, delta) => {
      if (!key) return;
      obj[key] = (obj[key] || 0) + delta;
    };

    for (const block of this.chain) {
      for (const tx of block.transactions) {
        if (tx.type === 'reward') {
          bump(balances, tx.toAddress, tx.amount);
        } else if (tx.type === 'genesis_stake') {
          bump(stakes, tx.fromAddress, tx.amount);
        } else if (tx.type === 'stake') {
          bump(balances, tx.fromAddress, -tx.amount);
          bump(stakes, tx.fromAddress, tx.amount);
        } else if (tx.type === 'unstake') {
          bump(stakes, tx.fromAddress, -tx.amount);
          bump(balances, tx.fromAddress, tx.amount);
        } else {
          bump(balances, tx.fromAddress, -tx.amount);
          bump(balances, tx.toAddress, tx.amount);
        }
      }
    }
    return { balances, stakes };
  }

  getBalanceOfAddress(address) {
    return this.getState().balances[address] || 0;
  }

  getStakeOfAddress(address) {
    return this.getState().stakes[address] || 0;
  }

  /** Sorted [address, stakedAmount] pairs for every address with stake > 0. */
  getValidators() {
    const { stakes } = this.getState();
    return Object.entries(stakes)
      .filter(([, amount]) => amount > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /**
   * Weighted lottery: given a sorted list of [address, stake] pairs and a
   * hex seed, deterministically picks one address with probability
   * proportional to its stake. The seed is derived from public,
   * already-agreed-upon data (the previous block's hash + the next block's
   * index), so any node can recompute it and independently arrive at the
   * same expected forger — that agreement is what stands in for
   * proof-of-work's "longest valid chain wins" rule.
   */
  static pickValidator(validators, seedHex) {
    if (validators.length === 0) return null;
    const totalStake = validators.reduce((sum, [, amount]) => sum + amount, 0);
    if (totalStake <= 0) return null;

    const point = Number(BigInt('0x' + seedHex) % BigInt(totalStake));
    let cumulative = 0;
    for (const [address, amount] of validators) {
      cumulative += amount;
      if (point < cumulative) return address;
    }
    return validators[validators.length - 1][0]; // rounding fallback
  }

  /** Who is entitled to forge the *next* block, based on current chain state. */
  selectNextValidator() {
    const seed = sha256(this.getLatestBlock().hash + this.chain.length);
    return Blockchain.pickValidator(this.getValidators(), seed);
  }

  /**
   * Adds a transaction to the mempool after validating its signature and,
   * depending on type, that the sender can actually afford it:
   *  - transfer/stake: spendable balance covers amount + anything else pending
   *  - unstake: current stake covers amount + anything else pending unstake
   */
  addTransaction(transaction) {
    if (!transaction.fromAddress) {
      throw new Error('Transaction must include a from address.');
    }
    if (!transaction.isValid()) {
      throw new Error('Cannot add an invalid or unsigned transaction to the pool.');
    }
    if (!Number.isInteger(transaction.amount) || transaction.amount <= 0) {
      throw new Error('Transaction amount must be a positive integer.');
    }

    const state = this.getState();

    if (transaction.type === 'unstake') {
      const currentStake = state.stakes[transaction.fromAddress] || 0;
      const pendingUnstake = this.pendingTransactions
        .filter((tx) => tx.fromAddress === transaction.fromAddress && tx.type === 'unstake')
        .reduce((sum, tx) => sum + tx.amount, 0);
      if (transaction.amount + pendingUnstake > currentStake) {
        throw new Error('Not enough staked balance to unstake that much.');
      }
    } else {
      const spendableBalance = state.balances[transaction.fromAddress] || 0;
      const pendingSpend = this.pendingTransactions
        .filter((tx) => tx.fromAddress === transaction.fromAddress && tx.type !== 'unstake')
        .reduce((sum, tx) => sum + tx.amount, 0);
      if (transaction.amount + pendingSpend > spendableBalance) {
        throw new Error('Not enough balance (including pending transactions).');
      }
    }

    this.pendingTransactions.push(transaction);
    return transaction.calculateHash();
  }

  /**
   * Forges the next block if `wallet` is the validator currently selected
   * by the stake-weighted lottery. Pays `wallet` a forging reward, bundles
   * up the mempool, signs the block, and appends it — no hash-guessing
   * required.
   */
  forgeBlock(wallet) {
    const selected = this.selectNextValidator();
    if (!selected) {
      throw new Error('No validators have staked yet. Stake some LMN first with `stake`.');
    }
    if (selected !== wallet.address) {
      throw new Error(`Not this validator's turn to forge. Selected validator: ${selected}`);
    }

    const rewardTx = new Transaction(null, wallet.address, this.forgingReward, Date.now(), 'reward');
    const blockTransactions = [...this.pendingTransactions, rewardTx];

    const block = new Block(
      this.chain.length,
      Date.now(),
      blockTransactions,
      this.getLatestBlock().hash,
      wallet.address
    );
    block.signBlock(wallet.privateKey, wallet.publicKey);

    this.chain.push(block);
    this.pendingTransactions = [];
    return block;
  }

  /**
   * Validates the entire chain:
   *  - genesis block's stored hash matches a recalculated hash
   *  - each block's stored hash matches a recalculated hash
   *  - each block correctly references the previous block's hash
   *  - every transaction in every block carries a valid signature
   *  - every block's forger signature is valid
   *  - every block's forger was actually the validator the stake-weighted
   *    lottery would have selected, given the stake distribution *at that
   *    point in the chain's history* — this is the proof-of-stake analogue
   *    of proof-of-work's "does this hash meet the difficulty target?"
   */
  isChainValid() {
    const genesis = this.chain[0];
    if (genesis.index !== 0) return false;
    if (genesis.hash !== genesis.calculateHash()) return false;
    if (!genesis.hasValidTransactions()) return false;

    const balances = {};
    const stakes = {};
    const bump = (obj, key, delta) => {
      if (!key) return;
      obj[key] = (obj[key] || 0) + delta;
    };
    const applyBlock = (block) => {
      for (const tx of block.transactions) {
        if (tx.type === 'reward') bump(balances, tx.toAddress, tx.amount);
        else if (tx.type === 'genesis_stake') bump(stakes, tx.fromAddress, tx.amount);
        else if (tx.type === 'stake') {
          bump(balances, tx.fromAddress, -tx.amount);
          bump(stakes, tx.fromAddress, tx.amount);
        } else if (tx.type === 'unstake') {
          bump(stakes, tx.fromAddress, -tx.amount);
          bump(balances, tx.fromAddress, tx.amount);
        } else {
          bump(balances, tx.fromAddress, -tx.amount);
          bump(balances, tx.toAddress, tx.amount);
        }
      }
    };
    applyBlock(genesis);

    for (let i = 1; i < this.chain.length; i++) {
      const block = this.chain[i];
      const previous = this.chain[i - 1];

      if (!block.hasValidTransactions()) return false;
      if (block.hash !== block.calculateHash()) return false;
      if (block.previousHash !== previous.hash) return false;
      if (!block.verifyForgerSignature()) return false;

      const validators = Object.entries(stakes)
        .filter(([, amount]) => amount > 0)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const seed = sha256(previous.hash + block.index);
      const expectedForger = Blockchain.pickValidator(validators, seed);
      if (expectedForger !== block.forgerAddress) return false;

      applyBlock(block);
    }
    return true;
  }

  toJSON() {
    return {
      forgingReward: this.forgingReward,
      chain: this.chain,
      pendingTransactions: this.pendingTransactions,
    };
  }

  static fromJSON(obj) {
    const bc = new Blockchain([]);
    bc.forgingReward = obj.forgingReward;
    bc.chain = obj.chain.map(Block.fromJSON);
    bc.pendingTransactions = obj.pendingTransactions.map(Transaction.fromJSON);
    return bc;
  }
}

module.exports = Blockchain;
