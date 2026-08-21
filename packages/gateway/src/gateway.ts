import type { ChatCompletion, ChatMessage, LlmChatOptions, LlmConfig, LlmGateway, ToolCall } from '@aetheria/shared';

const PROVIDER_BASE_URLS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
  xai: 'https://api.x.ai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  lemonade: 'http://localhost:13305/api/v1', // AMD Lemonade local OpenAI-compatible server
  ollama: 'http://localhost:11434/v1',
};

const MAX_RETRIES = 2;

function backoffMs(attempt: number): number {
  return 400 * 2 ** attempt; // 400ms, 800ms
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ChatJson {
  choices?: { message?: { content?: string | null; tool_calls?: readonly ToolCall[] }; finish_reason?: string }[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

function clean(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * BYOK LLM gateway: an OpenAI-compatible chat client that routes to the user's
 * provider with the user's key, and enforces a PRE-CALL token budget so a
 * poisoned context cannot burn the daily budget to zero before any trade.
 */
export class OpenAiCompatibleGateway implements LlmGateway {
  #config: LlmConfig;
  #baseUrl: string;
  #usage: { day: string; tokens: number };

  constructor(config: LlmConfig) {
    this.#config = config;
    const fallback = PROVIDER_BASE_URLS[config.provider] ?? PROVIDER_BASE_URLS.openai!;
    this.#baseUrl = (config.baseUrl ?? fallback).replace(/\/+$/, '');
    this.#usage = { day: today(), tokens: 0 };
  }

  #rollover(): void {
    const day = today();
    if (this.#usage.day !== day) this.#usage = { day, tokens: 0 };
  }

  usageToday(): { tokens: number; budget: number } {
    this.#rollover();
    return { tokens: this.#usage.tokens, budget: this.#config.perDayTokenBudget };
  }

  async chat(messages: readonly ChatMessage[], opts?: LlmChatOptions): Promise<ChatCompletion> {
    this.#rollover();
    const maxTokens = opts?.maxTokens ?? 1024;
    const totalChars = messages.reduce((n, m) => n + m.content.length, 0);
    const estimate = Math.ceil(totalChars / 4) + maxTokens;
    if (estimate > this.#config.perTurnTokenBudget) {
      throw new Error('request exceeds the per-turn token budget');
    }
    if (this.#usage.tokens + estimate > this.#config.perDayTokenBudget) {
      throw new Error('LLM daily token budget exceeded — raise the budget or wait until tomorrow');
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.#config.apiKey.reveal()}`,
    };
    if (this.#config.provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://github.com/venymlabs/aetheria';
      headers['X-Title'] = 'Aetheria';
    }

    const body: Record<string, unknown> = {
      model: this.#config.model,
      messages: messages.map((m) =>
        clean({ role: m.role, content: m.content, name: m.name, tool_call_id: m.tool_call_id, tool_calls: m.tool_calls }),
      ),
      max_tokens: maxTokens,
      temperature: opts?.temperature ?? 0.3,
    };
    if (opts?.tools && opts.tools.length > 0) body.tools = opts.tools;
    // Provider-specific passthrough (config default, then per-call override). Used for
    // local-server knobs like `chat_template_kwargs: { enable_thinking: false }`.
    // Core fields are set above; extraBody must not carry `model`/`messages`.
    if (this.#config.extraBody) Object.assign(body, this.#config.extraBody);
    if (opts?.extraBody) Object.assign(body, opts.extraBody);

    // Retry transient failures (429 / 5xx / network) with capped exponential
    // backoff so a momentary provider hiccup doesn't kill the whole agent turn.
    const payload = JSON.stringify(body);
    let lastErr = '';
    let j: ChatJson | null = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.#baseUrl}/chat/completions`, { method: 'POST', headers, body: payload });
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        if (attempt < MAX_RETRIES) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw new Error(`LLM provider unreachable: ${lastErr}`);
      }
      if (res.ok) {
        j = (await res.json()) as ChatJson;
        break;
      }
      const text = await res.text().catch(() => '');
      lastErr = `LLM provider error ${res.status}: ${text.slice(0, 300)}`;
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < MAX_RETRIES) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw new Error(lastErr);
    }
    if (!j) throw new Error(lastErr || 'LLM call failed');
    const choice = j.choices?.[0];
    const usageTokens = j.usage?.total_tokens ?? estimate;
    this.#usage.tokens += usageTokens;

    return {
      message: {
        role: 'assistant',
        content: choice?.message?.content ?? '',
        tool_calls: choice?.message?.tool_calls,
      },
      usage: j.usage
        ? { promptTokens: j.usage.prompt_tokens, completionTokens: j.usage.completion_tokens, totalTokens: j.usage.total_tokens }
        : undefined,
      finishReason: choice?.finish_reason ?? undefined,
    };
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
