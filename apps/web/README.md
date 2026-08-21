# @aetheria/web

Operator console for the Aetheria trading agent. Vite + React 19, no component
library, no CSS framework — the design system is hand-built in `src/styles/`.

```bash
npx pnpm@10 --filter @aetheria/web dev        # http://127.0.0.1:5250
npx pnpm@10 --filter @aetheria/web typecheck
npx pnpm@10 --filter @aetheria/web build
```

## The data seam

The app renders **only** from `DashboardSnapshot` and acts **only** through
`DashboardSource`, both in [`src/data/types.ts`](src/data/types.ts). No view,
component or hook imports a fixture or calls `fetch`.

```
src/data/
  types.ts          ← the contract: view models + the DashboardSource port
  source.ts         ← THE SEAM. one export, one line to change.
  fixture-source.ts ← in-browser simulation (default)
  http-source.ts    ← REST + SSE adapter, endpoint contract in its header
  fixtures.ts       ← the simulated data itself
```

`source.ts` today:

```ts
export const source: DashboardSource = API_BASE
  ? createHttpSource(API_BASE)      // VITE_AETHERIA_API is set
  : createFixtureSource();          // otherwise: simulated
```

**To go live:** set `VITE_AETHERIA_API` (e.g. `http://127.0.0.1:8787/api`) and
implement the endpoints listed at the top of `http-source.ts`. To bind a
different transport entirely — an in-process `@aetheria/control` handle, a
websocket RPC, a Tauri command bridge — write one object satisfying
`DashboardSource` and return it from `source.ts`. Nothing above that line
changes.

The status strip shows `SOURCE · SIMULATED` whenever the fixture source is
live, so a simulation is never mistaken for a funded wallet.

### Growing the contract

The view models mirror — but deliberately do not import — the runtime contracts
in `@aetheria/shared`, `@aetheria/kernel`, `@aetheria/strategy` and
`@aetheria/data`, so the browser bundle stays free of bigints, Buffers and node
deps. When `@aetheria/perps` and `@aetheria/pools` land, the surfaces to grow
are `PerpPosition`, `DlmmPosition` and `IntentView.legs` in `types.ts`. The
components read those shapes and nothing else.

**Money rule:** token quantities are never `number`. They are base-unit integers
carried as decimal strings (the same convention `JournalEvent` uses for
bigints), paired with `decimals`. Only USD estimates — already lossy — are
numbers. Display helpers live in `src/lib/format.ts`.

## Design

Inherited from the ARI OS site: obsidian `#050706`, bone `#eef1e9`, acid
`#b6ff36`. Inter 500 at `-0.05em`, Instrument Serif italic as tension, IBM Plex
Mono for all machine state. Oversized asymmetric editorial type against strict
1px technical grids.

The three accents are semantic, not decorative:

| token      | meaning                                                        |
| ---------- | -------------------------------------------------------------- |
| `--model`  | the untrusted, probabilistic side — what the LLM asked for      |
| `--hazard` | the boundary itself, and anything refused or out of range       |
| `--acid`   | the deterministic host — passed, armed, in range, confirmed     |

The Approvals view is the thesis rendered literally: the model's ask on the blue
zone, the kernel's re-validated verdict on the host zone, and the hazard rule
between them that the model cannot cross.
