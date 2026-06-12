# Security policy

Aetheria handles API keys and moves real money. We take that seriously, and we
are also honest about what is and isn't yet guaranteed.

## The trust model (what the design actually promises)

- **The LLM never moves money.** Every value-moving action passes through one
  deterministic chokepoint (`TradeGateway.execute()`) that re-validates from
  scratch. The model can only hand the kernel a structured intent. Spend caps are
  denominated in what *leaves* the wallet (SOL/USDC), so no price oracle sits in
  the safety path.
- **On-machine, non-custodial custody.** The agent generates its own keypair
  locally; the private key is sealed with AES-256-GCM under a passphrase-derived
  key (scrypt) and exists in plaintext only transiently inside `sign()`.
- **Honest scope.** `encrypted-keypair` custody is hardened against the *LLM* and
  against disk theft (the passphrase-wrapped DEK) — **not** against host
  compromise (RCE, a malicious dependency, or a compromised machine can sign).
  Scoped session keys / hardware / MPC are the next custody tiers.

## Not yet audited

Aetheria has **not** undergone an external security audit and has not been
battle-tested with significant funds. Treat it as alpha software. **Do not use it
with funds you cannot afford to lose.** Start in dry-run (the default), use small
caps, and arm live execution (`/enable`) only when you understand the risks.

## Reporting a vulnerability

Please report security issues privately rather than opening a public issue:

- Email: `security@venymlabs.example` (placeholder — replace before launch)
- Or open a GitHub security advisory on `venymlabs/aetheria`.

In scope: the kernel (`@aetheria/kernel`), the vault (`@aetheria/vault`), the
wallet signer (`@aetheria/wallet`), the LLM gateway secret handling, and the
Telegram authorization/confirmation flow. Please include a reproduction and the
impact. We aim to acknowledge within a few days.

## Operational guidance

- Keep your `.aetheria/` directory (the encrypted keystore + db) private and
  backed up. Anyone with the directory **and** your passphrase controls the wallet.
- Prefer leaving `AETHERIA_VAULT_PASSPHRASE` out of any file; let the bot prompt.
- Never paste a private key or seed phrase into Telegram — the bot will refuse it
  and treat any pasted key as compromised.
- Run the kernel selfcheck after any change to the audited core:
  `pnpm --filter @aetheria/kernel run selfcheck`.
