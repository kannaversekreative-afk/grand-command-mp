import { ZERO } from './config.js';
// Nation AI: budgets, wars, armies, and a simple navy.
import { S } from './state.js';
import { allied, atWar } from './relations.js';
import { declareWar, formAlliance, makePeace, warOf, warScore, demandCost, applyBetrayal } from './diplomacy.js';
import { armyStr, armyStrAt, alliesStr, recruit, dijkstraAll, pathTo, addTroops } from './military.js';
import { econ, setTarget } from './economy.js';
import { isNuclear } from './nuclear.js';
import { aiAir, buildWing, wingsOf } from './airforce.js';
import { aiMissiles, buyMissiles } from './missiles.js';
import { nextTech, startTech, techCost } from './research.js';
import { neighNations } from './map.js';
import { buildShip, orderShip, loadArmy, unloadShip, carrierStrike, portsOf, SHIPS, myShips } from './navy.js';

// ---- Human-like AI (Nicholas, 2026-12-04) ----
// Each nation gets a personality from its id: how cautious, opportunistic,
// vindictive and loyal it is. Nations remember attacks (grudges), cut their
// losses when a war is going badly, pick on distracted neighbours, and stop
// spending when broke — the way people actually play.
export function persona(n) {
  if (n._persona) return n._persona;
  const h = (x) => { const v = Math.sin(n.id * 127.1 + x * 311.7) * 43758.5453; return v - Math.floor(v); };
  n._persona = {
    caution: 0.5 + h(1),          // 0.5..1.5 — strength ratio demanded before attacking
    opportunism: h(2),            // 0..1 — loves hitting distracted neighbours
    vindictive: h(3),             // 0..1 — how long grudges burn
    loyalty: h(4),                // 0..1 — reluctance to betray / eagerness to help allies
    pride: h(5),                  // 0..1 — refuses humiliating peace longer
  };
  return n._persona;
}
export function grudgeOf(n, b) { return (n.grudge && n.grudge[b]) || 0; }
export function addGrudge(n, b, amt) {
  if (!n.grudge) n.grudge = {};
  n.grudge[b] = Math.min(100, (n.grudge[b] || 0) + amt * (0.5 + persona(n).vindictive));
}

export function aiWar(w) {
  const G = S.G, P = S.P, NA = S.NA, R = S.R;
  if (w.a === G.me || w.b === G.me) {
    const ai = w.a === G.me ? w.b : w.a, sAi = warScore(w, ai), age = G.day - w.start;
    w.cool = (w.cool || 0) - 1;
    if (w.cool <= 0 && age > 25) {
      if (sAi > 35) {
        const dem = P.filter((p) => p.owner === G.me && p.ctrl === ai).sort((a, b) => demandCost(b) - demandCost(a));
        let tot = 0; const pick = [];
        for (const p of dem) { const c = demandCost(p); if (tot + c <= sAi) { pick.push(p.id); tot += c; } }
        if (pick.length) { G.events.push({ type: 'demand', ai, dem: pick }); w.cool = 45; } else w.cool = 15;
      } else if (age > 90 && Math.abs(sAi) < 15 && R() < 0.1) { G.events.push({ type: 'white', ai }); w.cool = 60; }
    }
    return;
  }
  const age = G.day - w.start; if (age < 20) return;
  const sa = w.s, win = sa >= 0 ? w.a : w.b, lose = sa >= 0 ? w.b : w.a, sc = Math.abs(sa);
  // Self-preservation: a nation getting crushed sues for peace and accepts
  // the winner's terms instead of fighting to annihilation. Pride delays
  // it; a grudge against the winner delays it more.
  const loserN = NA[lose], lp = persona(loserN);
  const loserRatio = armyStr(lose) / Math.max(1, armyStr(win));
  const crushed = sc >= 30 || loserRatio < 0.45 || loserN.treasury < 0;
  if (crushed && age > 30 + lp.pride * 60 + grudgeOf(loserN, win) * 0.5 && R() < 0.25) {
    const dem = P.filter((p) => p.owner === lose && p.ctrl === win).sort((a, b) => demandCost(b) - demandCost(a));
    let tot = 0; const pick = [];
    for (const p of dem) { const c = demandCost(p); if (tot + c <= sc) { pick.push(p.id); tot += c; } }
    makePeace(win, lose, pick); return;
  }
  if (sc >= 40 && R() < 0.12) {
    const dem = P.filter((p) => p.owner === lose && p.ctrl === win).sort((a, b) => demandCost(b) - demandCost(a));
    let tot = 0; const pick = [];
    for (const p of dem) { const c = demandCost(p); if (tot + c <= sc) { pick.push(p.id); tot += c; } }
    makePeace(win, lose, pick); return;
  }
  // War exhaustion: heavy casualties make both sides settle sooner.
  const cas = (w.cas ? w.cas.a + w.cas.b : 0);
  const tired = cas > 60 ? 2.2 : cas > 30 ? 1.5 : 1;
  if ((age > 160 && R() < 0.08 * tired) || (age > 60 && sc < 10 && R() < 0.04 * tired)) makePeace(w.a, w.b, []);
}

