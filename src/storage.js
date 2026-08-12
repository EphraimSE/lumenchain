'use strict';

const fs = require('fs');
const path = require('path');
const Blockchain = require('./Blockchain');
const Wallet = require('./Wallet');

const DATA_DIR = path.join(__dirname, '..', 'data');
const WALLET_DIR = path.join(__dirname, '..', 'wallets');
const CHAIN_FILE = path.join(DATA_DIR, 'blockchain.json');

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(WALLET_DIR, { recursive: true });
}

function chainExists() {
  return fs.existsSync(CHAIN_FILE);
}

function saveChain(blockchain) {
  ensureDirs();
  fs.writeFileSync(CHAIN_FILE, JSON.stringify(blockchain.toJSON(), null, 2));
}

/** Creates a brand-new chain with the given genesis allocations. Fails if one already exists. */
function initChain(genesisAllocations = []) {
  ensureDirs();
  if (chainExists()) {
    throw new Error('A chain already exists at data/blockchain.json. Delete it first to re-init.');
  }
  const chain = new Blockchain(genesisAllocations);
  saveChain(chain);
  return chain;
}

function loadChain() {
  ensureDirs();
  if (!chainExists()) {
    throw new Error('No chain found. Run `node src/cli.js init` first.');
  }
  const raw = JSON.parse(fs.readFileSync(CHAIN_FILE, 'utf8'));
  return Blockchain.fromJSON(raw);
}

function walletPath(name) {
  return path.join(WALLET_DIR, `${name}.json`);
}

function saveWallet(name, wallet) {
  ensureDirs();
  const file = walletPath(name);
  if (fs.existsSync(file)) {
    throw new Error(`A wallet named "${name}" already exists.`);
  }
  fs.writeFileSync(file, JSON.stringify(wallet.toJSON(), null, 2));
}

function loadWallet(name) {
  const file = walletPath(name);
  if (!fs.existsSync(file)) {
    throw new Error(`No wallet named "${name}" found in ./wallets`);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Wallet.fromJSON(raw);
}

function listWallets() {
  ensureDirs();
  return fs
    .readdirSync(WALLET_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''));
}

module.exports = { saveChain, initChain, loadChain, saveWallet, loadWallet, listWallets, chainExists };
