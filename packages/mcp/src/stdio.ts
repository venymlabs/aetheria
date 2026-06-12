import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';

/**
 * Connect an MCP server to stdio and keep it running. The IDE (Cursor / Claude
 * Code) spawns this process and speaks JSON-RPC over stdin/stdout — so NEVER
 * write logs to stdout; route diagnostics to stderr (console.error) only.
 * Resolves when the transport closes.
 */
export async function runStdio(server: Server): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
