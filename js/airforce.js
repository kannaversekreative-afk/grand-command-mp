import { ZERO, Z } from './config.js';
import { devK } from './economy.js';
// Air force: air bases (home and hosted abroad), air wings, air support and air strikes.
import { S } from './state.js';
import { hyp, clamp } from './util.js';
import { allied, atWar } from './relations.js';

export const AIR_RANGE0 = 300;           // world units from an air base
export const WING_COST = 3;              // x recruit cost
export const BASE_PP = 30;               // political power to ask for a foreign base
export const airRange = (n) => AIR_RANGE0 * (1 + ((n.mod && n.mod.air) || 0));

// ---- bases ----
export function initAir() {
  const G = S.G;
  G.wings = []; G.wid = 1; G.hosts = []; G.airMode = null;
  for (const n of S.NA) {
    n.homeBases = [];
    if (!n.alive || n.cap < 0) continue;
    n.homeBases.push(n.cap);
    // A second home airfield in the largest other province for big countries.
    const own = S.P.filter((p) => p.c === n.id && p.id !== n.cap).sort((a, b) => b.n - a.n);
    if (own.length && n.A0 >= 25) n.homeBases.push(own[Math.floor(own.length / 2)].id);
    const k = n.A0 >= 100 ? 2 : n.A0 >= 30 ? 1 : 0;
    for (let i = 0; i < (ZERO ? 0 : k); i++) spawnWing(n.id, n.homeBases[i % n.homeBases.length], 4 + Math.min(6, n.A0 / 30));
  }
}

export function basesOf(o) {
  const out = [];
  for (const b of S.NA[o].homeBases || []) if (S.P[b].ctrl === o) out.push({ pid: b, host: o });
  for (const h of S.G.hosts) if (h.o === o && S.P[h.pid].ctrl === h.host && !atWar(o, h.host)) out.push({ pid: h.pid, host: h.host });
  return out;
}
export function inAirRange(o, pid) {
  const r = airRange(S.NA[o]), q = S.P[pid];
  return basesOf(o).some((b) => hyp(S.P[b.pid].cx - q.cx, S.P[b.pid].cy - q.cy) <= r);
}
function nearestBase(o, pid) {
  const q = S.P[pid]; let best = null, bd = 1e18;
  for (const b of basesOf(o)) { const d = hyp(S.P[b.pid].cx - q.cx, S.P[b.pid].cy - q.cy); if (d < bd) { bd = d; best = b; } }
  return best ? { ...best, d: bd } : null;
}

export function buildAirBase(o, pid) {
  const n = S.NA[o], p = S.P[pid];
  if (p.owner !== o || p.ctrl !== o) return 'Build air bases in provinces you own and control.';
  if (n.homeBases.includes(pid)) return 'There is already an air base here.';
  const cost = n.recCost * 6 * devK(n);
  n.treasury -= cost; n.homeBases.push(pid); return null;
}

// Will `host` let `o` put an air base on its soil?
export function hostChance(o, host) {
  const A = S.NA[o], H = S.NA[host], N = S.N;
  if (atWar(o, host)) return 0;
  let s = 20 + (S.OP[host * N + o] || 0) * 0.6 + (allied(o, host) ? 45 : 0) + (A.gov === H.gov ? 10 : 0);
  s += Math.min(20, Math.sqrt(Math.max(1, A.gdp)) / Math.sqrt(Math.max(1, H.gdp)) * 6); // a richer power can pay its way in
  if (G_atWarWithAllyOf(o, host)) s -= 30;
  return clamp(Math.round(s), 0, 95);
}
function G_atWarWithAllyOf(o, host) { return S.G.wars.some((w) => (w.a === o || w.b === o) && allied(host, w.a === o ? w.b : w.a)); }

