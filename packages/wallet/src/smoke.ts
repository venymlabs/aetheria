import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { Keystore, WALLET_SECRET_ID } from '@aetheria/vault';
import { generateWallet, LocalWallet, storeWallet } from './local-wallet';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  console.log('Aetheria wallet + vault smoke — on-machine custody round-trip\n');
  const dir = mkdtempSync(join(tmpdir(), 'aetheria-smoke-'));
  const ksPath = join(dir, 'keystore.json');
  const passphrase = 'correct horse battery staple';

  try {
    // 1. Generate a wallet locally and store it encrypted on-machine.
    const generated = generateWallet();
    const ks = Keystore.init(ksPath, passphrase);
    storeWallet(ks, generated.secretKey);
    check('keystore file written', existsSync(ksPath));
    check('keystore holds the wallet secret', ks.has(WALLET_SECRET_ID));
    ks.lock();
    check('keystore locks (DEK cleared)', ks.locked);

    // 2. A wrong passphrase fails the GCM tag and is rejected.
    let rejected = false;
    try {
      Keystore.unlock(ksPath, 'wrong passphrase');
    } catch {
      rejected = true;
    }
    check('wrong passphrase is rejected', rejected);

    // 3. Unlock with the right passphrase and derive the wallet.
    const unlocked = Keystore.unlock(ksPath, passphrase);
    const wallet = LocalWallet.fromKeystore(unlocked);
    check('recovered pubkey matches generated', wallet.pubkey === generated.pubkey, wallet.pubkey);

    // 4. Build a real (dummy) v0 transaction and sign it through the encrypted keystore.
    const payer = new PublicKey(wallet.pubkey);
    const recentBlockhash = bs58.encode(Buffer.alloc(32, 7));
    const ix = SystemProgram.transfer({ fromPubkey: payer, toPubkey: payer, lamports: 1 });
    const msg = new TransactionMessage({ payerKey: payer, recentBlockhash, instructions: [ix] }).compileToV0Message();
    const unsignedB64 = Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');

    const signed = await wallet.sign(unsignedB64);
    const sigBytes = bs58.decode(signed.signature);
    check('signature is 64 bytes', sigBytes.length === 64);
    check('signature is non-zero', sigBytes.some((b) => b !== 0));

    const reTx = VersionedTransaction.deserialize(Buffer.from(signed.wireBase64, 'base64'));
    check('signed tx carries the signer as fee payer', reTx.message.staticAccountKeys[0]?.toBase58() === generated.pubkey);
    check('signed tx first signature matches', bs58.encode(reTx.signatures[0] ?? new Uint8Array()) === signed.signature);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\n${failures === 0 ? 'CUSTODY ROUND-TRIP OK ✓' : `${failures} CHECK(S) FAILED ✗`}`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('smoke crashed:', err);
  process.exitCode = 1;
});
