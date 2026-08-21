import type {
  AgentTurnResult,
  AgentUsage,
  ChatMessage,
  LlmGateway,
  LlmToolSpec,
  QuoteCard,
  ToolCall,
} from '@aetheria/shared';

export interface SwapProposal {
  readonly action: 'buy' | 'sell' | 'swap';
  readonly amount: number;
  readonly token?: string;
  readonly inputToken?: string;
  readonly outputToken?: string;
}

export interface AgentDeps {
  readonly gateway: LlmGateway;
  /** System prompt for this agent (persona + tool contract). */
  readonly systemPrompt: string;
  /** The function specs the LLM may call (read tools + propose_swap). Built by the engine. */
  readonly toolSpecs: readonly LlmToolSpec[];
  /** Run a READ tool by name (e.g. wallet_balance, scan_token, token_signals) and return its text. */
  readonly runReadTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  /** Build a confirm card for a proposed swap. Returns the card (if buildable) + a tool-result line. */
  readonly proposeSwap: (p: SwapProposal) => Promise<{ card: QuoteCard | null; text: string }>;
  /** Prior turns to seed context (oldest first). */
  readonly priorTurns?: readonly ChatMessage[];
  readonly maxIterations?: number;
  readonly maxTokensPerStep?: number;

  // ── token-efficiency knobs (all default to the efficient setting) ──
  /** Compact context between steps instead of resending the full transcript. Default true. */
  readonly compact?: boolean;
  /** How many of the most-recent tool round-trips to keep in full. Older ones collapse to a breadcrumb. Default 3. */
  readonly maxToolExchanges?: number;
  /** Truncate each tool result to this many chars before it re-enters context. Default 700. */
  readonly maxToolResultChars?: number;
  /** Truncate each seeded prior-turn message to this many chars. Default 400. */
  readonly maxPriorTurnChars?: number;
  /** Provider passthrough merged into every chat call — e.g. disable Qwen thinking. */
  readonly chatExtraBody?: Record<string, unknown>;
}

/** One reason→act→observe round-trip: the model's tool-call turn plus the tool outputs it produced. */
interface Step {
  readonly assistant: ChatMessage; // role:'assistant' with tool_calls
  readonly results: ChatMessage[]; // role:'tool', one per call
}

/** The one tool that is special-cased: it builds a confirm card, it never executes. */
export const PROPOSE_SWAP_TOOL: LlmToolSpec = {
  type: 'function',
  function: {
    name: 'propose_swap',
    description: 'Propose a buy/sell/swap for the user to confirm. Does NOT execute; shows a confirm card.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['buy', 'sell', 'swap'] },
        amount: { type: 'number', description: 'input amount (SOL for buy, token for sell)' },
        token: { type: 'string', description: 'token for buy/sell' },
        inputToken: { type: 'string', description: 'input token for swap' },
        outputToken: { type: 'string', description: 'output token for swap' },
      },
      required: ['action', 'amount'],
      additionalProperties: false,
    },
  },
};

function safeArgs(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…[+${s.length - max}c]`;
}

/**
 * The agent loop: perceive → reason (LLM) → act (tools) → observe → repeat.
 *
 * Built to be token-frugal — the binding constraint on a small local model is a
 * tiny context window (e.g. 4096), so naively resending the whole growing
 * transcript every step overflows in two or three tool calls. Instead the loop
 * keeps structured {@link Step}s and, before each model call, renders only:
 *   system + (truncated) prior turns + the user line
 *   + a one-line breadcrumb naming any older tool calls
 *   + the last `maxToolExchanges` round-trips, each tool result truncated.
 * That bounds per-call context to O(window) rather than O(iterations²), and the
 * `chatExtraBody` passthrough (e.g. disabling Qwen's reasoning trace) cuts output
 * tokens further. The LLM still only ever PROPOSES trades — the kernel is the one
 * money path.
 */
export class AgentLoop {
  #d: AgentDeps;

  constructor(deps: AgentDeps) {
    this.#d = deps;
  }

  async run(text: string): Promise<AgentTurnResult> {
    const maxIter = this.#d.maxIterations ?? 6;
    const maxTokens = this.#d.maxTokensPerStep ?? 400;
    const compact = this.#d.compact ?? true;
    const keep = Math.max(1, this.#d.maxToolExchanges ?? 3);
    const resultCap = this.#d.maxToolResultChars ?? 700;
    const priorCap = this.#d.maxPriorTurnChars ?? 400;

    const head: ChatMessage[] = [
      { role: 'system', content: this.#d.systemPrompt },
      ...(this.#d.priorTurns ?? []).map((m) => ({ ...m, content: truncate(m.content, priorCap) })),
      { role: 'user', content: text },
    ];

    const steps: Step[] = [];
    let card: QuoteCard | null = null;
    let finalText = '';
    const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, calls: 0 };

    for (let i = 0; i < maxIter; i++) {
      const messages = this.#render(head, steps, compact, keep, resultCap);
      const completion = await this.#d.gateway.chat(messages, {
        tools: this.#d.toolSpecs,
        maxTokens,
        extraBody: this.#d.chatExtraBody,
      });
      usage.calls += 1;
      if (completion.usage) {
        usage.promptTokens += completion.usage.promptTokens;
        usage.completionTokens += completion.usage.completionTokens;
        usage.totalTokens += completion.usage.totalTokens;
      }

      const m = completion.message;
      if (!m.tool_calls || m.tool_calls.length === 0) {
        finalText = m.content;
        break;
      }

      // Normalize tool-call ids so every tool result has a valid matching id (some
      // local backends omit them), and use the SAME normalized calls in context.
      const calls: ToolCall[] = m.tool_calls.map((c, idx) => ({
        id: c.id && c.id.length > 0 ? c.id : `call_${i}_${idx}`,
        type: 'function',
        function: c.function,
      }));

      const results: ChatMessage[] = [];
      for (const call of calls) {
        const args = safeArgs(call.function.arguments);
        let toolText: string;
        try {
          if (call.function.name === 'propose_swap') {
            const r = await this.#d.proposeSwap(args as unknown as SwapProposal);
            if (r.card) card = r.card;
            toolText = r.text;
          } else {
            toolText = await this.#d.runReadTool(call.function.name, args);
          }
        } catch (e) {
          toolText = `tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
        results.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: toolText });
      }
      steps.push({ assistant: { role: 'assistant', content: m.content, tool_calls: calls }, results });
    }

    if (!finalText) finalText = card ? 'Here is the trade — confirm below when ready.' : '(no response)';
    return {
      text: finalText,
      card: card ?? undefined,
      usage: usage.calls > 0 ? (usage satisfies AgentUsage) : undefined,
    };
  }

  /** Build the message list for the next model call, compacting older tool history. */
  #render(head: ChatMessage[], steps: Step[], compact: boolean, keep: number, resultCap: number): ChatMessage[] {
    if (!compact) {
      // Naive: full transcript, untruncated. The O(iterations²) baseline.
      const out = [...head];
      for (const s of steps) {
        out.push(s.assistant);
        out.push(...s.results);
      }
      return out;
    }

    const kept = steps.slice(-keep);
    const dropped = steps.slice(0, steps.length - kept.length);
    const out = [...head];
    if (dropped.length > 0) {
      const names = dropped.flatMap((s) => s.assistant.tool_calls?.map((c) => c.function.name) ?? []);
      out.push({ role: 'assistant', content: `(earlier tool calls done: ${names.join(', ')})` });
    }
    for (const s of kept) {
      out.push(s.assistant);
      for (const r of s.results) out.push({ ...r, content: truncate(r.content, resultCap) });
    }
    return out;
  }
}
