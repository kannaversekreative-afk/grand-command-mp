import { devBonus } from './build.js';
import { gdpOf } from './goods.js';
import { ZERO, Z } from './config.js';
// Budget, build-up, growth, unrest and manpower.
import { S } from './state.js';
import { clamp } from './util.js';

// Budget lines. "pts" lines are absolute rates; "%" lines are spending levels (100 = normal).
export const BUDGET = [
  { k: 'tax', name: 'Taxes', kind: 'pts', min: -20, max: 20, band: 6, free: 5 },
  { k: 'intr', name: 'Interest rate', kind: 'pts', min: -5, max: 10, band: 2, free: 2 },
  { k: 'def', name: 'Defence', kind: '%', min: -50, max: 100, band: 15, free: 10 },
  { k: 'edu', name: 'Education & science', kind: '%', min: -50, max: 100, band: 15, free: 10 },
  { k: 'soc', name: 'Social security', kind: '%', min: -50, max: 100, band: 15, free: 10 },
  { k: 'infra', name: 'Infrastructure', kind: '%', min: -50, max: 100, band: 15, free: 10 },
  { k: 'emp', name: 'Employment', kind: '%', min: -50, max: 100, band: 15, free: 10 },
];
export const BUILD_DAYS = 21; // a budget change fully builds up in about three weeks

const SHARE = { def: 0.05, edu: 0.03, soc: 0.045, infra: 0.03, emp: 0.035 };
// Extra cost of moving a line off normal, per 100% of the tax base (World Command calibration:
// +30% education/infrastructure/employment each cost about as much as 9 tax points; defence 40% saves ~4).
const EXTRA = { def: 0.08, edu: 0.33, soc: 0.33, infra: 0.33, emp: 0.33 }; // per 100% of normal income
// Tax income is not proportional: each point off normal moves income by 1.2% (-10 pts = -12%).
export const taxF = (n, t) => (n.tax0 / 100) * Math.max(0.2, 1 + (t - n.tax0) * 0.012);

// Offset (pts or %) of a line from the country's normal level.
export function baseOf(n, k) { return k === 'tax' ? n.tax0 : k === 'intr' ? n.intr0 : 100; }
export const offOf = (n, k, v) => v - baseOf(n, k);

export function initBudget(n) {
  n.tax0 = Math.round(clamp(16 + n.free * 0.16 + (n.gpc > 30000 ? 6 : 0), 14, 42));
  n.intr0 = Math.round(clamp(2 + (100 - n.free) * 0.06, 1.5, 9) * 2) / 2;
  n.tax = n.tax0; n.intr = n.intr0;
  // Baseline growth: developing economies grow fast, rich ones slowly.
  n.g0 = clamp(6.5 - (Math.log10(Math.max(500, n.gpc || 10000)) - 3.6) * 4, 1.2, 7);
  for (const k of ['def', 'edu', 'soc', 'infra', 'emp']) n[k] = 100;
  n.tgt = {}; n.bstart = {}; n.bday = {};
  for (const b of BUDGET) { n.tgt[b.k] = n[b.k]; n.bstart[b.k] = n[b.k]; n.bday[b.k] = 0; }
}

export function setTarget(n, k, v) {
  n.bstart[k] = n[k]; n.tgt[k] = v; n.bday[k] = S.G ? S.G.day : 0;
}
// Day when a line reaches its target.
export function fullDay(n, k) { return (n.bday[k] || 0) + BUILD_DAYS; }

function buildUp(n) {
  for (const b of BUDGET) {
    const t = n.tgt[b.k], cur = n[b.k];
    if (cur === t) continue;
    const step = Math.max(Math.abs(t - n.bstart[b.k]) / BUILD_DAYS, b.kind === 'pts' ? 0.05 : 0.5);
    n[b.k] = Math.abs(t - cur) <= step ? t : cur + Math.sign(t - cur) * step;
  }
}

