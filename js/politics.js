// Government, parliament, factions, cabinet, ideologies, demands and actions.
import { S } from './state.js';
import { clamp, hash } from './util.js';
import { FN, LN } from './catalog.js';
import { addTroops } from './military.js';
import { econ, unrestLabel, setTarget, baseOf } from './economy.js';

export { unrestLabel };

// ---- ideologies ----
export const IDEOS = {
  dem: { name: 'Democracy', icon: 'people', col: '#4f86d9', desc: 'Free elections and a free press. Parliament votes on your wars, and the people feel every war more.',
    str: ['Research +15%', 'Tax income +10%', 'AI democracies trust you: they ally with you and answer your calls to arms more readily'],
    weak: ['Parliament votes on your wars and big budget changes', 'War unrest +30%', 'No crackdowns'],
    mod: { res: 0.15, inc: 0.1 } },
  com: { name: 'Communism', icon: 'hammer', col: '#c0392b', desc: 'The party runs the state and the economy. Jobs for all, but growth is slow.',
    str: ['Unemployment -2.5 pts', 'Army upkeep -20%', 'Conscription laws at half price', '+0.5 political power a day'],
    weak: ['Growth -1 pt', 'Research -10%', 'AI democracies distrust you'],
    mod: { jobless: -2.5, upkeep: -0.2, pp: 0.5, growth: -1, res: -0.1 } },
  fas: { name: 'Fascism', icon: 'shield', col: '#b7791f', desc: 'A strongman state built for war. The people rally to the flag.',
    str: ['Army attack +10%', 'War unrest -30%', '+0.5 political power a day'],
    weak: ['Freedom score falls', 'Research -5%', 'Almost everyone distrusts you'],
    mod: { atk: 0.1, pp: 0.5, res: -0.05 } },
  mon: { name: 'Monarchism', icon: 'crown', col: '#8e44ad', desc: 'A crown above politics. Stable, slow and traditional.',
    str: ['Unrest -5 pts', '+0.3 political power a day'],
    weak: ['Growth -0.5 pts', 'Freedom score falls slowly'],
    mod: { unrest: -5, pp: 0.3, growth: -0.5 } },
  aut: { name: 'Authoritarianism', icon: 'lock', col: '#7f8c8d', desc: 'Power held by a small circle. No votes needed, but no trust either.',
    str: ['No parliament votes', 'Crackdowns allowed', '+0.4 political power a day'],
    weak: ['Tax income -5%', 'AI democracies distrust you'],
    mod: { pp: 0.4, inc: -0.05 } },
  ana: { name: 'Anarchism', icon: 'flame', col: '#95a5a6', desc: 'No state at all, in theory. In practice, chaos.',
    str: ['Unrest from the budget halved'], weak: ['Tax income -30%', 'Army upkeep +20%'],
    mod: { inc: -0.3, upkeep: 0.2 } },
};
export const IDEO_ORDER = ['dem', 'com', 'fas', 'ana', 'mon', 'aut'];

function govFromIdeo(ideo, free) {
  if (/one-party/i.test(ideo)) return 'com';
  if (/absolute monarchy|theocracy/i.test(ideo)) return 'mon';
  if (free >= 50) return 'dem';
  return 'aut';
}

export const PARTIES = [
  ['Liberals', '#f1c40f', 'centre'], ['Nationalists', '#2c3e70', 'right'], ['Socialists', '#6c3483', 'left'],
  ['Conservatives', '#1f6fd0', 'centre-right'], ['Social Democrats', '#e0245e', 'centre-left'],
  ['Greens', '#2e8b57', 'left'], ['Libertarians', '#154c9a', 'right'],
];

export const FACTIONS = [
  { k: 'mil', name: 'Military', power: 15, wants: 'Wants a bigger defence budget, more conscripts and won wars', give: 'Defence budget +10%', icon: 'star', col: '#6b8e23' },
  { k: 'ind', name: 'Industry', power: 25, wants: 'Wants low taxes, low interest rates and growth', give: 'Taxes -1 point', icon: 'gear', col: '#d4a017' },
  { k: 'wrk', name: 'Workers', power: 25, wants: 'Wants jobs, social spending and peace', give: 'Social spending +5%', icon: 'hammer', col: '#c0392b' },
  { k: 'int', name: 'Intellectuals', power: 20, wants: 'Wants education, research and freedom', give: 'Education +5%', icon: 'book', col: '#2980b9' },
  { k: 'frm', name: 'Farmers', power: 15, wants: 'Wants roads, low taxes and stable prices', give: 'Infrastructure +5%', icon: 'leaf', col: '#27ae60' },
];

