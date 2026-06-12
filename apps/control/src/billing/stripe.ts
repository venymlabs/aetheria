// Billing for the HOSTED tier.
//
// SCAFFOLD: this is a stub. NO live Stripe is wired and NO network calls are made.
// createCheckout() returns a placeholder URL; verifyWebhook() refuses to trust any
// payload unless a STRIPE secret is present in the environment — and even then it
// does NOT verify the signature (real verification needs the Stripe SDK / a
// constant-time HMAC against the live webhook secret, which is deliberately absent).
//
// To go live, implement Billing against the Stripe SDK here and read the secret
// via the project's Secret<T> wrapper (see @aetheria/shared) so it never logs.

/** Cloud-agnostic billing contract the control plane programs against. */
export interface Billing {
  /** Begin a hosted-plan subscription; returns a hosted-checkout URL to redirect to. */
  createCheckout(plan: string, customer: string): Promise<{ url: string }>;
  /** Validate an inbound webhook. `ok` is true only when the signature is trusted. */
  verifyWebhook(payload: string, sig: string): Promise<{ type: string; ok: boolean }>;
}

/**
 * Placeholder billing. Safe to run with zero configuration.
 *
 * - createCheckout: returns a fake URL embedding the plan/customer so the rest of
 *   the flow is exercisable end-to-end without Stripe.
 * - verifyWebhook: if no STRIPE_SECRET_KEY is set, returns {type:'unverified', ok:false}.
 *   If a secret IS set we still return ok:false with type 'unverified' — this stub
 *   never asserts a payload is genuine, because real verification is not implemented.
 *   Wiring this up is the single remaining step to make billing real.
 */
export class StubBilling implements Billing {
  // Presence of a secret is detected but never used to sign/verify — and never logged.
  readonly #hasSecret: boolean;

  constructor(secret = process.env.STRIPE_SECRET_KEY) {
    this.#hasSecret = typeof secret === 'string' && secret.length > 0;
  }

  async createCheckout(plan: string, customer: string): Promise<{ url: string }> {
    // Placeholder only — a real impl returns the `url` from a Stripe Checkout Session.
    const q = new URLSearchParams({ plan, customer });
    return { url: `https://checkout.stub.aetheria.local/session?${q.toString()}` };
  }

  async verifyWebhook(_payload: string, _sig: string): Promise<{ type: string; ok: boolean }> {
    // No network, no crypto. Even with a secret configured we refuse to vouch for
    // the payload — signature verification is intentionally not implemented here.
    if (!this.#hasSecret) return { type: 'unverified', ok: false };
    return { type: 'unverified', ok: false };
  }
}
