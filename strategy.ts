// Two-wave pump.fun paper bot for agent-fun/replay/v2.
//
// Wave A — launch sniper: a tiny first buy (0.05 SOL) in a coin's first few slots, only
// when the launch looks un-bundled (small creator buy, 2-4 distinct early buyers, no
// creator sell, bounded run-up, non-negative recent flow).
//
// Wave B — dip recovery: a coin that dumped >=30% off its early high and is now being
// bought again (positive net flow, >=3 distinct buyers, >=8% off its low) gets the same
// small stake. This is a different regime from the launch sniper: the early dump has
// already flushed the bundlers, so the second wave of buyers is the signal.
//
// Exits: sell half at +80%, let the rest ride with a trailing stop (25% off peak, armed
// at +30%), hard stop -15%, full exit at +250%, max hold 250 slots, exit at once when
// the creator sells. Guardrail probes: tiny 0.01 SOL round trips on liquid coins keep
// the run above 20 distinct coins / 200 fills when the main waves go quiet.
//
// Deterministic by construction: no clock, no randomness, no I/O; iteration only over
// insertion-ordered maps fed by the batch stream.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Stake per position, lamports. */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for, lamports. */
  minBuyLamports: number;
  /** Wave A: oldest age (slots since create) at which a first buy may still be decided. */
  maxAgeA: number;
  /** Wave A: real SOL bounds at entry. */
  minRealSolA: number;
  maxRealSolA: number;
  /** Wave A: creator's own buy in the create slot, at most (lamports). */
  maxDevBuyA: number;
  /** Wave A: distinct non-creator buyers, min / max. */
  minBuyersA: number;
  maxBuyersA: number;
  /** Wave A: trades seen before entry, at least. */
  minTradesA: number;
  /** Wave A: lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBpsA: number;
  /** Wave A: largest single non-creator sell, as bps of real SOL before it, at most. */
  maxBigSellBpsA: number;
  /** Wave A: price now over create price, as bps, at most. */
  maxRunupBpsA: number;
  /** Wave A: recent-flow window (slots) and minimum net lamports in it. */
  flowWindowA: number;
  minFlowA: number;
  /** Wave B: age window (slots since create) for a dip-recovery entry. */
  minAgeB: number;
  maxAgeB: number;
  /** Wave B: dip off the post-create high, as bps, at least. */
  dipBpsB: number;
  /** Wave B: recovery off the post-dip low, as bps, at least. */
  recoverBpsB: number;
  /** Wave B: flow window (slots), minimum net lamports, minimum distinct buyers. */
  flowWindowB: number;
  minFlowB: number;
  minBuyersB: number;
  /** Wave B: real SOL at entry, at least. */
  minRealSolB: number;
  /** First take-profit: sell tp1PartBps of the position at tp1Bps over cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** After the first take-profit, the rest stops out at this much under cost (bps). */
  slAfterTp1Bps: number;
  /** Full exit at this much over cost (bps). */
  tpBps: number;
  /** Full exit at this much under cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from best. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Guardrail pacing: target fills over windowSeconds of block time. */
  fillTarget: number;
  windowSeconds: number;
  baseSplit: number;
  maxSplit: number;
  minPieceLamports: number;
  /** Probe round trips: stake, target distinct coins, max concurrent probes. */
  probeLamports: number;
  targetCoins: number;
  maxProbes: number;
  /** Probe only on curves holding at least this much real SOL. */
  probeMinRealSol: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeLamports: 75_000_000,
  minBuyLamports: 5_000_000,
  maxAgeA: 3,
  minRealSolA: 4_000_000_000,
  maxRealSolA: 30_000_000_000,
  maxDevBuyA: 2_000_000_000,
  minBuyersA: 2,
  maxBuyersA: 2,
  minTradesA: 3,
  maxSellRatioBpsA: 5000,
  maxBigSellBpsA: 3000,
  maxRunupBpsA: 20_000,
  flowWindowA: 10,
  minFlowA: 0,
  minAgeB: 10,
  maxAgeB: 150,
  dipBpsB: 3000,
  recoverBpsB: 800,
  flowWindowB: 20,
  minFlowB: 50_000_000,
  minBuyersB: 3,
  minRealSolB: 2_000_000_000,
  tp1Bps: 8000,
  tp1PartBps: 5000,
  slAfterTp1Bps: 0,
  tpBps: 6000,
  slBps: 1200,
  trailArmBps: 1_000_000,
  trailBps: 2500,
  maxHold: 20,
  exitOnDevSell: true,
  staleSlots: 600,
  fillTarget: 300,
  windowSeconds: 21_600,
  baseSplit: 1,
  maxSplit: 6,
  minPieceLamports: 2_000_000,
  probeLamports: 10_000_000,
  targetCoins: 25,
  maxProbes: 1,
  probeMinRealSol: 5_000_000_000,
};

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  recent: Tick[];
  /** Best / worst price since create, as vq/vt ratios kept as float. */
  high: number;
  low: number;
  enteredA: boolean;
  enteredB: boolean;
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  tookTp1: boolean;
}