export const POSTS = ['Finance', 'Defence', 'Foreign Affairs', 'Interior', 'Science'];
export const TRAITS = {
  Finance: [['Big spender', [['Unemployment -0.5 pts', 'jobless', -0.5]], [['Inflation +0.5 pts', 'infl', 0.5]]],
    ['Penny pincher', [['Inflation -0.5 pts', 'infl', -0.5]], [['Growth -0.2 pts', 'growth', -0.2]]],
    ['Reformer', [['Growth +0.3 pts', 'growth', 0.3]], [['Unrest +1 pt', 'unrest', 1]]]],
  Defence: [['Career general', [['Army +5%', 'atk', 0.05]], [['Intelligence -5%', 'res', -0.02]]],
    ['Logistics expert', [['Army speed +8%', 'spd', 0.08]], [['Defence costs +5%', 'upkeep', 0.05]]],
    ['Hawk', [['Army +8%', 'atk', 0.08]], [['War unrest +10%', 'unrest', 1.5]]]],
  'Foreign Affairs': [['Trade envoy', [['Industry approval +8', 'fac_ind', 8]], [['AI opinion -5', 'op', -5]]],
    ['Diplomat', [['AI opinion +10', 'op', 10]], [['Military approval -5', 'fac_mil', -5]]],
    ['Nationalist', [['Military approval +8', 'fac_mil', 8]], [['AI opinion -10', 'op', -10]]]],
  Interior: [['Hardliner', [['Unrest -3 pts', 'unrest', -3]], [['Freedom -0.2', 'free', -0.2]]],
    ['Moderate', [['Unrest -1 pt', 'unrest', -1]], [['Political power -0.1 a day', 'pp', -0.1]]]],
  Science: [['Lab founder', [['Research +10%', 'res', 0.1]], [['Costs 1% of tax income', 'inc', -0.01]]],
    ['Engineer', [['Growth +0.2 pts', 'growth', 0.2]], [['Research -2%', 'res', -0.02]]]],
};

const nm = (seed) => FN[(hash(seed + 'f') * FN.length) | 0] + ' ' + LN[(hash(seed + 'l') * LN.length) | 0];

export function makeMinister(n, post, seed) {
  const list = TRAITS[post];
  const t = list[(hash(n.name + post + seed) * list.length) | 0];
  return { name: nm(n.name + post + seed), post, trait: t[0], plus: t[1], minus: t[2] };
}

export function initPolitics(n) {
  n.gov = govFromIdeo(n.ideo, n.free);
  // Who the people back
  const s = { dem: 0, com: 0, fas: 0, ana: 0, mon: 0, aut: 0 };
  if (n.gov === 'dem') s.dem = clamp(Math.round(n.free * 0.55), 30, 60);
  else s[n.gov] = clamp(Math.round(60 - n.free * 0.3), 35, 70);
  if (n.gov !== 'dem') s.dem = Math.round(n.free * 0.3);
  n.ideoSup = s;
  // Parliament (democracies)
  const seats = clamp(Math.round(n.pop / 120000), 100, 650);
  let parts = PARTIES.map((p, i) => ({ name: p[0], col: p[1], lean: p[2], share: 3 + hash(n.name + p[0]) * 26 }));
  const tot = parts.reduce((a, p) => a + p.share, 0);
  parts.forEach((p) => { p.share = p.share / tot * 100; p.base = p.share; });
  parts.sort((a, b) => b.share - a.share);
  n.parl = { seats, parties: parts, banned: false };
  seatParl(n);
  n.nextElection = 300 + Math.floor(hash(n.name + 'el') * 200);
  n.factions = {};
  for (const f of FACTIONS) n.factions[f.k] = { app: 45 + hash(n.name + f.k) * 25, boost: 0 };
  n.cabinet = {};
  POSTS.forEach((p, i) => { n.cabinet[p] = i < 3 ? makeMinister(n, p, 0) : null; });
  n.demand = null; n.demandCd = 30 + Math.floor(hash(n.name + 'dm') * 60);
  n.angry = 0; n.emergency = false; n.justify = {}; n.subUnrest = n.subIdeo && /Nation|Popul/i.test(n.subIdeo) ? 1 : 0;
  n.ideoProm = {};
  recalcPolitics(n);
}

