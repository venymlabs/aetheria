# Aetheria — architecture

> Self-hosted, non-custodial Solana AI trading agent. Telegram-first. BYOK end-to-end.
> The model can talk; only the kernel can move money.

## The thesis

Every other agent framework wires LLM output more or less straight to a signer.
Aetheria physically can't. The model only ever produces a **structured intent**;
the only code path that moves value is a single deterministic chokepoint —
`TradeGateway.execute()` — that re-validates everything from scratch.

```
 LLM / chat ──► read & scan tools ──┐  (free, concurrent — feeds the model)
                                    │
 LLM / chat ──► sign/spend tools ───┘──► build an INTENT (never executes)
                                              │
                                              ▼
                       ┌──────────────────────────────────────┐
                       │  TradeGateway.execute()  (the kernel) │
                       │  re-check killSwitch + executionEnabled│
                       │  clamp spend to INPUT-LEG caps        │
                       │  reserve → simulate → sign → persist  │
                       │  → broadcast → confirm → settle       │
                       └──────────────────────────────────────┘
                                              ▼
                          wallet (on-machine key) ──► Solana
```

Key invariants the kernel enforces (all proven in `packages/kernel` selfcheck):

- **Input-leg caps.** Spend caps are denominated in what *leaves* the wallet
  (SOL/USDC), so no price oracle sits in the safety path. A broken memecoin
  oracle can't bypass the cap. Caps apply per-trade / per-hour / per-day and are
  reserved atomically, then consumed on confirm or released on any failure.
- **Idempotency.** A server-generated key is claimed before anything moves; a
  duplicate can never double-execute (proven: a re-submit returns
  `DUPLICATE_INTENT` and does not double-spend the cap).
- **Persist-before-broadcast + reconciler.** The signed tx is stored before
  broadcast; blockhash expiry is **terminal** — the kernel releases the
  reservation and never re-signs the same intent (re-signing is how you
  double-spend). A boot-time reconciler resolves crash-interrupted sends.
- **Slippage clamp** to `maxSlippageBps` regardless of user/LLM input, plus a
  post-confirm **balance-delta** settle check (the real fill).
- **Token-2022 detection** — refused in phase 1 rather than mis-accounted.
- **Mint pinning** — a mint sourced from model text/metadata (`untrusted`
  provenance) requires explicit user confirmation.
- **Disarmed by default** — `executionEnabled` is false until `/enable`; the
  global/per-agent kill switch is re-checked at the metal.

## Custody (locked decision: local keygen, on-machine only)

At `aetheria setup` the agent generates its own Solana keypair locally. The
private key is sealed in an on-machine keystore: a random data key (DEK)
encrypts the secret with AES-256-GCM, and the DEK is wrapped by a key derived
from your passphrase via scrypt. The passphrase is never stored; plaintext key
material exists only transiently inside `sign()` and never touches a network or
a log (`Secret<T>` is structurally unloggable). Nothing leaves your machine.

## Packages

| Package | Role | Status |
|---|---|---|
| `@aetheria/shared` | Contracts: `Secret<T>`, `TradeIntent`, `ToolDefinition`, `WalletProvider`, `PolicyConfig`, kernel ports, services, zod config | ✅ done, typecheck-green |
| `@aetheria/vault` | On-machine encrypted keystore (scrypt → AES-256-GCM, envelope DEK) | ✅ done + smoke-verified |
| `@aetheria/wallet` | Local keygen + `LocalWallet` signer (one canonical base64 tx repr) | ✅ done + smoke-verified |
| `@aetheria/kernel` | `KernelStore` (SQLite), `staticGuards`, `TradeGatewayImpl`, `Reconciler` | ✅ done + 18 invariants pass |
| `@aetheria/integrations` | Jupiter Ultra / Birdeye / RPC clients implementing the kernel ports + `ToolServices` | ✅ typecheck-green |
| `@aetheria/tools` | `wallet_balance`, `scan_token`, `swap_jupiter` | ✅ typecheck-green |
| `@aetheria/gateway` | BYOK OpenAI-compatible LLM proxy + pre-call budget gate | ✅ typecheck-green |
| `@aetheria/channel-telegram` | grammY bot + inline confirm cards | ✅ typecheck-green |
| `@aetheria/agent` | LLM tool-calling loop — reads freely, *proposes* trades the user confirms (never executes) | ✅ typecheck-green |
| `@aetheria/memory` | Per-user SQLite memory (turns + facts), strictly user-scoped | ✅ typecheck-green |
| `@aetheria/data` | PumpPortal keyless WS trade tape + signals engine (buy pressure, rug heat) | ✅ smoke-verified |
| `@aetheria/strategy` | Autonomous strategy runner — DCA / TWAP / trailing-stop / take-profit | ✅ smoke-verified |
| `@aetheria/mcp` | MCP server exposing the tools to IDEs (Cursor/Claude Code) over stdio | ✅ smoke-verified |
| `apps/engine` | Wire everything; the `aetheria` CLI (`setup`/`start`/`mcp`/`doctor`) | ✅ typecheck-green |
| `apps/control` | Hosted-tier control-plane scaffold (Hono; provisioning + billing pluggable) | ✅ scaffold, typecheck-green |

Phases: **1** manual Telegram swaps behind the kernel · **2** agent loop + memory + live
signals · **3** MCP + (more protocols via Jupiter routing) · **4** autonomous strategy
runner · **5** hosted control-plane scaffold · **6** CI + Docker + security policy.
The remaining production gate is an external security audit + live trading with
funded wallets — see [`../SECURITY.md`](../SECURITY.md).

## Verify the core yourself

```bash
npx pnpm@10 install
npx pnpm@10 --filter @aetheria/kernel run selfcheck      # 18 kernel invariants
npx pnpm@10 --filter @aetheria/wallet exec tsx src/smoke.ts   # custody round-trip
npx pnpm@10 -r --filter "@aetheria/*" typecheck
```

## Trust boundary (honest scope)

The kernel protects against the **LLM** moving money it shouldn't — not against
arbitrary code execution in our own process. `encrypted-keypair` on-machine
custody is a hot wallet hardened against the model and against disk theft (the
passphrase-wrapped DEK), **not** against host compromise (RCE / malicious
dependency). Scoped session keys and hardware/MPC signing are the next custody
tiers. We sell only the guarantee we can keep.

The full 13-agent research synthesis and red-team critique that produced this
design live (under the working codename "Synapse") in
`../_incoming/synapse-architecture.md` and `../_incoming/synapse-redteam-critique.md`.
