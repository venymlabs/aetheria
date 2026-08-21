import { existsSync } from 'node:fs';
import prompts from 'prompts';
import { Keystore } from '@aetheria/vault';
import { generateWallet, storeWallet } from '@aetheria/wallet';
import { BIRDEYE_KEY_ID, LLM_KEY_ID, TELEGRAM_TOKEN_ID, writeConfigFile } from './config';
import { homeDir, keystorePath } from './paths';

export async function runSetup(): Promise<void> {
  const home = homeDir();
  const ksPath = keystorePath(home);
  console.log('\n✦ Aetheria setup — your wallet and keys are generated and sealed on THIS machine.\n');

  if (existsSync(ksPath)) {
    console.log(`A keystore already exists at ${ksPath}.`);
    console.log('Delete it (and config.json) to start over, or just run: aetheria start');
    return;
  }

  const pass = await prompts([
    { type: 'password', name: 'p1', message: 'Create a vault passphrase (min 8 chars)' },
    { type: 'password', name: 'p2', message: 'Confirm passphrase' },
  ]);
  if (!pass.p1 || String(pass.p1).length < 8) {
    console.log('Passphrase too short — aborted.');
    return;
  }
  if (pass.p1 !== pass.p2) {
    console.log('Passphrases do not match — aborted.');
    return;
  }

  const info = await prompts([
    { type: 'text', name: 'rpcUrl', message: 'Solana RPC URL (Helius/Triton/QuickNode recommended)' },
    { type: 'text', name: 'ownerId', message: 'Your numeric Telegram user id (from @userinfobot)' },
    { type: 'password', name: 'tgToken', message: 'Telegram bot token (from @BotFather)' },
    {
      type: 'select',
      name: 'provider',
      message: 'LLM provider (BYOK)',
      choices: [
        { title: 'OpenAI', value: 'openai' },
        { title: 'OpenRouter', value: 'openrouter' },
        { title: 'Groq', value: 'groq' },
        { title: 'xAI', value: 'xai' },
        { title: 'Together', value: 'together' },
        { title: 'Lemonade (local, thinking off)', value: 'lemonade' },
      ],
    },
    { type: 'password', name: 'llmKey', message: 'LLM API key' },
    { type: 'text', name: 'model', message: 'Model id', initial: 'gpt-4.1-mini' },
    { type: 'password', name: 'birdeye', message: 'Birdeye API key (optional — Enter to skip)' },
  ]);

  if (!info.rpcUrl || !info.ownerId || !info.tgToken || !info.llmKey || !info.provider || !info.model) {
    console.log('Setup cancelled — missing required fields.');
    return;
  }
  const ownerId = Number(info.ownerId);
  if (!Number.isInteger(ownerId) || ownerId <= 0) {
    console.log('Telegram user id must be a positive number — aborted.');
    return;
  }

  const wallet = generateWallet();
  const ks = Keystore.init(ksPath, String(pass.p1));
  storeWallet(ks, wallet.secretKey);
  ks.put(TELEGRAM_TOKEN_ID, 'service_key', String(info.tgToken));
  ks.put(LLM_KEY_ID, 'llm_key', String(info.llmKey));
  if (info.birdeye) ks.put(BIRDEYE_KEY_ID, 'service_key', String(info.birdeye));

  writeConfigFile(home, {
    rpcUrl: String(info.rpcUrl),
    ownerIds: [ownerId],
    llm: { provider: String(info.provider), model: String(info.model), baseUrl: undefined },
    birdeye: Boolean(info.birdeye),
  });

  console.log('\n✓ Setup complete. Your on-machine wallet address:\n');
  console.log('   ' + wallet.pubkey + '\n');
  console.log('Fund it with a little SOL, then run:  aetheria start');
  console.log('Aetheria boots DISARMED (dry-run). Send /enable in Telegram to go live.\n');
}
