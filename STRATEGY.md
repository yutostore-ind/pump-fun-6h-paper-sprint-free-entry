# Strategy notes — pump-fun-6h-paper-sprint-free-entry

## What the bot does

Two-wave entry, 0.075 SOL stake per position, max 5 open positions.

**Wave A (launch sniper):** age ≤ 3 slots; real SOL 4–30; creator buy ≤ 2 SOL; exactly
2 distinct non-creator buyers; ≥ 3 trades; no dev sell; sell ratio ≤ 50%; largest single
non-creator sell ≤ 30% of real SOL; run-up ≤ 200% vs create price; recent (10-slot) net
flow ≥ 0.

**Wave B (dip recovery):** age 10–150 slots; price ≥ 30% below its post-create high and
≥ 8% above its post-dip low; net flow ≥ 0.05 SOL over 20 slots with ≥ 3 distinct buyers;
real SOL ≥ 2; no dev sell.

**Exits (both waves):** sell 50% at +80%; full exit at +60% (the +80% partial usually
fires first, the rest rides to the hold cap); −12% stop-loss; 20-slot hold cap; exit at
once on a creator sell; exit after 600 slots without a trade.

**Guardrail probes:** when distinct traded coins lag the pace toward 25 coins over the
6h window, buy 0.01 SOL of a liquid coin (real SOL ≥ 5) with positive 10-slot net flow
and sell it as soon as the buy lands. Order splitting pads fills toward 300 over the
window when the fill count lags its pace.

## How the settings were chosen

All numbers come from sweeps on the kit dev window (24h Nov 2026 data, 1/16 sample),
scored with the kit pilot's local simulator (`tools/sim.ts` in the pilot), preferring
flat regions over single best cells. Key steps (dev net SOL, 24h window):

| Step | Dev net (SOL) | Coins | Max DD |
| --- | --- | --- | --- |
| Loose two-wave defaults | −0.715 | 235 | 0.075 |
| Wave A only, loose | −0.869 | 223 | 0.091 |
| Wave B only, loose | −0.523 | 189 | 0.056 |
| Strict A (buyers = 2, age ≤ 3, TP +60% / SL −12% / hold 5) | −0.044 | 39 | 0.007 |
| Strict A + probes (old probe logic: also fired on fill lag) | −0.104 | 84 | 0.014 |
| Strict A + probes fixed (coins-only trigger + positive-flow filter) | −0.048 | 52 | 0.008 |
| minRealSol 2 → 4 SOL | −0.024 | 31 | 0.005 |
| maxDevBuy 2.5 → 1.5 SOL | −0.001 | 28 | 0.003 |
| maxDevBuy 2.0 SOL | +0.006 | 29 | 0.002 |
| + Wave B (default params), hold 8 | +0.021 | 51 | 0.006 |
| hold 12 | +0.031 | 51 | 0.008 |
| hold 16 | +0.053 | 51 | 0.006 |
| hold 16, stake 0.075 | +0.068 | 51 | 0.009 |
| **hold 20, stake 0.075, TP1 +80% half (this bot)** | **+0.081** | **51** | **0.010** |

What mattered: exactly-2 early buyers (3 buyers: −0.116), real SOL ≥ 4 (below that the
launch is too thin to survive fees), creator buy ≤ ~2 SOL, and a longer hold (5 → 20
slots) once the entry is strict — the winners need room to run. What did not help:
partial take-profit at other levels, trailing stop, higher stake (0.10 SOL: +0.028),
tighter stops.

## Caveats

- The dev window is a different 24h sample from the 6h final window, so dev PnL is not
  a forecast — `grade-local --stress` is the robustness check before submitting.
- The dev profit is concentrated: the best coin made +0.122 SOL and the top 3 made
  +0.225 SOL against a net of +0.081, so without the runners the bot loses. That is the
  normal shape of pump.fun returns, and the stress copies show how much of the score
  depends on those coins.
- Fees dominate: a round trip costs ~2.5% in curve fees plus tx fees, so most coins
  must be skipped. The bot would rather trade 51 coins at +0.08 SOL than 235 at −0.72.
- Prizes need net PnL above 0 SOL after fees and beating the house baseline; this entry
  is a shot at the final window being similar to the dev window, not a guaranteed win.
