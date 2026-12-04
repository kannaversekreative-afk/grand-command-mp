import { ZERO, Z } from './config.js';
// Warships, carriers, submarines and transports.
import { S } from './state.js';
import { SHIPS } from './catalog.js';
import { hyp, lerp, th } from './util.js';
import { allied, atWar } from './relations.js';
import { SFX } from './util.js';
import { addTroops, armyStrAt, canEnter } from './military.js';

export { SHIPS };

export function shipDef(type) { return SHIPS[type]; }

export function spawnShip(o, at, type) {
  const d = SHIPS[type];
  const s = { id: S.G.sid++, o, type, at, path: [], p: 0, hp: d.hp, max: d.hp, cargo: [], strikeCd: 0, up: d.up, fight: 0, stealth: d.stealth || 0 };
  S.G.ships.push(s);
  return s;
}

export function buildShip(o, at, type) {
  const n = S.NA[o], p = S.P[at], d = SHIPS[type];
  if (!d || !p.port || p.ctrl !== o) return false;
  const cost = d.cost * n.recCost * (ZERO ? Z.shipK : 1);
  n.treasury -= cost;
  spawnShip(o, at, type);
  return true;
}

export function shipCost(o, type) { return SHIPS[type].cost * S.NA[o].recCost * (ZERO ? Z.shipK : 1); }

function seaEdges(pid) {
  const p = S.P[pid];
  const out = new Set([...p.sea]);
  for (const q of p.nb) if (S.P[q].coast || S.P[q].port || S.P[q].sea.length) out.add(q);
  if (p.coast || p.port) out.add(pid);
  return [...out];
}

export function canShipEnter(o, q) {
  const c = S.P[q].ctrl;
  if (!S.P[q].coast && !S.P[q].port && !S.P[q].sea.length) return false;
  return allied(o, c) || atWar(o, c) || S.P[q].sea.length > 0;
}

export const NAV_RANGE0 = 700;
export const navRange = (n) => (n.mod && n.mod.nrange >= 50 ? Infinity : NAV_RANGE0 * (1 + ((n.mod && n.mod.nrange) || 0)));
// Can a fleet of `o` operate at province q (within range of one of its ports)?
export function inNavRange(o, q, ports) {
  const r = navRange(S.NA[o]); if (r === Infinity) return true;
  const P = S.P[q]; ports = ports || S.P.filter((p) => p.ctrl === o && p.port);
  return ports.some((p) => hyp(p.cx - P.cx, p.cy - P.cy) <= r);
}
function seaDijk(o, from, target) {
  const ports = S.P.filter((p) => p.ctrl === o && p.port);
  const NP = S.P.length, dist = new Float64Array(NP).fill(1e18), prev = new Int32Array(NP).fill(-1);
  dist[from] = 0;
  const hk = [], hv = [];
  const push = (k, v) => { let i = hk.length; hk.push(k); hv.push(v); while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
  const pop = () => { const k = hk[0], v = hv[0], lk = hk.pop(), lv = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { let l = i * 2 + 1, r = l + 1, m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } } return [k, v]; };
  push(0, from);
  while (hk.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === target) break;
    for (const v of seaEdges(u)) {
      if (v === u) continue;
      if (!canShipEnter(o, v)) continue;
      if (!inNavRange(o, v, ports)) continue;
      const A = S.P[u], B = S.P[v];
      const nd = d + hyp(A.cx - B.cx, A.cy - B.cy);
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push(nd, v); }
    }
  }
  return { dist, prev };
}

export function findShipPath(o, from, to) {
  if (from === to) return [];
  const { prev } = seaDijk(o, from, to);
  if (prev[to] < 0) return null;
  const path = []; let c = to;
  while (c !== from) { path.push(c); c = prev[c]; }
  return path.reverse();
}

export function orderShip(s, to) {
  const path = findShipPath(s.o, s.at, to);
  if (!path) return false;
  s.path = path; s.p = 0;
  return true;
}

export function shipPos(s) {
  const A = S.P[s.at];
  if (s.path.length && s.p > 0) { const B = S.P[s.path[0]]; return [lerp(A.cx, B.cx, s.p), lerp(A.cy, B.cy, s.p)]; }
  // Offset slightly off the coast so ships sit on the water.
  const a = ((s.id * 1.7) % (Math.PI * 2));
  const off = s.type === 'submarine' ? 7 : 10;
  return [A.cx + Math.cos(a) * off, A.cy + Math.sin(a) * off];
}

export function moveShips(dd) {
  for (const s of S.G.ships) {
    if (!s.path.length) continue;
    const nxt = s.path[0], A = S.P[s.at], B = S.P[nxt];
    const len = hyp(A.cx - B.cx, A.cy - B.cy) || 1;
    const spd = SHIPS[s.type].spd * (1 + S.NA[s.o].mod.sea) * 28;
    s.p += spd * dd / len;
    if (s.p >= 1) {
      s.at = nxt; s.p = 0; s.path.shift();
      if (!canShipEnter(s.o, nxt)) s.path = [];
      if (!s.path.length && s.cargo && s.cargo.length && atWar(s.o, S.P[s.at].ctrl)) unloadShip(s);
    }
  }
}

export function loadArmy(ship, army) {
  if (ship.type !== 'transport' || army.o !== ship.o || army.at !== ship.at) return false;
  const room = SHIPS.transport.cargo - ship.cargo.reduce((s, a) => s + a.str, 0);
  if (room < 0.5) return false;
  const take = Math.min(army.str, room);
  army.str -= take;
  ship.cargo.push({ str: take, o: army.o });
  if (army.str < 0.3) S.G.armies = S.G.armies.filter((a) => a !== army);
  return true;
}

