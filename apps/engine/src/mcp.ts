import { existsSync } from 'node:fs';
import { LockHeldError, ProcessLock } from '@aetheria/kernel';
import { Keystore } from '@aetheria/vault';
import { ALL_TOOLS } from '@aetheria/tools';
import { createMcpServer, runStdio } from '@aetheria/mcp';
import { buildConfig } from './config';
import { homeDir, keystorePath, lockPath } from './paths';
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
  // The MCP server exposes the spend tool, so it is a kernel writer too. Share the
  // single-instance lock with `aetheria start` — never two writers on one store.
  const lock = new ProcessLock(lockPath(home));
  try {
    lock.acquire();
  } catch (err) {
    if (err instanceof LockHeldError) {
      console.error(`Another Aetheria instance (pid ${err.heldByPid}) holds the lock — stop it before running MCP.`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }
  const release = () => lock.release();
  process.once('SIGINT', release);
  process.once('SIGTERM', release);
  process.once('exit', release);

  const cfg = buildConfig(home, keystore);
  const runtime = new AetheriaRuntime(cfg, home, keystore);
  const server = createMcpServer({ tools: [...ALL_TOOLS], makeContext: () => runtime.toolContext() });
  console.error('aetheria-mcp: stdio server ready');
  await runStdio(server);
}