export const readyMan = (n) => Math.max(0, n.pop * 0.009 * (1 - n.unrest / 200) * (0.6 + n.def / 250));
export const activePer = (n) => Math.round((n.army ?? n.A0) * 6000);
export const reservesOf = (n) => Math.round(n.pop * 0.0006 * (n.def / 100));
export const paramilOf = (n) => Math.round(n.pop * 0.0018);
export const powerOf = (n) => {
  const ar = (n.army ?? n.A0);
  const ships = (S.G && S.G.ships) ? S.G.ships.filter((s) => s.o === n.id).reduce((a, s) => a + s.hp, 0) : 0;
  return Math.round(ar * 2.2 + ships * 0.35 + Math.sqrt(Math.max(1, n.gdp)) * 0.035 + Object.keys(n.techs || {}).length * 3);
};
export function powerRank(id) {
  const alive = S.NA.filter((n) => n.alive);
  const scores = alive.map((n) => [n.id, powerOf(n)]).sort((a, b) => b[1] - a[1]);
  const i = scores.findIndex((s) => s[0] === id);
  return { s: scores[i] ? scores[i][1] : 0, r: i + 1, of: alive.length };
}
export const powerLabel = (r) => (r <= 3 ? 'Superpower' : r <= 15 ? 'Great power' : r <= 40 ? 'Regional power' : 'Minor power');

// Steady-state economy for a set of budget values (used for the live numbers and the slider previews).
// Additive slider effects on a baseline, like World Command. Calibration (per slider vs normal):
// tax -10 pts: growth +0.6, unrest -6 · interest +3: growth -0.6, inflation -2.4, jobless +0.4
// infrastructure +30%: growth +0.9 · education +30%: research +24% · employment +30%: inflation +0.6, jobless -1.8
// social security -10%: unrest +3 · growth itself pulls unemployment down.
export function eqFor(n, v) {
  const pm = n.pmod || {};
  const t = v.tax - n.tax0, i = v.intr - n.intr0;
  const d = v.def - 100, e = v.edu - 100, so = v.soc - 100, f = v.infra - 100, em = v.emp - 100;
  const g0 = n.g0 != null ? n.g0 : 2;
  // No hard cap. Growth comes from policy, trade, gifts, politics and calm.
  // Faster growth does not raise inflation or debt.
  const calm = (50 - (n.unrest || 0)) * 0.05; // 0 unrest ≈ +2.5 pts, 100 unrest ≈ −2.5
  const growth = g0 - t * 0.06 - i * 0.2 + f * 0.03 + (pm.growth || 0) + (n.tradeG || 0) + (n.giftG || 0) + (n.warG || 0) + calm;
  const jRaw = 5.5 + i * 0.133 - em * 0.06 - (growth - 2) * 0.6 + (pm.jobless || 0);
  const jobless = Math.max(0, jRaw);
  const infl = 3.4 - i * 0.8 + em * 0.02 + d * 0.004 + so * 0.01 + Math.min(4, debtRatio(n) * 1.5) + (pm.infl || 0);
  const budgetUnrest = t * 0.6 - so * 0.3;
  const res = 1 + e * 0.008 + f * 0.0015 + (n.mod ? n.mod.res : 0) + (pm.res || 0);
  return { growth, jobless, jRaw, infl, budgetUnrest, res };
}

export function costsFor(n, v) {
  const r = {};
  const tb = (n.taxBase || n.daily * 4) * n.tax0 / 100;
  for (const k in SHARE) r[k] = n.daily * SHARE[k] * (ZERO ? Z.costK : 1) + tb * EXTRA[k] * (v[k] - 100) / 100;
  return r;
}

export function unrestBand(u) {
  if (u >= 80) return { name: 'Uprising', i: 4 };
  if (u >= 65) return { name: 'Riots', i: 3 };
  if (u >= 50) return { name: 'Strikes', i: 2 };
  if (u >= 30) return { name: 'Protests', i: 1 };
  return { name: 'Stable', i: 0 };
}
export const unrestLabel = (u) => unrestBand(u).name;

