import { existsSync } from 'node:fs';
import { SolanaRpc } from '@aetheria/integrations';
import { readConfigFile } from './config';
import { configPath, homeDir, keystorePath, lockPath } from './paths';

function line(label: string, value: string): void {
  console.log(`${label.padEnd(11)}${value}`);
}

/** Local + connectivity health check: files, single-instance lock, RPC reachability, config validity. */
export async function runDoctor(): Promise<void> {
  const home = homeDir();
  console.log('Aetheria doctor\n');
  line('home:', home);

  const ksOk = existsSync(keystorePath(home));
  line('keystore:', ksOk ? 'present' : 'MISSING — run `aetheria setup`');

  const lockHeld = existsSync(lockPath(home));
  line('lock:', lockHeld ? 'present (an instance may be running)' : 'free');

  // Config: parse it if present and surface what we'd connect to.
  let rpcUrl: string | undefined;
  if (existsSync(configPath(home))) {
    try {
      const cfg = readConfigFile(home);
      rpcUrl = cfg?.rpcUrl;
      line('config:', `present · provider ${cfg?.llm.provider} · model ${cfg?.llm.model}`);
    } catch (e) {
      line('config:', `PRESENT BUT INVALID — ${e instanceof Error ? e.message : String(e)}`);
    }
  } else {
    rpcUrl = process.env.AETHERIA_RPC_URL;
    line('config:', 'absent (will fall back to env vars)');
  }

  // RPC reachability — the single most common "why won't it work" cause.
  if (rpcUrl) {
    const started = Date.now();
    try {
      const height = await new SolanaRpc(rpcUrl).connection.getBlockHeight('confirmed');
      line('rpc:', `OK · block height ${height} · ${Date.now() - started}ms`);
    } catch (e) {
      line('rpc:', `UNREACHABLE — ${e instanceof Error ? e.message : String(e)}`);
    }
  } else {
    line('rpc:', 'no RPC URL configured');
  }

  line('node:', process.version);
  console.log('\nRun `aetheria start` to boot the bot.');
}
