// Wars, peace, alliances, and the "can I declare?" rules.
import { S } from './state.js';
import { SFX } from './util.js';
import { allied, atWar } from './relations.js';
import { armyStr } from './military.js';
import { WAR_PP } from './catalog.js';
import { ppRate, transferLand } from './economy.js';
import { TERR_MOD } from './catalog.js';

export { allied, atWar, WAR_PP };

export function warOf(a, b) { return S.G.wars.find((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a)); }
export function warScore(w, me) { return me === w.a ? w.s : -w.s; }

export function valShare(owner, ctrlBy) {
  let t = 0, s = 0;
  for (const p of S.P) { if (p.owner !== owner) continue; t += p.val; if (p.ctrl === ctrlBy) s += p.val; }
  return t ? s / t : 0;
}

export function updateWar(w) {
  const sa = valShare(w.b, w.a), sb = valShare(w.a, w.b);
  const capA = S.NA[w.b].cap >= 0 && S.P[S.NA[w.b].cap].ctrl === w.a ? 25 : 0;
  const capB = S.NA[w.a].cap >= 0 && S.P[S.NA[w.a].cap].ctrl === w.b ? 25 : 0;
  const aS = armyStr(w.a), bS = armyStr(w.b);
  w.bat = Math.max(-20, Math.min(20, (aS - bS) / Math.max(1, aS + bS) * 20));
  w.s = Math.max(-100, Math.min(100, sa * 110 - sb * 110 + capA - capB + w.bat * 0.5));
  w.aS = aS; w.bS = bS;
}

export function demandCost(p) {
  let t = 0; for (const q of S.P) if (q.owner === p.owner) t += q.val;
  return t ? (p.val / t) * 110 + (p.cap ? 25 : 0) : 0;
}

export function leaveAlliance(id) {
  const n = S.NA[id];
  if (n.al < 0) return;
  S.ALS[n.al].members.delete(id);
  n.al = -1;
}

// Betray an ally: leave the alliance, worldwide opinion hit, unrest, news.
export function applyBetrayal(a, b) {
  leaveAlliance(a);
  const N = S.N;
  for (let i = 0; i < N; i++) {
    if (i === a) continue;
    const hit = i === b ? 80 : (S.NA[i].al >= 0 && S.NA[b].al >= 0 && S.NA[i].al === S.NA[b].al) ? 50 : 25;
    S.OP[i * N + a] -= hit;
    S.OP[a * N + i] -= hit * 0.4;
  }
  S.NA[a].unrest = Math.min(100, S.NA[a].unrest + 14);
  S.onNews && S.onNews(`<b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> betrayed ally <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>`);
}

export function applyNapBreak(a, b) {
  S.NAP[a * S.N + b] = S.NAP[b * S.N + a] = 0;
  S.OP[b * S.N + a] -= 30;
  S.OP[a * S.N + b] -= 15;
  S.NA[a].unrest = Math.min(100, S.NA[a].unrest + 6);
  S.onNews && S.onNews(`<b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> broke a non-aggression pact with <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>`);
}

// Declaring war gets cheaper/easier each year (Nicholas, 2026-12-04):
// every game year cuts war costs and penalties by 8%, down to a 40% floor
// (toned down same day so the world does not cascade into permanent war).
export const warCostK = () => Math.max(0.4, 1 - 0.08 * Math.floor((S.G.day || 0) / 365));
export const warPP = () => Math.ceil(WAR_PP * warCostK());

// Why a war button is blocked, or if a confirm is needed (ally / NAP).
export function warCheck(me, target) {
  if (me === target) return { ok: false, already: false, reason: "That's your own country." };
  if (!S.NA[target] || !S.NA[target].alive) return { ok: false, reason: 'That nation no longer exists.' };
  if (atWar(me, target)) return { ok: false, already: true, reason: 'You are already at war.' };
  const n = S.NA[me], rate = Math.max(0.1, ppRate(n)), need = warPP();
  if (n.pp < need) {
    const days = Math.ceil((need - n.pp) / rate);
    return { ok: false, shortPP: true, reason: `Need ${need} PP, you have ${Math.floor(n.pp)}. Earn more in about ${days} day${days === 1 ? '' : 's'}.` };
  }
  if (allied(me, target)) {
    return { ok: true, confirm: 'ally', reason: `Attack your ally ${S.NA[target].name}? This leaves the alliance, angers the world, and raises unrest.` };
  }
  if (S.NAP[me * S.N + target]) {
    return { ok: true, confirm: 'nap', reason: `You have a non-aggression pact with ${S.NA[target].name}. Breaking it will hurt your reputation and raise unrest.` };
  }
  return { ok: true };
}

