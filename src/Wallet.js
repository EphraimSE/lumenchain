'use strict';

const { generateKeyPair, addressFromPublicKey } = require('./crypto');
const Transaction = require('./Transaction');
const { STAKE_POOL } = Transaction;

class Wallet {
  constructor(keyPair = generateKeyPair()) {
    this.publicKey = keyPair.publicKey;
    this.privateKey = keyPair.privateKey;
    this.address = addressFromPublicKey(this.publicKey);
  }

  /** Builds and signs a transaction sending `amount` to `toAddress`. */
  createTransaction(toAddress, amount) {
    const tx = new Transaction(this.address, toAddress, amount, Date.now(), 'transfer');
    tx.signTransaction(this.privateKey, this.publicKey);
    return tx;
  }

  /** Locks `amount` LMN into the stake pool, making this address eligible to forge blocks. */
  createStakeTransaction(amount) {
    const tx = new Transaction(this.address, STAKE_POOL, amount, Date.now(), 'stake');
    tx.signTransaction(this.privateKey, this.publicKey);
    return tx;
  }

  /** Unlocks `amount` LMN of previously staked coin back into spendable balance. */
  createUnstakeTransaction(amount) {
    const tx = new Transaction(this.address, STAKE_POOL, amount, Date.now(), 'unstake');
    tx.signTransaction(this.privateKey, this.publicKey);
    return tx;
  }

  toJSON() {
    return { address: this.address, publicKey: this.publicKey, privateKey: this.privateKey };
  }

  static fromJSON(obj) {
    const wallet = new Wallet({ publicKey: obj.publicKey, privateKey: obj.privateKey });
    return wallet;
  }
}

module.exports = Wallet;
