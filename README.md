# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/amyalw8/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks 197 pre-token DeFiLlama protocols by implied launch value, with a farm plan for each. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## Run it

```sh
node main.ts --input snapshot.json --output out
```

`snapshot.json` is the sealed DefiLlama snapshot from the competition kit (758 protocols, as of 2026-11-14). The program writes `out/board.json` (197 ranked rows), `out/data.js`, `out/dossier.json`, and copies `dashboard/` and `screenshots/` into `out/`. Open `out/dashboard/index.html` in a browser — the dashboard is a static page that renders with no network.

## How it ranks

Implied value = TVL × category multiple × growth multiplier × maturity multiplier. The category multiple is the median market-cap-to-TVL ratio of live-token protocols in the same category, read from the snapshot itself and shrunk toward the market-wide median. Growth saturates (a +4448% week does not dominate the board) and maturity peaks, then fades — a protocol that ran five years with no token is less likely to launch, not more. The board covers all 40 watchlist protocols plus 157 early pre-token protocols below the $50M floor, and excludes bridges, wrapped/staked products, versioned pools, and exchanges. Every row carries a 7-step farm plan derived from the protocol's own category, chains, TVL, and age. The dashboard states the full model and shows the multiples table, so every number is auditable.

---

<sub>Entered on [make.fun](https://make.fun/?ref=p1egp22a&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
