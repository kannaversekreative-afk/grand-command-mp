// Province development and defences, plus the starting "already bubbled up" levels.
import { S } from './state.js';
import { clamp, hash } from './util.js';

export const DEV_MAX = 10, FORT_MAX = 3, COAST_MAX = 2, MSL_MAX = 3;
export const devBonus = (p) => Math.max(0, (p.dev || 0) - 1) * 0.1; // level 7 → +60% tax income

export function initDev() {
  for (const n of S.NA) {
    if (!n.alive) continue;
    const provs = S.P.filter((p) => p.c === n.id);
    if (!provs.length) continue;
    const totN = provs.reduce((s, p) => s + p.n, 0) || 1;
    // Rich, populous countries start more developed; poor ones stay low.
    const g = Math.log10(Math.max(400, n.gpc || 3000));
    const base = clamp((g - 3.2) * 2.2 + (n.pop > 8e7 ? 0.6 : 0), 0.4, 6.2);
    const ranked = provs.slice().sort((a, b) => b.n - a.n);
    provs.forEach((p) => {
      const share = p.n / totN;
      const rank = ranked.indexOf(p);
      const cap = p.cap || p.id === n.cap ? 2.2 : 0;
      const sprawl = (hash(n.name + p.id + 'dv') - 0.5) * 1.8;
      const core = rank === 0 ? 1.6 : rank < Math.max(1, provs.length * 0.25) ? 0.8 : rank > provs.length * 0.7 ? -1.4 : 0;
      p.dev = clamp(Math.round(base + cap + core + share * 4 + sprawl), 0, DEV_MAX);
      p.fort = p.cap ? (n.gpc > 15000 ? 1 : 0) : 0;
      p.coastDef = 0; p.mslDef = 0;
    });
  }
}

export function devCost(n, p) {
  return n.daily * 0.8 * (1 + (p.dev || 0) * 0.55) * (1 - ((n.infra || 100) - 100) * 0.004);
}
export function devAllCost(n) {
  return S.P.filter((p) => p.owner === n.id && p.ctrl === n.id && (p.dev || 0) < DEV_MAX).reduce((s, p) => s + devCost(n, p), 0);
}
export function fortCost(n, p) { return n.daily * 1.1 * (1 + (p.fort || 0)); }
export function coastCost(n, p) { return n.daily * 1.3 * (1 + (p.coastDef || 0)); }
export function mslDefCost(n, p) { return n.daily * 1.4 * (1 + (p.mslDef || 0)); }

export function develop(n, p) {
  if ((p.dev || 0) >= DEV_MAX) return 'Fully developed.';
  if (p.owner !== n.id || p.ctrl !== n.id) return 'You do not control this province.';
  n.treasury -= devCost(n, p);
  p.dev = (p.dev || 0) + 1;
  return null;
}
export function developAll(n) {
  const list = S.P.filter((p) => p.owner === n.id && p.ctrl === n.id && (p.dev || 0) < DEV_MAX);
  if (!list.length) return 'Every province is fully developed.';
  for (const p of list) { n.treasury -= devCost(n, p); p.dev = (p.dev || 0) + 1; }
  return null;
}
export function buildFort(n, p) {
  if ((p.fort || 0) >= FORT_MAX) return 'Fort is fully built.';
  n.treasury -= fortCost(n, p); p.fort = (p.fort || 0) + 1; return null;
}
export function buildCoast(n, p) {
  if (!p.port && !p.coast) return 'No coast here.';
  if ((p.coastDef || 0) >= COAST_MAX) return 'Coastal defences are complete.';
  n.treasury -= coastCost(n, p); p.coastDef = (p.coastDef || 0) + 1; return null;
}
export function buildMslDef(n, p) {
  if ((p.mslDef || 0) >= MSL_MAX) return 'Missile defence is complete.';
  n.treasury -= mslDefCost(n, p); p.mslDef = (p.mslDef || 0) + 1; return null;
}
export function provPop(p) {
  const n = S.NA[p.owner]; if (!n) return 0;
  const tot = S.P.filter((x) => x.owner === p.owner).reduce((s, x) => s + x.n, 0) || 1;
  return n.pop * p.n / tot;
}
export function provGdp(p) {
  const n = S.NA[p.owner]; if (!n) return 0;
  const tot = S.P.filter((x) => x.owner === p.owner).reduce((s, x) => s + x.n, 0) || 1;
  return n.gdp * (n.gi || 1) * p.n / tot * (1 + devBonus(p));
}