export function ppRate(n) {
  const pm = n.pmod || {};
  const b = unrestBand(n.unrest).i;
  const mult = b === 0 ? 1.1 : b === 1 ? 0.75 : b === 2 ? 0.6 : 0.4;
  return Math.max(0.2, (2 + (n.mod ? n.mod.pp : 0) + (pm.pp || 0)) * mult);
}

// National debt as a share of yearly GDP.
// Infrastructure makes recruiting and building cheaper (+30% = 15% cheaper).
export const devK = (n) => clamp(1 - ((n.infra || 100) - 100) * 0.005, 0.5, 1.5);
export const debtUnrest = (n) => Math.round(Math.min(20, debtRatio(n) * 12));
export const debtRatio = (n) => (n.treasury < 0 ? -n.treasury / Math.max(1, n.gdp * (n.gi || 1)) : 0);
export function creditRating(n) { const r = debtRatio(n); return r < 0.3 ? 'AAA' : r < 0.6 ? 'AA' : r < 0.9 ? 'A' : r < 1.2 ? 'BBB' : r < 1.6 ? 'BB' : 'B'; }

export function econ(n) {
  const P = S.P, G = S.G, N = S.N, NA = S.NA, SAN = S.SAN;
  const pm = n.pmod || {};
  let inc = 0, own = 0, occupiedLoss = 0, total = 0;
  for (const p of P) {
    if (p.owner === n.id) { own++; total += p.val; if (p.ctrl === n.id) inc += p.val * (1 + devBonus(p)) * (p.ruin > 0 ? 0.6 : 1) * (1 - Math.min(0.45, (p.unrest || 0) * 0.005)); else occupiedLoss += p.val; }
    else if (p.ctrl === n.id) inc += p.val * 0.3;
  }
  let san = 0;
  if (SAN) for (let i = 0; i < N; i++) if (SAN[i * N + n.id]) san += Math.min(0.12, Math.sqrt(Math.max(1, NA[i].gdp)) / 800);
  let trade = 0;
  // Trade agreements give a straight % income boost (Nicholas, 2026-12-04):
  // +5% per agreement, up to +30%.
  if (S.TRD) for (let i = 0; i < N; i++) if (S.TRD[n.id * N + i]) trade += 0.05;
  const band = unrestBand(n.unrest).i;
  const unF = 1 - n.unrest * 0.003 - (band >= 2 ? 0.1 : 0);
  n.taxBase = inc * n.gi * unF * (1 - Math.min(0.35, san));
  n.tradeD = inc * taxF(n, n.tax) * n.gi * unF * Math.min(0.30, trade) * (1 - Math.min(0.35, san));
  n.incD = inc * taxF(n, n.tax) * n.gi * unF * (1 + (n.mod ? n.mod.inc : 0) + (pm.inc || 0) + Math.min(0.30, trade)) * (1 - Math.min(0.35, san));
  let army = 0; if (G) for (const a of G.armies) if (a.o === n.id) army += a.str;
  n.army = army;
  const c = costsFor(n, n);
  n.upD = army * n.upDiv * (1 + (pm.upkeep || 0));
  n.defD = c.def; n.eduD = c.edu; n.socD = c.soc; n.infD = c.infra; n.empD = c.emp;
  let navyUp = 0;
  if (G && G.ships) for (const s of G.ships) if (s.o === n.id) navyUp += (s.up || 0) * n.upDiv;
  n.navyUp = navyUp;
  // Interest on national debt rises as the credit rating falls.
  n.debtD = n.treasury < 0 ? -n.treasury * (0.0001 + debtRatio(n) * 0.0003 + n.intr * 0.00002) : 0;
  n.costD = n.upD + n.defD + n.eduD + n.socD + n.infD + n.empD + n.debtD + navyUp;
  n.netD = n.incD - n.costD;
  n.own = own;
  const eq = eqFor(n, n);
  const wars = G ? G.wars.filter((w) => w.a === n.id || w.b === n.id).length : 0;
  // Unrest breakdown ("Why:")
  const why = [];
  const wealth = n.gpc > 30000 ? -10 : n.gpc > 12000 ? -5 : n.gpc < 3000 ? 6 : 0;
  if (wealth) why.push([wealth, wealth < 0 ? 'wealthy country' : 'poor country']);
  if (eq.growth < 0.5) why.push([Math.round(clamp((0.5 - eq.growth) * 5, 1, 15)), 'recession']);
  if (eq.jobless > 5) why.push([Math.round((eq.jobless - 5) * 1.2), 'unemployment']);
  if (eq.infl > 4) why.push([Math.round((eq.infl - 4) * 0.9), 'inflation']);
  if (eq.budgetUnrest > 0.5) why.push([Math.round(eq.budgetUnrest), 'high taxes']);
  if (eq.budgetUnrest < -0.5) why.push([Math.round(eq.budgetUnrest), 'generous budget']);
  if (n.def > 140) why.push([Math.round((n.def - 140) * 0.1), 'conscription']);
  if (occupiedLoss > 0) why.push([Math.round(occupiedLoss / Math.max(1, total) * 50), 'occupied land']);
  if (pm.unrest) why.push([Math.round(pm.unrest), 'government & cabinet']);
  if (n.facUnrest) why.push([Math.round(n.facUnrest), 'angry factions']);
  if (n.subUnrest) why.push([Math.round(n.subUnrest), 'sub-ideology']);
  const dr = debtRatio(n);
  if (dr > 0.05) why.push([Math.round(Math.min(20, dr * 12)), `national debt (${Math.round(dr * 100)}% of GDP)`]);
  if (n.angry) why.push([Math.round(n.angry), 'broken promises']);
  const warEx = (n.warEx || 0) * 0.25;
  n.why = why;
  eq.unrest = clamp(14 + why.reduce((s, w) => s + w[0], 0) + warEx + wars * 1.5, 0, 100);
  n.eq = eq;
  n.rpD = (0.8 + Math.log10(Math.max(10, gdpOf(n) || n.gdp || 10)) * 0.55) * eq.res * (n.rpBoost || 1) * (band >= 1 ? 0.9 : 1);
}