export function seatParl(n) {
  const pr = n.parl; let left = pr.seats;
  pr.parties.forEach((p, i) => { p.seatsN = Math.round(p.share / 100 * pr.seats); });
  const sum = pr.parties.reduce((a, p) => a + p.seatsN, 0);
  if (pr.parties.length) pr.parties[0].seatsN += pr.seats - sum;
  const order = pr.parties.slice().sort((a, b) => b.seatsN - a.seatsN);
  let have = 0; pr.parties.forEach((p) => { p.gov = false; });
  for (const p of order) { if (have > pr.seats / 2) break; p.gov = true; have += p.seatsN; }
  pr.govShare = have / pr.seats;
  pr.lead = order[0];
}

export function govLean(n) {
  if (n.gov !== 'dem') return IDEOS[n.gov].name.toLowerCase() + ' rule';
  const l = n.parl.lead ? n.parl.lead.lean : 'centre';
  return l + ' government';
}
export function freedomLabel(f) {
  return f >= 80 ? 'Full democracy' : f >= 60 ? 'Flawed democracy' : f >= 40 ? 'Hybrid regime' : 'Authoritarian regime';
}

export function recalcPolitics(n) {
  const m = { ...(IDEOS[n.gov] ? IDEOS[n.gov].mod : {}) };
  const add = (k, v) => { m[k] = (m[k] || 0) + v; };
  n.facAdj = { mil: 0, ind: 0, wrk: 0, int: 0, frm: 0 };
  for (const post of POSTS) {
    const mi = n.cabinet && n.cabinet[post]; if (!mi) continue;
    for (const [, k, v] of [...mi.plus, ...mi.minus]) {
      if (k.startsWith('fac_')) n.facAdj[k.slice(4)] += v;
      else if (k === 'op' || k === 'free') continue;
      else add(k, v);
    }
  }
  if (n.emergency) add('pp', 1);
  n.pmod = m;
}

// ---- votes ----
export const needsVote = (n) => n.gov === 'dem' && !n.emergency;

// Which factions care about each budget line, and which way they like it to move.
const CARE = {
  tax:  [['ind', -1, 'Industry'], ['frm', -1, 'Farmers']],
  intr: [['ind', -1, 'Industry'], ['frm', 1, 'Farmers']],
  def:  [['mil', 1, 'Military']],
  edu:  [['int', 1, 'Intellectuals']],
  soc:  [['wrk', 1, 'Workers']],
  emp:  [['wrk', 1, 'Workers']],
  infra:[['frm', 1, 'Farmers']],
};
const NAMES = { tax: 'tax', intr: 'interest rate', def: 'defence', edu: 'education', soc: 'social security', emp: 'employment', infra: 'infrastructure' };

export function voteOn(n, k, val) {
  const cur = n.tgt && n.tgt[k] != null ? n.tgt[k] : n[k];
  const d = val - cur;
  const care = CARE[k] || [];
  let yes = 0, no = 0;
  const rows = [];
  for (const [fk, dir, name] of care) {
    const app = (n.factions[fk] && n.factions[fk].app) || 50;
    const likes = dir * d > 0;
    const power = (FACTIONS.find((f) => f.k === fk) || { power: 20 }).power;
    if (likes) { yes += app * power; no += (100 - app) * power; }
    else { no += app * power; yes += (100 - app) * power; }
    rows.push({ name, app: Math.round(app), likes, power });
  }
  const pass = !rows.length ? true : yes > no;
  rows.sort((a, b) => b.power - a.power);
  const star = pass ? (rows.find((r) => r.likes) || rows[0]) : (rows.find((r) => !r.likes) || rows[0]);
  const reason = star
    ? (pass ? `Passed: ${star.name} ${star.app}% approve` : `Failed: ${star.name} ${star.app}% oppose`)
    : (pass ? 'Passed.' : 'Failed.');
  const yesPct = rows.length ? Math.round(yes / (yes + no) * 100) : 100;
  return { pass, reason, yes: yesPct, rows };
}
export function voteChance(n, size, k, val) {
  if (k != null && val != null) return voteOn(n, k, val).yes;
  const g = n.parl.govShare * 100;
  const facs = Object.values(n.factions).reduce((a, f) => a + f.app, 0) / FACTIONS.length;
  return clamp(g + (facs - 50) * 0.3 - (size || 0) * 1.2 - n.unrest * 0.15, 5, 95);
}
export function proposeBudget(n, k, val) {
  const v = voteOn(n, k, val);
  if (v.pass) setTarget(n, k, val);
  return v;
}


