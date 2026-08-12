'use strict';

const { sha256, sign, verify } = require('./crypto');

/** Sentinel "address" used as the toAddress for stake/unstake transactions. */
const STAKE_POOL = 'STAKE_POOL';

class Transaction {
  /**
   * @param {string|null} fromAddress - null for a coinbase / forging reward
   * @param {string|null} toAddress - STAKE_POOL for stake/unstake transactions
   * @param {number} amount - must be a positive integer (LMN has no decimals)
   * @param {number} [timestamp]
   * @param {'transfer'|'stake'|'unstake'|'reward'} [type]
   */
  constructor(fromAddress, toAddress, amount, timestamp = Date.now(), type = 'transfer') {
    this.fromAddress = fromAddress;
    this.toAddress = toAddress;
    this.amount = amount;
    this.timestamp = timestamp;
    this.type = type;
    this.signature = null;
    this.fromPublicKey = null; // PEM public key, set alongside signature
  }

  /** Deterministic string used both for hashing and for signing. Binding
   *  `type` into the payload stops a stake tx from being replayed as a
   *  transfer (or vice versa) — the signature only ever covers one intent. */
  toSignablePayload() {
    return JSON.stringify({
      fromAddress: this.fromAddress,
      toAddress: this.toAddress,
      amount: this.amount,
      timestamp: this.timestamp,
      type: this.type,
    });
  }

  /** Unique id for this transaction (used in Merkle trees and lookups). */
  calculateHash() {
    return sha256(this.toSignablePayload());
  }

  /**
   * Signs the transaction with the sender's private key.
   * `publicKeyPem` must hash (via addressFromPublicKey) to `fromAddress`,
   * which the caller (Wallet) guarantees by construction.
   */
  signTransaction(privateKeyPem, publicKeyPem) {
    if (this.fromAddress === null) {
      throw new Error('Coinbase / reward transactions cannot be signed.');
    }
    this.fromPublicKey = publicKeyPem;
    this.signature = sign(privateKeyPem, this.toSignablePayload());
  }

  /**
   * A transaction is valid if:
   *  - it is a reward transaction (fromAddress === null), OR
   *  - it carries a signature that verifies against fromPublicKey, and
   *    fromPublicKey actually hashes to the claimed fromAddress.
   */
  /**
   * @param {number|null} blockIndex - the index of the block this transaction
   *   is being validated as part of, if known. Only relevant for
   *   'genesis_stake' (see below).
   */
  isValid(blockIndex = null) {
    if (this.fromAddress === null) return this.type === 'reward';

    // genesis_stake seeds a validator's initial stake directly (no coins
    // move out of a balance, so no signature is needed) — but it may only
    // ever appear in the genesis block itself, never injected later.
    if (this.type === 'genesis_stake') return blockIndex === 0;

    if (!Number.isInteger(this.amount) || this.amount <= 0) return false;
    if (!this.signature || !this.fromPublicKey) return false;

    // Lazily required to avoid a circular import at module load time.
    const { addressFromPublicKey } = require('./crypto');
    if (addressFromPublicKey(this.fromPublicKey) !== this.fromAddress) return false;

    return verify(this.fromPublicKey, this.toSignablePayload(), this.signature);
  }

  static fromJSON(obj) {
    const tx = new Transaction(obj.fromAddress, obj.toAddress, obj.amount, obj.timestamp, obj.type);
    tx.signature = obj.signature;
    tx.fromPublicKey = obj.fromPublicKey;
    return tx;
  }
}

module.exports = Transaction;
module.exports.STAKE_POOL = STAKE_POOL;