export function aiArmies(n, wars) {
  const G = S.G, P = S.P;
  const mine = G.armies.filter((a) => a.o === n.id);
  const idleBy = new Map();
  for (const a of mine) { if (!a.path.length) (idleBy.get(a.at) || idleBy.set(a.at, []).get(a.at)).push(a); }
  for (const [, l] of idleBy) {
    if (l.length > 1) { const m = l[0]; for (let i = 1; i < l.length; i++) { m.str += l[i].str; l[i].str = 0; } }
  }
  G.armies = G.armies.filter((a) => a.str > 0);
  if (!wars.length) return;
  const foes = new Set(wars.map((w) => w.a === n.id ? w.b : w.a));
  let acts = 0;
  for (const a of G.armies) {
    if (a.o !== n.id || a.path.length || acts > 4) continue;
    const { dist, prev } = dijkstraAll(n.id, a.at, 1100);
    let best = -1, bs = -1;
    for (const q of P) {
      if (dist[q.id] >= 1e17 || q.id === a.at) continue;
      const hostile = foes.has(q.ctrl);
      const lib = q.owner === n.id && foes.has(q.ctrl);
      if (!hostile && !lib) continue;
      const def = armyStrAt(q.id);
      if (def > a.str * 1.25) continue;
      const sc = (q.val * 30 + 10 + (q.cap ? 30 : 0) + (lib ? 25 : 0)) / (dist[q.id] + 90) * (a.str > def ? 1.3 : 0.6);
      if (sc > bs) { bs = sc; best = q.id; }
    }
    if (best >= 0) {
      const path = pathTo(prev, a.at, best);
      if (path.length) { a.path = path; a.p = 0; acts++; }
    } else {
      let bf = -1, bd = 1e18;
      for (const q of P) {
        if (dist[q.id] >= 1e17 || q.ctrl !== n.id) continue;
        let front = false;
        for (const x of q.nb.concat(q.sea)) if (foes.has(S.P[x].ctrl) || foes.has(S.P[x].owner)) front = true;
        if (front && dist[q.id] < bd) { bd = dist[q.id]; bf = q.id; }
      }
      if (bf >= 0 && bf !== a.at) {
        const path = pathTo(prev, a.at, bf);
        if (path.length) { a.path = path; a.p = 0; acts++; }
      }
    }
  }
}

