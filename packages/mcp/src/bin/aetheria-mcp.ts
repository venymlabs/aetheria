#!/usr/bin/env node
import type { ToolContext } from '@aetheria/shared';
import { ALL_TOOLS } from '@aetheria/tools';
import { createMcpServer } from '../server';
import { runStdio } from '../stdio';

/**
 * Stdio entry point for self-hosters: point your IDE (Cursor / Claude Code) at
 * this binary and it exposes every tool in ALL_TOOLS over MCP.
 *
 * The real ToolContext (wallet keypair, RPC, services, the kernel gateway) is
 * owned by the engine; this standalone bin does NOT have it yet. So `tools/list`
 * works out of the box (it never builds a context), but any `tools/call` throws
 * the message below until the engine-provided factory is wired in. Swapping in a
 * real `makeContext` here — or importing the engine's runtime factory — is the
 * single remaining step to make calls live.
 */
function makeContext(): ToolContext {
  throw new Error(
    'aetheria-mcp: no ToolContext factory configured. Tool listing works, but ' +
      'executing a tool needs a wallet + RPC + services. Wire the engine runtime ' +
      'factory into createMcpServer({ makeContext }) (configure via env).',
  );
}

async function main(): Promise<void> {
  const server = createMcpServer({ tools: [...ALL_TOOLS], makeContext });
  await runStdio(server);
  // Diagnostics go to stderr only — stdout is the JSON-RPC channel.
  console.error('aetheria-mcp: stdio transport closed.');
}

main().catch((err: unknown) => {
  console.error('aetheria-mcp: fatal', err);
  process.exitCode = 1;
});