// ---- actions (Politics > Actions) ----
const taxDays = (n, d) => n.incD * d;
export const ACTIONS = [
  { id: 'post', name: 'Postpone the power check', good: 'Next scheduled takeover check two years later', bad: 'Freedom score -0.6, people get angrier', pp: 60,
    run(n) { n.nextElection += 730; n.free = Math.max(0, n.free - 6); n.angry += 4; } },
  { id: 'ban', name: 'Ban extremist parties', good: 'Fascist, communist, anarchist and monarchist parties are dissolved; movements weakened for two years', bad: 'Freedom score -0.8, people get angrier', pp: 70,
    run(n) { for (const k of ['com', 'fas', 'ana', 'mon']) if (k !== n.gov) n.ideoSup[k] = Math.max(0, n.ideoSup[k] * 0.4); n.free = Math.max(0, n.free - 8); n.angry += 5; } },
  { id: 'emerg', name: 'Seize emergency powers', good: 'Rule by decree: no more elections, +1 political power per day', bad: 'Freedom score -2, people get much angrier', pp: 100,
    run(n) { n.emergency = true; n.free = Math.max(0, n.free - 20); n.angry += 10; recalcPolitics(n); } },
  { id: 'welfare', name: 'Welfare package', good: 'Unrest -5 pts now and people stay calmer for months', bad: 'Costs 20 days of tax income', pp: 39, money: (n) => taxDays(n, 20),
    run(n) { n.unrest = Math.max(0, n.unrest - 5); n.angry = Math.max(-6, n.angry - 4); } },
  { id: 'prop', name: 'Propaganda campaign', good: 'Public mood improves for a while; extremists lose support', bad: '', pp: 35,
    run(n) { n.unrest = Math.max(0, n.unrest - 4); for (const k of ['com', 'fas', 'ana']) if (k !== n.gov) n.ideoSup[k] = Math.max(0, n.ideoSup[k] - 2); } },
  { id: 'police', name: 'Expand the police', good: 'Unrest -3 pts; in a civil war the rebels lose 15% of their strength', bad: 'Costs 10 days of tax income, freedom score -0.2', pp: 14, money: (n) => taxDays(n, 10),
    run(n) { n.unrest = Math.max(0, n.unrest - 3); n.free = Math.max(0, n.free - 2); } },
];
export const DECISIONS = [
  { id: 'mob', name: 'General mobilisation', good: '+8 divisions at the capital', bad: 'Unrest +8 pts', pp: 35,
    run(n) { if (n.cap >= 0 && S.P[n.cap].ctrl === n.id) addTroops(n.id, n.cap, 8); n.unrest = Math.min(100, n.unrest + 8); } },
  { id: 'stim', name: 'Stimulus package', good: 'Growth +1.5 pts for a while', bad: 'Costs 8 days of tax income', pp: 40, money: (n) => taxDays(n, 8),
    run(n) { n.growth += 1.5; } },
  { id: 'mlaw', name: 'Martial law', good: 'Unrest -20 pts', bad: 'Freedom score -0.5, democracies cannot do this', pp: 50, nodem: true,
    run(n) { n.unrest = Math.max(0, n.unrest - 20); n.free = Math.max(0, n.free - 5); } },
];