export function tickEconomy(n) {
  buildUp(n);
  econ(n);
  n.treasury += n.netD;
  n.pp += ppRate(n);
  n.rp += n.rpD * 0.5;
  const k = 0.03; // settles in a few weeks
  n.growth += (n.eq.growth - n.growth) * k;
  n.jobless = Math.max(0, n.jobless + (n.eq.jobless - n.jobless) * k);
  n.infl += (n.eq.infl - n.infl) * k;
  n.unrest += (n.eq.unrest - n.unrest) * 0.04;
  n.giftG = Math.max(0, (n.giftG || 0) * 0.985);
  n.warG = Math.max(0, (n.warG || 0) * 0.992);
  const wars = S.G.wars.some((w) => w.a === n.id || w.b === n.id);
  n.warEx = wars ? Math.min(81, (n.warEx || 0) + 0.12 * (n.gov === 'dem' ? 1.3 : 1)) : Math.max(0, (n.warEx || 0) - 0.15);
  const rate = n.growth * (ZERO ? Z.growMul : 1) / 100 / 365;
  if (Number.isFinite(rate) && rate > -0.9) n.gi *= 1 + rate;
  if (!Number.isFinite(n.gi) || n.gi <= 0) n.gi = 1;
  const popR = (n.popG || 0) / 100 / 365;
  if (Number.isFinite(popR) && popR > -0.9) n.pop *= 1 + popR;
  if (!Number.isFinite(n.pop) || n.pop < 1) n.pop = 1;
  n.gpc = gdpOf(n) * 1e6 / n.pop;
  n.daily = (n.gdp || 0) / 365;
  if (S.G.day % 7 === 0) {
    n.hist.str.push(n.army || 0);
    n.hist.man.push(readyMan(n));
    if (n.hist.str.length > 16) { n.hist.str.shift(); n.hist.man.shift(); }
  }
}

