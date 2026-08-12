#!/usr/bin/env node
'use strict';

const Wallet = require('./Wallet');
const storage = require('./storage');

function resolveAddress(nameOrAddress) {
  const names = storage.listWallets();
  if (names.includes(nameOrAddress)) {
    return storage.loadWallet(nameOrAddress).address;
  }
  return nameOrAddress;
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const value = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
      flags[key] = value;
      if (value !== true) i++;
    }
  }
  return flags;
}

function printHelp() {
  console.log(`LumenChain CLI (proof-of-stake)

Usage:
  node src/cli.js init [--genesis name:amount,name2:amount2]
  node src/cli.js wallet create <name>
  node src/cli.js wallet list
  node src/cli.js balance <name-or-address>
  node src/cli.js history <name-or-address>
  node src/cli.js send --from <name> --to <name-or-address> --amount <n>
  node src/cli.js stake --wallet <name> --amount <n>
  node src/cli.js unstake --wallet <name> --amount <n>
  node src/cli.js validators
  node src/cli.js forge --validator <name>
  node src/cli.js chain print
  node src/cli.js chain validate
`);
}

function main() {
  const [, , command, ...rest] = process.argv;

  switch (command) {
    case 'init': {
      const flags = parseFlags(rest);
      const allocations = [];
      if (flags.genesis && flags.genesis !== true) {
        for (const part of String(flags.genesis).split(',')) {
          const [name, balanceStr, stakeStr] = part.split(':');
          if (!name || !balanceStr) {
            throw new Error('Usage: --genesis name:balance[:stake],name2:balance2[:stake2]');
          }
          allocations.push({
            address: resolveAddress(name),
            amount: Number(balanceStr),
            stake: stakeStr ? Number(stakeStr) : 0,
          });
        }
      }
      const chain = storage.initChain(allocations);
      console.log(`Chain initialized with ${chain.chain[0].transactions.length} genesis transaction(s).`);
      if (chain.getValidators().length === 0) {
        console.log('Tip: no genesis stake was allocated, so nobody can forge yet.');
        console.log('Re-run with e.g. --genesis alice:1000:100 to give "alice" 1000 LMN, 100 of it pre-staked.');
      }
      break;
    }

    case 'wallet': {
      const [sub, name] = rest;
      if (sub === 'create') {
        if (!name) throw new Error('Usage: wallet create <name>');
        const wallet = new Wallet();
        storage.saveWallet(name, wallet);
        console.log(`Created wallet "${name}"`);
        console.log(`Address: ${wallet.address}`);
      } else if (sub === 'list') {
        const names = storage.listWallets();
        if (names.length === 0) {
          console.log('No wallets yet. Try: node src/cli.js wallet create alice');
        } else {
          for (const n of names) {
            console.log(`${n}: ${storage.loadWallet(n).address}`);
          }
        }
      } else {
        printHelp();
      }
      break;
    }

    case 'balance': {
      const [nameOrAddress] = rest;
      if (!nameOrAddress) throw new Error('Usage: balance <name-or-address>');
      const chain = storage.loadChain();
      const address = resolveAddress(nameOrAddress);
      const spendable = chain.getBalanceOfAddress(address);
      const staked = chain.getStakeOfAddress(address);
      console.log(`${address}: ${spendable} LMN spendable, ${staked} LMN staked`);
      break;
    }

    case 'history': {
      const [nameOrAddress] = rest;
      if (!nameOrAddress) throw new Error('Usage: history <name-or-address>');
      const chain = storage.loadChain();
      const address = resolveAddress(nameOrAddress);
      const entries = [];
      for (const block of chain.chain) {
        for (const tx of block.transactions) {
          if (tx.fromAddress === address || tx.toAddress === address) {
            entries.push({ blockIndex: block.index, ...tx });
          }
        }
      }
      if (entries.length === 0) console.log('No transactions found.');
      for (const tx of entries.reverse()) {
        console.log(`[block ${tx.blockIndex}] ${tx.type.toUpperCase().padEnd(8)} ${tx.amount} LMN  from ${tx.fromAddress || 'COINBASE'} -> ${tx.toAddress}`);
      }
      break;
    }

    case 'send': {
      const flags = parseFlags(rest);
      if (!flags.from || !flags.to || !flags.amount) {
        throw new Error('Usage: send --from <name> --to <name-or-address> --amount <n>');
      }
      const sender = storage.loadWallet(flags.from);
      const toAddress = resolveAddress(flags.to);
      const chain = storage.loadChain();
      const tx = sender.createTransaction(toAddress, Number(flags.amount));
      chain.addTransaction(tx);
      storage.saveChain(chain);
      console.log(`Transaction queued: ${sender.address} -> ${toAddress} (${flags.amount} LMN)`);
      console.log('It will be included in the next forged block.');
      break;
    }

    case 'stake': {
      const flags = parseFlags(rest);
      if (!flags.wallet || !flags.amount) {
        throw new Error('Usage: stake --wallet <name> --amount <n>');
      }
      const wallet = storage.loadWallet(flags.wallet);
      const chain = storage.loadChain();
      const tx = wallet.createStakeTransaction(Number(flags.amount));
      chain.addTransaction(tx);
      storage.saveChain(chain);
      console.log(`Stake queued: ${wallet.address} locks ${flags.amount} LMN.`);
      console.log('Takes effect once included in the next forged block.');
      break;
    }

    case 'unstake': {
      const flags = parseFlags(rest);
      if (!flags.wallet || !flags.amount) {
        throw new Error('Usage: unstake --wallet <name> --amount <n>');
      }
      const wallet = storage.loadWallet(flags.wallet);
      const chain = storage.loadChain();
      const tx = wallet.createUnstakeTransaction(Number(flags.amount));
      chain.addTransaction(tx);
      storage.saveChain(chain);
      console.log(`Unstake queued: ${wallet.address} releases ${flags.amount} LMN back to spendable balance.`);
      break;
    }

    case 'validators': {
      const chain = storage.loadChain();
      const validators = chain.getValidators();
      if (validators.length === 0) {
        console.log('No validators yet. Stake first with: node src/cli.js stake --wallet <name> --amount <n>');
      } else {
        const total = validators.reduce((sum, [, amt]) => sum + amt, 0);
        for (const [address, amount] of validators) {
          const pct = ((amount / total) * 100).toFixed(1);
          console.log(`${address}: ${amount} LMN staked (${pct}% chance per block)`);
        }
      }
      const next = chain.selectNextValidator();
      console.log(`Selected forger for block ${chain.chain.length}: ${next || 'n/a'}`);
      break;
    }

    case 'forge': {
      const flags = parseFlags(rest);
      if (!flags.validator) throw new Error('Usage: forge --validator <name>');
      const wallet = storage.loadWallet(flags.validator);
      const chain = storage.loadChain();
      const block = chain.forgeBlock(wallet);
      storage.saveChain(chain);
      console.log(`Forged block ${block.index} by ${wallet.address}`);
      console.log(`Hash: ${block.hash}`);
      console.log(`Reward: ${chain.forgingReward} LMN -> ${wallet.address}`);
      break;
    }

    case 'chain': {
      const [sub] = rest;
      const chain = storage.loadChain();
      if (sub === 'validate') {
        console.log(chain.isChainValid() ? 'Chain is valid.' : 'Chain is INVALID.');
      } else {
        console.log(JSON.stringify(chain.toJSON(), null, 2));
      }
      break;
    }

    default:
      printHelp();
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
