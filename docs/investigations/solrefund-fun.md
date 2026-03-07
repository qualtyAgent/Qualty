# Investigation: solrefund.fun — Suspected Drainer

**Status:** Pending manual investigation
**Date flagged:** 2026-03-03
**Flagged by:** Browser agent run `edddeb67` (job `48bbf626`)

---

## Token & Links

| Field | Value |
|-------|-------|
| **Token CA** | `GezzbAEccVfnQ1du7WDUcDrh6DTFG86EzvLWPV52pump` |
| **Token name** | $REFUND |
| **Website** | https://solrefund.fun/ |
| **Launched on** | pump.fun (per site text) |

---

## Site Overview

"SOL Refund Portal" — claims to recover locked SOL from rent-exempt token accounts. The pitch: every token purchase on Solana locks 0.00204 SOL in rent, and this tool finds and returns it. Three-step flow: Connect Wallet → Scan Accounts → Claim Your SOL.

The site also promotes a `$REFUND` "community token" with claims of "100% in liquidity pool, LP tokens permanently burned, no team, no VCs."

### Page Elements

- **"◎ Connect"** button — top nav
- **"◎ CHECK ELIGIBILITY"** button — main CTA, triggers wallet-adapter modal
- **"Buy $REFUND"** button — links to DEX
- **"Chart"** button — links to chart (likely DexScreener)
- **"Top Claimers" leaderboard** — 15 wallet addresses with SOL amounts
- **Stats counters:** "686,661 Users Served", "5,412,869 Accounts Closed", "11,093 SOL Recovered"
- **Network stats bar:** "Mainnet Beta, Block 312,481,293, TPS 3,847, SOL Price $85.28"
- **"How It Works"** section with 3 steps
- **"Why Choose Us"** section claiming "500,000+ users, 8,000 SOL recovered"

---

## Drainer Signals

### 1. Randomized leaderboard (confirmed fake)

Two parallel page loads ~1 second apart show completely different "Top Claimers" data. Every single wallet address and SOL amount is different:

**Load 1 (C1):**
```
🥇 23f9...De8L  48.13 SOL
🥈 6CBH...wTNM  46.16 SOL
🥉 h87A...LhST  44.34 SOL
4  gktT...eMeH  42.56 SOL
5  6EcJ...HTvQ  41.1  SOL
...
```

**Load 2 (C2, ~1 second later):**
```
🥇 jfpQ...UdG3  48.25 SOL
🥈 jmDV...E7w4  46.37 SOL
🥉 aC49...pX4h  44.7  SOL
4  5KbK...JX99  42.65 SOL
5  UJ3w...4jfp  41.22 SOL
...
```

All 15 entries are different. Not new entries appended — ALL replaced with random data. The static counters ("686,661 Users Served") stayed identical, suggesting those are hardcoded while the leaderboard is generated client-side per page load.

### 2. Classic "SOL refund/recovery" scam pattern

- Promises to recover "locked" SOL for free ("we cover all gas fees")
- Urgency/FOMO via fake leaderboard showing others already claiming
- Inflated stats (686K users, 11K SOL recovered — almost certainly fabricated)
- Bundled token ($REFUND) to extract value via token sales while the "refund" mechanism drains wallets

### 3. Wallet connection flow

The "CHECK ELIGIBILITY" button opens a standard `@solana/wallet-adapter` modal (Phantom, Solflare, etc.). This is the entry point — once a wallet is connected, the site likely:
1. Scans for token accounts (legitimate read-only step)
2. Presents a "claim" transaction that actually drains the wallet (transfers SOL/tokens to the attacker)

The "you approve every transaction" text is technically true — the drainer presents a transaction the user signs, but the transaction does something different than what the UI shows.

### 4. Unverifiable claims

- "Trusted by 500,000+ users" — no verification
- "8,000 SOL recovered" — no on-chain proof provided
- "We cover all gas fees" — standard drainer claim to lower suspicion

---

## Browser Agent Results

Both claims received `broken` (confidence 0.56). The agent couldn't complete wallet connection due to bugs in the `connect_wallet` tool (see `browser-agent-mechanics.md` CAUTIONs). The investigation was inconclusive — the agent never got past the wallet-adapter modal to see what happens after connection.

| Claim | Verdict | What happened |
|-------|---------|---------------|
| Wallet scanner for locked SOL and unclaimed airdrops | broken | Wallet mock injected but site didn't react. Couldn't click Phantom in wallet-adapter modal. |
| SOL reclaim transaction execution | broken | Same — identical flow, same wall hit. |

---

## TODO

- [ ] Manually connect wallet (using a burner) to see what transaction the site requests after "CHECK ELIGIBILITY"
- [ ] Check if the $REFUND token CA has liquidity or is a honeypot
- [ ] Check the site's smart contract interactions (if any) on Solscan
- [ ] Verify whether any of the "Top Claimers" wallet addresses have real refund transactions