export function econRating(n) {
  let score = 0;
  const g = n.growth, inf = n.infl, j = n.jobless;
  const items = [];
  if (g >= 2.5) { score += 2; items.push(['good', 'Growing', `(${g >= 0 ? '+' : ''}${g.toFixed(1)}% growth)`]); }
  else if (g >= 0.5) { score += 1; items.push(['ok', 'Slow growth', `(+${g.toFixed(1)}% growth)`]); }
  else if (g >= -0.5) { items.push(['warn', 'Stagnating', `(${g >= 0 ? '+' : ''}${g.toFixed(1)}% growth)`]); }
  else { score -= 2; items.push(['bad', 'Recession', `(${g.toFixed(1)}% growth)`]); }
  if (inf <= 4 && inf >= 0) { score += 1; items.push(['good', 'Stable prices', `(${inf.toFixed(1)}% inflation)`]); }
  else if (inf <= 8) items.push(['warn', 'Rising prices', `(${inf.toFixed(1)}% inflation)`]);
  else { score -= 2; items.push(['bad', 'High inflation', `(${inf.toFixed(1)}% inflation)`]); }
  if (j <= 5) { score += 1; items.push(['good', 'Low unemployment', `(${j.toFixed(1)}% jobless)`]); }
  else if (j <= 8) items.push(['warn', 'Some unemployment', `(${j.toFixed(1)}% jobless)`]);
  else { score -= 1; items.push(['bad', 'High unemployment', `(${j.toFixed(1)}% jobless)`]); }
  const label = score >= 3 ? 'Booming' : score >= 1 ? 'Healthy' : score >= -1 ? 'Under pressure' : 'In crisis';
  return { label, items, cls: score >= 1 ? 'pos' : score >= -1 ? 'warn' : 'neg' };
}

// Move a province's current GDP, production and people to the winner, and give
// a short conquest growth boost. Occupation alone does not call this — peace does.
export function transferLand(p, toId) {
  if (!p || toId < 0) return 0;
  const fromId = p.owner;
  const from = S.NA[fromId], to = S.NA[toId];
  if (!to || !to.alive) return 0;
  if (fromId === toId) { p.ctrl = toId; p.occ = 0; return 0; }
  const fromCells = S.P.reduce((s, x) => s + (x.owner === fromId ? x.n : 0), 0) || 1;
  const share = p.n / fromCells;
  const chunkGdp = from && from.alive ? gdpOf(from) * share : (p.val || 0) * p.n;
  const chunkPop = from && from.alive ? (from.pop || 0) * share : 0;
  if (from && from.alive) {
    const fGi = from.gi || 1;
    from.gdp = Math.max(1, (gdpOf(from) - chunkGdp) / fGi);
    from.pop = Math.max(1000, (from.pop || 0) - chunkPop);
    from.daily = from.gdp / 365;
    from._mix = null;
  }
  const tGi = to.gi || 1;
  to.gdp = Math.max(1, (gdpOf(to) + chunkGdp) / tGi);
  to.pop = (to.pop || 0) + chunkPop;
  to.daily = to.gdp / 365;
  to._mix = null;
  to.warG = (to.warG || 0) + 0.35 + share * 3;
  // Store base (pre-growth-index) tax weight so income() can apply the winner's gi.
  p.val = (chunkGdp / tGi) / Math.max(1, p.n);
  p.owner = toId;
  p.ctrl = toId;
  p.occ = 0;
  return chunkGdp;
}
