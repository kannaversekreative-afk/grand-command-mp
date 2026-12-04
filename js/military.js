import { devK } from './economy.js';
// Armies: pathfinding, movement, land combat, occupation.
import { airBonus } from './airforce.js';
import { S, CELL } from './state.js';
import { hyp, lerp, th } from './util.js';
import { TERR_MOD } from './catalog.js';
import { allied, atWar } from './relations.js';
import { declareWar } from './diplomacy.js';

// Auto-attack (Nicholas, 2026-12-04): ordering an army into a province held by
// a non-allied nation declares war on the holder, so the army fights and
// occupation flips the province as it is held. No separate war step needed.
export function autoWar(o, pid) {
  const p = S.P[pid]; if (!p) return;
  const c = p.ctrl;
  if (c == null || c < 0 || c === o || allied(o, c) || atWar(o, c)) return;
  if (!S.NA[c] || !S.NA[c].alive) return;
  declareWar(o, c, false, null, { reason: '— invasion' });
}
import { SFX } from './util.js';

export function armyStr(o) { let s = 0; for (const a of S.G.armies) if (a.o === o) s += a.str; return s; }
export const armyStrAt = (pid) => { let s = 0; for (const a of S.G.armies) if (a.at === pid) s += a.str; return s; };
export const alliesStr = (b) => {
  let s = 0; if (S.NA[b].al < 0) return 0;
  for (const m of S.ALS[S.NA[b].al].members) if (m !== b) s += armyStr(m) * 0.5;
  return s;
};

export function spawn(o, at, str) {
  const a = { id: S.G.aid++, o, str, at, path: [], p: 0, fight: 0 };
  S.G.armies.push(a);
  return a;
}
export function addTroops(o, at, str) {
  const ex = S.G.armies.find((a) => a.o === o && a.at === at && !a.path.length);
  if (ex) ex.str += str; else spawn(o, at, str);
}
export function recruit(o, at, str) {
  const n = S.NA[o], p = S.P[at];
  if (p.ctrl !== o || p.owner !== o) return false;
  const cost = str * n.recCost * devK(n);
  n.treasury -= cost;
  addTroops(o, at, str);
  return true;
}

export function canEnter(o, q) {
  const c = S.P[q].ctrl, ow = S.P[q].owner;
  return allied(o, c) || atWar(o, c) || allied(o, ow) || atWar(o, ow);
}

function edgeCost(a, b) {
  const A = S.P[a], B = S.P[b], d = hyp(A.cx - B.cx, A.cy - B.cy);
  if (A.sea.includes(b)) return d * 1.4 * (B.port ? 0.85 : 1.05);
  return d * (1 + (TERR_MOD[B.terr] || 0));
}

function dijk(o, from, maxD, target, seaOnly) {
  const NP = S.P.length, dist = new Float64Array(NP).fill(1e18), prev = new Int32Array(NP).fill(-1);
  dist[from] = 0;
  const hk = [], hv = [];
  const push = (k, v) => { let i = hk.length; hk.push(k); hv.push(v); while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
  const pop = () => { const k = hk[0], v = hv[0], lk = hk.pop(), lv = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { let l = i * 2 + 1, r = l + 1, m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } } return [k, v]; };
  push(0, from);
  while (hk.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === target || d > maxD) break;
    const U = S.P[u];
    const edges = seaOnly ? [...U.sea, ...U.nb.filter((v) => S.P[v].coast || S.P[v].sea.length)] : [...U.nb, ...U.sea];
    for (const v of edges) {
      // Auto-attack routing (Nicholas, 2026-12-04): an army may path through
      // a non-allied nation's land — entering declares war (autoWar on
      // arrival) and the army fights for it. Hostile transit costs extra so
      // friendly routes still win when they exist.
      let hostile = false;
      if (!canEnter(o, v)) {
        const c = S.P[v].ctrl;
        if (c == null || c < 0 || c === o || allied(o, c) || !S.NA[c] || !S.NA[c].alive) continue;
        hostile = true;
      }
      if (seaOnly && !(S.P[v].coast || S.P[v].sea.length)) continue;
      const nd = d + edgeCost(u, v) * (hostile ? 3 : 1);
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push(nd, v); }
    }
  }
  return { dist, prev };
}