export function actionCost(n, a) {
  // The government's agenda makes some actions cheaper or dearer.
  let k = 1;
  if (a.id === 'welfare' && n.gov === 'dem' && n.parl.lead && /right/.test(n.parl.lead.lean)) k = 1.3;
  if (a.id === 'police' && n.parl.lead && /right/.test(n.parl.lead.lean)) k = 0.7;
  return { pp: Math.round(a.pp * k), money: a.money ? a.money(n) * k : 0, k };
}
export function actionBlock(n, a) {
  if (a.dem && n.gov !== 'dem') return 'Only democracies hold elections.';
  if (a.dem && n.emergency) return 'You rule by decree: there are no elections.';
  if (a.nodem && n.gov === 'dem' && !n.emergency) return 'Democracies cannot declare martial law.';
  if (a.id === 'emerg' && n.emergency) return 'You already rule by decree.';
  return null;
}
export function runAction(n, id) {
  const a = [...ACTIONS, ...DECISIONS].find((x) => x.id === id); if (!a) return 'Unknown action';
  const bl = actionBlock(n, a); if (bl) return bl;
  const c = actionCost(n, a);
  if (n.pp < c.pp) return `Needs ${c.pp} PP (you have ${Math.floor(n.pp)}).`;
  n.pp -= c.pp; n.treasury -= c.money;
  a.run(n);
  return null;
}

// ---- parliament ----
export function supportParty(n, i, sign) {
  const pp = sign > 0 ? 30 : 40;
  if (n.pp < pp) return `Needs ${pp} PP.`;
  n.pp -= pp;
  const p = n.parl.parties[i]; p.share = clamp(p.share + sign * 3, 0.5, 70);
  const tot = n.parl.parties.reduce((a, x) => a + x.share, 0);
  n.parl.parties.forEach((x) => { x.share = x.share / tot * 100; });
  return null;
}

export function strongestIdeo(n) {
  return IDEO_ORDER.slice().sort((a, b) => (n.ideoSup[b] || 0) - (n.ideoSup[a] || 0))[0];
}
export function callElection(n, k) {
  k = k || strongestIdeo(n);
  if (k === n.gov) return 'Already in power.';
  if ((n.ideoSup[k] || 0) <= (n.ideoSup[n.gov] || 0)) return 'That faction is not the strongest.';
  n.gov = k; recalcPolitics(n);
  n.nextElection = S.G.day + 365;
  return null;
}
// Scheduled check: current faction holds, or a stronger rival takes over.
export function resolvePowerCheck(n) {
  n.nextElection = S.G.day + 365;
  const k = strongestIdeo(n);
  if (k === n.gov) return { kind: 'hold', msg: `${IDEOS[n.gov].name} remains the strongest faction in ${n.name}.` };
  if (n.id === S.G.me) return { kind: 'takeover', k, msg: `${IDEOS[k].name} has taken over ${n.name}.` };
  n.gov = k; recalcPolitics(n);
  return { kind: 'ai', k, msg: `${IDEOS[k].name} has taken power in ${n.name}.` };
}
export function runElection(n) { return resolvePowerCheck(n).msg; }

// ---- ideologies ----
export function promoteIdeo(n, k, sign) {
  if (n.pp < 35) return 'Needs 35 PP.';
  n.pp -= 35;
  if (sign > 0) { n.ideoSup[k] = Math.min(90, n.ideoSup[k] + 5); n.ideoProm[k] = true; }
  else for (const x of IDEO_ORDER) if (x !== k) n.ideoSup[x] = Math.max(0, n.ideoSup[x] - 3);
  return null;
}
export function seizeIdeo(n, k) {
  if (n.ideoSup[k] < 40) return 'Win 40% support first.';
  if (n.pp < 100) return 'Needs 100 PP.';
  n.pp -= 100; n.gov = k; recalcPolitics(n); n.unrest = Math.min(100, n.unrest + 10);
  return null;
}

// ---- factions & cabinet ----
export function meetFaction(n, k) {
  if (n.pp < 40) return 'Needs 40 PP.';
  n.pp -= 40; n.factions[k].boost += 12; return null;
}
export function giveIn(n, k) {
  const add = (kk, v) => setTarget(n, kk, n.tgt[kk] + v);
  if (k === 'mil') add('def', 10);
  if (k === 'ind') add('tax', -1);
  if (k === 'wrk') add('soc', 5);
  if (k === 'int') add('edu', 5);
  if (k === 'frm') add('infra', 5);
  n.factions[k].boost += 15;
  return null;
}
export function appoint(n, post) {
  if (n.pp < 25) return 'Needs 25 PP.';
  n.pp -= 25;
  n.cabinet[post] = makeMinister(n, post, Math.floor(S.R() * 1e6));
  recalcPolitics(n);
  return null;
}