function aiNavy(n, wars) {
  if (!wars.length) return;
  const G = S.G, P = S.P, R = S.R;
  const foes = wars.map((w) => w.a === n.id ? w.b : w.a);
  const ports = portsOf(n.id);
  if (ports.length && n.treasury > n.recCost * 8 && R() < 0.35) {
    const counts = {};
    for (const s of G.ships) if (s.o === n.id) counts[s.type] = (counts[s.type] || 0) + 1;
    let typ = 'destroyer';
    if ((counts.transport || 0) < 2) typ = 'transport';
    else if ((counts.submarine || 0) < 1) typ = 'submarine';
    else if ((counts.carrier || 0) < 1 && n.gdp > 400) typ = 'carrier';
    buildShip(n.id, ports[(R() * ports.length) | 0].id, typ);
  }
  let acts = 0;
  for (const s of G.ships) {
    if (s.o !== n.id || s.path.length || acts > 3) continue;
    if (s.type === 'transport') {
      const room = SHIPS.transport.cargo - s.cargo.reduce((a, c) => a + c.str, 0);
      if (room >= 1) {
        const army = G.armies.find((a) => a.o === n.id && a.at === s.at && !a.path.length && a.str >= 1);
        if (army) loadArmy(s, army);
      }
      if (s.cargo.length) {
        let best = -1, bd = 1e18;
        for (const p of P) {
          if (!(p.coast || p.port)) continue;
          if (!foes.includes(p.ctrl) && !foes.includes(p.owner)) continue;
          const d = Math.hypot(p.cx - P[s.at].cx, p.cy - P[s.at].cy);
          if (d < bd) { bd = d; best = p.id; }
        }
        if (best >= 0) {
          if (best === s.at) unloadShip(s);
          else if (orderShip(s, best)) acts++;
        }
      }
    } else if (s.type === 'carrier') {
      let best = -1, bd = 1e18, strike = -1;
      for (const p of P) {
        if (!foes.includes(p.ctrl)) continue;
        const d = Math.hypot(p.cx - P[s.at].cx, p.cy - P[s.at].cy);
        if (d < 90 && s.strikeCd <= 0) { strike = p.id; break; }
        if ((p.coast || p.port) && d < bd) { bd = d; best = p.id; }
      }
      if (strike >= 0) carrierStrike(s, strike);
      else if (best >= 0 && orderShip(s, best)) acts++;
    } else {
      let best = -1, bd = 1e18;
      for (const p of P) {
        if (!(p.coast || p.port || p.sea.length)) continue;
        if (!foes.includes(p.ctrl) && !foes.includes(p.owner)) continue;
        const d = Math.hypot(p.cx - P[s.at].cx, p.cy - P[s.at].cy);
        if (d < bd) { bd = d; best = p.id; }
      }
      if (best >= 0 && orderShip(s, best)) acts++;
    }
  }
}

