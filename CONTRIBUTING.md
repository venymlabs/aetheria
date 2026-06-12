# Contributing to Aetheria

Thanks for helping build a safer agent framework. A few ground rules keep the
project coherent and trustworthy.

## Build & verify

```bash
npx pnpm@10 install
npx pnpm@10 -r typecheck                          # whole workspace must be green
npx pnpm@10 --filter @aetheria/kernel run selfcheck   # 18 kernel invariants
npx pnpm@10 --filter @aetheria/wallet exec tsx src/smoke.ts   # custody round-trip
```

CI runs typecheck + the kernel selfcheck on every PR.

## Package map

```
packages/
  shared        contracts (Secret<T>, TradeIntent, ToolDefinition, ports, runtime)
  vault         on-machine encrypted keystore   ← audited core
  wallet        local keygen + signer           ← audited core
  kernel        TradeGateway chokepoint, caps, idempotency, reconciler  ← audited core
  integrations  Solana RPC / Jupiter / market data
  gateway       BYOK OpenAI-compatible LLM gateway
  tools         wallet_balance, scan_token, swap_jupiter
  agent         the LLM tool-calling loop (can read + propose; never executes)
  memory        per-user SQLite memory
  data          PumpPortal trade tape + signals
  strategy      autonomous strategy runner (DCA/TWAP/stops)
  channel-telegram  grammY bot
  mcp           MCP server (expose tools to IDEs)
apps/
  engine        the runtime + `aetheria` CLI
  control       hosted-tier control plane (scaffold)
```

## The audited core

`vault`, `wallet`, and `kernel` move money and hold secrets. Changes there:

- must keep `pnpm --filter @aetheria/kernel run selfcheck` passing (add invariants
  for new behavior),
- get extra review,
- must never let LLM/tool/caller input reach a signing decision except as a
  structured intent the kernel re-validates,
- must never log secrets (use `Secret<T>`).

## Style & commits

- TypeScript ESM, `moduleResolution: Bundler`, `verbatimModuleSyntax` (use
  `import type`), extensionless relative imports.
- Match the terse, commented style in `packages/kernel/src`.
- Conventional commits: `feat(kernel): …`, `fix(telegram): …`, `docs: …`,
  `test(…): …`, `chore: …`. Small, scoped commits over big ones.

## Tools that touch money

A new trade tool must declare `sign`/`spend` capabilities, set
`execPolicy.idempotent = false` and `retries = 0`, and route execution through
`ctx.gateway.execute()` — it must never sign or broadcast directly.
