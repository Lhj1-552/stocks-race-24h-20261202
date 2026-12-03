# Twin-leg breakout rider — stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Lhj1-552/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Lhj1-552/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A bot for the [make.fun tokenized-stocks trading race](https://make.fun/bounty/stocks-race-24h-20261202-0400): it trades NVDAx, QQQx, SPYx and TSLAx against USDC, minute by minute, starting with $1,000 of paper money, long only, under the `agent-fun/bars-replay/v1` protocol (`node /bot/main.ts`).

## Strategy

On 1-minute bars the median absolute move is only a few bps while a full-size round trip costs ~40 bps in fee, slippage and pool impact — so anything that trades on 1-minute noise bleeds out. This bot trades rarely, and only when a real trend is behind the move, on two legs:

- **Main leg:** the close prints a new 60-bar high **and** the trailing 60-bar return is above +30 bps. Buys half the cash (capped at 50% of equity). Exits when the 60-bar return turns below −60 bps, or the close falls 120 bps under the highest close since entry (trailing stop).
- **Fast leg:** the close prints a new 20-bar high **and** the trailing 30-bar return is above +15 bps while the 60-bar return is still positive. Buys a quarter of the cash. Exits on a 60 bps trailing stop only.

One position per symbol; the legs never stack on the same symbol. No new entries in the last 30 bars of the window, so nothing is bought just to be flattened at the end for a fee. Fully deterministic: every decision is a pure function of the bars seen so far.

## Local results (dev window, `grade-local --driver process`)

- **Net PnL: +$14.54** (return +1.45%), 25 trades over 4 symbols, max drawdown 1.14%, Sharpe 0.029, fees $5.09. Net PnL at 2× fees: +$9.43. Guardrails met (≥20 trades, drawdown ≤ 25%). Dev gate passes (PnL > 0).
- Determinism: the harness runs the bot twice per grade and compares action logs; the local grade's L1 regrade reproduced the action log byte for byte.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only via the SDK shim)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's `sdk/makefun-bars.ts` shim
- `LICENSE` — MIT
- `.makefun/owner.json` — claim file for wallet `BQyj8wz7qnb2TQoQuXm3PXJksqfm9MecXGUjtXm4mQEo`
