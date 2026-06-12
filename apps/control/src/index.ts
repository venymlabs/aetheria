// Public surface of the HOSTED-tier control plane.
//
// Exports the Hono app factory plus the pluggable provider/billing seams so a
// real deployment can supply live implementations (Hetzner/Fly VPS, Stripe) in
// place of the bundled stubs. See server.ts for the wiring.

export { createApp, app } from './server';
export type { ControlDeps } from './server';

export { LocalVpsProvider } from './providers/vps';
export type { VpsProvider, ProvisionRequest, ProvisionResult } from './providers/vps';

export { StubBilling } from './billing/stripe';
export type { Billing } from './billing/stripe';

export { AgentStore } from './store';
export type { HostedAgent, HostedStatus, CreateAgentInput } from './store';
