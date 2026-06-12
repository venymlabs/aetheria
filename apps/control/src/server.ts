// HTTP control plane for the HOSTED tier.
//
// A Hono app that lets the managed dashboard create hosted agents (each backed by
// a provisioned VPS), inspect/stop them, and drive billing checkout + webhooks.
//
// SCAFFOLD: it wires the no-op LocalVpsProvider and the StubBilling. No real VPS
// is created and no live Stripe is contacted — see providers/vps.ts and
// billing/stripe.ts. Swap those two implementations to go live; the routes here
// don't change.

import { Hono } from 'hono';
import { z } from 'zod';
import type { Billing } from './billing/stripe';
import { StubBilling } from './billing/stripe';
import type { VpsProvider } from './providers/vps';
import { LocalVpsProvider } from './providers/vps';
import { AgentStore } from './store';

/** Dependencies the app is built over — overridable in tests, defaulted to the stubs. */
export interface ControlDeps {
  readonly store: AgentStore;
  readonly vps: VpsProvider;
  readonly billing: Billing;
}

const createAgentBody = z.object({
  owner: z.string().min(1),
  plan: z.string().min(1),
});

const checkoutBody = z.object({
  plan: z.string().min(1),
  customer: z.string().min(1),
});

/**
 * Build the control-plane Hono app. Pass partial deps to override the stubs
 * (e.g. a real VpsProvider) without changing any route.
 */
export function createApp(deps: Partial<ControlDeps> = {}): Hono {
  const store = deps.store ?? new AgentStore();
  const vps = deps.vps ?? new LocalVpsProvider();
  const billing = deps.billing ?? new StubBilling();

  const app = new Hono();

  // Liveness probe.
  app.get('/health', (c) => c.json({ ok: true }));

  // Create a hosted agent, then provision its VPS. On provision failure the row
  // is marked 'failed' rather than left dangling.
  app.post('/agents', async (c) => {
    const parsed = createAgentBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    }

    const agent = store.createAgent({ owner: parsed.data.owner, plan: parsed.data.plan });
    try {
      const machine = await vps.provision({ agentId: agent.id });
      // Record the provider's machine id as the agent's host handle (used by /stop).
      store.setStatus(agent.id, 'running', machine.id);
    } catch (err) {
      store.setStatus(agent.id, 'failed');
      return c.json({ error: 'provision_failed', message: errMsg(err), agent: store.getAgent(agent.id) }, 502);
    }

    return c.json(store.getAgent(agent.id), 201);
  });

  // List all hosted agents.
  app.get('/agents', (c) => c.json(store.listAgents()));

  // Fetch one hosted agent.
  app.get('/agents/:id', (c) => {
    const agent = store.getAgent(c.req.param('id'));
    if (!agent) return c.json({ error: 'not_found' }, 404);
    return c.json(agent);
  });

  // Stop a hosted agent: tear down its VPS and mark it stopped.
  app.post('/agents/:id/stop', async (c) => {
    const agent = store.getAgent(c.req.param('id'));
    if (!agent) return c.json({ error: 'not_found' }, 404);
    if (agent.host) await vps.destroy(agent.host);
    return c.json(store.setStatus(agent.id, 'stopped'));
  });

  // Begin a hosted-plan checkout (placeholder URL in this scaffold).
  app.post('/billing/checkout', async (c) => {
    const parsed = checkoutBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);
    }
    const session = await billing.createCheckout(parsed.data.plan, parsed.data.customer);
    return c.json(session);
  });

  // Receive a billing webhook. The stub never returns ok:true (signature
  // verification is not implemented); an unverified payload yields 400.
  app.post('/billing/webhook', async (c) => {
    const payload = await c.req.text();
    const sig = c.req.header('stripe-signature') ?? '';
    const result = await billing.verifyWebhook(payload, sig);
    return c.json(result, result.ok ? 200 : 400);
  });

  return app;
}

/** The default app, wired with the local stubs. */
export const app = createApp();

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Start the server only when this module is executed directly (e.g. `tsx src/server.ts`
// or `node src/server.js`) — importing it (tests, src/index.ts) must NOT bind a port.
if (isEntry()) {
  void startServer();
}

/** True when this module is the process entrypoint, false when imported. */
function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  // import.meta.url is a file:// URL; compare against the resolved entry path.
  return import.meta.url === new URL(`file://${entry}`).href || import.meta.url.endsWith(entry.replace(/\\/g, '/'));
}

async function startServer(): Promise<void> {
  // Lazy-import the Node adapter so non-Node importers never pull it in.
  const { serve } = await import('@hono/node-server');
  const port = Number(process.env.PORT ?? 4010);
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`aetheria control plane listening on http://localhost:${info.port}`);
  });
}