export function requestBase(o, host, pid) {
  const n = S.NA[o];
  if (host === o) return 'That is your own country.';
  if (S.G.hosts.some((h) => h.o === o && h.host === host)) return `You already have a base in ${S.NA[host].name}.`;
  if (n.pp < BASE_PP) return `Needs ${BASE_PP} PP.`;
  n.pp -= BASE_PP;
  const ch = hostChance(o, host);
  if (S.R() * 100 >= ch) { S.OP[host * S.N + o] -= 3; return `${S.NA[host].name} refused (${ch}% chance).`; }
  const H = S.NA[host];
  const at = pid != null && S.P[pid].ctrl === host ? pid : (H.cap >= 0 && S.P[H.cap].ctrl === host ? H.cap : (S.P.find((p) => p.ctrl === host) || {}).id);
  if (at == null) return 'They have nowhere to put it.';
  S.G.hosts.push({ o, host, pid: at, day: S.G.day });
  S.OP[host * S.N + o] += 4;
  S.onNews && S.onNews(`<b style="color:${H.hex}">${H.name}</b> lets <b style="color:${n.hex}">${n.name}</b> open an air base`);
  return null;
}
export function closeBase(o, host) { S.G.hosts = S.G.hosts.filter((h) => !(h.o === o && h.host === host)); }

// ---- wings ----
export function spawnWing(o, base, str) {
  const p = S.P[base];
  const w = { id: S.G.wid++, o, base, str, max: str, x: p.cx, y: p.cy, mission: null, cd: 0 };
  S.G.wings.push(w); return w;
}
export function buildWing(o, pid) {
  const n = S.NA[o];
  const b = pid != null ? basesOf(o).find((x) => x.pid === pid) : basesOf(o)[0];
  if (!b) return 'You have no air base there.';
  const cost = n.recCost * WING_COST * (ZERO ? Z.wingK : 1);
  n.treasury -= cost; spawnWing(o, b.pid, 6); return null;
}

// Buy troops at an air base (Nicholas, 2026-12-04): the troops are raised
// in the country the base sits in and stationed at the base province.
export function baseTroops(o, pid, str = 8) {
  const n = S.NA[o];
  if (!basesOf(o).some((x) => x.pid === pid)) return 'You have no air base there.';
  const cost = str * n.recCost * devK(n);
  if (n.treasury < cost) return 'Not enough money.';
  n.treasury -= cost;
  const ex = S.G.armies.find((a) => a.o === o && a.at === pid && !a.path.length);
  if (ex) ex.str += str; else S.G.armies.push({ id: S.G.aid++, o, str, at: pid, path: [], p: 0, fight: 0 });
  return null;
}
export const wingsOf = (o) => S.G.wings.filter((w) => w.o === o);

// Command a wing like an army: give it a target province. 'support' loiters and backs the fight; 'strike' bombs once.
export function orderWing(w, pid, type) {
  if (!inAirRange(w.o, pid)) return 'Out of range of your air bases.';
  if (w.cd > 0 && type === 'strike') return `Rearming: ${w.cd} days.`;
  const b = nearestBase(w.o, pid); w.base = b.pid;
  w.mission = { type, pid };
  return null;
}
export function recallWing(w) { w.mission = null; }

// Friendly air power over a province (used by land combat).
export function airBonus(o, pid) {
  let s = 0;
  for (const w of S.G.wings) if (w.mission && w.mission.type === 'support' && w.mission.pid === pid && w.arrived && (w.o === o || allied(w.o, o))) s += w.str;
  return Math.min(0.5, s * 0.025);
}

