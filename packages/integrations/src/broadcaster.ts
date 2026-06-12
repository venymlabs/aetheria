import { Connection } from '@solana/web3.js';
import type { Broadcaster, SignedTx } from '@aetheria/shared';
import { SolanaRpc } from './rpc';

/** Lands a signed tx straight to the configured RPC. Preflight is skipped (the kernel already simulated). */
export class SelfRpcBroadcaster implements Broadcaster {
  #connection: Connection;

  constructor(rpc: SolanaRpc | Connection) {
    this.#connection = rpc instanceof SolanaRpc ? rpc.connection : rpc;
  }

  async broadcast(signed: SignedTx, _landHandle: string | undefined): Promise<{ signature: string }> {
    const signature = await this.#connection.sendRawTransaction(Buffer.from(signed.wireBase64, 'base64'), {
      skipPreflight: true,
      maxRetries: 3,
    });
    return { signature };
  }
}