// War support at home: democracies need the public (and parliament) behind a war.
export function warSupport(a, b) {
  const n = S.NA[a], t = S.NA[b], N = S.N;
  let s = 45 - (S.OP[a * N + b] || 0) * 0.3 + (n.justify && n.justify[b] ? 30 : 0) + (atWar(b, a) ? 30 : 0)
    + (t.nuke && t.nuke.st === 'prog' ? 15 : 0) - (n.warEx || 0) * 0.3 - (n.gov === 'dem' ? 10 : -15);
  return Math.max(2, Math.min(98, Math.round(s)));
}
export const JUSTIFY_DAYS = 20, JUSTIFY_PP = 20;
export function startJustify(a, b) {
  const n = S.NA[a], k = warCostK(), pp = Math.ceil(JUSTIFY_PP * k);
  if (n.justify[b]) return 'Already justified.';
  if (S.G.justify.some((j) => j.a === a && j.b === b)) return 'Already being justified.';
  if (n.pp < pp) return `Needs ${pp} PP.`;
  n.pp -= pp;
  S.G.justify.push({ a, b, day: S.G.day + Math.ceil(JUSTIFY_DAYS * k) });
  return null;
}

export function declareWar(a, b, silent, fromAlly, opts = {}) {
  if (a === b || atWar(a, b) || !S.NA[a].alive || !S.NA[b].alive) return false;
  // Nations remember who attacked them (grudges drive AI revenge).
  const BN = S.NA[b]; BN.grudge = BN.grudge || {}; BN.grudge[a] = Math.min(100, (BN.grudge[a] || 0) + 30);
  // Unjustified wars anger the public and the world.
  const A = S.NA[a];
  if (A.justify && !A.justify[b] && !fromAlly && !opts.reason) { const k = warCostK(); A.unrest = Math.min(100, A.unrest + (A.gov === 'dem' ? 8 : 3) * k); for (let i = 0; i < S.N; i++) if (i !== b) S.OP[i * S.N + a] -= 4 * k; }
  if (A.justify) delete A.justify[b];
  if (allied(a, b)) {
    if (!opts.betray) return false;
    applyBetrayal(a, b);
  }
  if (S.NAP[a * S.N + b] && opts.brokeNap) applyNapBreak(a, b);
  const N = S.N;
  S.ATW[a * N + b] = 1; S.ATW[b * N + a] = 1;
  S.NAP[a * N + b] = S.NAP[b * N + a] = 0;
  S.TRD[a * N + b] = S.TRD[b * N + a] = 0;
  S.OP[a * N + b] -= 60; S.OP[b * N + a] -= 60;
  const w = { a, b, start: S.G.day, s: 0, bat: 0, cas: { a: 0, b: 0 }, cool: 0, landing: null, atk: a, def: b, called: typeof fromAlly === 'number' ? fromAlly : fromAlly || null };
  S.G.wars.push(w); S.G.fdirty = true;
  // Allies auto-attack (Nicholas, 2026-12-04): when a nation is attacked,
  // its allies automatically declare war on the attacker — no dice roll,
  // no waiting to be asked. Escalation cap (same day): an ally already
  // fighting two wars defends with aid, not a third front.
  for (const x of S.NA) {
    if (!x.alive || x.id === a || x.id === b) continue;
    const xWars = S.G.wars.filter((w) => w.a === x.id || w.b === x.id).length;
    if (xWars >= 2) continue;
    if (x.al >= 0 && x.al === S.NA[b].al && !atWar(x.id, a) && !allied(x.id, a)) {
      declareWar(x.id, a, true, b);
      if (x.id === S.G.me) S.onNews && S.onNews(`<b style="color:${x.hex}">${x.name}</b> joins the war to defend <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>!`);
    }
  }
  if (opts.reason) S.onNews && S.onNews(`<b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> declared war on <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b> ${opts.reason}!`);
  else if (!silent || a === S.G.me || b === S.G.me) {
    S.onNews && S.onNews(`<b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> declared war on <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>!`);
    if (a === S.G.me || b === S.G.me) SFX.war();
  } else if (S.G.wars.length <= 30) {
    S.onNews && S.onNews(`<b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> declared war on <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>`);
  }
  return true;
}

export function expel() {
  for (const a of S.G.armies) {
    const q = S.P[a.at];
    if (allied(a.o, q.ctrl) || atWar(a.o, q.ctrl) || allied(a.o, q.owner) || atWar(a.o, q.owner) || q.ctrl === a.o) continue;
    let best = -1, bd = 1e18;
    for (const p of S.P) if (p.ctrl === a.o) { const d = Math.hypot(p.cx - q.cx, p.cy - q.cy); if (d < bd) { bd = d; best = p.id; } }
    if (best >= 0) { a.at = best; a.path = []; a.p = 0; }
  }
  for (const a of S.G.armies) if (a.path.length && !S.P[a.path[0]]) a.path = [];
  if (S.G.ships) for (const s of S.G.ships) {
    const q = S.P[s.at];
    if (allied(s.o, q.ctrl) || atWar(s.o, q.ctrl) || q.ctrl === s.o) continue;
    let best = -1, bd = 1e18;
    for (const p of S.P) if (p.ctrl === s.o && (p.coast || p.port)) { const d = Math.hypot(p.cx - q.cx, p.cy - q.cy); if (d < bd) { bd = d; best = p.id; } }
    if (best >= 0) { s.at = best; s.path = []; s.p = 0; }
  }
}

