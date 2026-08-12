# LumenChain

![tests](https://github.com/ephraimse/lumenchain/actions/workflows/test.yml/badge.svg)

A small, original **proof-of-stake** blockchain and cryptocurrency, written
from scratch in Node.js. No third-party crypto or blockchain libraries —
signing and hashing use only Node's built-in `crypto` module (SHA-256 and
ECDSA over secp256k1, the same curve Bitcoin and Ethereum use).

This is an educational implementation meant to show how proof-of-stake
consensus actually works: staking coins to become a validator, a
stake-weighted lottery that picks who forges the next block, signed
transactions, balance/stake tracking, and full-chain validation that
re-checks every block was forged by whoever the lottery would have picked.
It is not audited, not optimized, and not intended to hold real value.

## Why proof-of-stake, and how it differs from proof-of-work

In proof-of-work, a miner earns the right to add a block by burning
electricity — repeatedly hashing until a hash meets some difficulty target.
In proof-of-stake, a validator earns that right by **locking up coins**
("staking"). The chain runs a deterministic, stake-weighted lottery for
each block: an address with 3x the staked coins of another is 3x as likely
to be picked. No computational race, no wasted hashing — just an economic
bond. If a validator ever tried to forge a block they weren't legitimately
selected for, `isChainValid()` catches it, exactly the way a bad
proof-of-work hash would fail a difficulty check.

```
Wallet ──stakes──▶ Stake pool ──weighted lottery──▶ selected validator
                                                          │
                                                    forgeBlock()
                                                          │
                                             signs block with private key
                                                          │
                                                   appended to──▶ Chain
```

## How the validator lottery works

For block `N`, the seed is `sha256(previousBlockHash + N)` — data every
node already agrees on. That seed is turned into a number and used to pick
a point along a cumulative distribution of all current stakes (sorted by
address for determinism). Whoever's stake range contains that point is the
selected validator for block `N`. Anyone can recompute this independently
and arrive at the same answer, which is what lets `isChainValid()` verify,
after the fact, that every block in the chain really was forged by the
validator who was supposed to forge it — see `Blockchain.pickValidator` and
`Blockchain.isChainValid` in `src/Blockchain.js`.

## Project layout

- **`src/crypto.js`** — SHA-256 hashing, secp256k1 keypair generation,
  ECDSA sign/verify, address derivation, and Merkle root calculation, all via
  Node's built-in `crypto` module.
- **`src/Transaction.js`** — a signed transfer, stake, or unstake action.
  `type` is one of `transfer`, `stake`, `unstake`, `reward` (a forging
  payout, `fromAddress: null`, unsigned), or `genesis_stake` (used only
  inside the genesis block — see "Bootstrapping" below).
- **`src/Block.js`** — an index, timestamp, transaction list, a Merkle root
  of those transactions, a link to the previous block's hash, the address
  of the validator who forged it, and that validator's signature over the
  block hash. There's no nonce and no `mine()` — proof-of-stake doesn't need
  one.
- **`src/Blockchain.js`** — holds the chain and the pending-transaction pool.
  `getState()` replays the whole chain into `{ balances, stakes }`.
  `selectNextValidator()` / `pickValidator()` run the stake-weighted lottery.
  `forgeBlock(wallet)` checks the caller was actually selected, pays a
  forging reward, and seals a new block. `isChainValid()` re-verifies every
  hash, link, signature, *and* that each block's forger really was the
  lottery's pick at that point in history.
- **`src/Wallet.js`** — generates a keypair, derives a short address
  (`lmn...`), and can build signed transfer/stake/unstake transactions.
- **`src/storage.js`** + **`src/cli.js`** — JSON-file persistence and a
  command-line interface so the chain and wallets survive between commands.

## Requirements

- Node.js 18+

## Try it

```bash
git clone https://github.com/EphraimSE/lumenchain.git
cd lumenchain

node src/cli.js wallet create alice          # generate a keypair + address
node src/cli.js wallet create bob

# Bootstrap the chain: alice gets 1000 LMN, 200 of it pre-staked so she can
# forge the very first block (see "Bootstrapping" below for why this is needed).
node src/cli.js init --genesis alice:1000:200

node src/cli.js validators                    # who's staked, who forges next
node src/cli.js forge --validator alice        # alice forges block 1, earns the reward
node src/cli.js balance alice

node src/cli.js send --from alice --to bob --amount 50
node src/cli.js forge --validator alice        # the transfer gets included here
node src/cli.js balance bob

node src/cli.js stake --wallet bob --amount 20 # bob stakes, becoming eligible to forge too
node src/cli.js forge --validator alice        # takes effect once forged in
node src/cli.js validators                     # now shows both alice and bob, weighted by stake

node src/cli.js unstake --wallet bob --amount 5
node src/cli.js history alice
node src/cli.js chain validate
```

Wallets are saved to `./wallets/<name>.json` (private key included — this is
a learning project, not a secure wallet, see below) and the chain lives at
`./data/blockchain.json`. Both directories are git-ignored.

### Bootstrapping: why `init --genesis` takes a stake amount too

Proof-of-stake has a chicken-and-egg problem at the very start: forging a
block requires an already-staked validator, but staking normally happens
*via* a transaction, which itself needs a block forged to take effect.
Real proof-of-stake chains solve this by hardcoding one or more initial
validators into the genesis configuration — LumenChain does the same with
`--genesis name:balance:stake`. After that first validator can forge, more
addresses can stake normally through ordinary transactions.

## Tests

```bash
npm test
```

Runs the suite in `test/blockchain.test.js` using Node's built-in test
runner (`node:test`) — no test framework dependency needed. Covers: genesis
allocation and stake seeding, single- and multi-validator selection,
stake-weighted lottery fairness, forging rewards, staking/unstaking balance
movement, rejecting overspends and over-unstaking, rejecting a transaction
forged with the wrong private key, rejecting a `genesis_stake` transaction
smuggled into a later block, detecting a tampered transaction after the
fact, detecting a relinked/tampered `previousHash`, detecting a block
forged by a validator who wasn't actually selected, detecting a forged
block signature, and a full serialize/deserialize round-trip.

## Design notes & honest limitations

- **Account-based, not UTXO.** Balances and stakes are computed by walking
  the chain and replaying every transaction, similar to Ethereum's model
  rather than Bitcoin's UTXO set. Simpler to reason about; recomputing state
  is O(chain length), which wouldn't scale in a real system without
  checkpointing.
- **No networking.** There's no peer-to-peer layer, so there's a single
  local chain per `data/` directory and no consensus between nodes. Adding
  a gossip/sync layer (e.g. over WebSockets) so multiple nodes converge on
  the same chain, and slash/penalize a validator caught forging out of turn
  or forging two conflicting blocks, would be the natural next step.
- **No slashing.** Real proof-of-stake systems penalize validators caught
  misbehaving (e.g. equivocating — signing two different blocks for the
  same height) by burning some of their stake. `isChainValid()` here only
  *rejects* an invalid chain; it doesn't yet model punishing the validator
  who produced it.
- **Plaintext private keys.** Wallet files store the raw PEM private key on
  disk for simplicity. A real wallet would encrypt this at rest.
- **Simple lottery, not a VRF.** The validator selection uses a public,
  deterministic hash of already-known data as its randomness source. Real
  proof-of-stake systems (e.g. Ethereum's) use a Verifiable Random
  Function so the *next* validator can't be predicted too far in advance —
  a nice extension, but more cryptographic machinery than this project
  needs to demonstrate the core idea.

## License

MIT — see [LICENSE](./LICENSE).
