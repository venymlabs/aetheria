import { existsSync } from 'node:fs';
import prompts from 'prompts';
import { config as loadDotenv } from 'dotenv';
import { LockHeldError, ProcessLock } from '@aetheria/kernel';
import { Keystore } from '@aetheria/vault';
import { createBot } from '@aetheria/channel-telegram';
import { buildConfig } from './config';
import { homeDir, keystorePath, lockPath } from './paths';
import { AetheriaRuntime } from './runtime';

export async function runStart(): Promise<void> {
  loadDotenv();
  const home = homeDir();
  const ksPath = keystorePath(home);
  if (!existsSync(ksPath)) {
    console.log('No keystore found. Run `aetheria setup` first.');
    return;
  }

  const fromEnv = process.env.AETHERIA_VAULT_PASSPHRASE;
  const passphrase = fromEnv ?? String((await prompts({ type: 'password', name: 'p', message: 'Vault passphrase' })).p ?? '');
  if (!passphrase) {
    console.log('No passphrase provided — aborted.');
    return;
  }

  let keystore: Keystore;
  try {
    keystore = Keystore.unlock(ksPath, passphrase);
  } catch {
    console.log('Incorrect passphrase.');
    return;
  }

  // Enforce single-instance: a second engine on the same home dir would share the
  // SQLite kernel store and could race the spend-cap check. This is the lock the
  // store's cap-safety assumes.
  const lock = new ProcessLock(lockPath(home));
  try {
    lock.acquire();
  } catch (err) {
    if (err instanceof LockHeldError) {
      console.log(`Another Aetheria instance is already running (pid ${err.heldByPid}). Refusing to start a second writer.`);
      return;
    }
    throw err;
  }

  const cfg = buildConfig(home, keystore);
  const runtime = new AetheriaRuntime(cfg, home, keystore);
  console.log(`\n✦ Aetheria online. Wallet ${runtime.walletAddress}`);

  const rec = await runtime.recover();
  if (rec.checked > 0) {
    console.log(`reconciler: checked ${rec.checked}, confirmed ${rec.confirmed}, failed ${rec.failed}`);
  }

  const bot = createBot(cfg.telegram.botToken.reveal(), runtime);
  // Let the strategy runner ping the owner via Telegram, then start the data + strategy loops.
  runtime.setNotifier(async (userId, text) => {
    try {
      await bot.api.sendMessage(userId, text);
    } catch {
      /* delivery best-effort */
    }
  });
  runtime.start();
  console.log('Starting Telegram bot — talk to it now. Ctrl-C to stop.\n');

  const stop = () => {
    console.log('\nShutting down…');
    runtime.stop();
    void bot.stop();
    lock.release();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  await bot.start({
    onStart: (me) => console.log(`@${me.username} is live (DRY-RUN until you send /enable).`),
  });
}
