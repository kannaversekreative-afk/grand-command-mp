// Per-game switches. The "Zero" game flips ZERO to true and uses its own storage keys.
export const ZERO = false;
export const PFX = 'gc';            // localStorage prefix (kept separate per game)
export const GAME_NAME = 'Grand Command';
export const Z = {
  gdpK: 0.04,       // subsistence economy: share of real GDP
  recK: 1.2,        // price of 1 division in days of national income
  costK: 0.35,      // government running costs, share of normal
  growMul: 8,       // catch-up growth so the first minutes feel rewarding
  upK: 3,           // upkeep multiplier
  shipK: 3, wingK: 4, mslK: 4,
  startPP: 30,
};
