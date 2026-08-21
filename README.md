> [!IMPORTANT]
> **Aetheria has moved. This repository is archived and read-only.**
>
> The work here lives on in **[ARI OS](https://github.com/venymlabs/ari-os)**, which is now
> the single Solana autonomous trading agent OS. Aetheria's kernel, vault, Solana adapters,
> market data feed, strategy runner and MCP server were all absorbed there, alongside a Drift
> perpetuals venue, Meteora DLMM liquidity management, a pump.fun bonding-curve client, and a
> control dashboard the daemon serves itself.
>
> The idea this project existed to prove went with it: **the model only ever proposes an
> intent, and one deterministic kernel decides.** ARI OS pairs that with a signer in a
> separate process, so the reasoning and the keys never share an address space.
>
> Two things deliberately did not move. Aetheria's memory store was weaker than the
> destination's, and its Telegram confirm-card depends on an approvals queue that does not
> exist yet — a gap ARI OS leaves visible rather than papering over.

<div align="center">

# ✦ Aetheria

**A self-hosted, non-custodial Solana trading agent that lives in your Telegram.**
*Your keys. Your models. Your wallet. An AI it cannot talk into draining you.*

`@aetheria/*` · Apache-2.0 · BYOK end-to-end

</div>

---

Aetheria is an open-core agent framework for trading every Solana protocol from a
chat you already use. You bring your own LLM keys and your own service keys; the
agent generates its own wallet **on your machine** at setup and the private key
never leaves it. It is built to beat ElizaOS, Solana Agent Kit, and the custodial
Telegram bots on the one axis that matters when an LLM is near your money: **the
model can never move funds.**

## The one idea

Every other agent framework wires LLM output more or less straight to a signer.
Aetheria physically can't. The model only ever produces a **structured intent**;
the only code path that moves value is a single deterministic chokepoint —
`TradeGateway.execute()` — that re-validates everything from scratch:

```
 LLM / chat ──► read & scan tools ──┐  (free, concurrent — feeds the model)
                                    │
 LLM / chat ──► sign/spend tools ───┘──► build an INTENT (never executes)
                                              │
                                              ▼
                       ╔══════════════════════════════════════╗
                       ║  TradeGateway.execute()  (the kernel) ║
                       ║  re-check kill-switch + executionEnabled
                       ║  clamp spend to INPUT-LEG caps        ║
                       ║  cap the priority fee (abs + bps)     ║
                       ║  reserve → simulate → sign → persist  ║
                       ║  → broadcast → confirm → settle       ║
                       ╚══════════════════════════════════════╝
                                              ▼
                              wallet (on-machine key) ──► Solana
```

Spend caps are denominated in **what leaves your wallet** (SOL/USDC), so no price
oracle sits in the safety path — a brand-new memecoin with a broken oracle can't
trick the cap. The kernel persists the signed transaction *before* broadcast and a
reconciler owns its lifecycle, so a crash or a fat-fingered double-tap can't
double-spend.

## Why it wins

- **vs ElizaOS** — no shared-memory injection (memory is strictly per-user), no
  god-object piping LLM text to a signer. The LLM is structurally out of the money path.
- **vs Solana Agent Kit / GOAT** — those are libraries; Aetheria is the whole
  product: onboarding, on-machine vault, inline confirmations, spend gates, reconcile.
  The same tools re-export as MCP for Cursor/Claude Code.
- **vs BonkBot / Trojan / Maestro** — they're fast but *custodial*. Aetheria is
  non-custodial by construction and trades every protocol, not just presets.

## Status

🚧 Early but deep. **Phases 1–6 are built and the whole workspace typechecks
end-to-end** (16 packages): manual Telegram swaps behind the kernel (1), an LLM
agent loop with retrieval-augmented memory + live PumpPortal signals (2), an MCP
server for IDEs (3), an autonomous strategy runner — DCA/TWAP/trailing-stop/
take-profit (4), a hosted control-plane **scaffold** (5), and CI + Docker + a
security policy (6).

**Tested, not just typed.** The kernel ships a zero-key selfcheck — **34 checks
across 15 scenarios** that drive the real chokepoint, now including a concurrency
race on one cap, simulation/broadcast failure, partial-fill shortfall, the
priority-fee ceiling, and crash-recovery via the reconciler. Alongside it, **29
unit tests** (`pnpm test`) cover the strategy planner, the size-weighted signals,
lexical memory retrieval, the boot lock, and money math. Both run in CI on every
push.

**Honest scope.** Trading is **Jupiter-routed swaps** (every token Jupiter can
reach — not yet perps/lending/LP). The agent exposes six read tools + a
confirm-only swap proposal. The hosted control-plane (Stripe/VPS) is a **labeled
scaffold** — it serves HTTP but provisions nothing and bills nothing yet. To run
the self-hosted bot live you bring your own Telegram bot token, RPC, and LLM key
(`aetheria setup`).

The one gate left before "use with real money" is an **external security audit +
live trading validation with funded wallets** — which is exactly the thing that
can't be faked in a sandbox. See [`SECURITY.md`](SECURITY.md) and
[`docs/architecture.md`](docs/architecture.md).

## Quickstart (phase 1)

```bash
npx pnpm@10 install
npx pnpm@10 aetheria setup     # generates your on-machine wallet + stores BYOK keys (encrypted)
npx pnpm@10 aetheria start     # boots the Telegram bot
```

## Layout

```
packages/
  shared/        contracts: intents, tools, wallet, policy, events, branded Secret<T>
  vault/         on-machine encrypted keystore (scrypt → AES-256-GCM)
  wallet/        local keygen + signer (WalletProvider), one canonical tx repr
  kernel/        ★ TradeGateway, PolicyEngine (input-leg + fee caps), idempotency, reconciler, ProcessLock
  integrations/  Jupiter, Helius, Birdeye clients          (phase 1+)
  tools/         wallet_balance, scan_token, list_positions, swap_jupiter
                 (agent also gets token_signals / recent_trades / remember)
  gateway/       BYOK OpenAI-compatible LLM proxy + budget gate
  channel-telegram/  grammY bot, inline confirm cards
apps/
  engine/        the single runtime process + `aetheria` CLI
```

> Aetheria is not custody, advice, or a guarantee of profit. It is software that
> helps you trade your own funds with your own keys. Trade responsibly.
