// When unrest stays maxed for a long time, rebels split off some provinces.
import { S } from './state.js';
import { clamp, hash, hex } from './util.js';
import { initPolitics } from './politics.js';
import { initBudget } from './economy.js';
import { recalcMods } from './research.js';
import { spawn } from './military.js';
import { declareWar } from './diplomacy.js';

const MAXED = 95;
const HOLD_DAYS = 75;

export function tickRebels(n) {
  if (!n.alive || n.spare) return null;
  if (n.unrest >= MAXED) n.rebelDays = (n.rebelDays || 0) + 1;
  else n.rebelDays = Math.max(0, (n.rebelDays || 0) - 2);
  if ((n.rebelDays || 0) < HOLD_DAYS) return null;
  const msg = splitOff(n);
  n.rebelDays = 20;
  return msg;
}

function takeProvinces(n) {
  const own = S.P.filter((p) => p.owner === n.id && p.ctrl === n.id && !p.cap);
  if (own.length < 2) return [];
  const cap = n.cap >= 0 ? S.P[n.cap] : null;
  const scored = own.map((p) => {
    const far = cap ? (p.cx - cap.cx) ** 2 + (p.cy - cap.cy) ** 2 : 0;
    return { p, s: far + (p.unrest || 0) * 80 + hash(n.name + p.id + 'rb') * 40 };
  }).sort((a, b) => b.s - a.s);
  const k = clamp(Math.round(own.length * 0.28), 1, Math.max(1, own.length - 1));
  return scored.slice(0, k).map((x) => x.p);
}

function spareSlot() {
  return S.NA.find((n) => n.spare && !n.alive);
}

export function splitOff(n) {
  const taken = takeProvinces(n);
  if (!taken.length) return null;
  const r = spareSlot();
  if (!r) return `${n.name} is in revolt, but the rebels cannot hold land.`;
  const cells = taken.reduce((s, p) => s + p.n, 0);
  const tot = S.P.filter((p) => p.owner === n.id).reduce((s, p) => s + p.n, 0) || 1;
  const share = clamp(cells / tot, 0.08, 0.45);
  const largest = taken.slice().sort((a, b) => b.n - a.n)[0];
  const col = n.col.map((c, i) => clamp(Math.round(c * (i === 0 ? 0.55 : 0.4) + (i === 0 ? 40 : 10)), 0, 255));
  r.absent = false; r.alive = true; r.ai = true;
  r.name = 'Free ' + (largest.name || n.name);
  r.iso = ('R' + n.iso).slice(0, 3);
  r.col = col; r.hex = hex(col); r._cs = null; r._csk = null;
  r.cont = n.cont; r.gov = 'ana'; r.ideo = 'Anarchy';
  r.pop0 = r.pop = Math.max(20000, n.pop * share);
  r.gdp0 = r.gdp = Math.max(20, n.gdp * share);
  r.gpc = r.gdp * 1e6 / r.pop;
  r.daily = r.gdp / 365;
  r.A0 = clamp(Math.round((n.A0 || 4) * share * 1.1), 2, 80);
  r.treasury = r.daily * 12; r.pp = 80; r.rp = 20;
  r.unrest = 55; r.growth = 1; r.jobless = 16; r.infl = 6; r.gi = 1;
  r.tax = 20; r.intr = 5; r.def = 80; r.infra = 40; r.emp = 40;
  r.al = -1; r.casualties = 0; r.techs = {}; r.slots = [null, null];
  r.leader = 'Rebel council'; r.title = 'Commander';
  r.upDiv = r.daily * 0.0125 / r.A0; r.recCost = r.upDiv * 60;
  n.pop = Math.max(n.pop * (1 - share), 10000);
  n.gdp = Math.max(n.gdp * (1 - share), 20);
  n.daily = n.gdp / 365;
  n.unrest = Math.max(40, n.unrest - 20);
  for (const p of taken) {
    p.owner = r.id; p.ctrl = r.id; p.occ = 0; p.cap = false; p.unrest = Math.max(p.unrest || 0, 50);
    (S.G.pdirty || (S.G.pdirty = new Set())).add(p.id);
  }
  r.cap = largest.id; largest.cap = true;
  const ptot = taken.reduce((s, p) => s + p.n, 0) || 1;
  for (const p of taken) p.val = r.daily * p.n / ptot;
  const left = S.P.filter((p) => p.owner === n.id);
  const ltot = left.reduce((s, p) => s + p.n, 0) || 1;
  for (const p of left) p.val = n.daily * p.n / ltot;
  initBudget(r); initPolitics(r); recalcMods(r); recalcMods(n);
  r.gov = 'ana'; recalcMods(r);
  // Armies already in the breakaway land join the revolt; spawn a core force.
  for (const a of S.G.armies) if (taken.some((p) => p.id === a.at) && a.o === n.id) a.o = r.id;
  let rem = r.A0;
  spawn(r.id, r.cap, Math.max(2, Math.round(r.A0 * 0.5))); rem -= Math.round(r.A0 * 0.5);
  for (const p of taken) {
    if (p.id === r.cap || rem < 1) continue;
    const amt = Math.max(1, Math.round(rem / 3));
    spawn(r.id, p.id, amt); rem -= amt;
  }
  declareWar(r.id, n.id, false, null, { reason: 'revolt' });
  S.G.dirty = true; S.G.fdirty = true; S.G.labelsDirty = true;
  return `Rebels in ${n.name} have broken away as <b>${r.name}</b>.`;
}
