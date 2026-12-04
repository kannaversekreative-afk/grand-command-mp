// Save / load the whole game to localStorage, plus the local leaderboard.
import { S } from './state.js';
import { dateStr } from './sim.js';
import { initDev } from './build.js';

import { PFX } from './config.js';
const KEY = PFX + '_save_v6', LB = PFX + '_lb_v6';
const enc = (k, v) => (v instanceof Set ? { __s: [...v] } : ArrayBuffer.isView(v) ? Array.from(v) : v);
const dec = (k, v) => (v && typeof v === 'object' && v.__s ? new Set(v.__s) : v);

export function hasSave() {
  try { const m = JSON.parse(localStorage.getItem(KEY + '_m') || 'null'); return m; } catch (e) { return null; }
}
export function saveGame() {
  const G = S.G;
  if (!G || G.phase !== 'play' || G.over || G.me < 0 || !S.NA[G.me].alive) return false;
  const g = { ...G, selA: null, sel: null, selShip: null, mode: null, pdirty: null, pending: [], flash: [] };
  const NA = S.NA.map((n) => { const o = {}; for (const k in n) if (k[0] !== '_') o[k] = n[k]; return o; });
  const data = {
    v: 6, me: G.me, G: g, NA,
    P: S.P.map((p) => [p.owner, p.ctrl, p.occ, p.prog, p.progBy, p.fall, p.ruin || 0, p.dev || 0, p.fort || 0, p.coastDef || 0, p.mslDef || 0, p.unrest || 0]),
    ATW: S.ATW, NAP: S.NAP, TRD: S.TRD, SAN: S.SAN, OP: S.OP,
    ALS: S.ALS.map((a) => ({ name: a.name, members: [...a.members] })),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(data, enc));
    localStorage.setItem(KEY + '_m', JSON.stringify({ name: S.NA[G.me].name, date: dateStr(G.day), at: Date.now() }));
    recordScore();
    return true;
  } catch (e) { return false; }
}
export function readSave() {
  try { const d = JSON.parse(localStorage.getItem(KEY), dec); return d && d.v === 6 ? d : null; } catch (e) { return null; }
}
// Apply a save on top of a fresh newGame(me) so canvases and lookups already exist.
export function applySave(d) {
  if (!d || d.v !== 6) return false;
  Object.assign(S.G, d.G);
  d.NA.forEach((o, i) => { if (S.NA[i]) Object.assign(S.NA[i], o); });
  d.P.forEach((a, i) => { const p = S.P[i]; if (!p) return; [p.owner, p.ctrl, p.occ, p.prog, p.progBy, p.fall, p.ruin] = a; p.dev = a[7] || 0; p.fort = a[8] || 0; p.coastDef = a[9] || 0; p.mslDef = a[10] || 0; p.unrest = a[11] || 0; });
  if (!d.P.some((a) => a[7] != null)) initDev();
  for (const k of ['ATW', 'NAP', 'TRD', 'SAN', 'OP']) if (d[k] && S[k]) S[k].set(d[k]);
  S.ALS = d.ALS.map((a) => ({ name: a.name, members: new Set(a.members) }));
}
export function wipeSave() { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '_m'); }

// Leaderboard: best run per nation on this device.
export function scoreOf() {
  const G = S.G, n = S.NA[G.me];
  const prov = S.P.filter((p) => p.owner === G.me).length;
  return { name: n.name, hex: n.hex, prov, pct: Math.round(prov / S.P.length * 1000) / 10, gdp: Math.round(n.gdp * n.gi), day: G.day, date: dateStr(G.day), at: Date.now(), score: Math.round(prov * 10 + Math.sqrt(Math.max(1, n.gdp * n.gi)) + G.day * 0.2) };
}
export function recordScore() {
  const s = scoreOf(), l = leaderboard().filter((x) => x.name !== s.name || x.score > s.score);
  if (!l.some((x) => x.name === s.name)) l.push(s);
  l.sort((a, b) => b.score - a.score);
  localStorage.setItem(LB, JSON.stringify(l.slice(0, 20)));
}
export function leaderboard() { try { return JSON.parse(localStorage.getItem(LB) || '[]'); } catch (e) { return []; } }
