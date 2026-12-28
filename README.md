# XMR20 Wallets

This repository holds every XMR20 wallet in one place, plus the engine they all share.

> **Experimental software, real funds.** The wallets work on Monero and Solana **mainnet**. They have **not** had an
> independent security review. Use small amounts you can afford to lose, and write down your recovery phrase.

## What is in here

| Folder | What it is | Who it is for |
|---|---|---|
| [`engine/`](engine/) | **The shared engine.** XMR20 tokens on Monero (Open and Private balances), the private bridge to and from Solana, `xmr20p1…` private addresses, "Enable private transfers", and the Monero (XMR) wallet worker. | Developers. All three wallets below use it, so they behave the same. |
| [`extension/`](extension/) | **Mordinals Wallet for Chrome** (also Brave and Edge). | Most people. It is the most complete wallet. |
| [`web-wallet/`](web-wallet/) | **The wallet on xmr20.org.** It connects to Phantom or Solflare. | People who don't want to install anything. Just open https://xmr20.org. |
| [`cli/`](cli/) | **The terminal wallet.** You type commands like `xmr20 balance`. | People who like the command line, and scripts. |

### Which one should I use?

- **Just want to try XMR20?** Use the website: open https://xmr20.org and click **Connect wallet**. Nothing to download.
- **Want your own wallet that keeps your keys in your browser?** Use the **Chrome extension** ([install guide](INSTALL.md), about 5 minutes).
- **Comfortable with a terminal?** Use the **CLI** ([how](#3-the-terminal-wallet-cli)).

All three can hold the same Monero wallet. The CLI and the extension can even use the same 25-word phrase. Only send
from one of them at a time.

## How private transfers work

XMR20 tokens live on Monero. Every token balance has two sides:

- **Open**: like a normal token. Amounts and owners are visible on chain, and anyone can send open tokens to your
  ordinary Monero address. Tokens bridged from Solana arrive open.
- **Private**: only you can see it. **Make private** moves tokens from your open side to your private side; **Make
  open** moves them back. Both are your explicit choice; nothing becomes private by itself.

A **private transfer** sends from your private side to someone's private address (it starts with `xmr20p1…`; each
wallet shows its own under **Receive private**). The amount and the recipient are not shown on chain. Your
wallet builds a zero-knowledge proof on your own computer (Penumbra's published circuits and keys) that the transfer is
valid without revealing it, and puts the record inside ordinary Monero transactions, whose small XMR network fee you
pay yourself. Like everything here, this is experimental and has not had an independent security review.

Private transfers need 2 XMR coins in your wallet. The wallet's **Enable private transfers** (or **Split** on the
Monero screen) splits your XMR into a few coins once, so you are ready. An incoming transfer shows as **Pending**,
then **Confirming n/10**, until it has 10 Monero confirmations.

## Buying and selling on the Monero Market (experimental)

The [Monero Market](https://xmr20.org/market/) trades **whole lots** of XMR20 for XMR, on Monero. One Monero transaction
pays the seller and delivers the lot to the buyer. On the market page you trade with the xmr20.org website wallet
(**Connect wallet**, top right). The Chrome extension (0.1.128 and later) carries the same market code (a market window and a
background runner); the live page offers the site's own wallet.

- **Selling.** Open XMR20 on the market, go to **Sell**, enter a quantity and a total price in XMR (it starts at the
  Solana price, shown in $), and approve in your wallet. Your wallet moves that exact amount from your Open balance into
  a *lot* and lists it. Everyone sees it as **Listing soon** right away, then it is listed once the lot is in a Monero
  block. Buyers can pay once the lot has 25 confirmations; until then it shows **Tradeable in about N min**.
- **Buying.** Pick a lot, press **Buy** and approve the exact total in your wallet. The seller's wallet checks the same
  transaction and approves it too (automatically while their page or extension is open).
- **Why lots have an anchor.** A lot can only move in a transaction that also spends one specific Monero output, its
  *anchor*. A second sale of the same lot would spend that output twice, which Monero refuses, so a lot cannot be sold
  twice. The wallet makes its anchors early, as ordinary 0-XMR payments to itself, and names one only when it makes a
  lot. An anchor made at the moment of the sale would point out which coin in the transaction is the real one (the
  "black marble" problem Mordinals has); a spare made earlier does not. The first lot from a wallet therefore takes about
  20 minutes (Monero unlocks a new output after 10 blocks); after that the wallet keeps a spare ready.
- **Balances.** From Monero block 3,796,100 every XMR20 wallet and the bridge apply the lot rules, so tokens in a lot
  never count twice.

The settlement is experimental and has not had an independent security review. Trade small amounts.

## What's new in Chrome extension 0.1.189 (28 December 2026)

- **A bridge fix.** After opening another account during a sync, the wallet could say that this account has no Monero recovery phrase, and refuse to bridge. Each account now shows only its own messages.

## What's new in Chrome extension 0.1.188 (27 December 2026)

- **New name and logo: Mordinals Wallet.** It is the same wallet as XMR20 Wallet: your wallets, addresses and recovery phrases stay as they are.
- **A simpler Bridge screen**: From, To, the amount and how long it takes. The review shows one figure for all fees; "Fee details" has each one.
- **Your last Monero balance and tokens show as soon as you unlock**, while the wallet checks for anything new. They are kept encrypted.
- **The Monero sync always shows its percentage**, on the home page and on the Monero balance screen.
- **Token and bridge fees are paid from your private receive addresses.** XMR sent there pays first, and the change goes back to the same address.
- **The percentage moves from the first seconds** and keeps moving: it counts downloads as well as scanned blocks.
- **Sync all wallets** in Settings: every Monero wallet once, when you tap it.
- **A clear message** when an account has no XMR for the Monero network fee.

## What's new in Chrome extension 0.1.183 (27 December 2026)

- **Withdrawals show their real wait.** A token on the new bridge is paid out on Solana after 30 Monero blocks: Activity counts to
  30 and the bridge screens say 60 to 80 minutes. Tokens still on the old bridge keep 10 blocks and about 20 minutes, as do deposits.

## What's new in Chrome extension 0.1.182 (27 December 2026)

- **The two-signature rule for bridge credits starts earlier: from Monero block 3,836,755** (0.1.181: 3,836,900). Update before you
  use the bridge again: 0.1.179 to 0.1.181 have a later block and can show a wrong balance for tokens bridged in between.
- **The terminal wallet 0.5.6** has the same change.

## What's new in Chrome extension 0.1.180 (26 December 2026)

- **Activity lists bridges**, in both directions, with their status and links. Earlier ones are read from the public ledger.
- **Activity, Explore and Settings** have a new layout: grouped cards in the grey of the home screen, with shorter texts.
- Boxes that were brown are grey, and token addresses are shown in full.
- **Receive** always shows both Monero addresses. The one for payments says when it is still waiting for the scan.
- **Swaps to XMR work again.** wxmr.io updated its bridge program on 26 December; the wallet checked for the older version and
  refused SOL → XMR and wXMR → XMR.

## What's new in Chrome extension 0.1.179 (26 December 2026)

- **The new bridge: payouts need two signatures**, the bridge's and one by a canister on the Internet Computer. It was checked by
  AI only, not by an outside auditor, and the project can still change it. Tokens move to it one after the other.
- **For each deposit and return the wallet asks Solana which bridge holds the token.** The addresses of both bridges are built
  into the wallet: a deposit goes only to the one that holds the token's reserve, whatever the bridge's server answers.
- **From a set Monero block on a bridge credit counts only with two signatures** (3,836,755 since 0.1.182). Older versions do
  not show tokens bridged after it.
- **The bridge fees went up** on 26 December: 0.005 SOL to Monero and 0.003 SOL back. The wallet always shows the fee before
  you approve.
- **The terminal wallet 0.5.4** has the same changes.

## What's new in Chrome extension 0.1.178 (26 December 2026)

- **On the Monero Market a payment belongs to whoever was asked for it first.** From Monero block 3,835,656, every reader of the
  XMR20 ledger refuses a reservation that asks a seller for an amount another reservation has already asked for, and a
  payment only counts for the first reservation that asked for it, in that reservation's block or later. Before, somebody
  could make a second reservation with the same amount and take the tokens another buyer had paid for.
- **Update before that block.** An older version would show another owner for a lot where the new rule decides.
- **The terminal wallet 0.5.3** has the same engine, and a ready-made download again.

## What's new in Chrome extension 0.1.177 (25 December 2026)

- **The wallet signs only bridge steps it has built itself.** For a deposit to Monero it now makes the Solana instruction
  from its own values: the bridge's custody program, your token, the amount you typed, your Monero-side owner key and the fee
  you were shown. If the bridge's answer differs in any byte, nothing is signed. Before, a bridge server in other hands
  could have had another transaction signed. The live bridge has never sent one.
- **A return to Solana is checked before anything is burned**: the bridge must have registered it for your own Solana
  address. The wallet also keeps the return's request in its encrypted journal.
- **Migrating an older balance signs only that migration.** The wallet works out the signed hash itself and no longer
  takes it from the bridge.
- **Bridge fees go only to the two known fee wallets**, and never more than the fee shown.

## What's new in Chrome extension 0.1.176 (25 December 2026)

- **A busy Monero node can no longer make a paid trade look unpaid.** To settle a trade paid from another wallet, this
  wallet asks its node for the payment. A node can refuse that question and still answer; the wallet read the refusal as
  "no such payment". It now asks again, and stops the update with an error if the node keeps refusing. Your tokens and the
  bridge's ledger were never affected, only what this wallet showed.
- **An update that stops at such a trade starts again by itself.** Before, a lost connection at that moment kept the token
  list from updating until the wallet was closed and opened again.

## What's new in Chrome extension 0.1.175 (24 December 2026)

- **A record with a bad token id can no longer stop the wallet.** A token id is 32 bytes, and not every 32 bytes are a
  valid id. A record carrying an invalid one made the engine stop instead of refusing the record, and the token balances
  then stopped updating. The engine now refuses such a record like any other malformed record. Please update: older
  versions keep the fault. No tokens were at risk, and saved wallets and scan progress stay as they are.

## What's new in Chrome extension 0.1.174 (22 December 2026)

- **Fewer calls for Solana token balances.** The free public node also limits how many calls it takes in a few seconds. A
  token's program and decimals never change, so the wallet remembers them for a week and asks only for your balance.

## What's new in Chrome extension 0.1.173 (22 December 2026)

- **Token balances on Solana come from a free public node.** The free node takes at most 10 accounts per call and refused
  the wallet's larger ones, so the list always came from the xmr20.org read service. The wallet now asks in small calls.
- **The SOL balance waits for the free nodes.** The xmr20.org service is asked only when they fail or stay silent.
- **Your own node.** If it refuses a large call, the wallet uses small ones there too.

Bridges between Solana and Monero keep using the xmr20.org service.

## What's new in Chrome extension 0.1.172 (22 December 2026)

- **Swaps to XMR work again.** wxmr.io updated its bridge program; the wallet checked for the older version and refused
  SOL → XMR and wXMR → XMR.
- **Token balances load faster.** Blocks are read 100 at a time from the xmr20.org node. A second wallet in the same
  browser shows its token balances from the list the first one saved, while its own check runs.
- **Sending no longer stops at Review** when a new Monero block arrived a moment before.
- **Simpler XMR20 screens.** XMR20 on Monero has one balance. Private balances are no longer offered; if you still hold
  some, you see them with a **Make open** button. Private SOL and Solana tokens stay as they were.
- **Bridge fee refund.** When the bridge refunds a token's transfer fee, the bridge screens say so.
- **Monero Market.** Tokens you listed for sale are left out of the amount you can send, and the screen says how many.
- **Source.** All 57 files of the release are built from this repository, byte for byte.

## What's new in Chrome extension 0.1.171 (8 December 2026)

- **The orange M icon is back.** 0.1.170 tried an [X] icon; 0.1.171 uses the icon of 0.1.169 and earlier again.
  Nothing else changed: every file equals 0.1.169 except the version number.

## What's new in Chrome extension 0.1.169 (7 December 2026)

Since 0.1.145:

- **Swap, built in.** Home has Send, Swap, Receive and Buy. Swap covers SOL ⇄ wXMR, SOL → XMR and wXMR → XMR (through
  Jupiter and wxmr.io; the XMR arrives at your own Monero address in about 20 minutes), and moving a token between Solana
  and Monero. Every fee is shown on a review sheet before you sign.
- **Buy XMR.** Pick an amount and a coin to pay with; the wallet copies your Monero address and opens a comparison of
  no-KYC exchanges. XMR20 adds no fee.
- **Collectibles.** Mordinals and other XMR721 NFTs appear in the Collectibles tab by themselves. Each one has its own
  page with the picture, details, and Send, List or View.
- **Receive as cards.** One card per address with a copy button: **Monero** (tagged Payments, a fresh subaddress for
  each payment), **Mordinals & XMR20** (your main address) and **Solana**.
- **Mordinal coins are set aside everywhere.** Token transfers, bridge returns, Monero Market trades and fees never spend
  a coin that holds a Mordinal; the token worker and the Monero worker both refuse such a transaction.
- **Open tokens.** XMR20 tokens deployed by an XMR721 inscription and minted by anyone, from Monero block 3,812,510.
- **Background sync.** The wallet keeps its Monero scan going while the popup is closed, so it opens up to date.
- **Token pages and a new home screen.** Each token has a page with its balance, USD value, Send and Bridge. On home,
  Monero comes first and the rest is ordered by value.
- **Site connections** to xmr20.org are kept per browser tab.
- **Source.** This repository now builds 0.1.169 from source (`npm run setup:extension`, then `npm run build:extension`);
  see [extension/README.md](extension/README.md#reproducing-the-release) for the five files that are the same code but
  not the same bytes as the release.

## What's new in Chrome extension 0.1.145 (16 November 2026)

- **Mordinals on xmr20.org with Mordinals Wallet.** Sign in on xmr20.org with Mordinals Wallet (top right), open the
  **Monero Market → Mordinals / XMR721** tab and press **Connect wallet**: your Mordinals open in the wallet, where you
  find, claim, send, sell and buy them. Listing, stopping a sale, sending, burning or minting an XMR721 NFT from the
  website is approved in the wallet's own window with one press. The website only sees your public Monero address and,
  after you approve a record, its code and state.
- **Stays signed in on the market.** Moving between the market's tabs and views (or pressing Back) no longer signs the
  website out of the wallet. A reload or another page still does.
- Feather and Cake Wallet keep working on xmr20.org without the extension: open a Mordinal and sign a message in your
  wallet.
- **Source.** The two new website requests (`openMordinals`, `openXmr721`) and the connection that survives a change
  after `#` are in `extension/src/site-broker.js` and `site-policy.js`; the wallet window's side is `xmr721Request`
  at the end of `extension/src/app.js` and the record approval in `extension/src/mordinals/xmr721-records.js`.
  [`extension/README.md`](extension/README.md#how-it-is-built) says what was checked against the release.

## What's new in Chrome extension 0.1.144 (14 November 2026)

- **Engine files without the build machine's folder name.** Rust writes source-file paths into an engine's error
  messages, so `holder.wasm` and `mordinals.wasm` carried the home folder of the computer they were built on. Those
  paths now read `/Users/user/…`. No other byte changed and the wallets work the same. xmr20.org, the extension and the
  zips on the Releases page now use the cleaned files. Otherwise 0.1.144 is 0.1.143.

## What's new in Chrome extension 0.1.143 (14 November 2026)

- **Easy install guide.** [INSTALL.md](INSTALL.md) walks through installing the ready-made zip step by step, with
  pictures. No building and no terminal.
- **Free public Solana nodes, or your own.** The extension reads Solana balances from free public mainnet nodes
  (publicnode.com, then api.mainnet-beta.solana.com, then the xmr20.org read service). Under **Settings → Solana RPC**
  you can enter your own https node instead; the wallet checks that it is Solana mainnet, then uses only that node for
  balances and sends. Settings shows only its host name, never an API key in the address. (0.1.141)
- **Private transfers on Solana.** SOL, wXMR and any other Solana token can be moved into a private balance and sent
  privately (Helius private transfers, through `api.xmr20.org`). Home lists each private balance; **Withdraw** moves it
  back to the public side. A private send costs 0.004 SOL on top of the network fee. (0.1.136 to 0.1.138, every token
  since 0.1.142)
- **Mordinals in Collectibles.** The Collectibles tab finds your Mordinals and lets you claim, send, sell and buy them,
  paying from this wallet, with the same XMR721 settings as xmr20.org. (0.1.142)
- **Market lots of any XMR20 token.** The market window lists, buys and sells lots of every XMR20 token, not only
  XMR20. (0.1.140)
- **wXMR and Swap.** Wrapped Monero (wXMR) has its own row on the home screen, valued at the XMR price and counted in
  the total, with **Send**. The new **Swap** button swaps SOL ⇄ wXMR through Jupiter: it shows a live price and the
  minimum you receive, checks the transaction before you approve it, and signs with your account's key. (0.1.143)
- **My profile on xmr20.org** in Settings opens your profile page. (0.1.143)
- **Fix: Solana token sends.** Sending a Solana token from the extension, XMR20 tokens included, failed with
  "Transaction recentBlockhash required". Sends now carry the recent blockhash and the token's decimals. (0.1.143)
- **Source.** `npm run build:extension` builds the extension from this repository (0.1.144: the 0.1.143 wallet with the
  cleaned engine files). [`extension/README.md`](extension/README.md#how-it-is-built)
  lists what is rebuilt from source and what is kept as installed.

## What's new (14 November 2026)

- **Tokens launched on the Monero curve show in the wallets.** A token launched on the trading service
  (xmr20.org/trade) that you hold on Solana is listed under Solana with Send and Bridge, like any XMR20 token. Such a
  token was not inscribed on Monero and has no launch record, so the wallets know it by its mint. The token list names
  it with venue `xmr20-trade`; the wallets accept only that exact kind of entry and read its balance from the chain the
  same way as for every other token (`catalogHoldings` in `engine/shared/solana-holdings.js`). Entries that carry a
  launch id are checked exactly as before.
- **Website wallet: a failed balance read no longer hides such a token.** The holder index does not list these tokens,
  so when the read from the chain fails once, the ones this browser last saw stay listed as "last checked"
  (`web-wallet/src/solana-chain-holdings.js`).
- In the Chrome extension since 0.1.139 and on xmr20.org since 14 November 2026.

## What's new (3 November 2026)

- **Sign to trade: Feather and Cake Wallet on the Monero Market.** Anyone holding XMR20 at a plain Monero address can
  sell and buy lots without connecting a wallet. The seller signs a listing message in their own wallet and pays a
  0.0001 XMR listing fee. A buyer reserves the lot by signing a message (held for up to 30 blocks), pays the seller the
  exact amount shown from their own wallet, then gives that payment's transaction ID and transaction key. Every XMR20
  wallet and the bridge fetch the payment and check it with that key (`check_tx_key` plus the amount commitment) before
  the lot moves; the amount includes a small tail tied to the reservation, so a payment can claim only that reservation.
  Records `XT1` (list, cancel, reserve, claim) in `engine/holder-wasm/core/src/trade.rs`, applied from Monero block
  3,797,400. The engine's version string stays `0.0.7-address-moves` so saved scan progress resumes; the token worker
  now fetches each claimed payment from the Monero node (`engine/token/holder-engine.js`).
- **Website wallet: Feather / Cake Wallet in "Connect wallet".** Enter the address that holds your XMR20 to see its
  holdings (no signature), move tokens from it by signing a message in your wallet (the page checks the signature
  before sending, then you pay the 0.0001 XMR network fee by QR code), and open a profile for that address
  (`web-wallet/src/sign-wallet.jsx`, `sign-wallet-store.js`, `sign-message.js`, `qrcode.mjs`).
- **Chrome extension 0.1.135**, **website wallet release 63** (xmr20.org) and **CLI 0.5.1** all carry the above.

## What's new (2 November 2026)

- **Fast start.** A wallet no longer reads every Monero block to find your XMR20 balance. It downloads the list of
  transactions that carry XMR20 records (a few KB), fetches each one from a Monero node itself and checks every record
  again, and compares the list with the issuer's signed daily checkpoint
  ([public copy](https://github.com/xmr20project/xmr20-checkpoints)). Balances show within seconds with the note
  "From the XMR20 indexers · checking on this device"; sending opens once the wallet has also read its own blocks and
  found every block's records to be exactly the listed ones. If the list left anything out or changed its order, the wallet
  ignores it and reads the token history from the chain. Blocks are now downloaded without signatures (about 5x less
  data); the few old version-1 transactions still mined are downloaded whole.
- **Sign to move: XMR20 at Feather and Cake Wallet addresses.** Open XMR20 can be sent to any Monero address, including
  one that never opened an XMR20 wallet. Its owner moves it later at [xmr20.org/move](https://xmr20.org/move/) by signing a
  message in their own wallet (Feather, Cake Wallet, any wallet2-based wallet) and paying a 0.0001 XMR network fee from
  it. Tokens sent back to an XMR20 wallet's address land in its Open balance. Engine `xmr20-holder-wasm 0.0.7-address-moves`,
  from Monero block 3,797,288.
- **Market fixes.** A spare anchor that will never confirm gives its coin back instead of blocking new lots, and the
  website wallet's **Use my XMR** button prepares XMR for a listing in one step.
- **Chrome extension 0.1.134**, **website wallet release 58** (xmr20.org) and **CLI 0.5.0** all carry the above.

## What's new (31 October 2026)

- **Monero Market** (above): the market engine (`xmr20-holder-wasm 0.0.6-market-experimental`, built with the mainnet
  start block 3,796,100) in all three wallets.
- **Chrome extension 0.1.128**: the market's wallet code (market window, background runner that approves sales,
  pending lots announced as "Listing soon"). The live market page connects the website wallet.
- **Website wallet** (xmr20.org): **Connect wallet** on https://xmr20.org/market/ is the site's own wallet; it trades
  from the page.
- **CLI 0.4.0**: the same engine, so balances apply the lot rules.

## What's new (30 October 2026)

- **Chrome extension 0.1.124**: while a Make private / Make open / send is on its way, your balance only drops by the
  amount that is moving (with "arriving" on the other side), instead of hiding the whole coin it came from. When the
  bridge restarts, balances stay on screen with a "Bridge restarting" note and open forms wait for it.
- **Website wallet** (xmr20.org): a **profile page** (portfolio, wallet, activity), the **wXMR bridge** (XMR ⇄ wXMR on
  Solana via wxmr.io), Solana balances read directly from the chain with token prices, XMR **splits and sends in
  Activity** with live confirmations and a link from the start, and one Phantom approval per browser session to sync.

## Ready-made downloads

The [Releases page](https://github.com/xmr20project/xmr20-wallets/releases) has files you can use without building
anything:

- **`XMR20-Wallet-0.1.189.zip`**: the Chrome extension as released. Unzip it and load it in
  `chrome://extensions` ([step-by-step guide](INSTALL.md)).
- **`xmr20-cli-0.5.6.zip`**: the terminal wallet with its engine already built. You need Node.js 22, then
  `npm install`, `npm run setup` and `./xmr20` ([steps](cli/README.md#ready-made-download)).
- **`SHA256SUMS.txt`**: each file's fingerprint, so you can check that your download is complete and unchanged.

You only need the next section if you want to build the wallets yourself.

## Download (once)

1. **Install Node.js** version 22 or newer from https://nodejs.org. Choose the "LTS" download, then open it and click
   through the installer.
2. **Get this repository.** Use one of these:
   - Easiest: on the GitHub page, click the green **Code** button → **Download ZIP**. Unzip it somewhere you will
     keep, for example your Documents folder.
   - Or, with git: `git clone https://github.com/xmr20project/xmr20-wallets.git`
3. **Open a terminal in that folder.**
   - Mac: open the **Terminal** app, type `cd ` (with a space), drag the folder into the window, and press Enter.
   - Windows: open the folder, click the address bar, type `cmd`, and press Enter.
4. **Install the parts the wallets need** (a few minutes, once):

   ```bash
   npm install
   ```

## Run each wallet

### 1. The website wallet

Nothing to build. Open **https://xmr20.org** and click **Connect wallet**.

To run your own copy on your computer (for developers), see [`web-wallet/README.md`](web-wallet/README.md).

### 2. The Chrome extension

**Easiest:** download the ready-made zip and follow [INSTALL.md](INSTALL.md). No building needed.

To build it from this repository instead:

```bash
npm run setup:extension
npm run build:extension
```

This makes the folder `extension/dist`. Then:

1. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension/dist` folder.
3. Pin **Mordinals Wallet** from the puzzle-piece menu, open it, and create or import a wallet.

Full steps, updating and the tester zip: [`extension/README.md`](extension/README.md).

### 3. The terminal wallet (CLI)

```bash
cd cli
npm run setup
./xmr20 create
./xmr20 balance
```

`npm run setup` downloads the small browser engine the CLI runs in, once. On Windows, type `node bin/xmr20.mjs`
instead of `./xmr20`. All commands are explained in [`cli/README.md`](cli/README.md).

## How the parts fit together

```
                 engine/   (one copy, used by all three)
   ┌──────────────┬────────────────┬───────────────────────────────┐
   token/          monero/          holder-wasm/      shared/
   Open/Private    XMR wallet       Rust core that    other code the extension
   tokens, bridge  worker           scans and proves  and website both use
   └──────┬───────┴───────┬────────┴──────────┬────────────────────┘
          │               │                   │
     extension/       web-wallet/            cli/
     (Chrome)         (xmr20.org)            (terminal, runs the engine in a
                                              private headless browser)
```

- `npm run build:engine` puts the engine's browser files in `engine/dist/`. The extension, the website wallet and the CLI
  each copy them from there. The build checks that these files are byte-for-byte the same as in wallet 0.1.179.
- The XMR20 token engine runs in the browser: the extension popup, the xmr20.org page, or the CLI's private headless
  Chromium. Your keys never leave your computer. Scanning, proving and signing happen locally.

## Tests

```bash
npm test
```

This runs the engine tests, the extension's unit tests and the CLI's unit tests. More checks are listed in each
folder's README.

GitHub runs these tests, the CLI's engine test and every build automatically on each pull request and each change to
`main` ([`.github/workflows/tests.yml`](.github/workflows/tests.yml)). It only reads the repository: nothing is
published or deployed.

## Where this came from

The wallets were developed in the main project repository, https://github.com/xmr20project/XMR20. That repository
also holds the website, the bridge server, the indexer and research, and those stay there. This repository is the
wallets' new home. Changes are proposed as pull requests.

## Safety

- Never paste your recovery phrase or Solana secret key into a website, chat or command. The CLI only asks for them
  in hidden prompts.
- Every send shows a review first: amount, recipient and network fee. Nothing is sent until you approve it.
- Tokens are **Open** by default: amounts and owners are visible on chain. **Private** is your explicit choice
  ("Make private").
- Report security problems privately to the project before posting them publicly.

## License

MIT. See [LICENSE](LICENSE). The Monero library (monero-ts), the Penumbra crates and other dependencies keep their own
licenses. Their license files are included where their code is.
