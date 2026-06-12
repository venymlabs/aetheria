import { runDoctor } from '../doctor';
import { runMcp } from '../mcp';
import { runSetup } from '../setup';
import { runStart } from '../start';

function usage(): void {
  console.log(`Aetheria — self-hosted, non-custodial Solana trading agent in your Telegram.

Usage: aetheria <command>

Commands:
  setup     Generate an on-machine wallet + seal your BYOK keys (run this first)
  start     Unlock the vault and boot the Telegram bot
  mcp       Expose the tools to an IDE over MCP (needs AETHERIA_VAULT_PASSPHRASE)
  doctor    Show local status (home dir, keystore, config)

Your wallet and keys never leave this machine. The bot boots disarmed; /enable to go live.`);
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  switch (cmd) {
    case 'setup':
      await runSetup();
      break;
    case 'start':
      await runStart();
      break;
    case 'mcp':
      await runMcp();
      break;
    case 'doctor':
      await runDoctor();
      break;
    default:
      usage();
      if (cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h') process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