export function findPath(o, from, to, seaOnly = false) {
  if (from === to) return [];
  const { prev } = dijk(o, from, 1e18, to, seaOnly);
  if (prev[to] < 0) return null;
  const path = []; let c = to;
  while (c !== from) { path.push(c); c = prev[c]; }
  return path.reverse();
}
export const dijkstraAll = (o, from, maxD, seaOnly) => dijk(o, from, maxD, -1, seaOnly);
export function pathTo(prev, from, to) {
  const path = []; let c = to;
  while (c !== from && c >= 0) { path.push(c); c = prev[c]; }
  return path.reverse();
}

export function orderMove(a, to, seaOnly = false) {
  autoWar(a.o, to);
  const path = findPath(a.o, a.at, to, seaOnly);
  if (!path) return false;
  if (a.path.length && a.p > 0) {
    const nxt = a.path[0];
    const np = findPath(a.o, nxt, to, seaOnly);
    a.path = np ? [nxt].concat(np) : [nxt];
  } else { a.path = path; a.p = 0; }
  a.dest = to;
  a.fight = 0;
  return true;
}

function armySpeed(a, sea) {
  const m = S.NA[a.o].mod;
  return 34 * (1 + m.spd) * (sea ? (0.85 + m.sea) : 1) * (1 + S.NA[a.o].infra * 0.001);
}

export function moveArmies(dd) {
  const G = S.G, P = S.P;
  for (const a of G.armies) {
    // Auto-attack march (Nicholas, 2026-12-04): an army with a destination
    // keeps advancing to it — after winning a battle en route it re-paths
    // instead of stopping where the fight was.
    if (!a.path.length && a.dest != null && a.at !== a.dest) {
      const foeHere = G.armies.some((b) => b.at === a.at && b.o !== a.o && atWar(a.o, b.o));
      if (!foeHere) { autoWar(a.o, a.dest); const np = findPath(a.o, a.at, a.dest); if (np) { a.path = np; a.p = 0; } else a.dest = null; }
    }
    if (a.dest != null && a.at === a.dest) a.dest = null;
    if (!a.path.length) continue;
    const nxt = a.path[0], A = P[a.at], B = P[nxt];
    const sea = A.sea.includes(nxt);
    const len = edgeCost(a.at, nxt) / (sea ? 1.4 : 1) || 1;
    a.p += armySpeed(a, sea) * dd / len;
    if (a.p >= 1) {
      a.at = nxt; a.p = 0; a.path.shift();
      autoWar(a.o, nxt);
      if (!canEnter(a.o, nxt)) a.path = [];
      else if (G.armies.some((b) => b.at === nxt && b.o !== a.o && atWar(a.o, b.o))) a.path = [];
      if (a.o === G.me && !a.path.length && th('arr', 200)) SFX.cap();
    }
  }
}

export function fxHit(pid, big) { S.fxList.push({ pid, t: 0, big: big ? 1 : 0 }); }

export function setCtrl(p, who) {
  const prev = p.ctrl, G = S.G, NA = S.NA, me = G.me;
  if (p.owner !== who && NA[p.owner]) { const O = NA[p.owner]; O.grudge = O.grudge || {}; O.grudge[who] = Math.min(100, (O.grudge[who] || 0) + 8); }
  p.ctrl = who; p.occ = p.owner !== who ? 1 : 0;
  if (p.owner !== who) p.unrest = Math.max(p.unrest || 0, 45);
  else p.unrest = Math.max(0, (p.unrest || 0) * 0.4);
  G.dirty = true; G.fdirty = true; G.labelsDirty = true;
  G.pdirty = G.pdirty || new Set(); G.pdirty.add(p.id);
  if (who === me && p.owner !== me) G.stats.captured++;
  if (prev === me && p.owner === me) G.stats.lost++;
  if (p.cap || who === me || p.owner === me || prev === me) {
    S.onNews && S.onNews(`<b style="color:${NA[who].hex}">${NA[who].name}</b> ${p.owner === who ? 'liberated' : 'captured'} <b>${p.name}</b>${p.cap ? ' (capital)' : ''}`);
  }
  if (who === me || p.owner === me) SFX.cap();
  if (p.cap && G.day > 80 && S.R() < 0.04) { p.fall = 20 + ((S.R() * 20) | 0); G.labelsDirty = true; }
  fxHit(p.id, 1);
}

