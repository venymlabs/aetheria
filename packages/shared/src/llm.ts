export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: { readonly name: string; readonly arguments: string };
}

export interface ChatMessage {
  readonly role: ChatRole;
  readonly content: string;
  readonly name?: string;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly ToolCall[];
}

/** OpenAI-compatible function tool spec, derived from a ToolDefinition's zod schema. */
export interface LlmToolSpec {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: unknown; // JSON schema
  };
}

export interface ChatUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface ChatCompletion {
  readonly message: ChatMessage;
  readonly usage: ChatUsage | undefined;
  readonly finishReason: string | undefined;
}

export interface LlmChatOptions {
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly tools?: readonly LlmToolSpec[];
  /** Per-call provider-specific body fields, merged over LlmConfig.extraBody. */
  readonly extraBody?: Record<string, unknown>;
}

/**
 * The BYOK LLM seam. Routes a chat to the user's provider with the user's key,
 * enforcing a PRE-CALL token budget (a poisoned context must not be able to burn
 * the budget to zero before any trade). Implemented by @aetheria/gateway.
 */
export interface LlmGateway {
  chat(messages: readonly ChatMessage[], opts?: LlmChatOptions): Promise<ChatCompletion>;
  /** Tokens spent this process/day (best-effort), for the /cost view. */
  usageToday(): { tokens: number; budget: number };
}