export function unloadShip(ship) {
  if (!ship.cargo.length) return false;
  const p = S.P[ship.at];
  if (!(p.coast || p.port)) return false;
  if (!canEnter(ship.o, ship.at)) return false;
  for (const c of ship.cargo) addTroops(c.o, ship.at, c.str);
  ship.cargo = [];
  return true;
}

export function carrierStrike(ship, pid) {
  if (ship.type !== 'carrier' || ship.strikeCd > 0) return false;
  const A = S.P[ship.at], B = S.P[pid];
  if (hyp(A.cx - B.cx, A.cy - B.cy) > 90) return false;
  if (!atWar(ship.o, B.ctrl)) return false;
  const dmg = 2.2 * (0.8 + S.R() * 0.4);
  for (const a of S.G.armies) {
    if (a.at !== pid || !atWar(ship.o, a.o)) continue;
    const lost = Math.min(a.str, dmg);
    a.str -= lost; S.NA[a.o].casualties += lost;
  }
  S.G.armies = S.G.armies.filter((a) => a.str >= 0.3);
  ship.strikeCd = 4;
  S.fxList.push({ pid, t: 0, big: 1, air: 1 });
  if (ship.o === S.G.me && th('st', 300)) SFX.boom();
  return true;
}

export function seaCombat() {
  const by = new Map();
  for (const s of S.G.ships) {
    if (s.path.length && s.p > 0) continue;
    (by.get(s.at) || by.set(s.at, []).get(s.at)).push(s);
  }
  const dmg = new Map();
  for (const [, list] of by) {
    if (new Set(list.map((s) => s.o)).size < 2) continue;
    for (const a of list) {
      const foes = list.filter((b) => b.o !== a.o && atWar(a.o, b.o));
      if (!foes.length) continue;
      // Subs are hard to see unless a destroyer is present.
      const seen = foes.filter((b) => b.type !== 'submarine' || a.type === 'destroyer' || a.type === 'submarine');
      const targets = seen.length ? seen : foes.filter((b) => b.type !== 'submarine');
      if (!targets.length) continue;
      const tot = targets.reduce((s, b) => s + b.hp, 0) || 1;
      const atk = SHIPS[a.type].atk * (0.7 + S.R() * 0.6);
      for (const b of targets) {
        let hit = atk * (b.hp / tot);
        if (a.type === 'submarine' && (b.type === 'transport' || b.type === 'carrier')) hit *= 1.6;
        if (a.type === 'destroyer' && b.type === 'submarine') hit *= 1.5;
        dmg.set(b, (dmg.get(b) || 0) + hit);
      }
      a.fight = 1;
    }
  }
  for (const [b, d] of dmg) {
    b.hp -= d;
    if (b.hp <= 0 && b.cargo.length) {
      // Troops on a sunk transport are lost.
      S.NA[b.o].casualties += b.cargo.reduce((s, c) => s + c.str, 0);
      b.cargo = [];
    }
    S.fxList.push({ pid: b.at, t: 0, big: b.hp <= 0 ? 1 : 0, sea: 1 });
  }
  const sunk = S.G.ships.filter((s) => s.hp <= 0);
  if (sunk.length) {
    for (const s of sunk) if (s.o === S.G.me || S.P[s.at].ctrl === S.G.me) S.onNews && S.onNews(`A ${SHIPS[s.type].name.toLowerCase()} of <b style="color:${S.NA[s.o].hex}">${S.NA[s.o].name}</b> was sunk`);
    if (sunk.some((s) => s.o === S.G.me) && th('sk', 400)) SFX.boom();
  }
  S.G.ships = S.G.ships.filter((s) => s.hp > 0);
  for (const s of S.G.ships) { if (s.fight > 0) s.fight--; if (s.strikeCd > 0) s.strikeCd--; }
}

export function shipsAt(pid) { return S.G.ships.filter((s) => s.at === pid); }
export function myShips(o, type) { return S.G.ships.filter((s) => s.o === o && (!type || s.type === type)); }

export function portsOf(o) { return S.P.filter((p) => p.ctrl === o && p.port); }

// Seed a starting fleet at each nation's first port.
export function seedNavies() {
  S.G.sid = S.G.sid || 1;
  S.G.ships = S.G.ships || [];
  for (const n of S.NA) {
    if (!n.alive) continue;
    const ports = portsOf(n.id);
    if (!ports.length) continue;
    // Keep starting fleets small so the map stays readable on a phone.
    let nDes = 1, nSub = 0, nTr = 1, nCv = 0;
    if (n.gdp >= 250000) { nDes = 2; nSub = 1; nTr = 1; }
    if (n.gdp >= 800000) { nDes = 2; nSub = 1; nTr = 1; }
    if (n.gdp >= 1500000) { nDes = 3; nSub = 1; nTr = 2; nCv = 1; }
    if (n.gdp >= 4000000) { nDes = 3; nSub = 2; nTr = 2; nCv = 1; }
    for (let i = 0; i < nDes; i++) spawnShip(n.id, ports[i % ports.length].id, 'destroyer');
    for (let i = 0; i < nSub; i++) spawnShip(n.id, ports[i % ports.length].id, 'submarine');
    for (let i = 0; i < nTr; i++) spawnShip(n.id, ports[i % ports.length].id, 'transport');
    if (nCv) spawnShip(n.id, ports[0].id, 'carrier');
  }
}
