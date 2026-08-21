import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  type AetheriaConfig,
  applyPolicyOverrides,
  configFromEnv,
  defaultPolicy,
  type PolicyConfig,
  type PolicyOverrides,
  providerExtraBody,
} from '@aetheria/shared';
import type { Keystore } from '@aetheria/vault';
import { configPath, policyPath } from './paths';

export const TELEGRAM_TOKEN_ID = 'telegram.token';
export const LLM_KEY_ID = 'llm.key';
export const BIRDEYE_KEY_ID = 'service.birdeye';

const fileSchema = z.object({
  rpcUrl: z.string().url(),
  ownerIds: z.array(z.number().int().positive()).min(1),
  llm: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
    baseUrl: z.string().url().optional(),
  }),
  birdeye: z.boolean().default(false),
});
export type EngineConfigFile = z.infer<typeof fileSchema>;

export function readConfigFile(home: string): EngineConfigFile | null {
  const p = configPath(home);
  if (!existsSync(p)) return null;
  return fileSchema.parse(JSON.parse(readFileSync(p, 'utf8')));
}

export function writeConfigFile(home: string, cfg: EngineConfigFile): void {
  const p = configPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

export function loadPolicyOverrides(home: string): PolicyOverrides {
  const p = policyPath(home);
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as PolicyOverrides;
  } catch {
    return {};
  }
}

export function savePolicyOverrides(home: string, overrides: PolicyOverrides): void {
  const p = policyPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(overrides, null, 2), { mode: 0o600 });
}

export function materializePolicy(home: string): PolicyConfig {
  return applyPolicyOverrides(defaultPolicy(), loadPolicyOverrides(home));
}

/**
 * Build the runtime config from the encrypted keystore + config.json (the secure,
 * setup-driven path) or fall back to environment variables (advanced / headless).
 */
export function buildConfig(home: string, keystore: Keystore): AetheriaConfig {
  const policy = materializePolicy(home);
  const file = readConfigFile(home);
  if (!file) {
    return configFromEnv(process.env, policy);
  }
  return {
    home,
    rpcUrl: file.rpcUrl,
    telegram: {
      botToken: keystore.reveal(TELEGRAM_TOKEN_ID),
      ownerIds: file.ownerIds,
    },
    llm: {
      provider: file.llm.provider,
      apiKey: keystore.reveal(LLM_KEY_ID),
      model: file.llm.model,
      baseUrl: file.llm.baseUrl,
      perTurnTokenBudget: 60_000,
      perDayTokenBudget: 2_000_000,
      extraBody: providerExtraBody(file.llm.provider),
    },
    birdeyeApiKey: keystore.has(BIRDEYE_KEY_ID) ? keystore.reveal(BIRDEYE_KEY_ID) : undefined,
    policy,
  };
}
