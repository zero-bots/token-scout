<img src="public/logo-512.png" width="96" alt="Token Scout logo">

# Token Scout by ZeroBots

**Is this Solana token safe to touch?** Paste a token mint or a ticker. An agent gathers CoinGecko market and onchain data, reads the token's mint account on Solana, applies fixed risk rules and writes a short memo in which **every number links to the data behind it**.

Live app: https://scout.zerobots.network · Demo video (2:19): https://youtu.be/84gb_l0JV_s · Built for the Superteam × CoinGecko *Long Tail* hackathon, AI Agents track.

## Judge in 60 seconds

No install, no key, no wallet needed.

1. Open https://scout.zerobots.network and click **Risky: LIBRA** (the token that collapsed in February 2025). It comes back red: top-10 holders own about 99% of supply and Jupiter finds no route to sell. Click **BONK** or **JUP** to compare with a cleaner token.
2. Click any `F#` in the memo: it jumps to the fact, and every fact links to the public CoinGecko, GeckoTerminal, Solana Explorer or Jupiter URL it came from.
3. Click **Launched minutes ago** for the riskiest of the newest Solana pools right now, or open the [rug radar](https://scout.zerobots.network/radar).
4. Open the [case files](https://scout.zerobots.network/cases): real tokens saved exactly as Token Scout reported them (scanned 14 Dec 2026, 23:12–23:15 UTC), e.g. a token whose creator had already sold 100% of the launch bag in its first hour. Each one links to the full saved JSON and to a live re-run.
5. Call it as an agent tool (MCP):

```bash
curl -s https://scout.zerobots.network/api/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"scout_token","arguments":{"token":"JUP"}}}'
```

A token's first check takes about 10–20 seconds (around 30 calls to CoinGecko, Solana RPC and Jupiter; the page counts the seconds). A repeat within a minute comes from cache in about a second. Watchlist alerts run only while a page with the watchlist is open; there is no background job.

![Token Scout result](docs/result.png)

| A brand-new token: four flags at once | Every number has an ID and a source | Phone, light theme |
|---|---|---|
| ![Risky token](docs/risky.png) | ![Facts and sources](docs/sources.png) | ![Mobile](docs/mobile.png) |

## Who it is for

A retail buyer, or a community mod answering "is this token a rug?" in a group chat. Before buying, they want the facts that matter in one place: can the supply still be minted, can wallets be frozen, how thin is liquidity, who holds the supply, is anyone selling, are there copycat tokens with the same ticker. Token Scout answers in 10–20 seconds on a token's first check (about a second when cached) and shows its sources.

## What the agent does

1. **Resolve** a ticker to a mint with CoinGecko onchain pool search (deepest liquidity wins) and list other tokens using the same ticker.
2. **Gather in parallel** (each step logged in the visible "Agent steps" trace, retried on 429/5xx, and skipped, not fatal, if a source fails):
   - CoinGecko onchain token data, token info (trust score, holders, holder distribution, honeypot flag, developer holding), top pools.
   - The mint account on Solana via RPC: mint authority, freeze authority, Token-2022 extensions (permanent delegate, transfer fee, transfer hook, non-transferable), largest token accounts.
   - Then, from what it found: recent trades and 30-day OHLCV of the deepest pool, the CoinGecko listing and same-category peers.
3. **Number every fact** (`F1`, `F2`, …) with its source URL. The source links use public keyless endpoints, so anyone can click and see the raw data, and no key ever reaches the page.
4. **Flag risks with fixed rules** (`lib/flags.js`): live mint or freeze authority, permanent delegate, transfer fee, honeypot, thin liquidity, top-10 concentration, very new pool, buys with no sells, big 24h move, volume far above liquidity, large developer holding, low trust score, ticker look-alikes.
5. **Write the memo.** Claude (`claude-haiku-5-5`) gets only the numbered facts and flags and must copy every number exactly with its `[F#]`. A checker (`checkGrounding`) rejects the draft if any number is not in a fact or a line with a number has no citation; the agent asks for one rewrite, and otherwise falls back to a rule-based memo. The page never shows an unverified figure.
6. **Watch.** Add a token to the watchlist; while the page is open the agent re-checks it every 5 minutes and raises alerts on price or liquidity drops, a jump in holder concentration, an authority that appears, or a new serious risk.
7. **Scout my wallet.** Connect Phantom (read-only: only the public address is read, nothing is signed) and the agent checks your top holdings one by one.

## How CoinGecko API is used

CoinGecko data is the core of the product: every market figure, every pool, holder and trade fact comes from it.

| Endpoint | Used for |
|---|---|
| `GET /onchain/search/pools?network=solana` | ticker → mint, look-alike tokens |
| `GET /onchain/networks/solana/tokens/{mint}` | price, market cap, FDV, 24h volume, total liquidity |
| `GET /onchain/networks/solana/tokens/{mint}/info` | GeckoTerminal trust score, holder count and distribution, honeypot, developer holding, categories, CoinGecko id |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | top pools, pool age, 24h buys/sells, locked liquidity |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | top-10 share (with a key) |
| `GET /onchain/networks/solana/pools/{pool}/trades` | recent buys vs sells, distinct traders |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day` | 30-day change, distance from high, chart |
| `GET /onchain/networks/solana/tokens/multi/{mints}` | prices for the connected wallet's tokens |
| `GET /coins/{id}`, `/coins/categories/list`, `/coins/markets?category=` | listing check and same-category peers |

With `COINGECKO_API_KEY` set, the server calls the Pro API (`COINGECKO_API_PLAN=pro`) or the Demo API (`demo`). Without a key it uses the keyless public endpoints, so the app also runs for a judge with no key. Responses are cached for 60 seconds.

## How Solana is used

- **Onchain mint checks** through Solana JSON-RPC: `getAccountInfo` (jsonParsed) for mint authority, freeze authority, supply, token program and Token-2022 extensions; `getTokenLargestAccounts` for supply concentration.
- **Wallet**: connect Phantom, then `getTokenAccountsByOwner` (SPL Token and Token-2022) lists your holdings so the agent can scout them. Read-only.
- **Holder wallet clusters**: the top holders (CoinGecko top holders, else `getTokenLargestAccounts`, else `getProgramAccounts` for small tokens) are filtered to plain wallets (owned by the System Program, so pools and program vaults drop out). For up to 12 wallets: `getSignaturesForAddress` + `getTransaction` on the oldest transaction finds **who first funded the wallet** and **how old it is**; the oldest transaction of the wallet's token account gives the **block it first got the token**. Groups shown: wallets with the same funder, wallets that got the token in the same block (bundle), wallets from the token's first 3 blocks (snipers, only when the token's first transaction is reachable) and wallets under 7 days old. A funder with 1000+ transactions is marked as a busy wallet (often an exchange) and counts as weaker evidence.
- **LP status of the largest pool**: the pool account is read from its program. For Raydium AMM v4, Raydium CPMM and PumpSwap the pool records the LP it minted, so `burned = minted − current LP supply`; the rest is classified by who holds it: known lockers (Streamflow, Raydium LP lock, Jupiter Lock), plain wallets (can be withdrawn) or other programs. Concentrated-liquidity pools (Raydium CLMM, Orca Whirlpool, Meteora DLMM, Meteora DAMM v2) have no LP token, and pump.fun / Meteora bonding curves have no LP: the app says so instead of guessing.
- **Token metadata**: the Metaplex metadata account (PDA derived in `lib/solana.js`) or the Token-2022 metadata extension shows whether name, symbol and logo can still be changed.
- Every onchain fact links to the Solana Explorer or Solscan page it comes from.

## Also checked

- **Selling it now (Jupiter):** quotes for selling $100, $1,000, $10,000 and the largest holder's whole bag, and a 0.05 SOL buy-then-sell round trip. These are quotes, not trades.
- **Simulated sell:** a real Jupiter sell transaction for 1% of the largest holder's tokens, run through Solana `simulateTransaction` (nothing is signed or sent). It is only called a failure when the logs point at the token (frozen account, transfer hook, non-transferable); fee or routing errors are shown as inconclusive.
- **Creator wallet:** from the pump.fun bonding curve, else the mint's first transaction. Shows what it holds now, how much of its launch bag it sold, and how many tokens it created in its recent transactions.
- **Holder clusters:** same funder, same funder two steps back, same block (with a Jito tip check), first 3 blocks, wallets under 7 days old.
- **LP:** burned / locked / in wallets for Raydium AMM v4, CPMM and PumpSwap; the unlock date for Streamflow locks (read only when the stream's escrow matches the locker account).
- **CoinGecko onchain Pro:** holder count over 7 days, top traders by PnL. **Trades:** share made by the 3 busiest wallets (flagged only in small pools, where it is not arbitrage).
- **Copycat:** same ticker or name as a top-250 CoinGecko coin that lives at another address.
- **Website:** domain registration date from the registry's RDAP server; listed socials.
- **Token-2022:** transfer fee, permanent delegate, non-transferable, default frozen accounts, transfer hook and whether its program can be upgraded.
- **Since your last scan:** the page remembers the last result per token in your browser and lists what changed.
- **Watchlist alerts:** re-checked every 5 minutes, only while the page is open (no background job, so nothing runs when the tab is closed); LP pulled, LP leaving a locker, creator selling and new serious risks raise alerts, also sent to Telegram via [@ZeroBotsScoutBot](https://t.me/ZeroBotsScoutBot) (`/scout <token>` works in the bot too).
- **Scan my wallet:** read-only, lists the tokens in a Phantom wallet and scouts up to 20 of them, riskiest first. It never asks to sign anything.
- **Memo languages:** English, Vietnamese, Spanish, Chinese, Indonesian, Korean; the same number checker applies.
- **Share card:** `/s/<mint>` gives X and Telegram a picture of the verdict and top flags.
- **For agents:** `GET /api/scout?q=<mint>` returns JSON, and `POST /api/mcp` is an MCP server (Streamable HTTP) with one tool, `scout_token`.

## Round 3 (11 December)

- **Safety score 0–100** with a breakdown: 100 minus 25 per serious flag, 10 per flag to watch, 2 per note.
- **Bubble map** of top holder wallets, grouped by shared funder; exchange wallets marked.
- **Real top holders**: top-10 share with pools, programs, exchange wallets and burn left out (exchange list: a handful of public, checked addresses).
- **Creator & project tab**: creator's other tokens and whether they are dead or still trading (GeckoTerminal), pump.fun curve (graduated or SOL still in the curve), metadata updates after launch, website up and HTTPS, Telegram member count from the public page, GitHub link from CoinGecko.
- **First-block buyers who already sold**, **top holder moves in the last 24h** (incl. deposits to known exchanges), **liquidity add/remove timeline** from the LP token history.
- **Compare** two tokens side by side; **Ask Scout**: questions answered only from the numbered facts, checked like the memo.
- **Export** the report as Markdown or print to PDF.
- **Creator buys and sells on the price chart** (from the creator wallet's last 40 transactions), **supply by holder rank** (CoinGecko onchain), **where the name/logo file is stored** (IPFS / Arweave vs a normal web address that can be changed), and **Jupiter / Phantom links** that warn first when serious risks were found (links only; nothing is signed).
- **Rug radar** (`/radar`): the newest Solana pools with a quick check, cached 5 minutes. **Watchlist page** (`/watch`).
- **Solana Action / Blink** at `/api/actions/scout` (read-only, opens the report), **badge** at `/api/badge?q=MINT`, **browser extension** in `extension/` (load unpacked), **Telegram group mode**: paste a mint in a group and @ZeroBotsScoutBot replies (once per mint per 10 minutes).

## Round 4 (15 December)

- **Case files** (`/cases`): real tokens saved as Token Scout reported them, with scan time, flags, key facts with sources, the full saved JSON, and a live re-run link.
- **Risky one-click examples**: LIBRA, and the riskiest brand-new pool from the rug radar.
- The page counts seconds while a check runs; link previews (Open Graph / X card) for the home page; rate limits on the badge, share card and Blink routes.

## What is not built

- X account age and follower checks (needs a paid X API).
- Smart-money wallet labels (needs a paid labelled dataset).
- LP unlock dates for Raydium and Jupiter lockers, and LP split for CLMM / Whirlpool / DLMM position pools (named, not decoded).
- Alerts when the page is closed (needs a background job and storage).
- Full creator history: only the creator's last 100 transactions are read.
- Insider / sniper profit in dollars (needs full trade history per wallet; we show who already sold instead).
- pump.fun curve % progress (curve settings changed over time, so we show only graduated or not, and SOL in the curve).

## Run it

```bash
git clone https://github.com/zero-bots/token-scout
cd token-scout
npm install
cp .env.example .env.local   # all keys optional
npm run dev                  # http://localhost:3000
npm test                     # 21 tests, no network needed
```

| Variable | Needed? | What it does |
|---|---|---|
| `COINGECKO_API_KEY` | optional | CoinGecko key; without it the keyless public endpoints are used |
| `COINGECKO_API_PLAN` | optional | `pro` (default with a key) or `demo` |
| `ANTHROPIC_API_KEY` | optional | Claude for the written memo; without it the rule-based memo is shown |
| `SOLANA_RPC_URL` | recommended | your RPC (a free Helius or QuickNode URL); the public endpoint rate-limits the holder and LP checks |
| `TELEGRAM_BOT_TOKEN` | optional | a bot from @BotFather; turns on `/api/telegram` alerts. Run `GET /api/telegram?setup=1` once after deploy |
| `MEMO_DAILY_MAX`, `SCOUT_DAILY_MAX` | optional | daily caps (defaults 500 and 20000) |

Deploy: import the repo in Vercel, add the variables you want, deploy. No database.

## Reliability and safety

- One failing source never stops a scout: it is retried, then skipped and marked in the trace. If the market source itself is rate-limited, the scout stops and says so instead of reporting "no risks".
- Per-visitor and daily caps on scouts and AI memos keep a public demo cheap.
- The model never sees a key, never computes a number and cannot change the flags; rules decide the risks.
- Keys stay in server environment variables; citations use public URLs.
- Not financial advice. Rules over public data can miss things.

## Files

- `lib/scout.js` the agent: resolve, gather, number facts, trace
- `lib/flags.js` risk rules, verdict, watch diff
- `lib/memo.js` memo prompt, grounding checker, retry and fallback
- `lib/sources.js` endpoints, key switch, retrying cached fetch
- `lib/deep.js` holder clusters, LP status, Jupiter sell quote, metadata
- `lib/extra.js` sell impact, sell simulation, creator wallet, holder chart, top traders, wash, copycat, domain, hook program
- `lib/more.js` safety score, creator outcomes, early sellers, metadata history, whale moves, community, LP timeline
- `lib/radar.js` rug radar
- `lib/telegram.js` alert bot helpers
- `lib/solana.js` base58, account decoding, PDA derivation, Metaplex metadata
- `lib/wallet.js` read-only wallet holdings
- `app/` Next.js page and API routes (`/api/scout`, `/api/memo`, `/api/wallet`, `/api/card`, `/api/mcp`, `/api/telegram`, `/api/ask`, `/api/radar`, `/api/badge`, `/api/actions/scout`); pages `/radar`, `/watch`, `/cases` (saved reports in `public/cases/`)
- `extension/` Chrome extension (Manifest V3)
- `tests/` Node tests with a stubbed network (21)

## Built during the hackathon

Everything in this repository was written from 10 December 2026.

**Built after first submission (10 Dec):** holder wallet clusters, LP burned/locked status, the Jupiter sell quote and the metadata check were added on 11 December 2026, after users on X asked for clustering and LP lock checks. The same day: everything in "Also checked" and "Round 3" above. It is a new, separate product from ZeroBots (an anti-bot quest platform on BNB Chain); it reuses only the ZeroBots brand.

Data attribution: on-chain data provided by [GeckoTerminal](https://www.geckoterminal.com), data provided by [CoinGecko](https://www.coingecko.com).

License: MIT. Contact: contact@zerobots.network
