/**
 * @aetheria/data — real-time Solana trade tape + signals engine fed by
 * PumpPortal's keyless public WebSocket. Credit-free market intelligence.
 */
export { TradeTape } from './tape';
export type { TapeTrade, TokenSignals } from './tape';
export { PumpPortalWatcher } from './pumpportal';
export type { PumpPortalOptions } from './pumpportal';
export { SignalsEngine } from './signals-engine';
export type { RugHeat } from './signals-engine';
