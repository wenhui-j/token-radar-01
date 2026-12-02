# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wenhui-j/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wenhui-j/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot: all 758 protocols above $5M TVL are accounted for. The 198 that record no token and are not a wrapped, staked or bridged product of a traded token are ranked by implied value — TVL × a global live-peer market-cap/TVL multiple × a fitted launch probability. The model is tested before it is trusted, inside every run: each term of the earlier model (category multiples, shrinkage, a 7-day growth factor, a clamp) was put through two held-out tests over the snapshot's own 128 live-token peers — leave-one-out and an age-ordered walk-forward — and kept only if removing it made both tests worse. Every add-on term failed (a placebo control fails too), so the shipped multiple is the flat global peer median, with a held-out error of ×6.09 leave-one-out and ×6.36 walk-forward, printed on the dashboard's cover next to the full ablation table. The launch odds are a logistic fit over all 758 labeled protocols (log TVL, tokenless age, chain count, 7-day change, a missing-date flag, and each category's own launch rate), validated against the previous hand score by split-half Brier score — fitted 0.200 against the hand score's 0.246 — and every row's detail view sums its probability from its printed parts. Every watchlist slug is covered; the 416 live-token protocols and the 144 set-aside products are shown in the dashboard with the reason each is not ranked. Each ranked row carries a concrete farm plan derived from its category, chain, TVL and age, costed from the plan's own gas, capital and hold figures, with a farm / thin / skip verdict from the share of the launch the wallet must capture to break even. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only. The program writes `board.json`, `data.js`, `dashboard/` and `screenshots/` into the output directory, and `dossier.json` last. Open `out/dashboard/index.html` in a browser to use the radar; it renders with no network.

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