export function combat() {
  const G = S.G, P = S.P, NA = S.NA, R = S.R;
  const byP = new Map();
  for (const a of G.armies) { if (a.p > 0 && a.path.length) continue; (byP.get(a.at) || byP.set(a.at, []).get(a.at)).push(a); }
  const dmg = new Map();
  for (const [pid, list] of byP) {
    if (list.length < 2) continue;
    if (new Set(list.map((a) => a.o)).size < 2) continue;
    const p = P[pid];
    for (const a of list) {
      const foes = list.filter((b) => b.o !== a.o && atWar(a.o, b.o));
      if (!foes.length) continue;
      const tot = foes.reduce((s, b) => s + b.str, 0);
      const m = NA[a.o].mod;
      const isDef = allied(a.o, p.ctrl) || allied(a.o, p.owner);
      const base = a.str * 0.12 * (1 + m.atk + airBonus(a.o, pid)) * (0.75 + R() * 0.5);
      for (const b of foes) {
        const mb = NA[b.o].mod, share = b.str / tot;
        const hold = allied(b.o, p.ctrl) ? (p.fort || 0) * 0.08 + (p.coastDef || 0) * 0.1 : 0;
        const dm = base * share * (isDef ? 1.1 : 1) / (1 + (allied(b.o, p.ctrl) ? mb.def + 0.15 : mb.def) + hold);
        dmg.set(b, (dmg.get(b) || 0) + dm);
      }
      a.fight = 1;
    }
  }
  // Port garrisons (Nicholas, 2026-12-04): ports hold a standing defense
  // force. Attackers at a port province take garrison fire every tick;
  // the garrison does not need a field army present to fight.
  for (const [pid, list] of byP) {
    const p = P[pid];
    if (!p.port) continue;
    const garr = 35 + (p.fort || 0) * 10;
    for (const a of list) {
      if (!atWar(a.o, p.ctrl) || allied(a.o, p.ctrl)) continue;
      const dm = garr * 0.10 * (0.75 + R() * 0.5);
      dmg.set(a, (dmg.get(a) || 0) + dm);
      a.fight = 1;
    }
  }
  for (const [b, d] of dmg) {
    const lost = Math.min(b.str, d); b.str -= d; NA[b.o].casualties += lost;
    for (const w of G.wars) { if (w.a === b.o) w.cas.a += lost; if (w.b === b.o) w.cas.b += lost; }
    fxHit(b.at);
  }
  G.armies = G.armies.filter((a) => a.str >= 0.3);
  for (const a of G.armies) if (a.fight > 0) a.fight--;
  if (dmg.size && G.me != null && G.armies.some((a) => a.o === G.me && a.fight > 0) && th('bt', 500)) SFX.boom();
}

export function occupy() {
  const G = S.G, P = S.P;
  const byP = new Map();
  for (const a of G.armies) { if (a.path.length) continue; autoWar(a.o, a.at); (byP.get(a.at) || byP.set(a.at, []).get(a.at)).push(a); }
  for (const p of P) {
    const list = byP.get(p.id) || [];
    if (!list.length) { p.prog = Math.max(0, (p.prog || 0) - 1); continue; }
    const os = [...new Set(list.map((a) => a.o))];
    const friendlyCtrl = os.find((o) => allied(o, p.ctrl));
    const hostile = os.filter((o) => atWar(o, p.ctrl) && !os.some((x) => allied(x, p.ctrl)));
    if (hostile.length && !friendlyCtrl) {
      const who = hostile.sort((a, b) => list.filter((x) => x.o === b).reduce((s, x) => s + x.str, 0) - list.filter((x) => x.o === a).reduce((s, x) => s + x.str, 0))[0];
      const whoStr = list.filter((x) => x.o === who).reduce((s, x) => s + x.str, 0);
      const garr = p.port ? 35 + (p.fort || 0) * 10 : 0; // port garrison must be beaten to take the province
      if (whoStr > garr && !list.some((a) => a.o !== who && atWar(a.o, who))) {
        p.prog = (p.prog || 0) + 1; p.progBy = who;
        if (p.prog >= 3) { setCtrl(p, allied(who, p.owner) ? p.owner : who); p.prog = 0; }
      }
    } else if (friendlyCtrl != null && p.ctrl !== p.owner && allied(friendlyCtrl, p.owner) && !list.some((a) => atWar(a.o, friendlyCtrl))) {
      p.prog = (p.prog || 0) + 1;
      if (p.prog >= 2) { setCtrl(p, p.owner); p.prog = 0; }
    } else p.prog = Math.max(0, (p.prog || 0) - 1);
  }
}

export function armyPos(a) {
  const A = S.P[a.at];
  if (a.path.length && a.p > 0) { const B = S.P[a.path[0]]; return [lerp(A.cx, B.cx, a.p), lerp(A.cy, B.cy, a.p)]; }
  return [A.cx, A.cy];
}
