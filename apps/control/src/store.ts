// In-memory store of hosted agents for the control plane.
//
// SCAFFOLD: state lives in a process-local Map and is lost on restart. A real
// deployment would back this with Postgres (mirroring the kernel's single-writer
// KernelStore in @aetheria/kernel). The method surface is kept small and explicit
// so swapping the backing store later is a drop-in.

/** Lifecycle of a hosted agent's VPS, as tracked by the control plane. */
export type HostedStatus = 'provisioning' | 'running' | 'stopped' | 'failed';

/** A single hosted agent row. `host` is set once its VPS is provisioned. */
export interface HostedAgent {
  readonly id: string;
  readonly owner: string;
  /** Provider-scoped VPS id (from VpsProvider.provision), once allocated. */
  host?: string;
  readonly plan: string;
  status: HostedStatus;
  readonly createdAt: number;
}

/** Fields supplied when creating an agent; id/status/createdAt are assigned here. */
export interface CreateAgentInput {
  readonly owner: string;
  readonly plan: string;
  readonly host?: string;
  /** Defaults to 'provisioning'. */
  readonly status?: HostedStatus;
}

/** Tiny CRUD facade over the in-memory agent table. */
export class AgentStore {
  #agents = new Map<string, HostedAgent>();

  /** Create + insert a new agent, returning the stored row. */
  createAgent(input: CreateAgentInput): HostedAgent {
    const agent: HostedAgent = {
      id: `agt_${crypto.randomUUID()}`,
      owner: input.owner,
      host: input.host,
      plan: input.plan,
      status: input.status ?? 'provisioning',
      createdAt: Date.now(),
    };
    this.#agents.set(agent.id, agent);
    return agent;
  }

  getAgent(id: string): HostedAgent | undefined {
    return this.#agents.get(id);
  }

  listAgents(): HostedAgent[] {
    return [...this.#agents.values()];
  }

  /** Transition status (and optionally record the host); returns the row or undefined if unknown. */
  setStatus(id: string, status: HostedStatus, host?: string): HostedAgent | undefined {
    const agent = this.#agents.get(id);
    if (!agent) return undefined;
    agent.status = status;
    if (host !== undefined) agent.host = host;
    return agent;
  }
}
