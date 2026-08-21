/**
 * @aetheria/perps — venue-agnostic perpetuals for Aetheria.
 *
 * The architectural invariant is unchanged and non-negotiable: THE MODEL CANNOT
 * MOVE MONEY. Perps tools build a structured `PerpIntent` and return it. Nothing
 * in this package signs, broadcasts, or holds a keypair, and there is no call to
 * `TradeGateway.execute()` anywhere in it.
 *
 * Layers, bottom-up:
 *   types.ts / venue.ts   the `PerpsVenue` port — no venue SDK type crosses it
 *   liquidation.ts        pure liquidation maths + venue/model reconciliation
 *   policy.ts             input-leg-denominated perps caps
 *   exposure.ts           pure portfolio aggregation
 *   intent.ts             `PerpIntent` + the single bridge to `TradeIntent`
 *   guards.ts             pure, synchronous, fail-closed deterministic guards
 *   drift/                the first `PerpsVenue` implementation
 *   tools/                perps_markets · perps_positions · perps_open · perps_close · perps_adjust
 *   testing/              a network-free fake venue
 */

// ── domain + port ──
export type {
  FundingRate,
  LiquidationEstimate,
  PerpAccountStatus,
  PerpMarket,
  PerpMarketStatus,
  PerpOrderType,
  PerpPosition,
  PerpPrices,
  PerpSide,
} from './types';
export { oppositeSide } from './types';
export type {
  AdjustPositionRequest,
  BlockhashSource,
  ClosePositionRequest,
  LiquidationQuery,
  OpenPositionRequest,
  PerpAccountRef,
  PerpsVenue,
  VenueOrderBuild,
} from './venue';

// ── errors ──
export { isPerpGuardError, kernelCodeFor, PERP_GUARD_CODES, PerpGuardError, PerpsVenueError } from './errors';
export type { PerpGuardCode } from './errors';

// ── liquidation maths ──
export {
  isUsablePrice,
  liquidationDistanceBps,
  maxLeverageForDistance,
  modelLiquidationPrice,
  oracleDivergenceBps,
  reconcileLiquidation,
} from './liquidation';
export type { LiquidationSource, ModelLiquidationArgs, ReconciledLiquidation } from './liquidation';

// ── policy ──
export { applyPerpsPolicyOverrides, capsFor, defaultPerpsPolicy, leverageToBps, notionalFromCollateral } from './policy';
export type { PerpsCaps, PerpsPolicy, PerpsPolicyOverrides } from './policy';

// ── exposure ──
export { emptyExposure, exposureFrom, positionIn, staleExposure } from './exposure';
export type { PortfolioExposure } from './exposure';

// ── intents ──
export {
  assertPerpIntentShape,
  asTradeIntent,
  buildPerpIntent,
  isOpeningKind,
  isReducingKind,
  PERP_INTENT_KINDS,
  summarizePerpIntent,
} from './intent';
export type { BuildPerpIntentArgs, PerpIntent, PerpIntentKind, PerpLeg } from './intent';

// ── guards ──
export { evaluatePerpGuards, PERP_RULES, perpGuards, positionLiquidationDistanceBps } from './guards';
export type { PerpGuardContext, PerpGuardVerdict, PerpViolation } from './guards';

// ── Drift adapter ──
export { DriftVenue, readOnlyWallet } from './drift/drift-venue';
export type { DriftVenueOptions } from './drift/drift-venue';
export {
  DRIFT_SETTLEMENT_MINT,
  DRIFT_VENUE_ID,
  driftMarketStatus,
  fundingBpsPerHour,
  marginRatioToFraction,
  maxLeverageFromInitialMargin,
  notionalQuoteUnits,
  toPerpMarket,
} from './drift/convert';

// ── tools ──
export { createPerpsTools, PERPS_TOOL_NAMES } from './tools/registry';
export type { AnyPerpsTool, PerpsToolName, PerpsToolset } from './tools/registry';
export type { PerpsToolDeps } from './tools/deps';
export { makePerpsMarketsTool } from './tools/perps-markets';
export { makePerpsPositionsTool } from './tools/perps-positions';
export { makePerpsOpenTool } from './tools/perps-open';
export { makePerpsCloseTool } from './tools/perps-close';
export { makePerpsAdjustTool } from './tools/perps-adjust';
export type { PerpsMarketsConfig } from './tools/perps-markets';
export type { PerpsPositionsConfig } from './tools/perps-positions';
export type { PerpsOpenConfig } from './tools/perps-open';
export type { PerpsCloseConfig } from './tools/perps-close';
export type { PerpsAdjustConfig } from './tools/perps-adjust';
export type { PerpProposal } from './tools/propose';

// ── testing helpers (network-free) ──
export { fakeFunding, fakeMarket, FakePerpsVenue, fakePosition, fakePrices, usdc } from './testing/fake-venue';
export type { FakeVenueOptions } from './testing/fake-venue';