export function aiThink(n) {
  const G = S.G, P = S.P, NA = S.NA, N = S.N, R = S.R;
  econ(n);
  // Budget: raise taxes when broke, cut them when rich or restless; more defence in wartime.
  const tt = n.tgt.tax;
  if (n.netD < 0 && n.treasury < n.daily * 0.3 * 8 && tt < n.tax0 + 8) setTarget(n, 'tax', tt + 1);
  else if ((n.treasury > n.daily * 0.3 * 40 || n.unrest > 55) && tt > n.tax0 - 4) setTarget(n, 'tax', tt - 1);
  const atWarNow = G.wars.some((w) => w.a === n.id || w.b === n.id);
  if (atWarNow && n.tgt.def < 140 && n.netD > 0) setTarget(n, 'def', n.tgt.def + 10);
  else if (!atWarNow && n.tgt.def > 100 && R() < 0.2) setTarget(n, 'def', n.tgt.def - 10);
  for (let s = 0; s < 2; s++) {
    if (!n.slots[s] && R() < 0.3) {
      const t = nextTech(n);
      if (t && n.rp >= techCost(n, t)) startTech(n, t, s);
    }
  }
  const wars = G.wars.filter((w) => w.a === n.id || w.b === n.id);
  const want = n.A0 * (wars.length ? 1.5 : 1.0);
  if (n.treasury > n.recCost * 4 && n.army < want) {
    const spots = P.filter((p) => p.owner === n.id && p.ctrl === n.id);
    if (spots.length) {
      let best = P[n.cap] && P[n.cap].ctrl === n.id ? P[n.cap] : spots[0];
      if (wars.length) {
        const foe = wars.map((w) => w.a === n.id ? w.b : w.a);
        let bd = 1e18;
        for (const p of spots) {
          for (const q of p.nb) {
            if (foe.includes(P[q].ctrl) || foe.includes(P[q].owner)) {
              const d = armyStrAt(p.id);
              if (d < bd) { bd = d; best = p; }
            }
          }
        }
      }
      const k = Math.min(6, Math.floor(n.treasury * 0.5 / n.recCost));
      if (k >= 1) recruit(n.id, best.id, k);
    }
  }
  // Grudges fade slowly; vindictive nations hold them for years.
  if (n.grudge) for (const b in n.grudge) { n.grudge[b] *= 1 - 0.002 * (1.6 - persona(n).vindictive); if (n.grudge[b] < 1) delete n.grudge[b]; }
  const broke = n.treasury < n.recCost * 6 || n.unrest > 70;
  if (!wars.length && !broke && G.wars.length < 7 && G.day > 25 && R() < 0.007 * n.aggr * (G.wars.length >= 4 ? 0.35 : 1) && n.army >= 3) {
    const pers = persona(n);
    const cands = neighNations(n.id).filter((b) => {
      if (!NA[b].alive || allied(n.id, b) || S.NAP[n.id * N + b]) return false;
      // Nuclear deterrence: almost nobody attacks a nuclear power.
      if (isNuclear(NA[b]) && R() > (isNuclear(n) ? 0.08 : 0.02)) return false;
      if (b === G.me) return G.day > 120 && R() < 0.3;
      return true;
    });
    let best = -1, bs = 0;
    for (const b of cands) {
      const mine = armyStr(n.id), theirs = armyStr(b) + alliesStr(b);
      const r = mine / Math.max(1, theirs);
      // Cautious nations demand a bigger edge; opportunists strike targets
      // already busy fighting someone else; grudges tip close calls.
      const need = 1.5 * pers.caution;
      const distracted = G.wars.some((w) => w.a === b || w.b === b) ? 1 + pers.opportunism * 0.8 : 1;
      const grudgeBoost = 1 + grudgeOf(n, b) / 120;
      const score = r * distracted * grudgeBoost * (1 - S.OP[n.id * N + b] / 200);
      if (r > need / distracted && score > bs) { bs = score; best = b; }
    }
    if (best >= 0) declareWar(n.id, best);
  }
  // Very rare mid-game betrayal of an ally — loyal nations almost never do.
  if (n.al >= 0 && G.day > 100 && R() < 0.002 * (1.2 - persona(n).loyalty) && n.army >= 8) {
    const mates = [...S.ALS[n.al].members].filter((m) => m !== n.id && NA[m].alive && m !== G.me);
    if (mates.length) {
      const b = mates[(R() * mates.length) | 0];
      if (armyStr(n.id) > armyStr(b) * 1.3) declareWar(n.id, b, false, null, { betray: true });
    }
  }
  if (R() < 0.015 && n.al < 0 && n.alive && (!ZERO || G.day > 90)) {
    const nb = neighNations(n.id).filter((b) => NA[b].alive && NA[b].al < 0 && S.OP[n.id * N + b] > 25 && !atWar(n.id, b));
    if (nb.length) {
      const b = nb[(R() * nb.length) | 0];
      if (b === G.me) { if (G.day > 40) G.events.push({ type: 'ally', from: n.id }); }
      else formAlliance(n.id, b);
    }
  }
  aiArmies(n, wars);
  aiNavy(n, wars);
  aiAir(n, wars);
  aiMissiles(n, wars);
  if (wars.length && n.treasury > n.recCost * 10 && n.A0 >= 20 && wingsOf(n.id).length < (n.A0 >= 150 ? 4 : n.A0 >= 60 ? 2 : 1) && R() < 0.05) buildWing(n.id);
  if (wars.length && n.missiles < 3 && n.treasury > n.recCost * 6 && R() < 0.1) buyMissiles(n.id, 2);
}
