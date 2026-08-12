'use strict';

const { sha256, merkleRoot, sign, verify, addressFromPublicKey } = require('./crypto');
const Transaction = require('./Transaction');

class Block {
  /**
   * @param {number} index
   * @param {number} timestamp
   * @param {Transaction[]} transactions
   * @param {string} previousHash
   * @param {string|null} forgerAddress - null only for the genesis block
   */
  constructor(index, timestamp, transactions, previousHash = '', forgerAddress = null) {
    this.index = index;
    this.timestamp = timestamp;
    this.transactions = transactions;
    this.previousHash = previousHash;
    this.forgerAddress = forgerAddress;
    this.merkleRoot = merkleRoot(transactions.map((tx) => tx.calculateHash()));
    this.forgerPublicKey = null;
    this.forgerSignature = null;
    this.hash = this.calculateHash();
  }

  /**
   * Hash covers the block header: index, timestamp, previousHash, merkleRoot,
   * and the chosen forger's address. There is no nonce — under proof-of-stake
   * a block doesn't need "work" to be found, it needs to be produced by the
   * validator who was legitimately selected to forge it (see
   * Blockchain.selectNextValidator) and then signed by them.
   */
  calculateHash() {
    return sha256(
      this.index + this.previousHash + this.timestamp + this.merkleRoot + (this.forgerAddress || '')
    );
  }

  /**
   * The selected validator signs the block hash with their private key,
   * proving they authorized this exact block (and, transitively, that they
   * really do control the stake behind `forgerAddress`).
   */
  signBlock(privateKeyPem, publicKeyPem) {
    this.forgerPublicKey = publicKeyPem;
    this.forgerSignature = sign(privateKeyPem, this.hash);
  }

  /** Genesis has no forger to verify; every other block must carry a valid signature. */
  verifyForgerSignature() {
    if (this.index === 0) return true;
    if (!this.forgerAddress || !this.forgerPublicKey || !this.forgerSignature) return false;
    if (addressFromPublicKey(this.forgerPublicKey) !== this.forgerAddress) return false;
    return verify(this.forgerPublicKey, this.hash, this.forgerSignature);
  }

  /** Every non-reward transaction in the block must carry a valid signature. */
  hasValidTransactions() {
    return this.transactions.every((tx) => tx.isValid(this.index));
  }

  static fromJSON(obj) {
    const txs = obj.transactions.map(Transaction.fromJSON);
    const block = new Block(obj.index, obj.timestamp, txs, obj.previousHash, obj.forgerAddress);
    block.merkleRoot = obj.merkleRoot;
    block.forgerPublicKey = obj.forgerPublicKey;
    block.forgerSignature = obj.forgerSignature;
    block.hash = obj.hash;
    return block;
  }
}

module.exports = Block;
