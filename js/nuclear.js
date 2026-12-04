import { ZERO } from './config.js';
// Nuclear weapons: the last military tech, a long program, world reactions, and nuclear winter.
import { S } from './state.js';
import { clamp } from './util.js';
import { allied, atWar } from './relations.js';

export const NUKE_TECH = 'arm6';
export const PROGRAM_DAYS = 180;   // about six game months
export const PROGRAM_COST_DAYS = 60; // costs 60 days of tax income up front
export const START_NUCLEAR = ['United States of America', 'Russia', 'China', 'United Kingdom', 'France', 'India', 'Pakistan', 'Israel', 'North Korea'];
// Countries whose public would never accept the bomb.
const PACIFIST = new Set(['New Zealand', 'Ireland', 'Austria', 'Costa Rica', 'Iceland', 'Switzerland', 'Japan', 'Norway', 'Sweden', 'Finland', 'Denmark', 'Netherlands', 'Belgium', 'Luxembourg', 'Portugal', 'Uruguay', 'Chile']);
// Real-world rivals that fight specific programs: [opponent, target]
const RIVALS = [
  ['United States of America', 'Iran'], ['Israel', 'Iran'], ['United States of America', 'North Korea'],
  ['Russia', 'Ukraine'], ['Russia', 'Poland'], ['China', 'Taiwan'], ['China', 'Japan'], ['India', 'Pakistan'],
  ['Pakistan', 'India'], ['United States of America', 'Venezuela'], ['United States of America', 'Cuba'],
  ['Saudi Arabia', 'Iran'], ['Turkey', 'Greece'], ['Greece', 'Turkey'], ['South Korea', 'North Korea'],
];

export function initNukes() {
  for (const n of S.NA) {
    n.nuke = { st: 'none', prog: 0, start: 0, alarm: 0 };
    if (!ZERO && START_NUCLEAR.includes(n.name) && n.alive) { n.nuke.st = 'armed'; n.techs[NUKE_TECH] = 1; }
    n.prov0 = S.P.filter((p) => p.owner === n.id).length;
  }
}

export const isNuclear = (n) => n.nuke && n.nuke.st === 'armed';
export function nukeStatus(n) {
  if (!n.nuke) return 'None';
  if (n.nuke.st === 'armed') return 'Armed';
  if (n.nuke.st === 'prog') return `Program ${Math.round(n.nuke.prog / PROGRAM_DAYS * 100)}%`;
  if (n.techs && n.techs[NUKE_TECH]) return 'Researched, no program';
  return 'None';
}

const byName = (s) => S.NA[S.BYN[s]];
function expanded(n) { const now = S.P.filter((p) => p.owner === n.id).length; return n.prov0 > 0 && now > n.prov0 * 1.3 + 1; }

// Who blocks a program, and how likely a parliament says yes.
export function programCheck(n) {
  const out = { ok: true, vote: false, yes: 100, why: [], opponents: [] };
  if (!n.techs[NUKE_TECH]) { out.ok = false; out.why.push('Research Nuclear weapons first (last Army tech).'); return out; }
  if (n.nuke.st !== 'none') { out.ok = false; out.why.push(n.nuke.st === 'armed' ? 'You already have nuclear weapons.' : 'Your program is already running.'); return out; }
  if (n.gov === 'dem' && !n.emergency) {
    out.vote = true;
    const greens = n.parl.parties.filter((p) => /Green|Social Dem/.test(p.name)).reduce((a, p) => a + p.share, 0);
    let yes = n.parl.govShare * 100 - greens * 0.8 - (n.free - 60) * 0.4 + (S.G.wars.some((w) => w.a === n.id || w.b === n.id) ? 15 : 0);
    if (PACIFIST.has(n.name)) yes = Math.min(yes, 4);
    out.yes = clamp(Math.round(yes), 1, 95);
    out.why.push(`Parliament must vote: about ${out.yes}% yes (50% needed).`);
  } else if (n.gov === 'ana') out.why.push('There is no parliament to stop you.');
  else out.why.push('Your leader decides alone.');
  out.opponents = opponentsOf(n).map((o) => o.name);
  if (out.opponents.length) out.why.push('Expect resistance from ' + out.opponents.slice(0, 4).join(', ') + (out.opponents.length > 4 ? ` and ${out.opponents.length - 4} more` : '') + '.');
  return out;
}

export function opponentsOf(n) {
  const set = new Set();
  for (const [a, b] of RIVALS) if (b === n.name) { const o = byName(a); if (o && o.alive) set.add(o); }
  // Great powers oppose new programs from non-allies; everyone opposes a state that grew by conquest.
  const top = S.NA.filter((x) => x.alive && x.id !== n.id).sort((a, b) => b.gdp - a.gdp).slice(0, 8);
  for (const o of top) if (!allied(o.id, n.id) && (n.gov !== 'dem' || o.gov !== 'dem' || expanded(n))) set.add(o);
  if (expanded(n)) for (const o of S.NA) if (o.alive && o.id !== n.id && !allied(o.id, n.id) && o.gdp > 50000) set.add(o);
  return [...set].filter((o) => o.id !== n.id);
}

