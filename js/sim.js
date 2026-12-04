// Game start, daily tick, and end checks.
import { S, setR } from './state.js';
import { MONTHS } from './catalog.js';
import { allied, atWar } from './relations.js';
import { declareWar } from './diplomacy.js';
import { spawn, addTroops, combat, occupy, moveArmies } from './military.js';
import { updateWar } from './diplomacy.js';
import { tickEconomy, initBudget, setTarget } from './economy.js';
import { initPolitics, tickPolitics, recalcPolitics } from './politics.js';
import { initNukes, tickNukes } from './nuclear.js';
import { initAir, tickAir } from './airforce.js';
import { initMissiles, tickMissiles } from './missiles.js';
import { initMarket, tickMarket, tickGoods } from './goods.js';
import { initDev, devBonus } from './build.js';
import { tickResearch } from './research.js';
import { tickRebels } from './rebels.js';
import { tickAid, storeGoods } from './aid.js';
import { recalcMods, TBY } from './research.js';
import { neighNations } from './map.js';
import { aiThink, aiWar } from './ai.js';
import { seedNavies, moveShips, seaCombat } from './navy.js';
import { SFX } from './util.js';
import { tickEvents } from './events.js';
import { ZERO, Z } from './config.js';
import { saveGame } from './save.js';
import { moveMissiles } from './missiles.js';
import { econ } from './economy.js';

export const dateStr = (d) => {
  const t = new Date(Date.UTC(2026, 11, 3) + d * 864e5);
  return t.getUTCDate() + ' ' + MONTHS[t.getUTCMonth()] + ' ' + t.getUTCFullYear();
};
export const timeStr = () => {
  const h = Math.floor(((S.G && S.G.tod) || 0) * 24) % 24;
  return String(h).padStart(2, '0') + ':00';
};

export function newGame(me, opts = {}) {
  setR(opts.seed != null ? opts.seed : Date.now());
  const G = {
    me, day: 0, tod: 0, speed: 1, spi: 1, paused: false, mpause: false,
    armies: [], ships: [], wars: [], aid: 1, sid: 1,
    sel: null, selA: null, selShip: null, events: [], news: [],
    stats: { captured: 0, lost: 0 }, acc: 0, over: false, won: false, worldAsk: false, banned: [], aidCd: {}, aidPlayerOn: 0,
    dirty: true, fdirty: true, labelsDirty: true, pending: [], flash: [],
    phase: 'play', dipN: null, msg: '',
  };
  S.G = G;
  S.P.forEach((p) => { p.owner = p.c; p.ctrl = p.c; p.occ = 0; p.prog = 0; p.progBy = -1; p.fall = 0; p.unrest = 0; p.dev = 0; p.fort = 0; p.coastDef = 0; p.mslDef = 0; });
  S.ATW.fill(0); S.NAP.fill(0); S.TRD.fill(0); S.SAN.fill(0);
  for (const n of S.NA) {
    n.rebelDays = 0; n.store = { oil: 0, food: 0, com: 0 };
    if (n.spare) {
      n.absent = true; n.alive = false; n.name = 'Rebel force'; n.iso = 'RBL'; n.pop = 0; n.gdp = 0; n.cap = -1; n.al = -1; n.ai = true;
      continue;
    }
    n.alive = !n.absent;
    n.treasury = n.daily * 0.3 * 25;
    n.pp = 120;
    n.unrest = 15; n.growth = 2; n.jobless = 10; n.infl = 3; n.gi = 1;
    n.techs = {}; n.slots = [null, null]; n.rp = 80; n.casualties = 0; n.pop = n.pop0;
    recalcMods(n); n.ai = n.id !== me; n.al = -1; n.hist = { str: [n.A0], man: [] }; n.autoRec = 0;
    n.warEx = 0; n.free = n.free0 != null ? n.free0 : (n.free0 = n.free);
    if (ZERO && n.alive) {
      // Start from nothing but land: subsistence economy, no forces, no research.
      if (n.gdp0 == null) n.gdp0 = n.gdp;
      n.gdp = Math.max(40, n.gdp0 * Z.gdpK); n.daily = n.gdp / 365;
      n.gpc = n.gdp * 1e6 / n.pop0;
      n.treasury = 0; n.pp = Z.startPP; n.rp = 0;
      n.upDiv = n.daily * 0.0125 * Z.upK / n.A0; n.recCost = n.daily * Z.recK;
      const tot = S.P.filter((p) => p.c === n.id).reduce((s, p) => s + p.n, 0) || 1;
      for (const p of S.P) if (p.c === n.id) p.val = n.daily * p.n / tot;
    }
    initBudget(n); initPolitics(n);
  }
  if (ZERO) S.ALS = [];
  S.ALS.forEach((a, ai) => a.members.forEach((i) => { S.NA[i].al = ai; }));
  for (const n of S.NA) {
    if (!n.alive || ZERO) continue;
    const provs = S.P.filter((p) => p.c === n.id).sort((a, b) => b.n - a.n);
    let rem = n.A0;
    const capShare = Math.max(1, Math.round(n.A0 * (provs.length > 1 ? 0.35 : 1)));
    spawn(n.id, n.cap, capShare); rem -= capShare;
    const others = provs.filter((p) => p.id !== n.cap);
    let i = 0;
    while (rem > 0 && others.length) {
      const p = others[i % others.length];
      const amt = Math.max(1, Math.min(rem, Math.round(n.A0 / Math.max(2, others.length) * (0.6 + S.R() * 0.8))));
      spawn(n.id, p.id, amt); rem -= amt; i++;
      if (i > others.length * 2) break;
    }
  }
  if (!ZERO) seedNavies();
  G.votes = []; G.justify = [];
  initNukes(); initAir(); initMissiles(); initMarket(); initDev();
  for (const n of S.NA) if (n.alive) { econ(n); n.growth = n.eq.growth; n.jobless = n.eq.jobless; n.infl = n.eq.infl; }
  if (!opts.quiet && !ZERO) {
    let tries = 0, made = 0;
    const meAl = S.NA[me] ? S.NA[me].al : -2;
    while (made < 4 && tries < 400) {
      tries++;
      const a = S.NA[(S.R() * S.N) | 0];
      if (!a.alive || a.id === me || a.A0 < 6) continue;
      const nbn = neighNations(a.id).filter((b) => S.NA[b].alive && b !== me && !allied(a.id, b) && S.NA[b].A0 > 3 && !atWar(a.id, b) && !(S.NA[b].al >= 0 && S.NA[b].al === meAl) && !(a.al >= 0 && a.al === meAl));
      if (!nbn.length) continue;
      const b = nbn[(S.R() * nbn.length) | 0];
      const ratio = S.NA[b].A0 / a.A0;
      if (ratio < 0.4 || ratio > 2.5) continue;
      declareWar(a.id, b, true); made++;
    }
  }
  G.dirty = true;
  return G;
}

