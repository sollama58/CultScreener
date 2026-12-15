<div align="center">

# 💎 HolDEX

**Find the diamond hands.**

HolDEX ranks Solana memecoins by how firmly their holders hold, not by how loudly they trade.

[![CI](https://github.com/sollama58/CultScreener/actions/workflows/ci.yml/badge.svg)](https://github.com/sollama58/CultScreener/actions/workflows/ci.yml)
[![Live site](https://img.shields.io/badge/live-holdex.live-f5b031)](https://holdex.live)
[![Solana](https://img.shields.io/badge/chain-Solana-9945ff)](https://solana.com)
[![License](https://img.shields.io/badge/license-Apache--2.0%20%2B%20Commons%20Clause-lightgrey)](LICENSE)

[**Open HolDEX →**](https://holdex.live) &nbsp;·&nbsp; [How it works](https://holdex.live/about.html) &nbsp;·&nbsp; [Developer API](https://holdex.live/api-keys.html) &nbsp;·&nbsp; [TrenchScanner](https://trenchscanner.app)

<img src="docs/images/home.png" alt="The HolDEX home board: the King of the Pill banner and curated tokens ranked by Diamond Hands score" width="100%">

</div>

---

## Why HolDEX

Every screener shows price, volume and market cap. None of them answer the question that decides
whether a memecoin survives its first bad week: **are the people holding it still going to be
holding it next month?**

HolDEX answers it from the chain. For every tracked token it reads the **complete holder list**,
works out when each wallet's current holding streak began, and turns that into hold-time
distributions, a daily **Diamond Hands score**, and a rotating crown for the strongest community,
the **King of the Pill**.

## Features

| | |
|---|---|
| 🏆 **Arcade home board** | Curated tokens in four lists (All, Tech, Emerging, IP), ranked by Diamond Hands score, ATH since listing, now vs listing, performance vs SOL, share held 3 months or longer, or holder count. Search and market-cap filters included. |
| 👑 **King of the Pill** | Each day at 00:20 UTC the highest-scoring token takes the crown. The crown rotates on purpose: a reign lasts three to seven days, challengers must beat a decaying score, and ex-Kings sit out two weeks. |
| 💎 **Diamond Hands distribution** | Share of the top 250 holders (and of supply they hold) past 6h, 24h, 3d, 1w, 1M, 3M, 6M, 9M and 1yr. |
| 🔍 **Token deep dive** | Price, market cap, volume and liquidity, holder concentration (top 5/10/20), locked and burnt supply, average hold time, the top 100 holders with individual hold times, holder count history, listing performance and liquidity pools. |
| 📈 **Advanced chart** | Candles from 1m to 1W reaching back to launch, indicators, trendlines and Fibonacci drawings, plus a holder-count line overlay or its own pane. |
| 🧠 **Holder behavior deep scan** | How long the top 50 holders hold across *every* token they trade, from their last 100 swaps each. |
| 🔓 **Analyze any token** | Paste any Solana mint for a full holder analysis. Curated tokens are free; others are unlocked by burning $ASDFASDFA, verified on-chain. |
| 🖼️ **Share cards** | One share sheet for every board, chart and stat: server-rendered 1080×1350 images and token link previews that unfurl on X and Telegram. |
| 🔑 **Public API** | Wallet-signed API keys (no transaction, no gas) for the conviction leaderboard and per-token scores. |
| 🤖 **Telegram bot** | `/TryConviction` posts the top 10 tokens by conviction into any chat. |
| 📱 **Installable PWA** | Works on phones and installs to the home screen. Scan a QR code to open HolDEX on your phone already signed in as your desktop wallet, without your keys leaving the desktop. |

<table>
  <tr>
    <td width="72%"><img src="docs/images/token.png" alt="A HolDEX token page: conviction metrics, Diamond Hands distribution and top holders"></td>
    <td width="28%"><img src="docs/images/mobile.png" alt="The HolDEX home board on a phone"></td>
  </tr>
</table>

## How it works

```mermaid
flowchart LR
    subgraph Sources
        H[Helius DAS + RPC<br/>holder lists, tx history]
        G[GeckoTerminal<br/>price, pools, candles]
        J[Jupiter<br/>search, holder counts]
    end
    subgraph Render
        W[Worker<br/>BullMQ jobs + Telegram bot]
        A[API<br/>Express]
        R[(Redis<br/>queue + cache)]
        P[(PostgreSQL<br/>snapshots, streaks, scores)]
    end
    S[Static site<br/>holdex.live]

    H --> W
    G --> W
    J --> A
    G --> A
    W <--> R
    A <--> R
    W --> P
    A <--> P
    S -- REST --> A
```

**1. Snapshot every holder.** For each curated token the worker pages through the full holder list
with Helius DAS `getTokenAccounts`, merges token accounts per wallet, and drops LP pools, burn
wallets and dust below 0.00001% of held supply. Popular tokens are re-snapshotted every 4 hours,
quiet ones up to every 24 hours, and every token's holder count is refreshed every 4 hours.

**2. Date every holding streak.** A wallet's hold time starts when its balance last went from zero
to positive. Selling part of a position keeps the streak; selling out and buying back starts a new
one. Wallets that appear between two snapshots are dated by the snapshots themselves. Wallets that
were already holding when tracking began are dated once, by rewinding their token account's
transfer history to the transfer that took the balance off zero. Streak starts are stored and never
re-fetched while the wallet keeps holding.

**3. Measure the people who matter.** Diamond hands are measured on the **top 250 holders that each
hold at least 0.01% of supply**, so a swarm of dust wallets cannot fake conviction.

**4. Score it daily.** The Diamond Hands score (0–100) weights each hold-time threshold by its
length, counts only thresholds the token is old enough to reach, and blends share of holders (70%)
with share of supply (30%). It then adjusts for improving hold times (up to +10%), holder growth
(up to +5%) or loss (up to −25%), trading activity and turnover (±25%), and 24h/7d/30d price
momentum (+15% / −10%). Tokens under 90 days old are discounted while they earn their place. The
full formula is on the [About page](https://holdex.live/about.html).

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | Hand-written HTML, CSS and vanilla JavaScript with no build step; [Lightweight Charts](https://github.com/tradingview/lightweight-charts) for charts; service worker for the PWA |
| API | Node.js 20, Express, Helmet CSP, per-IP and per-key rate limits, circuit breakers on every upstream |
| Jobs | BullMQ on Redis: holder snapshots, price refreshes, daily holder counts, King of the Pill crowning |
| Data | PostgreSQL (snapshots, holding streaks, scores, API keys), Redis (queue and cache) |
| Chain | `@solana/web3.js`, Helius DAS and RPC, wallet signatures verified with `tweetnacl` |
| Images | `sharp` renders the share cards and link previews on the server |
| Hosting | [Render](https://render.com) Blueprint in [`render.yaml`](render.yaml): static site, API, worker, Redis and Postgres |

Wallets supported: Phantom, Solflare, Backpack, Coinbase, Trust, Brave and Exodus.

## Repository layout

```
.
├── frontend/              Static site (holdex.live), served as-is
│   ├── index.html         Home board and King of the Pill
│   ├── token.html         Token page
│   ├── cultify.html       Analyze any token
│   ├── api-keys.html      Developer API keys and tester
│   ├── about.html         Methodology
│   ├── css/  js/          Styles and page scripts (*.test.js run under node:test)
│   └── service-worker.js  PWA offline shell
├── backend/
│   ├── src/app.js         Express API
│   ├── src/worker.js      BullMQ worker and Telegram bot
│   ├── src/routes/        tokens, curated, cultify, share, public (/v1), admin, ...
│   ├── src/services/      holder pipeline, Diamond Hands and King of the Pill scoring, data sources
│   └── db/                init.sql and the migration runner
├── docs/images/           README screenshots
├── render.yaml            Every Render service, header and redirect
└── .github/workflows/     CI: backend tests on Postgres 16, frontend tests
```

## Public API

Get a key at [holdex.live/api-keys.html](https://holdex.live/api-keys.html) by signing a message with
your wallet. Send it as `X-API-Key`.

```sh
# Ranked conviction leaderboard
curl -H "X-API-Key: $HOLDEX_KEY" \
  "https://cultscreener-api.onrender.com/v1/leaderboard?limit=10&minConviction=50"

# One token's conviction and rank
curl -H "X-API-Key: $HOLDEX_KEY" \
  "https://cultscreener-api.onrender.com/v1/leaderboard/<mint>"
```

`/leaderboard` accepts `limit` (max 100), `offset`, `minConviction`, `minMcap`, `maxMcap` and
`minSample`. The full reference and a live tester are on the API page.

## Run it locally

You need Node.js 20+, PostgreSQL, Redis and a [Helius](https://helius.dev) API key.

```sh
git clone https://github.com/sollama58/CultScreener.git
cd CultScreener/backend
cp .env.example .env        # set DATABASE_URL, REDIS_URL, HELIUS_API_KEY, ADMIN_PASSWORD
npm install
npm run db:migrate
npm run dev                 # API on http://localhost:3000
npm run worker:dev          # in a second terminal: jobs and the Telegram bot
```

Serve the frontend from any static server on port 5500 (already allowed by the example
`CORS_ORIGIN`). On `localhost` the site talks to the local API automatically.

```sh
npx serve frontend -l 5500   # from the repository root
```

Add tokens to the board from the admin page (`/admin.html`) with your `ADMIN_PASSWORD`.

## Tests

```sh
npm test                                   # frontend, from the repository root
cd backend && npm test                     # backend
```

The backend's database suites (`*.db.test.js`) run when `TEST_DATABASE_URL` points at an empty
Postgres database and are skipped otherwise. CI runs both suites on every pull request, with
Postgres 16 for the database tests.

## Deploy

`render.yaml` is a Render Blueprint for the whole stack: the static site with its security headers
and rewrites, the API, the worker, Redis and Postgres. Set `HELIUS_API_KEY`, `ADMIN_PASSWORD` and
optionally `COINGECKO_API_KEY`, `TELEGRAM_BOT_TOKEN` and `DIAGNOSTICS_API_KEY` in the Render
dashboard. Migrations run on install.

## Related

[**TrenchScanner**](https://trenchscanner.app) is HolDEX's sister project: a live alert service that
scans the Solana trenches for tokens about to run. HolDEX finds the communities that stay;
TrenchScanner finds the moment they start.

## License

Source-available under Apache-2.0 with the Commons Clause and a paid-product condition: you may use,
study and modify the code, but you may not sell it, or build it into any paid product or service,
without our express written permission. See [LICENSE](LICENSE).

<div align="center">

Built by [alonisthe.dev](https://alonisthe.dev) · Powered by $ASDFASDFA, take the pill 💊

</div>