// ---- demands ----
// Plain data (no functions) so demands survive save/load.
const DEMANDS = [
  (n) => ({ text: `Bring unemployment below ${(n.jobless - 1.4).toFixed(1)}%`, k: 'jobless', lt: 1, v: n.jobless - 1.4 }),
  (n) => ({ text: `Bring inflation below ${Math.max(1, n.infl - 1).toFixed(1)}%`, k: 'infl', lt: 1, v: Math.max(1, n.infl - 1) }),
  (n) => ({ text: `Get growth above ${(n.growth + 1).toFixed(1)}%`, k: 'growth', lt: 0, v: n.growth + 1 }),
  (n) => ({ text: `Bring unrest below ${Math.max(5, Math.round(n.unrest - 5))}%`, k: 'unrest', lt: 1, v: Math.max(5, n.unrest - 5) }),
];
const demandMet = (x, d) => (d.lt ? x[d.k] < d.v : x[d.k] > d.v);

export function tickPolitics(n) {
  const G = S.G;
  // Faction approval drifts toward what the budget gives them.
  const t = n.tax - n.tax0, i = n.intr - n.intr0;
  const atWar = G.wars.some((w) => w.a === n.id || w.b === n.id);
  const target = {
    mil: 50 + (n.def - 100) * 0.5 + (atWar ? 5 : 0),
    ind: 55 - t * 3 - i * 4 + n.growth * 3,
    wrk: 60 + (n.emp - 100) * 0.4 + (n.soc - 100) * 0.3 - n.jobless * 1.5 - (atWar ? 8 : 0),
    int: 45 + (n.edu - 100) * 0.5 + (n.free - 50) * 0.3,
    frm: 55 - t * 2 + (n.infra - 100) * 0.3 - Math.max(0, n.infl - 3) * 2,
  };
  let fu = 0;
  for (const f of FACTIONS) {
    const st = n.factions[f.k];
    const goal = clamp(target[f.k] + st.boost + (n.facAdj ? n.facAdj[f.k] : 0), 0, 100);
    st.prev = st.app;
    st.app += (goal - st.app) * 0.03;
    st.boost *= 0.995;
    if (st.app < 35) fu += (35 - st.app) * f.power / 100 * 0.4;
  }
  n.facUnrest = fu;
  n.angry = (n.angry || 0) * 0.997;
  // Ideology support drifts. Unrest and war can grow rivals even if you never promote them.
  const atWarN = atWar;
  for (const k of IDEO_ORDER) {
    if (k !== n.gov && !n.ideoProm[k]) n.ideoSup[k] = Math.max(0, n.ideoSup[k] - 0.01);
  }
  if (n.unrest > 70) n.ideoSup.ana = Math.min(90, (n.ideoSup.ana || 0) + 0.05 + (n.unrest > 90 ? 0.07 : 0));
  if (atWarN) n.ideoSup.fas = Math.min(90, (n.ideoSup.fas || 0) + 0.02);
  // Polls settle back (parliament flavour only — they no longer change the government).
  if (n.parl) for (const p of n.parl.parties) p.share += (p.base - p.share) * 0.004;
  let msg = null;
  if (!n.emergency && G.day >= n.nextElection) {
    const r = resolvePowerCheck(n);
    msg = r.msg;
    if (r.kind === 'takeover') S.onTakeover && S.onTakeover(n, r.k);
    else if (r.kind === 'ai') S.onNews && S.onNews(r.msg);
  }
  // Demands
  if (n.demand) {
    n.demand.days--;
    if (demandMet(n, n.demand)) {
      n.pp += 25; n.unrest = Math.max(0, n.unrest - 3);
      msg = `${n.demand.who} are happy: demand met (+25 political power).`;
      n.demand = null; n.demandCd = 90;
    } else if (n.demand.days <= 0) {
      n.angry += 5; msg = `${n.demand.who} are angry: you ignored their demand.`;
      n.demand = null; n.demandCd = 90;
    }
  } else if (--n.demandCd <= 0) {
    const d = DEMANDS[(S.R() * DEMANDS.length) | 0](n);
    const who = n.gov === 'dem' ? 'The ' + n.parl.lead.name : 'The ' + FACTIONS[(S.R() * FACTIONS.length) | 0].name.toLowerCase() + ' faction';
    n.demand = { ...d, who, days: 150 };
  }
  // Military coup at an uprising
  if (n.unrest >= 85 && S.R() < 0.01) {
    n.unrest -= 25; n.pp = Math.max(0, n.pp - 40);
    msg = `Coup attempt in ${n.name}! Unrest is dangerously high.`;
  }
  return msg;
}

