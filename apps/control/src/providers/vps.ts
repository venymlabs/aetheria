// VPS provisioning for the HOSTED tier.
//
// Self-hosted Aetheria runs on the user's own machine. The managed/hosted tier
// instead spins up one isolated VPS per agent and boots the engine there. This
// module is the seam where a real cloud backend plugs in.
//
// SCAFFOLD: the only implementation here is a no-op, in-memory LocalVpsProvider.
// A real HetznerVpsProvider / FlyVpsProvider would call the respective cloud API
// (create server, wait for boot, return its host) — those require live API tokens
// and are intentionally NOT wired. See the comment on LocalVpsProvider.

/** A request to stand up a new hosted-agent VPS. */
export interface ProvisionRequest {
  readonly agentId: string;
  /** Optional cloud region hint (e.g. 'nbg1', 'iad'); ignored by the local stub. */
  readonly region?: string;
}

/** Where a provisioned agent can be reached, plus the provider's own handle for teardown. */
export interface ProvisionResult {
  /** Reachable host for the booted engine (real provider returns an IP/DNS name). */
  readonly host: string;
  /** Provider-scoped machine id, passed back to destroy(). */
  readonly id: string;
}

/**
 * The cloud-agnostic contract the control plane programs against. Swap the
 * implementation (local stub / Hetzner / Fly) without touching the HTTP layer.
 */
export interface VpsProvider {
  provision(req: ProvisionRequest): Promise<ProvisionResult>;
  destroy(id: string): Promise<void>;
}

/**
 * In-memory, no-op provider for local dev and tests.
 *
 * It allocates nothing: provision() returns a fake `local://<agentId>` host and
 * remembers the id so destroy() can forget it. No network, no secrets.
 *
 * To go live, implement VpsProvider against a real backend here, e.g.:
 *   class HetznerVpsProvider implements VpsProvider {
 *     constructor(private token: Secret<string>) {}
 *     async provision(req) { ...POST https://api.hetzner.cloud/v1/servers... }
 *     async destroy(id)    { ...DELETE .../servers/{id}... }
 *   }
 * and select it in the server wiring based on env. NOT wired in this scaffold.
 */
export class LocalVpsProvider implements VpsProvider {
  // id -> the host we handed out, so the stub can model create/destroy lifecycle.
  #machines = new Map<string, string>();

  async provision(req: ProvisionRequest): Promise<ProvisionResult> {
    // crypto.randomUUID() per the repo id convention; no real machine is created.
    const id = `vps_${crypto.randomUUID()}`;
    const host = `local://${req.agentId}`;
    this.#machines.set(id, host);
    return { host, id };
  }

  async destroy(id: string): Promise<void> {
    // No-op teardown: just drop our bookkeeping. A real impl would call the cloud API.
    this.#machines.delete(id);
  }
}
