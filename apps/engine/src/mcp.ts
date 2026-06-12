import { existsSync } from 'node:fs';
import { Keystore } from '@aetheria/vault';
import { ALL_TOOLS } from '@aetheria/tools';
import { createMcpServer, runStdio } from '@aetheria/mcp';
import { buildConfig } from './config';
import { homeDir, keystorePath } from './paths';
import { AetheriaRuntime } from './runtime';

/**
 * Run Aetheria's tools as an MCP server over stdio (for Cursor/Claude Code).
 * Requires AETHERIA_VAULT_PASSPHRASE in the environment — stdin/stdout are the
 * MCP transport, so we cannot prompt interactively. All logging goes to stderr.
 */
export async function runMcp(): Promise<void> {
  const home = homeDir();
  const ksPath = keystorePath(home);
  if (!existsSync(ksPath)) {
    console.error('No keystore. Run `aetheria setup` first.');
    process.exitCode = 1;
    return;
  }
  const passphrase = process.env.AETHERIA_VAULT_PASSPHRASE;
  if (!passphrase) {
    console.error('MCP mode needs AETHERIA_VAULT_PASSPHRASE in the environment (cannot prompt over stdio).');
    process.exitCode = 1;
    return;
  }
  let keystore: Keystore;
  try {
    keystore = Keystore.unlock(ksPath, passphrase);
  } catch {
    console.error('Incorrect passphrase.');
    process.exitCode = 1;
    return;
  }
  const cfg = buildConfig(home, keystore);
  const runtime = new AetheriaRuntime(cfg, home, keystore);
  const server = createMcpServer({ tools: [...ALL_TOOLS], makeContext: () => runtime.toolContext() });
  console.error('aetheria-mcp: stdio server ready');
  await runStdio(server);
}