export function startProgram(n) {
  const c = programCheck(n);
  if (!c.ok) return c.why[0];
  const cost = n.incD * PROGRAM_COST_DAYS;
  if (c.vote && S.R() * 100 >= c.yes) { n.pp = Math.max(0, n.pp - 20); return `Parliament voted NO on a nuclear program (${c.yes}% yes).`; }
  n.treasury -= cost;
  n.nuke.st = 'prog'; n.nuke.prog = 0; n.nuke.start = S.G.day;
  S.G.nukeScare = (S.G.nukeScare || 0) + 0.004;
  S.onNews && S.onNews(`<b style="color:${n.hex}">${n.name}</b> has started a nuclear weapons program`);
  return null;
}

// Daily: programs advance, the world reacts, and the AI keeps a last-resort finger on the button.
export function tickNukes() {
  const G = S.G;
  for (const n of S.NA) {
    if (!n.alive || !n.nuke) continue;
    // AI starts a program when it reaches the tech.
    if (n.ai && n.nuke.st === 'none' && n.techs[NUKE_TECH] && S.R() < 0.01) {
      const c = programCheck(n);
      if (c.ok && (!c.vote || S.R() * 100 < c.yes) && n.treasury > n.incD * PROGRAM_COST_DAYS) startProgram(n);
    }
    // Alarm grows as the Army tree climbs toward the bomb.
    const tier = [1, 2, 3, 4, 5].filter((t) => n.techs['arm' + t]).length;
    if (n.nuke.st === 'prog') {
      n.nuke.prog += 1;
      if (n.nuke.prog >= PROGRAM_DAYS) {
        n.nuke.st = 'armed';
        S.onNews && S.onNews(`<b style="color:${n.hex}">${n.name}</b> now has nuclear weapons`);
      }
    }
    if (n.nuke.st === 'prog' || (tier >= 4 && n.nuke.st === 'none' && !START_NUCLEAR.includes(n.name))) react(n, n.nuke.st === 'prog' ? 1 : 0.25);
    // AI last resort: capital lost or almost wiped out.
    if (n.ai && isNuclear(n) && G.day > 30) {
      const capLost = n.cap >= 0 && S.P[n.cap].ctrl !== n.id && atWar(n.id, S.P[n.cap].ctrl);
      const own = S.P.filter((p) => p.owner === n.id && p.ctrl === n.id).length;
      const dying = n.prov0 > 2 && own <= Math.max(1, n.prov0 * 0.2);
      if ((capLost || dying) && S.R() < 0.004) { launchNuke(n.id); return; }
    }
  }
}

function react(n, k) {
  const opp = opponentsOf(n);
  for (const o of opp) {
    if (o.id === S.G.me || !o.alive) continue;
    const N = S.N;
    // Sanction
    if (!S.SAN[o.id * N + n.id] && S.R() < 0.02 * k) {
      S.SAN[o.id * N + n.id] = 1; S.TRD[o.id * N + n.id] = S.TRD[n.id * N + o.id] = 0;
      S.OP[o.id * N + n.id] -= 20;
      S.onNews && S.onNews(`<b style="color:${o.hex}">${o.name}</b> sanctions <b style="color:${n.hex}">${n.name}</b> over its nuclear program`);
    }
    // Threat
    else if (S.R() < 0.006 * k) {
      S.OP[o.id * N + n.id] -= 10;
      S.onNews && S.onNews(`<b style="color:${o.hex}">${o.name}</b> warns <b style="color:${n.hex}">${n.name}</b>: stop the program or face war`);
    }
    // Invade to stop it (only strong opponents, only when a program is actually running)
    else if (n.nuke.st === 'prog' && !atWar(o.id, n.id) && !allied(o.id, n.id) && (o.army || o.A0) > (n.army ?? n.A0) * 1.2 && S.R() < 0.004 * k) {
      S.onWarHook && S.onWarHook(o.id, n.id, 'to stop its nuclear program');
    }
  }
  // Some friendly neighbours prefer to ally with a rising nuclear state.
  if (k >= 1 && n.al < 0 && S.R() < 0.003) {
    const f = S.NA.find((x) => x.alive && x.id !== n.id && x.id !== S.G.me && x.al < 0 && S.OP[x.id * S.N + n.id] > 30);
    if (f) S.onAllyHook && S.onAllyHook(f.id, n.id);
  }
}

// One launch ends the world.
export function launchNuke(by, target) {
  const G = S.G;
  if (G.over) return;
  const n = S.NA[by];
  G.over = 'nuke';
  G.nukeBy = by; G.nukeDay = G.day; G.nukeTarget = target;
  for (const x of S.NA) x.alive = false;
  G.armies = []; G.ships = [];
  S.nukeFx = { t0: performance.now(), pid: target != null && S.NA[target] && S.NA[target].cap >= 0 ? S.NA[target].cap : n.cap };
  S.onNuke && S.onNuke(by, target);
}
