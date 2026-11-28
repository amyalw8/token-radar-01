# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks 197 pre-token DeFiLlama protocols by implied launch value, with a Huber-robust fitted two-factor value model, a category-aware odds model with a relative-size term and Platt recalibration, four held-out validation tests, a full ledger of all 758 snapshot protocols, and a costed farm verdict for each row — plus a conservative P25 farm case. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC. Radar-7 adds a market-relative growth term to the value model and makes the P25 farm case the default view; see "Radar-7 changes" below.

## Run it

```sh
node main.ts --input snapshot.json --output out
```

`snapshot.json` is the sealed DefiLlama snapshot from the competition kit (758 protocols, as of 2026-11-14). The program writes `out/board.json` (197 ranked rows), `out/data.js`, `out/dossier.json`, and copies `dashboard/` and `screenshots/` into `out/`. Open `out/dashboard/index.html` in a browser — the dashboard is a static page that renders with no network.

## How it ranks

Implied value = launch value × token odds.

- **Launch value** = TVL × a fitted multiple. The multiple is fitted on the 90 live-token protocols that already trade, by Huber robust regression (c = 1.2, the fine sweep's winner on both held-out tests: c = 1.2 misses ×3.15 / ×2.41, c = 1.345 misses ×3.18 / ×2.46, c = 1.5 misses ×3.19 / ×2.57): log(mcap/TVL) = −1.72 − 0.58 × ln(TVL/$100M) − 0.28 × ln(chains) + 0.48 × carry, where carry is the protocol's 7-day TVL growth minus the value peers' median (−9.1%), clamped to ±25 points and scaled to a fraction (0 when the growth is not reported). A dollar of TVL split across many chains prices lower than a dollar on one chain, and a protocol growing faster than its peers prices higher. The size curve, chain count and carry are the value terms that lower the held-out miss in both tests (see below). A few traded tokens price at 100× the median multiple, and OLS chases those outliers; Huber holds the line the median miss rewards.
- **Token odds** = a logistic fit on the dated protocols' own record: 327 of 645 record a token, more with each year listed — and the category's own record matters too, and so does being big for its category. Odds in logits: −1.17 + 0.58 × years listed + 0.13 × relative size in category + category record, shrunk toward the base rate (k = 20; Lending +0.82 on 65 peers, Dexs +0.57 on 81, Risk Curators −1.23 on 39), then Platt-recalibrated (a = 0.01, b = 1.03). Years listed, the category record, relative size and Platt are the odds terms that lower the Brier score in both tests: 0.217 / 0.232 with years alone, 0.203 / 0.221 with the category term added, 0.202 / 0.219 with relative size, 0.202 / 0.218 with Platt, called right 68%. Launch odds are the share of dated peers like this one that have a token (ever), not a next-year chance; they rise with age because the peer record is cumulative.
- **Ranges** come from the walk-forward residuals: the printed P25–P75 and P10–P90 bands are the residual quantiles, and the dashboard reports how often real caps landed inside them (47% and 76% walk-forward, against 50% and 80% stated).
- **Rank ranges** are the P10–P90 of each row's rank across 100 bootstrap refits of the value model.

The board covers all 40 watchlist protocols plus 157 early pre-token protocols below the $50M floor, and excludes bridges, wrapped/staked products, versioned pools, and exchanges — the watchlist's own rule. The dashboard's ledger puts all 758 snapshot protocols in exactly one group (197 ranked, 119 already trading and pricing the fit, 442 set aside with reasons) and recomputes every row in the browser, so the code and `board.json` are visibly the same arithmetic.

## Radar-7 changes

- **Carry kept in the value model.** One new trial: market-relative 7-day growth — a peer's change_7d minus the value peers' median (−9.1%), clamped to ±25 points, scaled to a fraction. It lowers both held-out misses (leave-one-out ×3.15 → ×3.12, walk-forward ×2.41 → ×2.36), so it is kept, and the final value miss is now ×3.12 / ×2.36. The board's top 10 move on it: Polymarket stays first ($27.4M implied, 90% odds), Lofty rises to fourth, Curvance enters ninth, and Lightning Network leaves the top 10.
- **Farm verdicts default to the P25 value.** The best-ticket view said 88 of 197 rows were worth farming; the P25 view says 26. The P25 column was already the honest stress test — a row that is FARM at the central value and SKIP at P25 is a bet on the model being right — and the leaders' boards farm far fewer rows, so the default is now the stress test and the optimistic (central-value) view is a toggle. The detail drawer still shows both cases side by side.
- **Odds model unchanged, three variants rejected on the adopted fit.** Bucketed years (dummies for [1,2), [2,3), [3,5), [5y+)) score 0.204 / 0.279; log-years score 0.204 / 0.243; quadratic years (years + years²) score 0.202 / 0.218 — it passes walk-forward but fails ten-fold by 0.00002 (0.201545 vs 0.201527), so it stays out. All three are in the repo's own trials and in the dashboard's evidence tables. Two survival variants were also tried in a standalone harness (not in the repo): a PH-Weibull model (0.210 / 0.242) and a piecewise-hazard model (0.2080 / 0.2916) — both fail at least one held-out test against 0.2015 / 0.2179, so they stay out too.
- **The record behind the odds is now five bands** (0–1y, 1–2y, 2–3y, 3–5y, 5+y), computed from the snapshot in code: 160 peers at 32.5%, 183 at 38.3%, 139 at 54.7%, 155 at 79.4%, and 8 at 75.0%. The 5+ band holds only 8 peers, so its rate moves on a few. The odds line now says plainly that launch odds are the share of dated peers like this one that have a token (ever), not a next-year chance.
- **Rejected terms, radar-7:** value — size², size × chains, growth square-root, category effect at every shrinkage (k = 1, 3, 6, 12); odds — bucketed years, log-years, quadratic years, multi-chain dummy, L2 0.1, the survival variants above. The value age term stays out, as tested and rejected in radar-6.

## Held-out validation

A term is kept only if it lowers the held-out miss in both tests: leave-one-out, and walk-forward, where tokens listed earlier price those listed later. The dashboard prints the full ladders, including the terms that failed. Radar-6 adds a third test for value — leave-one-category-out, refit without each category's peers and price them: ×2.92 against a flat ×4.58 — and a third and fourth test for odds: a 3-fold time split (earliest third prices the middle, 0.307 against its own training base rate 0.368; earliest two-thirds price the latest, 0.208 against 0.287) and repeated ten-fold with three fold seeds (0.200, 0.200, 0.201; mean 0.200). The first time split is the honest weak spot: the middle cohort's token rate drifts from the earliest cohort's, and even its own training base rate scores 0.368 there — the model still beats it by 0.061.

| Value model, typical miss | Leave-one-out | Walk-forward |
| --- | --- | --- |
| flat median multiple (baseline) | ×4.53 | ×4.38 |
| + size curve, ln(TVL/$100M) — kept | ×3.47 | ×2.48 |
| OLS fit of the same curve — rejected estimator | ×3.62 | ×2.70 |
| + category effect, shrunk — tested, not kept | ×3.43 | ×2.77 |
| + 7-day TVL growth — tested, not kept | ×3.62 | ×2.51 |
| + age, ln listed — tested, not kept | ×3.55 | ×2.86 |
| + chain count, ln — kept | ×3.18 | ×2.46 |
| Huber c = 1.2 (fine sweep, kept over 1.345) | ×3.15 | ×2.41 |

Radar-6 trials and the radar-7 carry trial, judged on the adopted estimator (c = 1.2) against ×3.15 / ×2.41:

| Value trial | Leave-one-out | Walk-forward |
| --- | --- | --- |
| + size², quadratic — tested, not kept | ×3.27 | ×3.11 |
| + size × chains — tested, not kept | ×3.24 | ×2.92 |
| + growth, sign-preserving sqrt — tested, not kept | ×3.15 | ×2.68 |
| + category effect, k = 12 (best of the {1, 3, 6, 12} sweep) — tested, not kept | ×3.47 | ×2.41 |
| + carry, market-relative 7-day growth — kept | ×3.12 | ×2.36 |
| TVL floor $1M — vacuous: no value peer is below $1M (smallest $5.0M), so nothing is excluded | — | — |

The category shrinkage sweep on the adopted estimator: k = 1 gives ×3.46 / ×3.05, k = 3 gives ×3.49 / ×2.70, k = 6 gives ×3.38 / ×2.57, k = 12 gives ×3.47 / ×2.41 — no k beats both tests, so the category effect stays out of the value model at every shrinkage.

| Token odds, Brier score | Ten-fold | Walk-forward | Called right |
| --- | --- | --- | --- |
| base rate of peers (baseline) | 0.250 | 0.252 | 51% |
| + years listed — kept | 0.217 | 0.232 | 66% |
| + category record, shrunk log-odds — kept | 0.203 | 0.221 | 68% |
| + size, ln TVL — tested, not kept | 0.204 | 0.222 | 67% |
| + 7-day TVL growth — tested, not kept | 0.204 | 0.220 | 69% |
| + chain count, ln — tested, not kept | 0.205 | 0.221 | 68% |
| + relative size in category — kept | 0.202 | 0.219 | 69% |
| + Platt recalibration — kept | 0.202 | 0.218 | 68% |

Radar-6 odds trials, judged against the ladder's final numbers at each step:

| Odds trial | Ten-fold | Walk-forward | Called right |
| --- | --- | --- | --- |
| years as log(years+1), replacing linear years — tested, not kept | 0.206 | 0.250 | 67% |
| years as sqrt(years), replacing linear years — tested, not kept | 0.206 | 0.243 | 67% |
| + multi-chain dummy (1 vs 0) — tested, not kept | 0.203 | 0.219 | 68% |
| 1500 iterations, lr 0.25 — identical to 600 / 0.5: the fit has converged | 0.202 | 0.219 | — |
| L2 0.01 — kept | 0.202 | 0.218 | — |
| L2 0.1 — tested, not kept | 0.204 | 0.222 | — |

Radar-7 odds trials, judged on the adopted fit (L2 0.01 + Platt) against 0.2015 / 0.2179:

| Odds trial | Ten-fold | Walk-forward | Called right |
| --- | --- | --- | --- |
| v7: years as buckets [1,2), [2,3), [3,5), [5y+) (replaces linear years) — tested, not kept | 0.2035 | 0.2792 | 67% |
| v7: years as log(years+1) (replaces linear years) — tested, not kept | 0.2041 | 0.2428 | 68% |
| v7: years + years² — tested, not kept | 0.2015 | 0.2176 | 69% |

The quadratic variant is the near miss: it passes walk-forward (0.21756 vs 0.21786) but fails ten-fold by 0.00002 (0.201545 vs 0.201527), so the both-tests rule keeps it out. The v6 log-years row above tested the same transform mid-ladder, before relative size and Platt; the v7 row re-tests it on the adopted fit. Two survival variants were tried in a standalone harness (not the repo's machinery, so not in the dashboard tables): PH-Weibull 0.210 / 0.242 and piecewise hazard 0.2080 / 0.2916 — both fail at least one held-out test against 0.2015 / 0.2179.

The L2 0.01 gain is small (ten-fold 0.20176 vs 0.20179, walk-forward 0.21772 vs 0.21889) and is adopted before Platt is tested, so Platt is judged on the penalised fit. Relative size is each row's ln TVL minus its category's median ln TVL among the training peers only, so no test peer leaks into its own feature. The odds are well calibrated out-of-fold: predicted-rate buckets against the actual token rate are 13% vs 22% (n = 55), 31% vs 29% (n = 177), 50% vs 50% (n = 190), 70% vs 73% (n = 146), 87% vs 82% (n = 77); the Brier decomposition is 0.202 = reliability 0.001 − resolution 0.043 + uncertainty 0.250.

The estimator was tested the same way as the terms. Huber (c = 1.2, the fine sweep's winner on both tests, chosen by the sweep, not by hand) beats OLS on the same curve in both tests (×3.15 / ×2.41 vs ×3.62 / ×2.70). Other constants on the size-only curve: c = 1.0 ×3.61 / ×2.26, c = 2.0 ×3.41 / ×2.68, c = 3.0 ×3.56 / ×2.70 — c = 1.0 wins walk-forward but loses leave-one-out, so it stays out. The category effect was also tried as a ridge fit (penalties 1–256): it improved leave-one-out slightly but made walk-forward worse at every penalty, so it stays out of the value model. As an odds term it failed twice before, in different forms: a category-token-share feature improved ten-fold Brier by 0.001 and wrecked walk-forward (0.269), and a joint ridge refit of years with 51 category dummies failed both tests. The form that passes fits years first, then adds each category's log-odds offset shrunk toward the base rate by n/(n+k) — the years fit stays intact, no coefficient is refit jointly. Shrinkage k = 20 is an interior optimum: k = 5 gives 0.205 / 0.226, k = 10 gives 0.204 / 0.222, k = 20 gives 0.203 / 0.221, k = 40 gives 0.205 / 0.222. The model refuses a term the data does not support — and keeps one it does, in the form the tests actually pass.

v4 also corrects the v3 ladder's category row: the validation priced peers without their category, so the row repeated the size-only numbers (×3.62 / ×2.70). The true numbers are ×3.43 / ×2.77 — still not kept, but now honestly reported.

## Farm verdicts

Each row is costed over 12 weeks at a 10% drop share against a 4% T-bill: slice = implied value × share × ticket / (TVL + ticket); net = slice − fees − T-bill forgone. FARM clears $25 an hour, MARGINAL clears $0, the rest are SKIP. The ticket is sized per row: the board tries $1,000 / $2,500 / $5,000 / $10,000 / $25,000 and keeps the one that maximises net per hour — the slice grows with ticket/(TVL + ticket) while the fees are fixed, so a big row earns more on a big ticket and a small row loses least on a small one. In practice the optimum lands on the ends: 84 rows take $1,000 and 113 take $25,000. With the best ticket per row: 88 FARM, 16 MARGINAL, 93 SKIP (at a flat $5,000 ticket it is 22 / 48 / 127), total positive net $32,516. The farm plan deposits the row's own ticket, in 7 steps with every cost and time stated. The dashboard lets you switch to a fixed ticket ($1K / $5K / $25K) and the drop share (3.5% / 7% / 10% / 14%) and recomputes every verdict in the browser.

The board's default verdicts are the conservative case: the same ticket repriced at the row's P25 implied value instead of the central one, with the same verdict rule: 26 FARM, 17 MARGINAL, 154 SKIP. The default is the stress test — a row must clear $25 an hour even at its low value — and the optimistic (central-value) view is a toggle on the board. The point of the two numbers is the gap, not either count alone: a row that is FARM at the central value and SKIP at P25 is a bet on the model being right, and the detail drawer shows both numbers side by side so the gap is visible before any money moves.

---

<sub>Entered on [make.fun](https://make.fun/?ref=p1egp22a&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