export function tickAir() {
  const G = S.G;
  for (const w of G.wings) {
    if (!S.NA[w.o].alive) { w.str = 0; continue; }
    if (w.cd > 0) w.cd--;
    const tgt = w.mission ? S.P[w.mission.pid] : S.P[w.base];
    if (w.mission && !inAirRange(w.o, w.mission.pid)) w.mission = null;
    if (!basesOf(w.o).some((b) => b.pid === w.base)) { const nb = basesOf(w.o)[0]; if (nb) w.base = nb.pid; else { w.str *= 0.9; } }
    w.arrived = !!w.mission && hyp(tgt.cx - w.x, tgt.cy - w.y) < 10;
    w.str = Math.min(w.max, w.str + (w.mission ? 0 : 0.05));
    if (!w.arrived || !w.mission) continue;
    const m = w.mission, foes = G.armies.filter((a) => a.at === m.pid && atWar(a.o, w.o));
    if (m.type === 'support') {
      if (foes.length) { const d = w.str * 0.03; for (const a of foes) { a.str -= d * a.str / foes.reduce((s, x) => s + x.str, 0); S.NA[a.o].casualties += d; } }
    } else {
      const d = w.str * 0.25;
      const tot = foes.reduce((s, x) => s + x.str, 0) || 1;
      for (const a of foes) { a.str -= d * a.str / tot; S.NA[a.o].casualties += d * a.str / tot; }
      const ships = G.ships.filter((s) => s.at === m.pid && atWar(s.o, w.o));
      for (const s of ships) s.hp -= w.str * 0.6;
      if (atWar(w.o, S.P[m.pid].ctrl)) S.P[m.pid].ruin = Math.max(S.P[m.pid].ruin || 0, 10);
      S.fxList.push({ pid: m.pid, t: 0, big: 1, air: 1 });
      w.mission = null; w.cd = 6;
    }
    // Enemy wings over the same province fight.
    for (const e of G.wings) if (e !== w && e.mission && e.mission.pid === m.pid && e.arrived && atWar(e.o, w.o)) { e.str -= w.str * 0.04; }
  }
  G.wings = G.wings.filter((w) => w.str > 0.3);
  G.armies = G.armies.filter((a) => a.str >= 0.3);
  G.ships = G.ships.filter((s) => s.hp > 0);
  // Hosts revoke bases when relations break down.
  for (const h of G.hosts.slice()) {
    if (atWar(h.o, h.host) || (S.OP[h.host * S.N + h.o] < -40 && S.R() < 0.02) || !S.NA[h.host].alive) {
      closeBase(h.o, h.host);
      if (h.o === G.me || h.host === G.me) S.onToast && S.onToast(`${S.NA[h.host].name} closed ${S.NA[h.o].name}'s air base.`);
    }
  }
}

// Smooth flight (called every frame).
export function moveWings(dd) {
  for (const w of S.G.wings) {
    const t = w.mission ? S.P[w.mission.pid] : S.P[w.base];
    const dx = t.cx - w.x, dy = t.cy - w.y, d = hyp(dx, dy);
    const sp = 220 * dd;
    if (d <= sp) { w.x = t.cx; w.y = t.cy; } else { w.x += dx / d * sp; w.y += dy / d * sp; }
  }
}

// AI: back its own battles, else bomb the biggest enemy stack in range; sometimes ask an ally for a base near the enemy.
export function aiAir(n, wars) {
  const G = S.G;
  const mine = G.wings.filter((w) => w.o === n.id);
  if (!wars.length) { for (const w of mine) w.mission = null; return; }
  const foes = wars.map((w) => (w.a === n.id ? w.b : w.a));
  const fights = new Map(), targets = new Map();
  for (const a of G.armies) {
    if (foes.includes(a.o)) targets.set(a.at, (targets.get(a.at) || 0) + a.str);
    if (a.o === n.id && a.fight > 0) fights.set(a.at, 1);
  }
  for (const w of mine) {
    if (w.mission && S.R() < 0.7) continue;
    const f = [...fights.keys()].find((pid) => inAirRange(n.id, pid));
    if (f != null) { orderWing(w, f, 'support'); continue; }
    let best = -1, bs = 0;
    for (const [pid, s] of targets) if (s > bs && inAirRange(n.id, pid)) { bs = s; best = pid; }
    if (best >= 0 && w.cd <= 0) orderWing(w, best, 'strike');
  }
  if (n.pp > 80 && S.R() < 0.05 && foes.length) {
    const foe = S.NA[foes[0]];
    if (foe.cap >= 0 && !inAirRange(n.id, foe.cap)) {
      const fc = S.P[foe.cap];
      const host = S.NA.filter((h) => h.alive && h.id !== n.id && h.cap >= 0 && !atWar(h.id, n.id) && !atWar(h.id, foe.id) && hyp(S.P[h.cap].cx - fc.cx, S.P[h.cap].cy - fc.cy) < airRange(n) * 0.9)
        .sort((a, b) => (S.OP[b.id * S.N + n.id] || 0) - (S.OP[a.id * S.N + n.id] || 0))[0];
      if (host && host.id !== G.me) requestBase(n.id, host.id);
      else if (host && host.id === G.me && G.day > 30) G.events.push({ type: 'base', from: n.id });
    }
  }
}
