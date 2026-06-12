import type {
  AgentTurnResult,
  ChatMessage,
  LlmGateway,
  LlmToolSpec,
  QuoteCard,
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
  /** Run a READ tool by name (e.g. wallet_balance, scan_token) and return its text. */
  readonly runReadTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  /** Build a confirm card for a proposed swap. Returns the card (if buildable) + a tool-result line. */
  readonly proposeSwap: (p: SwapProposal) => Promise<{ card: QuoteCard | null; text: string }>;
  /** Prior turns to seed context (oldest first). */
  readonly priorTurns?: readonly ChatMessage[];
  readonly maxIterations?: number;
  readonly maxTokensPerStep?: number;
}

/** The tools the LLM may call. Read tools are harmless; propose_swap NEVER executes — it builds a card the user must confirm. */
const TOOL_SPECS: LlmToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'wallet_balance',
      description: "Show the user's wallet SOL balance and SPL token holdings.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_token',
      description: 'Scan a Solana token by mint address: price, liquidity, volume, and rug-risk flags.',
      parameters: {
        type: 'object',
        properties: { mint: { type: 'string', description: 'the token mint address' } },
        required: ['mint'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_swap',
      description:
        'Propose a trade for the user to CONFIRM. This does NOT execute — it shows the user a quote card with a Confirm button. Use for buy/sell/swap.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['buy', 'sell', 'swap'] },
          amount: { type: 'number', description: 'amount of the input asset (SOL for buy, the token for sell)' },
          token: { type: 'string', description: 'token symbol or mint for buy/sell' },
          inputToken: { type: 'string', description: 'input token for a swap' },
          outputToken: { type: 'string', description: 'output token for a swap' },
        },
        required: ['action', 'amount'],
        additionalProperties: false,
      },
    },
  },
];

function safeArgs(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The agent loop: perceive → reason (LLM) → act (tools) → observe → repeat,
 * with a hard iteration cap. The LLM can read freely and PROPOSE trades, but a
 * proposal only ever yields a confirm card — the kernel is still the one money path.
 */
export class AgentLoop {
  #d: AgentDeps;

  constructor(deps: AgentDeps) {
    this.#d = deps;
  }

  async run(text: string): Promise<AgentTurnResult> {
    const maxIter = this.#d.maxIterations ?? 6;
    const maxTokens = this.#d.maxTokensPerStep ?? 700;
    const messages: ChatMessage[] = [
      { role: 'system', content: this.#d.systemPrompt },
      ...(this.#d.priorTurns ?? []),
      { role: 'user', content: text },
    ];

    let card: QuoteCard | null = null;
    let finalText = '';

    for (let i = 0; i < maxIter; i++) {
      const completion = await this.#d.gateway.chat(messages, { tools: TOOL_SPECS, maxTokens });
      const m = completion.message;
      messages.push({ role: 'assistant', content: m.content, tool_calls: m.tool_calls });

      if (!m.tool_calls || m.tool_calls.length === 0) {
        finalText = m.content;
        break;
      }

      for (const call of m.tool_calls) {
        const args = safeArgs(call.function.arguments);
        let toolText: string;
        try {
          if (call.function.name === 'propose_swap') {
            const result = await this.#d.proposeSwap(args as unknown as SwapProposal);
            if (result.card) card = result.card;
            toolText = result.text;
          } else {
            toolText = await this.#d.runReadTool(call.function.name, args);
          }
        } catch (e) {
          toolText = `tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
        messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: toolText });
      }
    }

    if (!finalText) finalText = card ? 'Here is the trade — confirm below when ready.' : '(no response)';
    return { text: finalText, card: card ?? undefined };
  }
}