export function capitalName(n) {
  return CAPITALS[n.name] || (n.cap >= 0 ? S.P[n.cap].name.replace(' Capital Region', '') : '—');
}
export function govSystem(n) {
  if (GOVSYS[n.name]) return GOVSYS[n.name];
  if (n.emergency) return 'rule by decree';
  return { dem: /monarchy/i.test(n.ideo) ? 'parliamentary monarchy' : 'parliamentary system', com: 'one-party state', fas: 'fascist dictatorship', mon: 'absolute monarchy', aut: 'authoritarian regime', ana: 'no central government' }[n.gov];
}

const CAPITALS = { 'France': 'Paris', 'Germany': 'Berlin', 'Italy': 'Rome', 'Spain': 'Madrid', 'United Kingdom': 'London', 'United States of America': 'Washington, D.C.', 'Canada': 'Ottawa', 'Mexico': 'Mexico City', 'Brazil': 'Brasília', 'Argentina': 'Buenos Aires', 'Chile': 'Santiago', 'Peru': 'Lima', 'Colombia': 'Bogotá', 'Venezuela': 'Caracas', 'Russia': 'Moscow', 'China': 'Beijing', 'Japan': 'Tokyo', 'South Korea': 'Seoul', 'North Korea': 'Pyongyang', 'India': 'New Delhi', 'Pakistan': 'Islamabad', 'Bangladesh': 'Dhaka', 'Indonesia': 'Jakarta', 'Australia': 'Canberra', 'New Zealand': 'Wellington', 'Turkey': 'Ankara', 'Iran': 'Tehran', 'Iraq': 'Baghdad', 'Saudi Arabia': 'Riyadh', 'Egypt': 'Cairo', 'Israel': 'Jerusalem', 'Syria': 'Damascus', 'Ukraine': 'Kyiv', 'Poland': 'Warsaw', 'Sweden': 'Stockholm', 'Norway': 'Oslo', 'Finland': 'Helsinki', 'Denmark': 'Copenhagen', 'Netherlands': 'Amsterdam', 'Belgium': 'Brussels', 'Switzerland': 'Bern', 'Austria': 'Vienna', 'Portugal': 'Lisbon', 'Greece': 'Athens', 'Romania': 'Bucharest', 'Hungary': 'Budapest', 'Czechia': 'Prague', 'Belarus': 'Minsk', 'Kazakhstan': 'Astana', 'Nigeria': 'Abuja', 'South Africa': 'Pretoria', 'Kenya': 'Nairobi', 'Ethiopia': 'Addis Ababa', 'Algeria': 'Algiers', 'Morocco': 'Rabat', 'Libya': 'Tripoli', 'Sudan': 'Khartoum', 'Thailand': 'Bangkok', 'Vietnam': 'Hanoi', 'Philippines': 'Manila', 'Malaysia': 'Kuala Lumpur', 'Afghanistan': 'Kabul', 'Mongolia': 'Ulaanbaatar', 'Cuba': 'Havana', 'Ireland': 'Dublin', 'Serbia': 'Belgrade', 'Bulgaria': 'Sofia', 'Croatia': 'Zagreb', 'Taiwan': 'Taipei', 'Myanmar': 'Naypyidaw', 'Dem. Rep. Congo': 'Kinshasa', 'Angola': 'Luanda', 'Tanzania': 'Dodoma' };
const GOVSYS = { 'France': 'semi-presidential system', 'United States of America': 'presidential system', 'Russia': 'semi-presidential system', 'Germany': 'parliamentary system', 'Italy': 'parliamentary system', 'United Kingdom': 'parliamentary monarchy', 'China': 'one-party state', 'Brazil': 'presidential system', 'Mexico': 'presidential system' };
