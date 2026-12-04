// Stock market — prices come from live game output in goods.js.
// Kept as a thin re-export so existing imports keep working.
export {
  MARKETS, STOCKS, initMarket, tickMarket, sign, dealsOf, weights, change, buy, sell, value, worldGdp, livePrices,
} from './goods.js';
