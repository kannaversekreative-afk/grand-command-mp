import { ZERO, Z } from './config.js';
// Conventional missiles (not nukes). Launched from destroyers, submarines and air bases, within range of the launcher.
import { S } from './state.js';
import { hyp } from './util.js';
import { atWar } from './relations.js';
import { basesOf } from './airforce.js';
import { shipPos } from './navy.js';

export const MISSILE_COST = 1.2; // x recruit cost each
const RANGE = { destroyer: 260, submarine: 220, base: 380 };
export const missileRange = (n, kind) => RANGE[kind] * (1 + ((n.mod && n.mod.msl) || 0));

export function initMissiles() { for (const n of S.NA) n.missiles = n.A0 >= 40 ? 6 : n.A0 >= 12 ? 3 : 1; S.G.msl = []; }

export function launchers(o) {
  const n = S.NA[o], out = [];
  for (const b of basesOf(o)) { const p = S.P[b.pid]; out.push({ kind: 'base', x: p.cx, y: p.cy, r: missileRange(n, 'base'), label: 'Air base · ' + p.name }); }
  for (const s of S.G.ships) if (s.o === o && (s.type === 'destroyer' || s.type === 'submarine')) { const [x, y] = shipPos(s); out.push({ kind: s.type, x, y, r: missileRange(n, s.type), ship: s, label: (s.type === 'submarine' ? 'Submarine' : 'Destroyer') }); }
  return out;
}
export function launcherFor(o, pid) {
  const q = S.P[pid]; let best = null, bd = 1e18;
  for (const l of launchers(o)) { const d = hyp(l.x - q.cx, l.y - q.cy); if (d <= l.r && d < bd) { bd = d; best = l; } }
  return best;
}
export function buyMissiles(o, k) {
  const n = S.NA[o], c = n.recCost * MISSILE_COST * k * (ZERO ? Z.mslK : 1);
  n.treasury -= c; n.missiles += k; return null;
}

export function fireMissile(o, pid) {
  const n = S.NA[o], p = S.P[pid];
  if (n.missiles < 1) return 'No missiles left. Build more in Military > Air Force.';
  if (!atWar(o, p.ctrl) && !S.G.armies.some((a) => a.at === pid && atWar(a.o, o)) && !S.G.ships.some((s) => s.at === pid && atWar(s.o, o))) return 'You can only strike provinces, armies or fleets you are at war with.';
  const l = launcherFor(o, pid);
  if (!l) return 'Out of range of your destroyers, submarines and air bases.';
  n.missiles--;
  S.G.msl.push({ o, pid, x0: l.x, y0: l.y, t: 0, dur: Math.max(0.6, hyp(l.x - p.cx, l.y - p.cy) / 300) });
  return null;
}

// Impact when the missile lands.
function impact(m) {
  const G = S.G, p = S.P[m.pid];
  const foes = G.armies.filter((a) => a.at === m.pid && atWar(a.o, m.o));
  const tot = foes.reduce((s, a) => s + a.str, 0) || 1;
  const resist = 1 - (p.mslDef || 0) * 0.15;
  for (const a of foes) { const d = 2.5 * a.str / tot * resist; a.str -= d; S.NA[a.o].casualties += d; }
  for (const s of G.ships) if (s.at === m.pid && atWar(s.o, m.o)) s.hp -= 9 * resist;
  if (atWar(m.o, p.ctrl)) p.ruin = Math.max(p.ruin || 0, Math.round(30 * resist)); // damaged infrastructure: less income for a month
  S.fxList.push({ pid: m.pid, t: 0, big: 1 });
  G.armies = G.armies.filter((a) => a.str >= 0.3);
  G.ships = G.ships.filter((s) => s.hp > 0);
  if (m.o === G.me || p.owner === G.me) S.onNews && S.onNews(`Missile strike on <b>${p.name}</b> by <b style="color:${S.NA[m.o].hex}">${S.NA[m.o].name}</b>`);
}

export function moveMissiles(dd) {
  const L = S.G.msl; if (!L) return;
  for (let i = L.length - 1; i >= 0; i--) { const m = L[i]; m.t += dd / m.dur; if (m.t >= 1) { L.splice(i, 1); impact(m); } }
}

export function tickMissiles() {
  for (const p of S.P) if (p.ruin > 0) p.ruin--;
  // Missiles slowly restock with the defence budget.
  for (const n of S.NA) if (n.alive && S.G.day % 30 === 0 && n.missiles < 20 && n.def >= 100) n.missiles += 1;
}

export function aiMissiles(n, wars) {
  if (!wars.length || n.missiles < 1 || S.R() > 0.25) return;
  const foes = wars.map((w) => (w.a === n.id ? w.b : w.a));
  const t = new Map();
  for (const a of S.G.armies) if (foes.includes(a.o)) t.set(a.at, (t.get(a.at) || 0) + a.str);
  const list = [...t.entries()].filter(([, s]) => s >= 4).sort((a, b) => b[1] - a[1]);
  for (const [pid] of list) if (launcherFor(n.id, pid)) { fireMissile(n.id, pid); return; }
}
