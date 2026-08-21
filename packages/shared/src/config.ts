import type { Secret } from './branded';
import type { PolicyConfig } from './policy';

export interface LlmConfig {
  readonly provider: string; // 'openai' | 'openrouter' | 'groq' | 'lemonade' | 'ollama' | ...
  readonly apiKey: Secret;
  readonly model: string;
  readonly baseUrl: string | undefined; // OpenAI-compatible base url, if not the provider default
  readonly perTurnTokenBudget: number;
  readonly perDayTokenBudget: number;
  /**
   * Provider-specific request-body fields merged into every chat call. Used to
   * pass non-OpenAI knobs to local servers — e.g. llama.cpp / Lemonade accept
   * `{ chat_template_kwargs: { enable_thinking: false } }` to suppress Qwen's
   * reasoning trace, which cuts output tokens ~4× on tool-routing steps.
   */
  readonly extraBody?: Record<string, unknown>;
}

export interface TelegramConfig {
  readonly botToken: Secret;
  /** Numeric Telegram user ids permitted to command the bot. Everyone else is refused. */
  readonly ownerIds: readonly number[];
}

/** The fully-materialized runtime config. Secrets are wrapped; nothing here is loggable. */
export interface AetheriaConfig {
  readonly home: string; // dir holding the local db + encrypted keystore
  readonly rpcUrl: string;
  readonly telegram: TelegramConfig;
  readonly llm: LlmConfig;
  readonly birdeyeApiKey: Secret | undefined;
  readonly policy: PolicyConfig;
}
