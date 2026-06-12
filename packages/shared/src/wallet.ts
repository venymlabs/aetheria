/** A fully-signed transaction in the canonical base64 wire representation. */
export interface SignedTx {
  readonly wireBase64: string;
  /** Primary signature, base58. */
  readonly signature: string;
}

/**
 * The wallet seam. The DB never stores a key — only an opaque handle behind the
 * provider. For Aetheria's on-machine custody this is backed by the encrypted
 * keystore: plaintext key material exists only transiently inside `sign()` and
 * never touches a network or a log.
 */
export interface WalletProvider {
  /** base58 public key. */
  readonly pubkey: string;
  /** Sign a canonical base64 wire tx; returns the signed wire + primary signature. */
  sign(unsignedTxBase64: string): Promise<SignedTx>;
}
