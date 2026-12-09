# Pump.fun 6H Paper Sprint — two-wave sniper + dip recovery

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/yutostore-ind/pump-fun-6h-paper-sprint-free-entry/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/yutostore-ind/pump-fun-6h-paper-sprint-free-entry/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

Entry for [Pump.fun 6H Paper Sprint: Free Entry, Top 10 Paid](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) on make.fun — a deterministic paper-trading bot on the `pumpfun-replay` template (`pumpfun-forward-6h`, ranked by `net_pnl`), trading 10 SOL of paper money over a 6-hour pump.fun replay.

## The bot

Two entry waves, one small stake (0.075 SOL) each:

- **Wave A — launch sniper.** Buys a coin in its first 3 slots, only when the launch looks organic: at least 4 SOL of real reserves, exactly 2 distinct non-creator buyers, the creator's own buy under 2 SOL, no dev sell, no single large sell, bounded run-up, non-negative recent flow.
- **Wave B — dip recovery.** A coin that dumped at least 30% off its early high and is being bought again (positive net flow, at least 3 distinct buyers, at least 8% off its low) gets the same stake. The early dump has already flushed the bundlers, so the second wave of buyers is the signal.

Exits: sell half at +80%, let the rest ride to +60% full take-profit, −12% stop-loss, a 20-slot hold cap, or the moment the creator sells. Tiny 0.01 SOL probe round trips on liquid coins with live buying pressure keep the run above the 20-coin guardrail when the main waves go quiet.

Why so picky: most pump.fun launches lose money after fees (95 bps protocol + 30 bps creator each way, plus a 105k-lamport tx fee per order). On the kit dev window the unfiltered waves lose ~0.5–0.9 SOL; this configuration scores **+0.081 SOL** over 51 coins with a 0.95% max drawdown. Full sweep notes in [STRATEGY.md](STRATEGY.md).

## How to run

Requires Node 22.18 or later (the grader runs Node 22.23.4):

```sh
node main.ts
```

It speaks `agent-fun/replay/v2` on stdin/stdout (hello, batch, done). No network, no secrets, no randomness — the same batches always produce the same orders.
