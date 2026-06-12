import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type ListToolsResult,
} from '@modelcontextprotocol/sdk/types.js';
import type { ToolContext } from '@aetheria/shared';
import type { AnyTool } from '@aetheria/tools';
import { configSchemaToJsonSchema, type JsonSchema } from './json-schema';

/** Coerce our generated schema into the object-shaped inputSchema the MCP SDK requires. */
function toInputSchema(s: JsonSchema): { type: 'object'; properties: Record<string, object>; required?: string[] } {
  const properties = (s.properties ?? {}) as Record<string, object>;
  return s.required && s.required.length > 0
    ? { type: 'object', properties, required: s.required }
    : { type: 'object', properties };
}

export interface McpServerOptions {
  /** The tool set to expose — typically ALL_TOOLS from '@aetheria/tools'. */
  readonly tools: AnyTool[];
  /** Per-invocation context factory. The engine wires the real wallet/services/gateway. */
  readonly makeContext: () => ToolContext;
}

const PKG_NAME = '@aetheria/mcp';
const PKG_VERSION = '0.1.0';

/**
 * Build an MCP Server that advertises Aetheria's tools over the low-level
 * request-handler surface (stable across SDK 1.x). `tools/list` returns each
 * tool's name/description plus a JSON Schema derived from its zod configSchema;
 * `tools/call` validates args with that same zod schema, builds a fresh
 * ToolContext, and runs `tool.execute(...)`. The handler never throws on a tool
 * failure — it returns `isError: true` content so the IDE can surface it.
 */
export function createMcpServer(opts: McpServerOptions): Server {
  const { tools, makeContext } = opts;
  const byName = new Map<string, AnyTool>(tools.map((t) => [t.name, t]));

  const server = new Server(
    { name: PKG_NAME, version: PKG_VERSION },
    { capabilities: { tools: {} } },
  );

  // tools/list — advertise the catalog.
  server.setRequestHandler(ListToolsRequestSchema, (): ListToolsResult => {
    return {
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: toInputSchema(configSchemaToJsonSchema(t.configSchema)),
      })),
    };
  });

  // tools/call — validate, run, and shape the result. Defensive throughout.
  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const { name, arguments: rawArgs } = req.params;
    const tool = byName.get(name);
    if (!tool) {
      return errorResult(`unknown tool '${name}'`);
    }

    // 1. Validate args against the tool's own zod schema (the real gate).
    const parsed = tool.configSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return errorResult(`invalid arguments for '${name}': ${parsed.error.message}`);
    }

    // 2. Build a fresh context + run. A thrown error becomes an error result, not a crash.
    try {
      const ctx = makeContext();
      const result = await tool.execute(ctx, parsed.data, { idempotencyKey: randomUUID() });
      return {
        content: [{ type: 'text', text: result.text }],
        isError: result.isError,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return errorResult(`'${name}' failed: ${message}`);
    }
  });

  return server;
}

/** Shape a non-throwing error response for tools/call. */
function errorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}