export function dayTick() {
  const G = S.G, NA = S.NA, P = S.P, N = S.N;
  G.day++;
  for (const n of NA) {
    if (!n.alive) continue;
    tickEconomy(n);
    tickGoods(n); storeGoods(n); n.treasury += n.sellD || 0; n.netD += n.sellD || 0;
    if (n.autoRec >= 1 && n.cap >= 0 && P[n.cap].ctrl === n.id) { const k2 = Math.floor(n.autoRec); n.autoRec -= k2; addTroops(n.id, n.cap, k2); }
    const pmsg = tickPolitics(n);
    if (pmsg && n.id === G.me) S.onToast && S.onToast(pmsg);
    const rmsg = tickRebels(n);
    if (rmsg) S.onNews && S.onNews(rmsg);
    if (n.defD > 0 && n.def > 100 && n.army < n.A0 * 1.6 && n.cap >= 0 && P[n.cap].ctrl === n.id) n.autoRec = (n.autoRec || 0) + (n.def - 100) * 0.0004 * n.A0 / 10;
    const done = tickResearch(n);
    if (done && n.id === G.me) { S.onNews && S.onNews(`Research complete: <b>${done.name}</b>`); SFX.ok(); }
  }
  tickAid();
  // Leftover delayed votes from older saves are dropped — votes are instant now.
  G.votes = [];
  // War justifications
  for (const j of G.justify.slice()) {
    if (G.day < j.day) continue;
    G.justify.splice(G.justify.indexOf(j), 1);
    NA[j.a].justify[j.b] = true;
    if (j.a === G.me) S.onToast && S.onToast(`War on ${NA[j.b].name} is justified. You can now declare war without the unjustified-war penalty.`, true);
  }
  tickNukes(); tickAir(); moveMissiles(1); tickMissiles(); tickMarket();
  if (G.over) return;
  tickEvents();
  if (G.day % 30 === 0 && G.me >= 0) saveGame();
  combat(); occupy(); seaCombat();
  for (const p of S.P) if (p.unrest) p.unrest = Math.max(0, p.unrest - 0.8);
  if (G.me >= 0 && G.armies.some((a) => a.o === G.me && a.fight > 0)) SFX.battle();
  for (const w of G.wars) updateWar(w);
  for (const w of G.wars.slice()) aiWar(w);
  const sl = G.day % 5;
  for (const n of NA) { if (n.alive && n.ai && n.id % 5 === sl) aiThink(n); }
  if (G.day % 10 === 0) {
    for (let i = 0; i < N; i++) {
      if (!NA[i].alive) continue;
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        let v = S.OP[i * N + j];
        v *= 0.97;
        if (allied(i, j)) v += 1.5;
        if (atWar(i, j)) v -= 3;
        S.OP[i * N + j] = v;
      }
    }
  }
  if (G.day % 3 === 0) G.labelsDirty = true;
  for (const p of P) { if (p.fall > 0) { p.fall--; if (!p.fall) G.labelsDirty = true; } }
  checkEnd();
}

export function checkEnd() {
  const G = S.G; if (G.over) return;
  const me = S.NA[G.me];
  // Never-ending: only ask to start a new game when the player owns every province.
  const tot = S.P.length, mine = S.P.filter((p) => p.owner === G.me).length;
  if (tot && mine === tot) {
    if (!G.worldAsk) { G.worldAsk = true; S.onWorldAsk && S.onWorldAsk(); }
  } else {
    G.worldAsk = false;
  }
}

export function stepDay() {
  moveArmies(0.5); moveShips(0.5);
  dayTick();
  moveArmies(0.5); moveShips(0.5);
}
