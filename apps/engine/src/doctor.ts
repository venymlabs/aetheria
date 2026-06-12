import { existsSync } from 'node:fs';
import { configPath, homeDir, keystorePath } from './paths';

export async function runDoctor(): Promise<void> {
  const home = homeDir();
  console.log('Aetheria doctor\n');
  console.log(`home:      ${home}`);
  console.log(`keystore:  ${existsSync(keystorePath(home)) ? 'present' : 'MISSING — run `aetheria setup`'}`);
  console.log(`config:    ${existsSync(configPath(home)) ? 'present' : 'absent (will fall back to env vars)'}`);
  console.log(`node:      ${process.version}`);
  console.log('\nRun `aetheria start` to boot the bot.');
}
