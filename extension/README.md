# extension/ — XMR20 Wallet for Chrome

Latest ready-made version: **0.1.171** ([install guide](../INSTALL.md)). The source in this folder is the same version:
`npm run build:extension` builds 0.1.171.

The XMR20 Wallet browser extension. It works in Chrome, Brave and Edge. It holds XMR, Mordinals and other XMR721 NFTs,
XMR20 tokens on Monero, and SOL and Solana tokens. It swaps between them and bridges tokens between the two chains.

> **Experimental, real funds on mainnet, no independent security review.** Use small amounts you can afford to lose.
> Write down your recovery phrases.

## Install from this repository

1. Follow "Download (once)" in the [main README](../README.md): install Node.js, get the repository, run `npm install`.
2. Install the extension's build packages (once) and build:

   ```bash
   npm run setup:extension
   npm run build:extension
   ```

   This makes the folder `extension/dist` and compares every file with the released 0.1.171.
3. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
4. Click **Load unpacked** and choose `extension/dist` (the folder that contains `manifest.json`).
5. Pin **XMR20 Wallet** from the puzzle-piece menu, open it, and create or import a wallet.

Chrome runs the wallet from that folder, so don't delete or move it. The extension ID stays the same
(`jigbpnljnmbbkebaopbnnhmiafgnofla`) because `manifest.json` carries the extension's public key.

## Install from a release zip

You can use a ready-made zip instead: `XMR20-Wallet-0.1.171.zip` from the
[Releases page](https://github.com/xmr20project/xmr20-wallets/releases). [INSTALL.md](../INSTALL.md) has the steps with
pictures:

1. Unzip it into a folder you will keep.
2. In `chrome://extensions`, switch on **Developer mode**, click **Load unpacked**, and choose the unzipped folder.

## Update to a newer build

Put the new files into the **same folder**, either by rebuilding or by unzipping over it. Then click **Reload** on the
XMR20 Wallet card in `chrome://extensions`. Your wallets stay.

**Never click "Remove":** removing the extension deletes the wallets saved in it. If you already have XMR20 Wallet
loaded from another folder, update that one instead of loading a second copy.

## Layout

| Folder | What it holds |
|---|---|
| `src/` | The popup (`app.js` and its screens), the swap page (`sol-xmr.js`), the Mordinals screens and worker (`mordinals/`), the Monero Market window and runner (`market-wallet.js`, `market-runner.js`), and the screen stylesheets (`styles/`) |
| `background/` | The service worker (`src/background.js`), the background sync runner (`runner/`), the engine modules they bundle (`engine/`) and their build (`build.mjs`) |
| `private-balance/` | Private transfers (Helius private balances), built separately; see below |
| `market-build/` | The build of the Monero Market bundles |
| `prebuilt/` | Files copied as they are: the HTML pages, icons, the market and private-transfer bundles, the Mordinals owner list |
| `dependency-sets/` | The npm packages of the popup bundle (see "Why several package sets") |
| `tools/` | `setup.mjs` (installs the package sets), `dialog-styles.mjs` (dialog stylesheet), `make-mordinals-owners.mjs` |
| `tests/` | Unit tests |

The engine shared with the website wallet and the CLI (token engine, Monero worker, bridge and market code) is in
[`../engine`](../engine).

## How it is built

`build.mjs` copies `prebuilt/` into `dist/`, then builds:

- `app.js` and `sol-xmr.js` from `src/` with esbuild;
- `style.css` from the base stylesheets in `../engine`, the private-transfer, Mordinals and wXMR sheets, the generated
  dialog sheet and the screen sheets in `src/styles/`;
- `background.js`, `sync-runner.js`, `runner-host.js` and `market-runner.html` with `background/build.mjs`;
- `vendor/` with `../engine/build.mjs` (token workers, holder engine, Monero worker) and the Mordinals worker.

It then compares every file in `dist/` with `release.json`, the SHA-256 of each file of the released 0.1.171, and stops
with an error if a file matches neither the release nor the pinned source-build hash described below.

`npm run build:market` rebuilds `prebuilt/market-wallet.js` and `prebuilt/market-runner.js` from `src/` and checks them
against the prebuilt files. `node tools/make-mordinals-owners.mjs` rebuilds and checks `prebuilt/mordinals-owners.bin`
from the public XMR721 ledger.

### Why several package sets

The released bundles contain more than one copy of `@solana/web3.js` and its dependencies, each from a different package
tree: the popup's own code, the bridge SDK, the native market and the Mordinals rules each resolve packages from their
own set in `dependency-sets/`, and the background bundle from `background/`. Installing everything into one tree would
change the bundles, so each set keeps its own `package-lock.json` and `npm run setup:extension` installs them one by one.

## Reproducing the release

Built from this source, 52 of the 57 files of 0.1.171 are byte-identical to the release. The other five are the same
code, but not the same bytes:

| File | Difference |
|---|---|
| `app.js` | Some 0.1.167–0.1.169 changes were made to the bundled file and are written into `src/` here. esbuild joins statements and declarations its own way, so the bytes differ. Re-minified with canonical names, all 2,429 statements match except one call route: the wXMR screen's **To Monero** button calls `host.toMonero` instead of importing the entry module. |
| `style.css` | Same rules; the source sheets have shorter comments and are split by screen. |
| `background.js` | The receive fields of the session snapshot are in `background/src/session.js` here. This changes esbuild's choice of two short local names. |
| `vendor/private-holder.worker.js` | Two edits of the bundled worker are in the token engine's source here; esbuild picks other short local names. |
| `vendor/mordinals.worker.js` | The release was built with an older `engine/token/holder-engine.js`; the code it uses is unchanged, the short local names differ. |

`release.json` pins the hash this source gives for each of the five (`sourceBuild`), so any other change shows up.

`vendor/holder.wasm` is kept prebuilt; [`../engine/holder-wasm/README.md`](../engine/holder-wasm/README.md) has its
source and rebuild steps.

## Chrome Web Store package

```bash
npm run package:store
```

Makes `extension/store/XMR20-Wallet-<version>-chrome-web-store.zip` from `extension/dist`: the same files, with a
manifest for the store (no `key`, so the store assigns its own extension ID; the store name and description; no local
development addresses). `--dist <folder>` packages another unpacked build, such as the release zip's folder.

### Rebuild private-balance.js (optional)

```bash
npm run build:private-balance
```

This installs `private-balance/`'s own dependencies (Helius's `@heliuslabs/spr` 0.9.0-alpha and `@solana/kit` 8.6.0,
pinned in its `package-lock.json`) into `private-balance/node_modules`, builds `private-balance/dist/private-balance.js`
with the extension's settings and says whether it is the same file as `prebuilt/private-balance.js`. The folder is not
an npm workspace: the SDK needs `@noble/curves` 2.x while the rest of the wallets use 1.9.7.

Licences of the libraries bundled into `private-balance.js`: `private-balance/THIRD-PARTY-NOTICES.txt`.

Private transfers go through `https://api.xmr20.org/api/private-balance/`, which adds the Helius key on the server; the
popup never holds it. Only the sending and receiving Solana addresses are public, not the token or the amount. A private
send costs 0.004 SOL on top of the network fee.

## Tests

```bash
npm test -w extension
```

465 unit tests: bridge reads and retries, holdings and prices, the refresh schedule, site connection policy, saved scan
progress, max amounts, pending debits, the Solana node choice, wXMR reads, token sends, market lots and more.
