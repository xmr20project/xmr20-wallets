# engine/holder-wasm/ — the holder engine (Rust → WebAssembly)

`holder.wasm` is the XMR20 holder engine all three wallets load. It does five jobs:

- derives the token keys from the Monero recovery phrase (scheme XMR20-TKD1)
- scans the Monero chain for XMR20 records, locally on your device
- builds and proves records: open and private transfers, Make private / Make open, bridge burns
- builds the Monero "carrier" transactions that publish those records
- saves scan progress
- reports the block of every note it holds, and checks transfers still waiting in the Monero node's pool for this wallet,
  without applying them (so wallets can show incoming tokens as Pending, then Confirming n/10)
- the Monero Market (since 31 October 2026, experimental): anchored lots (records XA1/XL1), whole-lot sales in one Monero
  transaction where each wallet signs only its own inputs, spare anchors made ahead of time, and the lot rules every reader
  applies from the mainnet start block 3,796,100
- sign to move (since 2 November 2026): Open tokens held at a plain Monero address (one that never opened an XMR20 wallet,
  such as a Feather or Cake Wallet address) move when that address signs a message with its own wallet (record XW1, from the
  mainnet start block 3,797,288)
- fast start (since 2 November 2026): it rebuilds the token ledger from the XMR20 indexers' list of record transactions
  (`recordEntries`, every record checked again), checks the issuer's signed daily checkpoint (`checkpointVerify`; public copy in
  [xmr20-checkpoints](https://github.com/xmr20project/xmr20-checkpoints)), and, as it reads blocks itself, checks that each block's
  records are exactly the listed ones in block order (otherwise the wallet reads the token history from the chain)
- sign to trade (since 2 November 2026): the Monero Market for wallets that only sign messages (record XT1, from the mainnet
  start block 3,797,400). A lot is listed by a signed message and held by a key nobody can sign for; a buyer reserves it by
  a signed message and pays the seller directly; a claim names that payment and its transaction key, and the engine
  settles it at the end of its block after checking the payment (`check_tx_key` and the amount commitment). The host
  fetches each claimed payment from the Monero node (`resolveClaims`, `paymentFacts`)

> **EXPERIMENTAL research code, not independently reviewed.** Private proofs use Penumbra's unchanged circuits and
> its published proving keys. XMR20 ran no trusted setup of its own.

## Files

| Path | What it is |
|---|---|
| `holder.wasm` | The built engine (`xmr20-holder-wasm 0.0.7-address-moves` with fast start, sign to trade and open tokens, built from `crate/` and `core/` with `XMR20_MARKET_MAINNET_ACTIVATION=3796100`, `XMR20_ADDRESS_MOVES_MAINNET_ACTIVATION=3797288`, `XMR20_TRADES_MAINNET_ACTIVATION=3797400`, `XMR20_OPEN_TOKENS_MAINNET_ACTIVATION=3812510`, `XMR20_TRADE_TIE_MAINNET_ACTIVATION=3835656` and `XMR20_COSIGNED_CREDITS_MAINNET=3836755:d195a4821665865f56242ff88e081a63d51ce4903d99736028af6051353f1c46`, rustc 1.99.0 (`b940084d7`), sha256 `686ee755…`). The engine of XMR20 Wallet 0.1.182: from block 3,836,755 a bridge credit counts only with two signatures. The engine `5c5d20e4…` of 0.1.181 has block 3,836,900 there, `1620c1ef…` of 0.1.179 and 0.1.180 has block 3,837,300 there; `a22534e7…` of 0.1.178 does not have this rule. From block 3,835,656 a payment belongs to the first reservation that asked the seller for exactly its amount. The engine `55947ac3…` of 0.1.175 to 0.1.177 does not have that one. Its error-message paths name no folder of the build machine. |
| `mordinals.wasm` | The Mordinals engine the Chrome extension runs as `vendor/mordinals.wasm` since 0.1.142 (sha256 `b892485a…` since 0.1.144, cleaned the same way as `holder.wasm`; before that `fbd2d908…`; the same file as the xmr20.org wallet's): this engine plus three operations in `mordinals/mordinals_ops.rs`. `mordinalsFind` finds which entries of the public Mordinals owner list belong to this wallet, `mordinalsClaimSign` signs a claim with the owner coin's one-time key, and `mordinalsSign` signs one line of text that starts with "Mordinals move/list/cancel/reserve: " or "XMR721 collection/mint/burn: ". None of them builds or spends a Monero transaction, and the keys never leave the engine. |
| `mordinals/` | `mordinals_ops.rs` and `build.mjs`, which builds `mordinals.wasm` from a copy of `crate/` with that file added: one module line in `native.rs`, one dispatch line in `lib.rs`, the engine info string extended with `"mordinals":"local-candidate-2-xmr721"` (what the installed engine reports), and the package renamed `xmr20-holder-wasm-mordinals`. |
| `crate/` | The wasm crate (`xmr20-holder-wasm-market`): `src/lib.rs` (token engine API), `src/native.rs` (the Monero side: scanning your XMR and building carrier transactions), `src/market_ops.rs` and `src/native_market.rs` (lots, sales and spare anchors), `src/nft_ops.rs` and `src/nft_v2.rs` (anchored NFT sales, not open yet). The `lab-adversary` feature is a separately built TEST-ONLY copy for the settlement tests; the wallets never use it. |
| `core/` | `xmr20-market-core`: the token format (records, ledger rules, proofs over Penumbra's circuits) plus the market's lot rules (`src/market.rs`), open tokens made on Monero (`src/open.rs`, deploy and mint records from block 3,812,510; tests `src/open_tests.rs`, `src/review_tests.rs`, `src/review_text_tests.rs`), sign to move (`src/address.rs`), sign to trade (`src/trade.rs`, tests `src/trade_tests.rs`), the daily checkpoint anchor (`src/checkpoint.rs`) and the activation gates. The bridge's indexer and issuer use it too, built with the same start block. |
| `vendor/monero-wallet/` | A vendored copy of the `monero-wallet` crate, used to build Monero transactions. |
| `vendor/penumbra-sdk-shielded-pool/` | Penumbra's `penumbra-sdk-shielded-pool` 2.1.1. Two files differ from upstream (`src/spend/proof.rs`, `src/output/proof.rs`): they make two constructors public. The constraints are unchanged. |
| `vendor/getrandom-0.2.17/` | getrandom 0.2.17. One change: in the browser worker, randomness comes from `crypto.getRandomValues` through the "custom" backend (see its `PATCH-NOTE.txt`). |

## Rebuild (optional, for reviewers)

You need Rust and the wasm target:

```bash
rustup target add wasm32-unknown-unknown
cd engine/holder-wasm/crate
RUSTFLAGS="--remap-path-prefix=$HOME=/Users/user" \
XMR20_MARKET_MAINNET_ACTIVATION=3796100 XMR20_ADDRESS_MOVES_MAINNET_ACTIVATION=3797288 XMR20_TRADES_MAINNET_ACTIVATION=3797400 \
XMR20_OPEN_TOKENS_MAINNET_ACTIVATION=3812510 \
XMR20_TRADE_TIE_MAINNET_ACTIVATION=3835656 \
XMR20_COSIGNED_CREDITS_MAINNET=3836755:d195a4821665865f56242ff88e081a63d51ce4903d99736028af6051353f1c46 \
  cargo build --release --locked --target wasm32-unknown-unknown
```

The output is `target/wasm32-unknown-unknown/release/xmr20_holder_wasm_market.wasm`. `RUSTFLAGS` keeps your home folder out of the file
(Rust writes source paths into error messages). Release builds take several
minutes the first time. `XMR20_MARKET_MAINNET_ACTIVATION` sets the market's start block on mainnet and
`XMR20_ADDRESS_MOVES_MAINNET_ACTIVATION` the sign-to-move start block, `XMR20_TRADES_MAINNET_ACTIVATION` the sign-to-trade start block and `XMR20_OPEN_TOKENS_MAINNET_ACTIVATION` the block from which deploy and mint records count; without them the engine ignores those records on mainnet. `XMR20_TRADE_TIE_MAINNET_ACTIVATION` (3,835,656) is the first block of the payment tie: from there a payment of an exact amount belongs to the first reservation that asked the seller for it. A build with the sign-to-trade block but without this one stops, and the engine's `version` answer names both (`tradesFrom`, `tradeTieFrom`). `XMR20_COSIGNED_CREDITS_MAINNET` is the first block from which a bridge credit needs two signatures, and the key of the second signer (`cosignedCredits`); `engine/build.mjs` stops when it differs from `engine/token/new-bridge.js`. Every program that reads XMR20 balances (wallets, the bridge's indexer and issuer) must
be built with the same values.

Core tests (native, no wasm target):

```bash
cd engine/holder-wasm/core
cargo test --release
```

83 of the 96 tests run from this repository, including sign to trade (`trade_tests.rs`, with records and payments made by
real wallet2 wallets in `trade_fixtures.json`), sign to move (`address_tests.rs`) and open tokens (`open_tests.rs` with
`open_fixtures.json`, and most of `review_tests.rs`); they read the test network's public verifying keys from
`../params/test-v2/manifest.json`. Six are ignored: a long search kept as a record, and the five cases of
`review_text_tests.rs`, which replay JSON written by the XMR721 reader's parity generator into `../review-parity/` (not
published here). The other 7 build real proofs and need Penumbra's proving keys
(`spend_pk.bin`, `output_pk.bin` from `penumbra-sdk-proof-params` 2.1.1, about 29 MB) in `../params/penumbra-2.1.1/` and
`../params/test-v2/`, which are not published here.

The Mordinals engine: `node engine/holder-wasm/mordinals/build.mjs` (add `--check` to only compile-check it; checked on
14 November 2026). The output is in `engine/holder-wasm/mordinals/build/` (or under `CARGO_TARGET_DIR` when set).

A rebuilt `holder.wasm` has the same code but is not byte-identical to the committed one. Cargo mixes the absolute
paths of path dependencies outside the crate folder (`../core`, `../vendor/…`) into each crate's metadata hash, which ends up
in symbol names and in the order of the generated code, and Rust writes source paths into error messages. The committed
file was built from these sources with rustc 1.99.0 in the original folder layout, with the home folder remapped to
`/Users/user` and the target folder to `/build/wasm`. The Mordinals engine is built from a copy of `crate/`, so a rebuild
now includes the open-token rules (off on mainnet without `XMR20_OPEN_TOKENS_MAINNET_ACTIVATION`); the committed
`mordinals.wasm` predates them. The wallets use the committed files.