export function makePeace(a, b, demands) {
  const w = warOf(a, b); if (!w) return;
  const winner = demands && demands.length ? S.P[demands[0]].ctrl : -1;
  for (const pid of (demands || [])) {
    const p = S.P[pid];
    if (winner >= 0 && p.owner !== winner) transferLand(p, winner);
    else { p.ctrl = winner >= 0 ? winner : p.ctrl; p.occ = 0; }
    p.unrest = Math.max(p.unrest || 0, 55);
    if (S.NA[winner]) S.NA[winner].unrest = Math.min(100, (S.NA[winner].unrest || 0) + 2);
    (S.G.pdirty || (S.G.pdirty = new Set())).add(pid);
  }
  for (const p of S.P) {
    if ((p.owner === a || p.owner === b) && p.ctrl !== p.owner && (p.ctrl === a || p.ctrl === b)) {
      p.ctrl = p.owner; p.occ = 0; (S.G.pdirty || (S.G.pdirty = new Set())).add(p.id);
    }
  }
  S.ATW[a * S.N + b] = S.ATW[b * S.N + a] = 0;
  S.G.wars = S.G.wars.filter((x) => x !== w);
  S.OP[a * S.N + b] += 25; S.OP[b * S.N + a] += 25;
  expel();
  S.G.dirty = true; S.G.fdirty = true; S.G.labelsDirty = true;
  for (const n of [a, b]) {
    if (S.NA[n].alive && !S.P.some((p) => p.owner === n)) {
      S.NA[n].alive = false;
      S.onNews && S.onNews(`<b>${S.NA[n].name}</b> has been wiped off the map!`);
      S.G.armies = S.G.armies.filter((x) => x.o !== n);
      if (S.G.ships) S.G.ships = S.G.ships.filter((x) => x.o !== n);
    }
  }
  S.onNews && S.onNews(`Peace: <b style="color:${S.NA[a].hex}">${S.NA[a].name}</b> and <b style="color:${S.NA[b].hex}">${S.NA[b].name}</b>${demands && demands.length ? ' (provinces ceded)' : ''}`);
  if (a === S.G.me || b === S.G.me) SFX.peace();
}

export function evalPeace(aiN, propN, dem) {
  const w = warOf(aiN, propN); if (!w) return false;
  const sAi = warScore(w, aiN);
  let D = 0; for (const pid of dem) D += demandCost(S.P[pid]);
  const age = S.G.day - w.start;
  if (dem.length) return D <= -sAi * 1.05 && -sAi > 8;
  return sAi < 18 || age > 140 || (Math.abs(sAi) < 12 && age > 45);
}

export function formAlliance(a, b) {
  const A = S.NA[a], B = S.NA[b];
  if (A.al >= 0 && B.al >= 0) return false;
  let ai = A.al >= 0 ? A.al : B.al;
  if (ai < 0) { ai = S.ALS.length; S.ALS.push({ name: A.name.split(' ')[0] + ' Pact', members: new Set() }); }
  for (const x of [a, b]) { S.NA[x].al = ai; S.ALS[ai].members.add(x); }
  S.OP[a * S.N + b] += 20; S.OP[b * S.N + a] += 20;
  S.onNews && S.onNews(`<b style="color:${A.hex}">${A.name}</b> and <b style="color:${B.hex}">${B.name}</b> joined the <b>${S.ALS[ai].name}</b>`);
  return true;
}

export function frontInfo(me, foe) {
  const counts = {}; let land = 0, sea = 0, ports = [];
  for (const p of S.P) {
    const mine = p.ctrl === me;
    if (!mine) continue;
    for (const q of p.nb) if (S.P[q].ctrl === foe || S.P[q].owner === foe) { counts[S.P[q].terr] = (counts[S.P[q].terr] || 0) + 1; land++; }
    for (const q of p.sea) if (S.P[q].ctrl === foe || S.P[q].owner === foe) { sea++; if (S.P[q].port) ports.push(S.P[q]); }
  }
  const terr = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'Plains';
  const slow = Math.round((TERR_MOD[terr] || 0) * 100);
  let sa = 0, sb = 0;
  for (const ar of S.G.armies) {
    const p = S.P[ar.at];
    const front = p.nb.some((q) => S.P[q].ctrl === foe || S.P[q].ctrl === me) || p.ctrl === foe || p.ctrl === me;
    if (!front) continue;
    if (ar.o === me || allied(ar.o, me)) sa += ar.str;
    if (ar.o === foe || allied(ar.o, foe)) sb += ar.str;
  }
  return { terr, slow, land, sea, ports, strHere: [sa, sb] };
}

export const warMood = (sc) => sc >= 40 ? 'Winning comfortably' : sc >= 15 ? 'Winning' : sc > -15 ? 'Stalemate' : sc > -40 ? 'Losing ground' : 'Losing badly';

export function ideoFit(id) {
  const A = S.NA[id].al >= 0 ? S.ALS[S.NA[id].al] : null;
  if (!A) return 0;
  let s = 0, c = 0;
  for (const m of A.members) { if (m === id) continue; s += 100 - Math.abs(S.NA[id].free - S.NA[m].free) * 0.9; c++; }
  return c ? Math.round(s / c) : 100;
}
