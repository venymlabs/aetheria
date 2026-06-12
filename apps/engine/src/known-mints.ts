import { USDC_MINT, USDT_MINT, WSOL_MINT } from '@aetheria/shared';

/** A tiny deterministic symbol→mint map so power-traders can type SOL/USDC/BONK instead of a 44-char address. */
export const KNOWN_MINTS: Record<string, string> = {
  SOL: WSOL_MINT,
  WSOL: WSOL_MINT,
  USDC: USDC_MINT,
  USDT: USDT_MINT,
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
  POPCAT: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
};

const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isLikelyMint(value: string): boolean {
  return BASE58_MINT.test(value);
}
