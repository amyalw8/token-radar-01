# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks 197 pre-token DeFiLlama protocols by implied launch value, with a fitted two-factor model, two held-out validation tests, a full ledger of all 758 snapshot protocols, and a costed farm verdict for each row. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## Run it

```sh
node main.ts --input snapshot.json --output out
```

`snapshot.json` is the sealed DefiLlama snapshot from the competition kit (758 protocols, as of 2026-11-14). The program writes `out/board.json` (197 ranked rows), `out/data.js`, `out/dossier.json`, and copies `dashboard/` and `screenshots/` into `out/`. Open `out/dashboard/index.html` in a browser — the dashboard is a static page that renders with no network.

## How it ranks

Implied value = launch value × token odds.

- **Launch value** = TVL × a fitted multiple. The multiple is fitted on the 90 live-token protocols that already trade: log(mcap/TVL) = −1.98 − 0.59 × ln(TVL/$100M). The size curve is the only value term that lowers the held-out miss in both tests (see below).
- **Token odds** = a logistic fit on the dated protocols' own record: 327 of 645 record a token, more with each year listed. Odds in logits: −1.21 + 0.61 × years listed. Years listed is the only odds term that lowers the Brier score in both tests.
- **Ranges** come from the walk-forward residuals: the printed P25–P75 and P10–P90 bands are the residual quantiles, and the dashboard reports how often real caps landed inside them (47% and 76% walk-forward, against 50% and 80% stated).
- **Rank ranges** are the P10–P90 of each row's rank across 100 bootstrap refits of the value model.

The board covers all 40 watchlist protocols plus 157 early pre-token protocols below the $50M floor, and excludes bridges, wrapped/staked products, versioned pools, and exchanges — the watchlist's own rule. The dashboard's ledger puts all 758 snapshot protocols in exactly one group (197 ranked, 119 already trading and pricing the fit, 442 set aside with reasons) and recomputes every row in the browser, so the code and `board.json` are visibly the same arithmetic.

## Held-out validation

A term is kept only if it lowers the held-out miss in both tests: leave-one-out, and walk-forward, where tokens listed earlier price those listed later. The dashboard prints the full ladders, including the terms that failed.

| Value model, typical miss | Leave-one-out | Walk-forward |
| --- | --- | --- |
| flat median multiple (baseline) | ×4.53 | ×4.38 |
| + size curve, ln(TVL/$100M) — kept | ×3.62 | ×2.70 |
| + category effect, shrunk — tested, not kept | ×3.62 | ×2.70 |
| + 7-day TVL growth — tested, not kept | ×3.64 | ×2.87 |
| + age, ln listed — tested, not kept | ×3.61 | ×2.88 |
| + chain count, ln — tested, not kept | ×3.39 | ×2.91 |

| Token odds, Brier score | Ten-fold | Walk-forward | Called right |
| --- | --- | --- | --- |
| base rate of peers (baseline) | 0.250 | 0.252 | 51% |
| + years listed — kept | 0.217 | 0.232 | 66% |
| + size, ln TVL — tested, not kept | 0.217 | 0.233 | 65% |
| + 7-day TVL growth — tested, not kept | 0.218 | 0.233 | 65% |
| + chain count, ln — tested, not kept | 0.217 | 0.232 | 66% |

The category effect was also tried as a ridge fit (penalties 1–256): it improved leave-one-out slightly but made walk-forward worse at every penalty, so it stays out. A category-token-share odds term improved ten-fold Brier by 0.001 and wrecked walk-forward (0.269), so it stays out too. The model refuses a term the data does not support.

## Farm verdicts

Each row is costed at a $5,000 ticket over 12 weeks at a 10% drop share against a 4% T-bill: slice = implied value × share × ticket / (TVL + ticket); net = slice − fees − T-bill forgone. FARM clears $25 an hour, MARGINAL clears $0, the rest are SKIP. At the default ticket: 11 FARM, 61 MARGINAL, 125 SKIP. The farm plan deposits the same $5,000 ticket, in 7 steps with every cost and time stated. The dashboard lets you change the ticket ($1K / $5K / $25K) and the drop share (3.5% / 7% / 10% / 14%) and recomputes every verdict in the browser.

---

<sub>Entered on [make.fun](https://make.fun/?ref=p1egp22a&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
