// Twin-leg breakout rider — stocks-race-24h-20261202-0400
//
// Trades the four tokenized stocks (NVDAX, QQQX, SPYX, TSLAX) against USDC,
// one-minute bars, long only, starting from $1,000 of paper money.
//
// Why this shape: on 1-minute bars the median absolute move is only a few bps
// while a full-size round trip costs ~40 bps in fee, slippage and pool impact,
// so anything that trades on 1-minute noise bleeds out. This bot therefore
// trades rarely, and only when a real trend is behind the move, on two legs:
//
//   Main leg: the close prints a new 60-bar high AND the trailing 60-bar
//     return is above +30 bps. Buys half the cash (capped at 50% of equity).
//     Exits when the 60-bar return turns below -60 bps, or the close falls
//     120 bps under the highest close since entry (trailing stop).
//   Fast leg: the close prints a new 20-bar high AND the trailing 30-bar
//     return is above +15 bps while the 60-bar return is still positive.
//     Buys a quarter of the cash. Exits on a 60 bps trailing stop only.
//
// One position per symbol; the legs never stack on the same symbol. No new
// entries in the last 30 bars of the window, so nothing is bought just to be
// flattened at the end for a fee. Fully deterministic: every decision is a
// pure function of the bars seen so far.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const WINDOW_BARS = 1440;
const LAST_ENTRY_MARGIN = 30;
const MAX_SLIPPAGE_BPS = 200;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, in micro-USDC

// Main leg.
const MAIN_HIGH_BARS = 60;
const MAIN_RETURN_BARS = 60;
const MAIN_ENTRY_RETURN_BPS = 30;
const MAIN_EXIT_RETURN_BPS = -60;
const MAIN_TRAIL_BPS = 120;

// Fast leg.
const FAST_HIGH_BARS = 20;
const FAST_RETURN_BARS = 30;
const FAST_ENTRY_RETURN_BPS = 15;
const FAST_TRAIL_BPS = 60;

type Leg = 'main' | 'fast';

interface HeldState {
  leg: Leg;
  peak: number; // highest close seen since the position opened
}

const closes = new Map<string, number[]>();
const held = new Map<string, HeldState>();

function lastReturn(symbol: string, barsBack: number): number | null {
  const hist = closes.get(symbol);
  if (hist === undefined || hist.length <= barsBack) return null;
  const now = hist[hist.length - 1];
  const then = hist[hist.length - 1 - barsBack];
  if (then <= 0) return null;
  return ((now / then) - 1) * 10000;
}

function isNewHigh(symbol: string, window: number): boolean {
  const hist = closes.get(symbol);
  if (hist === undefined || hist.length < window) return false;
  const now = hist[hist.length - 1];
  for (let i = hist.length - window; i < hist.length; i++) {
    if (hist[i] > now) return false;
  }
  return true;
}

function barsSeen(state: BarsState): number {
  return state.seq - state.warmupBars + 1;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // Fold the new closes in first, so every signal reads this bar.
    for (const bar of batch.bars) {
      const hist = closes.get(bar.symbol) ?? [];
      hist.push(Number(bar.c));
      closes.set(bar.symbol, hist);
    }

    if (state.warmingUp) return [];

    // Refresh peaks and drop state for symbols no longer held.
    for (const symbol of SYMBOLS) {
      const pos = state.positions.get(symbol);
      const close = state.close(symbol);
      if (pos !== undefined && pos.qty > 0n && close !== null) {
        const st = held.get(symbol);
        if (st === undefined) {
          held.set(symbol, { leg: 'main', peak: Number(close) });
        } else if (Number(close) > st.peak) {
          st.peak = Number(close);
        }
      } else {
        held.delete(symbol);
      }
    }

    const orders: OrderInput[] = [];
    const seen = barsSeen(state);
    const entriesOpen = seen <= WINDOW_BARS - LAST_ENTRY_MARGIN;
    let spent = 0n;

    for (const symbol of SYMBOLS) {
      const close = state.close(symbol);
      if (close === null) continue;
      const closeNum = Number(close);
      const pos = state.positions.get(symbol);
      const holding = pos !== undefined && pos.qty > 0n;

      if (holding) {
        // The peak refresh above guarantees state exists for a held symbol.
        const st = held.get(symbol)!;
        const pullbackBps = ((st.peak / closeNum) - 1) * 10000;
        if (st.leg === 'main') {
          const r60 = lastReturn(symbol, MAIN_RETURN_BARS);
          if ((r60 !== null && r60 < MAIN_EXIT_RETURN_BPS) || pullbackBps > MAIN_TRAIL_BPS) {
            orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            held.delete(symbol);
          }
        } else {
          if (pullbackBps > FAST_TRAIL_BPS) {
            orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            held.delete(symbol);
          }
        }
        continue;
      }

      if (!entriesOpen) continue;

      const r60 = lastReturn(symbol, MAIN_RETURN_BARS);
      const r30 = lastReturn(symbol, FAST_RETURN_BARS);
      if (r60 === null || r30 === null) continue;

      const cashLeft = state.cash - spent;
      if (cashLeft <= MIN_NOTIONAL) continue;

      if (isNewHigh(symbol, MAIN_HIGH_BARS) && r60 > MAIN_ENTRY_RETURN_BPS) {
        const room = state.weightRoom(symbol);
        const amount = minBig(minBig(state.cash / 2n, room), cashLeft);
        if (amount >= MIN_NOTIONAL) {
          orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
          spent += amount;
          held.set(symbol, { leg: 'main', peak: closeNum });
        }
      } else if (
        isNewHigh(symbol, FAST_HIGH_BARS) &&
        r30 > FAST_ENTRY_RETURN_BPS &&
        r60 > 0
      ) {
        const room = state.weightRoom(symbol);
        const amount = minBig(minBig(state.cash / 4n, room), cashLeft);
        if (amount >= MIN_NOTIONAL) {
          orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
          spent += amount;
          held.set(symbol, { leg: 'fast', peak: closeNum });
        }
      }
    }

    return orders;
  },
});

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}
