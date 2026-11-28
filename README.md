[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/l62a/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/l62a/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Launch Radar — token-radar-01

Pre-token protocols ranked by implied token-launch value, built from the
sealed DefiLlama snapshot (`as_of` 2026-11-14, 758 protocols, watchlist
floor $50M). Entry for make.fun bounty
[token-radar-01](https://make.fun/bounty/token-radar-01). Deadline:
2026-12-14 18:00 Beijing time.

> “No token on record” is not “no token”. A protocol is pre-token here
> only because the snapshot records no market cap, CoinGecko id or
> symbol for it. DefiLlama records are not proof a token does not exist.

## Run it

Node 22+ (tested on Node v24.22.1), standard library only, no install,
no network:

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /tmp/makefun-kit/token-radar-01-kit/input/snapshot.json
```

In the grader's container the same program reads `/input/snapshot.json`
and writes `/output`. Output:

- `board.json` — 200 ranked rows (40 watchlist + 160 early)
- `data.js` — the same board, compact, for the dashboard
- `dashboard/` — static offline page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — 3 real renders (board, detail, filtered)
- `dossier.json` — built with `vendor/makefun-board.ts`

Determinism: run twice, `diff -r` the two outputs — byte-identical
(verified 2026-11-28, see below).

## Gate self-check

```sh
node check.mjs --out out --input /tmp/makefun-kit/token-radar-01-kit/input/snapshot.json
```

Checks all 7 gates: dashboard files/size/no network address, board
rows/fields, rank order and monotonic value, watchlist coverage, farm
steps, screenshots, and dossier byte-equality against a rebuild with
`buildDossier`.

## The model — `launch-radar-1` (`lib/model.ts`)

Two stages, both fitted from the snapshot itself. One function scores
every row; no protocol name is special-cased.

**Stage 1 — comparables fit.** On the protocols that already trade
(positive TVL and market cap), OLS of log(market cap) on log(TVL),
plus a per-category intercept shift (mean residual of the category's
traded protocols, shrunk toward zero by `n / (n + 3)`). The global
slope is shared: most categories have too few traded names for a
stable slope of their own. Fitted value
`F = exp(a + b · log(TVL) + shift[category])`.

**Stage 2 — issuance probability.** `p` starts at the category token
base rate — share of snapshot protocols in the category that already
trade with an observed market cap, smoothed toward the overall rate
with a prior weight of 10 protocols — times three bounded multipliers:

- size: `0.70 + 0.60 / (1 + exp(-(log10(TVL) − 7.3) / 0.45))` (0.70–1.30)
- growth: `1 + 0.15 · clamp(change_7d, −60, 120) / 100` (0.91–1.18)
- age: `0.85 + 0.30 · min(age_days, 1095) / 1095`, unknown age = 365 days (0.85–1.15)

`p = clamp(base_rate · size · growth · age, 0.02, 0.90)`.

**Implied value** `= round(F · p)`, at least $1. On this snapshot the
issue probabilities run 4.5–36.5% and implied values $249,595–
$11,065,577.

**Farm plan.** Every row gets 7 steps derived from its category,
chain, TVL and age (capital $50–$250 by TVL tier, hold 30–60 days by
age), each step naming its cost and time. No slogans.

## Out-of-sample validation (measured 2026-11-28, on this snapshot)

Deterministic leave-out: traded protocols sorted by slug, every 5th
(index % 5 == 4) held out; the fit re-run on the other 4/5; fitted
value compared with the held-out market cap.

| Metric | Value |
|---|---|
| Training protocols | 103 |
| Held-out protocols | 25 |
| Fit intercept / slope (training) | 6.8084 / 0.5281 |
| Fit R² (training) | 0.3414 |
| **Median absolute % error** | **78.64%** |
| Mean absolute % error | 214.80% |

The fit is honest about its limits: TVL alone explains only part of
market cap (R² 0.34 on the training split), so the median held-out
error is 78.6% — implied values are a ranking signal, not a price.
The same numbers are shown in the dashboard's model section.

## Top 10 (2026-11-28 run)

| Rank | Protocol | Implied value | Issue prob. |
|---|---|---|---|
| 1 | Steakhouse Financial | $11,065,577 | 7.6% |
| 2 | OnRe | $10,388,326 | 31.4% |
| 3 | Tori Finance | $10,042,606 | 33.5% |
| 4 | OpenTrade | $9,594,613 | 33.0% |
| 5 | Axis | $9,262,166 | 32.5% |
| 6 | Plume Vaults | $8,985,684 | 33.1% |
| 7 | Gauntlet | $8,346,488 | 7.7% |
| 8 | Hive Protocol | $8,200,502 | 21.7% |
| 9 | r25 | $7,463,375 | 28.5% |
| 10 | Aegis yUSD | $6,821,967 | 34.7% |

## Verification results (2026-11-28, local)

- Two runs (`out1`, `out2`): `diff -r` — **byte-identical**.
- `node check.mjs`: **all 7 gates PASS** — dashboard 3 files /
  23,574 bytes (judge text cap 65,536), no `http(s)` in dashboard
  source; board 200 rows, ranks 1–200, monotone, top $11,065,577 /
  bottom $249,595; watchlist 40/40; all 200 rows carry 7 farm steps
  of 141–247 chars; 3 screenshots 1440×900 PNG, 138/213/137 KB;
  dossier 676,581 bytes, byte-identical to rebuild.
- Screenshots are real renders of this dashboard (headless Chromium
  1440×900), not mockups: board, Steakhouse Financial detail drawer,
  Lending-filtered view (13 rows).

## Files

| File | What it is |
|---|---|
| `main.ts` | Entry: reads the snapshot, writes the whole output |
| `lib/model.ts` | The comparables model, farm plans, validation |
| `vendor/makefun-board.ts` | make.fun dossier library, copied byte-for-byte, unmodified |
| `dashboard/index.html`, `app.css`, `app.js` | Offline dashboard (sortable, filterable, detail drawer, live-token view) |
| `screenshots/1-board.png`, `2-detail.png`, `3-filtered.png` | Real renders |
| `check.mjs` | Gate self-check (7 gates) |
| `LICENSE` | MIT |
| `README.md` | This file |

## Submission checklist (for the owner — not done by the agent)

- [ ] Create a **new public GitHub repo** (created after 2026-11-14
  10:00 UTC), MIT license, push this tree with `main.ts` at the root.
- [x] Add the make.fun badge to this README and link make.fun in the
  repo's GitHub About section (both are scored checks). Badge added
  2026-11-28 (three live badges above). About (website + topic
  `makefun`) must be set in GitHub repo Settings / About before submit —
  see SPEC.md; agent does not change account settings.
- [ ] Build the transcripts bundle for this build session
  (`node cli/makefun.mjs bundle`) and submit with the kit CLI
  (`check`, then `submit`) from your own make.fun account.
- [ ] Do not privatize the repo, remove the license, or rewrite
  history after submitting.
- [ ] If placed: claim the USDC from escrow to your own Solana
  wallet; tax forms are yours to complete.
