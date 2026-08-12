'use strict';

/**
 * crypto.js
 * Thin wrapper around Node's built-in `crypto` module.
 * LumenChain deliberately avoids third-party crypto libraries: every
 * signature and hash in this project is produced with primitives that
 * ship with Node.js itself (SHA-256 and ECDSA over the secp256k1 curve,
 * the same curve used by Bitcoin and Ethereum).
 */

const crypto = require('crypto');

/** SHA-256 hash of a string, returned as a lowercase hex string. */
function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Generates a new secp256k1 ECDSA key pair.
 * Returns PEM-encoded keys so they are easy to serialize to disk.
 */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'secp256k1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

/** Signs `data` (a string) with a PEM-encoded private key. Returns hex signature. */
function sign(privateKeyPem, data) {
  const signer = crypto.createSign('SHA256');
  signer.update(data);
  signer.end();
  return signer.sign(privateKeyPem).toString('hex');
}

/** Verifies a hex signature of `data` against a PEM-encoded public key. */
function verify(publicKeyPem, data, signatureHex) {
  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(data);
    verifier.end();
    return verifier.verify(publicKeyPem, Buffer.from(signatureHex, 'hex'));
  } catch (_err) {
    return false;
  }
}

/**
 * A wallet "address" is the SHA-256 hash of the PEM public key, truncated
 * to 40 hex characters (20 bytes) and prefixed with "lmn" — this keeps
 * addresses short and human-shareable while still being derived
 * deterministically from the real public key used for signature checks.
 */
function addressFromPublicKey(publicKeyPem) {
  return 'lmn' + sha256(publicKeyPem).slice(0, 40);
}

/**
 * Builds a Merkle root from a list of transaction hashes.
 * If the list is empty, returns the hash of an empty string.
 * Odd levels duplicate the last node (the standard Bitcoin-style rule).
 */
function merkleRoot(hashes) {
  if (hashes.length === 0) return sha256('');
  let level = hashes.slice();
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : level[i];
      next.push(sha256(left + right));
    }
    level = next;
  }
  return level[0];
}

module.exports = { sha256, generateKeyPair, sign, verify, addressFromPublicKey, merkleRoot };
