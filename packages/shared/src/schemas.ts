import { z } from 'zod';
import { Secret } from './branded';
import type { AetheriaConfig } from './config';
import { ConfigError } from './errors';
import { SOL_DECIMALS, toBaseUnits, USDC_DECIMALS } from './money';
import type { PolicyConfig } from './policy';

export const envSchema = z.object({
  AETHERIA_HOME: z.string().min(1).default('.aetheria'),
  AETHERIA_RPC_URL: z.string().url(),
  AETHERIA_TELEGRAM_BOT_TOKEN: z.string().min(10),
  AETHERIA_TELEGRAM_OWNER_IDS: z.string().min(1),
  AETHERIA_LLM_PROVIDER: z.string().min(1).default('openai'),
  AETHERIA_LLM_API_KEY: z.string().min(1),
  AETHERIA_LLM_MODEL: z.string().min(1).default('gpt-4.1-mini'),
  AETHERIA_LLM_BASE_URL: z.string().url().optional(),
  AETHERIA_BIRDEYE_API_KEY: z.string().optional(),
});

export type RawEnv = z.infer<typeof envSchema>;

export interface PolicyOverrides {
  executionEnabled?: boolean;
  killSwitch?: boolean;
  maxSlippageBps?: number;
  capSolPerTrade?: number;
  capSolPerHour?: number;
  capSolPerDay?: number;
  capUsdcPerTrade?: number;
  capUsdcPerHour?: number;
  capUsdcPerDay?: number;
  mintAllowlist?: readonly string[] | null;
  mintDenylist?: readonly string[];
  allowToken2022?: boolean;
}

/** Conservative defaults: dry-run, 1% max slippage, 1 SOL / 200 USDC per trade. */
export function defaultPolicy(): PolicyConfig {
  return {
    executionEnabled: false,
    killSwitch: false,
    maxSlippageBps: 100,
    capsSol: {
      perTrade: toBaseUnits(1, SOL_DECIMALS),
      perHour: toBaseUnits(5, SOL_DECIMALS),
      perDay: toBaseUnits(10, SOL_DECIMALS),
    },
    capsUsdc: {
      perTrade: toBaseUnits(200, USDC_DECIMALS),
      perHour: toBaseUnits(1000, USDC_DECIMALS),
      perDay: toBaseUnits(2000, USDC_DECIMALS),
    },
    mintAllowlist: null,
    mintDenylist: [],
    allowToken2022: false,
    priorityFeeMaxLamports: toBaseUnits(0.005, SOL_DECIMALS),
    priorityFeeMaxBps: 50,
  };
}

export function applyPolicyOverrides(base: PolicyConfig, o: PolicyOverrides): PolicyConfig {
  return {
    executionEnabled: o.executionEnabled ?? base.executionEnabled,
    killSwitch: o.killSwitch ?? base.killSwitch,
    maxSlippageBps: o.maxSlippageBps ?? base.maxSlippageBps,
    capsSol: {
      perTrade: o.capSolPerTrade != null ? toBaseUnits(o.capSolPerTrade, SOL_DECIMALS) : base.capsSol.perTrade,
      perHour: o.capSolPerHour != null ? toBaseUnits(o.capSolPerHour, SOL_DECIMALS) : base.capsSol.perHour,
      perDay: o.capSolPerDay != null ? toBaseUnits(o.capSolPerDay, SOL_DECIMALS) : base.capsSol.perDay,
    },
    capsUsdc: {
      perTrade: o.capUsdcPerTrade != null ? toBaseUnits(o.capUsdcPerTrade, USDC_DECIMALS) : base.capsUsdc.perTrade,
      perHour: o.capUsdcPerHour != null ? toBaseUnits(o.capUsdcPerHour, USDC_DECIMALS) : base.capsUsdc.perHour,
      perDay: o.capUsdcPerDay != null ? toBaseUnits(o.capUsdcPerDay, USDC_DECIMALS) : base.capsUsdc.perDay,
    },
    mintAllowlist: o.mintAllowlist !== undefined ? o.mintAllowlist : base.mintAllowlist,
    mintDenylist: o.mintDenylist ?? base.mintDenylist,
    allowToken2022: o.allowToken2022 ?? base.allowToken2022,
    priorityFeeMaxLamports: base.priorityFeeMaxLamports,
    priorityFeeMaxBps: base.priorityFeeMaxBps,
  };
}

/**
 * Provider-specific request-body defaults. llama.cpp-backed local servers
 * (Lemonade) accept `chat_template_kwargs` to suppress a reasoning model's
 * thinking trace — a ~4× output-token saving on tool-routing steps, and often
 * the difference between fitting a small context window and overflowing it.
 */
export function providerExtraBody(provider: string): Record<string, unknown> | undefined {
  if (provider === 'lemonade') return { chat_template_kwargs: { enable_thinking: false } };
  return undefined;
}

function parseOwnerIds(raw: string): number[] {
  const ids = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length === 0) {
    throw new ConfigError('AETHERIA_TELEGRAM_OWNER_IDS must contain at least one positive numeric id');
  }
  return ids;
}

/** Build the runtime config from environment variables (the non-interactive path). */
export function configFromEnv(env: Record<string, string | undefined>, policy: PolicyConfig = defaultPolicy()): AetheriaConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ConfigError(`invalid environment: ${detail}`);
  }
  const e = parsed.data;
  return {
    home: e.AETHERIA_HOME,
    rpcUrl: e.AETHERIA_RPC_URL,
    telegram: {
      botToken: new Secret(e.AETHERIA_TELEGRAM_BOT_TOKEN, 'telegram-bot-token'),
      ownerIds: parseOwnerIds(e.AETHERIA_TELEGRAM_OWNER_IDS),
    },
    llm: {
      provider: e.AETHERIA_LLM_PROVIDER,
      apiKey: new Secret(e.AETHERIA_LLM_API_KEY, 'llm-api-key'),
      model: e.AETHERIA_LLM_MODEL,
      baseUrl: e.AETHERIA_LLM_BASE_URL,
      perTurnTokenBudget: 60_000,
      perDayTokenBudget: 2_000_000,
      extraBody: providerExtraBody(e.AETHERIA_LLM_PROVIDER),
    },
    birdeyeApiKey: e.AETHERIA_BIRDEYE_API_KEY ? new Secret(e.AETHERIA_BIRDEYE_API_KEY, 'birdeye-key') : undefined,
    policy,
  };
}