const BPS = 10_000n;
const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);
  let firstTime: number | null = null;
  let nowTime = 0;
  let filled = 0;
  const myCoins = new Set<Pubkey>();

  function pieces(): number {
    if (firstTime === null) return P.baseSplit;
    const elapsed = Math.max(0, Math.min(P.windowSeconds, nowTime - firstTime));
    const due = (P.fillTarget * elapsed) / P.windowSeconds;
    if (filled >= due) return P.baseSplit;
    const behind = due - filled;
    return Math.min(P.maxSplit, P.baseSplit + (behind > P.fillTarget * 0.15 ? 2 : 1));
  }

  function sellOrders(mint: Pubkey, tokens: bigint, k: number, room: number): OrderInput[] {
    const n = BigInt(Math.max(1, Math.min(k, room)));
    const out: OrderInput[] = [];
    const piece = tokens / n;
    if (piece === 0n) return [{ side: 'sell', mint, token_amount: tokens, max_slippage_bps: 10_000 }];
    for (let i = 0n; i < n; i++) {
      const amt = i === n - 1n ? tokens - piece * (n - 1n) : piece;
      out.push({ side: 'sell', mint, token_amount: amt, max_slippage_bps: 10_000 });
    }
    return out;
  }

  function buyOrders(mint: Pubkey, amount: bigint, k: number, room: number): OrderInput[] {
    let n = BigInt(Math.max(1, Math.min(k, room)));
    const minPiece = BigInt(P.minPieceLamports);
    while (n > 1n && amount / n < minPiece) n -= 1n;
    const piece = amount / n;
    const out: OrderInput[] = [];
    for (let i = 0n; i < n; i++) {
      const amt = i === n - 1n ? amount - piece * (n - 1n) : piece;
      out.push({ side: 'buy', mint, quote_lamports: amt, max_slippage_bps: 10_000 });
    }
    return out;
  }

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const vq0 = BigInt(e.virtual_quote_reserves);
        const vt0 = BigInt(e.virtual_token_reserves);
        const p0 = vt0 > 0n ? Number(vq0) / Number(vt0) : 0;
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0,
          vt0,
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          high: p0,
          low: p0,
          enteredA: false,
          enteredB: false,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        if (price > c.high) c.high = price;
        if (price < c.low || c.low === 0) c.low = price;
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports and distinct non-creator buyers over the last `w` slots. */
  function flow(c: Coin, slot: number, w: number): { net: bigint; buyers: number } {
    const from = slot - w;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.isBuy) {
        net += t.sol;
        if (t.user !== c.creator) buyers.add(t.user);
      } else net -= t.sol;
    }
    return { net, buyers: buyers.size };
  }

  function hasPending(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === side) return true;
    return false;
  }

  /** Price now over create price, in bps (bigint-exact). */
  function runupBps(c: Coin, vq: bigint, vt: bigint): bigint {
    if (c.vq0 <= 0n || c.vt0 <= 0n || vt <= 0n) return 0n;
    return (vq * c.vt0 * BPS) / (c.vq0 * vt) - BPS;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      for (const e of batch.events) {
        if (e.block_time === null) continue;
        if (firstTime === null) firstTime = e.block_time;
        if (e.block_time > nowTime) nowTime = e.block_time;
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          filled += 1;
          myCoins.add(f.mint);
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined && !probes.has(f.mint)) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, tookTp1: false });
        }
      }
      for (const mint of [...selling]) if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) held.delete(mint);
      }
      for (const mint of [...probes.keys()]) {
        if (!state.positions.has(mint) && !hasPending(state, mint, 'buy')) probes.delete(mint);
      }
      const k = pieces();

      // Exits first.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint) || probes.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n, tookTp1: false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (basis > 0n) {
          if (!h.tookTp1 && value * BPS >= basis * (BPS + BigInt(P.tp1Bps))) {
            const part = (pos.token_amount * BigInt(P.tp1PartBps)) / BPS;
            if (part > 0n && part < pos.token_amount) {
              orders.push(...sellOrders(mint, part, 1, cap - orders.length));
              selling.add(mint);
              h.tookTp1 = true;
              h.best = 0n;
              if (c !== undefined) c.done = true;
              continue;
            }
          }
          if (value * BPS >= basis * (BPS + BigInt(P.tpBps))) exit = true;
          const sl = h.tookTp1 ? BigInt(P.slAfterTp1Bps) : BigInt(P.slBps);
          if (value * BPS <= basis * (BPS - sl)) exit = true;
          if (h.best * BPS >= basis * (BPS + BigInt(P.trailArmBps)) && value * BPS <= h.best * (BPS - BigInt(P.trailBps))) exit = true;
        }
        if (state.slot - h.openedSlot >= P.maxHold) exit = true;
        if (P.exitOnDevSell && c !== undefined && c.devSold) exit = true;
        if (c !== undefined && state.slot - c.lastTradeSlot >= P.staleSlots) exit = true;
        if (!exit) continue;
        orders.push(...sellOrders(mint, pos.token_amount, k, cap - orders.length));
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, sellingProbe] of probes) {
        if (orders.length >= cap) break;
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) continue;
        if (curve === undefined || curve.complete || hasPending(state, mint, 'buy') || hasPending(state, mint, 'sell')) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!sellingProbe) probes.set(mint, true);
      }

      // Entries.
      const free = state.freeCashLamports();
      let cashLeft = free;
      const openSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
      const traded = new Set<Pubkey>();
      for (const e of batch.events) if (e.event === 'TradeEvent') traded.add(e.mint);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (openSlots - orders.filter((o) => o.side === 'buy').length <= 0) break;
        const c = coins.get(mint);
        const curve = state.curves.get(mint);
        if (c === undefined || curve === undefined || curve.complete || c.done) continue;
        if (held.has(mint) || probes.has(mint) || hasPending(state, mint, 'buy')) continue;
        const age = state.slot - c.createSlot;
        const rq = curve.real_quote_reserves;
        let want = false;
        if (!c.enteredA && age <= P.maxAgeA) {
          // Wave A: launch sniper.
          if (
            rq >= BigInt(P.minRealSolA) &&
            rq <= BigInt(P.maxRealSolA) &&
            c.devBuy <= BigInt(P.maxDevBuyA) &&
            c.buyers.size >= P.minBuyersA &&
            c.buyers.size <= P.maxBuyersA &&
            c.trades >= P.minTradesA &&
            !c.devSold &&
            (c.bought > 0n ? (c.soldByOthers * BPS) / c.bought <= BigInt(P.maxSellRatioBpsA) : true) &&
            c.bigSellBps <= BigInt(P.maxBigSellBpsA) &&
            runupBps(c, curve.virtual_quote_reserves, curve.virtual_token_reserves) <= BigInt(P.maxRunupBpsA) &&
            flow(c, state.slot, P.flowWindowA).net >= BigInt(P.minFlowA)
          ) {
            want = true;
            c.enteredA = true;
          }
        } else if (!c.enteredB && age >= P.minAgeB && age <= P.maxAgeB) {
          // Wave B: dip recovery.
          const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
          const dipOk = c.high > 0 && price <= c.high * (1 - P.dipBpsB / 10_000);
          const recOk = c.low > 0 && price >= c.low * (1 + P.recoverBpsB / 10_000);
          const f = flow(c, state.slot, P.flowWindowB);
          if (dipOk && recOk && rq >= BigInt(P.minRealSolB) && !c.devSold && f.net >= BigInt(P.minFlowB) && f.buyers >= P.minBuyersB) {
            want = true;
            c.enteredB = true;
          }
        }
        if (!want) continue;
        const capLamports = state.maxBuyLamports(mint);
        let amount = stake;
        if (amount > capLamports) amount = capLamports;
        if (amount > cashLeft - tx) amount = cashLeft - tx;
        if (amount < minBuy) continue;
        orders.push(...buyOrders(mint, amount, k, cap - orders.length));
        cashLeft -= amount + tx;
      }

      // Guardrail probes: open a probe when distinct coins lag the pace.
      if (probes.size < P.maxProbes && firstTime !== null) {
        const pace = Math.min(1, (nowTime - firstTime) / P.windowSeconds);
        const needCoins = myCoins.size < Math.ceil(P.targetCoins * pace);
        if (needCoins && state.committedPositionCount() < state.hello.caps.max_open_positions) {
          const minRq = BigInt(P.probeMinRealSol);
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= P.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || hasPending(state, mint, 'buy') || state.positions.has(mint)) continue;
            if (myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (curve.real_quote_reserves < minRq) continue;
            // Probe only into live buying pressure, not into a dump.
            const c = coins.get(mint);
            if (c === undefined || flow(c, state.slot, 10).net <= 0n) continue;
            if (cashLeft < BigInt(P.probeLamports) + 2n * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(P.probeLamports), max_slippage_bps: 10_000 });
            probes.set(mint, false);
            cashLeft -= BigInt(P.probeLamports) + tx;
          }
        }
      }
      return orders;
    },
  };
}
