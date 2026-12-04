// Story events and decisions for the player, queued behind the "event waiting" pill.
import { S } from './state.js';
import { setTarget, debtRatio } from './economy.js';
import { neighNations } from './map.js';
import { sign } from './market.js';
import { spawn } from './military.js';

const inc = (n) => Math.max(1, n.incD || n.daily || 1);
const cash = (n, days) => { n.treasury += inc(n) * days; };
const op = (a, b, v) => { if (b == null || b < 0) return; S.OP[a * S.N + b] += v; S.OP[b * S.N + a] += v; };
const army = (n, k) => { for (const a of S.G.armies) if (a.o === n.id) a.str = Math.max(0.5, a.str * k); };
const tgt = (n, k, d, lo, hi) => setTarget(n, k, Math.max(lo, Math.min(hi, n.tgt[k] + d)));
const pickN = (n) => { const nb = neighNations(n.id).filter((i) => S.NA[i].alive); return nb.length ? nb[(S.R() * nb.length) | 0] : -1; };
const pickAny = (n) => { const l = S.NA.filter((x) => x.alive && x.id !== n.id && x.gdp > 20000); return l.length ? l[(S.R() * l.length) | 0].id : -1; };
const big = (n) => { const l = S.NA.filter((x) => x.alive && x.id !== n.id).sort((a, b) => b.gdp - a.gdp).slice(0, 8); return l[(S.R() * l.length) | 0].id; };
const nm = (i) => (i >= 0 ? `<b style="color:${S.NA[i].hex}">${S.NA[i].name}</b>` : 'a neighbour');
const prov = (n) => { const l = S.P.filter((p) => p.owner === n.id); return l.length ? l[(S.R() * l.length) | 0] : null; };

// Each event: id, title, when(n) -> bool, text(n, e), choices: [label, tip, fx(n, e) -> result text, good?]
export const EVENTS = [
  { id: 'protest', title: 'Mass protests', when: (n) => n.unrest > 28, text: () => 'Tens of thousands march on the capital demanding change.',
    ch: [['Negotiate', '−20 PP, unrest −8', (n) => { n.pp -= 20; n.unrest -= 8; return 'Talks calm the streets.'; }, 1],
      ['Crack down', 'unrest −4, freedom −4, democracies dislike it', (n) => { n.unrest -= 4; n.free = Math.max(0, n.free - 4); for (const x of S.NA) if (x.gov === 'dem') op(n.id, x.id, -2); return 'Police clear the squares. The world watches.'; }],
      ['Ignore them', 'unrest +5', (n) => { n.unrest += 5; return 'The protests grow.'; }]] },
  { id: 'scandal', title: 'Corruption scandal', when: () => true, text: () => 'Newspapers reveal a minister took bribes from a construction firm.',
    ch: [['Fire the minister', '−15 PP, unrest −3', (n) => { n.pp -= 15; n.unrest -= 3; return 'The minister resigns in disgrace.'; }, 1],
      ['Cover it up', '+5 PP, unrest +6', (n) => { n.pp += 5; n.unrest += 6; return 'The story refuses to die.'; }]] },
  { id: 'quake', title: 'Earthquake', when: () => true, text: (n, e) => `A powerful earthquake hits ${e.p ? '<b>' + e.p + '</b>' : 'the country'}.`, init: (n, e) => { const p = prov(n); e.p = p && p.name; e.pid = p && p.id; },
    ch: [['Full relief effort', '−20 days of income, unrest −4', (n) => { cash(n, -20); n.unrest -= 4; return 'Rescue teams save thousands.'; }, 1],
      ['Minimal response', '−5 days of income, unrest +7, damaged region', (n, e) => { cash(n, -5); n.unrest += 7; if (e.pid != null) S.P[e.pid].ruin = 40; return 'Anger grows in the ruins.'; }]] },
  { id: 'flood', title: 'Catastrophic floods', when: () => true, text: () => 'Weeks of rain burst the river banks. Farms and towns are under water.',
    ch: [['Rebuild', '−15 days of income', (n) => { cash(n, -15); return 'Towns are rebuilt quickly.'; }, 1],
      ['Ask for foreign aid', '−10 PP, +8 days of income', (n) => { n.pp -= 10; cash(n, 8); return 'Aid pours in.'; }]] },
  { id: 'oil', title: 'Oil price shock', when: () => true, text: () => 'A supply cut sends oil prices soaring worldwide.',
    ch: [['Subsidise fuel', '−15 days of income, unrest −2', (n) => { cash(n, -15); n.unrest -= 2; return 'Pump prices stay low.'; }],
      ['Let prices rise', 'inflation +2.5, unrest +4', (n) => { n.infl += 2.5; n.unrest += 4; return 'Drivers are furious.'; }]] },
  { id: 'coup', title: 'Coup attempt!', when: (n) => n.unrest > 40 || n.gov !== 'dem', text: () => 'Officers seize the state TV station and call on the army to rise.',
    ch: [['Send loyal troops', 'army −10%, unrest −5', (n) => { army(n, 0.9); n.unrest -= 5; return 'The coup is crushed.'; }, 1],
      ['Buy off the generals', '−40 PP, −10 days of income', (n) => { n.pp -= 40; cash(n, -10); return 'The officers stand down, richer.'; }],
      ['Address the nation', '60%: unrest −8 · 40%: army −25%', (n) => { if (S.R() < 0.6) { n.unrest -= 8; return 'The people rally to you.'; } army(n, 0.75); return 'Fighting in the barracks costs you dearly.'; }]] },
  { id: 'refugee', title: 'Refugee crisis', when: () => true, text: (n, e) => `War and famine send refugees from ${nm(e.o)} to your borders.`, init: (n, e) => { e.o = pickN(n); },
    ch: [['Take them in', 'population +0.5%, unrest +4, opinion +10', (n, e) => { n.pop *= 1.005; n.unrest += 4; op(n.id, e.o, 10); return 'Camps open at the border.'; }, 1],
      ['Close the border', 'unrest −1, opinion −10', (n, e) => { n.unrest -= 1; op(n.id, e.o, -10); return 'The border is sealed.'; }]] },
  { id: 'tech', title: 'Scientific breakthrough', when: () => true, text: () => 'Your national labs announce a major breakthrough.',
    ch: [['Military use', '+40 research points', (n) => { n.rp += 40; return 'Engineers get to work.'; }, 1],
      ['Civilian use', 'economy +1.5%', (n) => { n.gi *= 1.015; return 'A new industry is born.'; }, 1]] },
  { id: 'elect', title: 'Election season', when: (n) => n.gov === 'dem', text: () => 'Polls open soon. Your party needs a push.',
    ch: [['Big campaign', '−25 PP, unrest −5', (n) => { n.pp -= 25; n.unrest -= 5; return 'Rallies fill stadiums.'; }, 1],
      ['Promise tax cuts', 'taxes −2 pts, unrest −4', (n) => { tgt(n, 'tax', -2, n.tax0 - 20, n.tax0 + 20); n.unrest -= 4; return 'Voters like the promise.'; }]] },
  { id: 'border', title: 'Border incident', when: (n) => neighNations(n.id).length > 0, text: (n, e) => `Soldiers from ${nm(e.o)} crossed your border and fired shots.`, init: (n, e) => { e.o = pickN(n); },
    ch: [['Demand an apology', '+10 PP, opinion −15', (n, e) => { n.pp += 10; op(n.id, e.o, -15); return 'A war of words begins.'; }],
      ['Let it go', 'opinion +5, −5 PP', (n, e) => { n.pp -= 5; op(n.id, e.o, 5); return 'Tensions fade.'; }, 1]] },
  { id: 'trade', title: 'Trade agreement offer', when: () => true, text: (n, e) => `${nm(e.o)} offers a trade agreement. Trade deals grow both economies and the markets.`, init: (n, e) => { e.o = pickAny(n); },
    ch: [['Sign', 'new trade deal, opinion +10', (n, e) => { if (e.o >= 0) { sign(n.id, e.o); op(n.id, e.o, 10); } return 'The deal is signed.'; }, 1],
      ['Decline', 'opinion −5', (n, e) => { op(n.id, e.o, -5); return 'Talks end.'; }]] },
  { id: 'strike', title: 'General strike', when: (n) => n.jobless > 6 || n.infl > 5, text: () => 'Unions shut down factories and ports nationwide.',
    ch: [['Raise wages', '−10 days of income, unrest −8', (n) => { cash(n, -10); n.unrest -= 8; return 'Workers return.'; }, 1],
      ['Wait it out', 'unrest +6, economy −1%', (n) => { n.unrest += 6; n.gi *= 0.99; return 'The strike drags on.'; }]] },
  { id: 'pandemic', title: 'New epidemic', when: () => true, text: () => 'A fast-spreading virus appears in your cities.',
    ch: [['Lockdown', 'economy −1.5%, unrest +3', (n) => { n.gi *= 0.985; n.unrest += 3; return 'Streets go quiet.'; }, 1],
      ['Stay open', 'population −0.3%, unrest +5', (n) => { n.pop *= 0.997; n.unrest += 5; return 'Hospitals overflow.'; }]] },
  { id: 'harvest', title: 'Bumper harvest', when: () => true, text: () => 'Perfect weather brings the best harvest in decades.',
    ch: [['Export it', '+10 days of income', (n) => { cash(n, 10); return 'Grain ships sail.'; }, 1],
      ['Cheap food at home', 'unrest −4, inflation −1', (n) => { n.unrest -= 4; n.infl -= 1; return 'Bread prices fall.'; }, 1]] },
  { id: 'discovery', title: 'Resource discovery', when: () => true, text: () => 'Geologists find huge deposits of oil and rare metals.',
    ch: [['Nationalise', '+25 days of income, big powers dislike it', (n) => { cash(n, 25); op(n.id, big(n), -8); return 'State companies start drilling.'; }, 1],
      ['Invite foreign investors', 'economy +2%', (n) => { n.gi *= 1.02; return 'Investors rush in.'; }, 1]] },
  { id: 'spy', title: 'Spy ring exposed', when: () => true, text: (n, e) => `Counter-intelligence uncovers spies working for ${nm(e.o)}.`, init: (n, e) => { e.o = big(n); },
    ch: [['Expel their diplomats', '+15 PP, opinion −15', (n, e) => { n.pp += 15; op(n.id, e.o, -15); return 'Embassies empty out.'; }],
      ['Quiet swap', '−10 PP, opinion +5', (n, e) => { n.pp -= 10; op(n.id, e.o, 5); return 'Agents are swapped at night.'; }, 1]] },
  { id: 'parade', title: 'Victory parade', when: () => true, text: () => 'Generals want a grand military parade.',
    ch: [['Hold it', '−5 days of income, +10 PP, unrest −2', (n) => { cash(n, -5); n.pp += 10; n.unrest -= 2; return 'Tanks roll past cheering crowds.'; }, 1],
      ['Cancel', 'nothing happens', () => 'The generals sulk.']] },
  { id: 'crash', title: 'Stock market crash', when: () => true, text: () => 'Panic selling wipes out a third of the stock market.',
    ch: [['Bail out the banks', '−30 days of income', (n) => { cash(n, -30); return 'Markets stabilise.'; }, 1],
      ['Let them fail', 'economy −2%, unrest +5', (n) => { n.gi *= 0.98; n.unrest += 5; return 'Banks collapse.'; }]] },
  { id: 'cyber', title: 'Cyber attack', when: () => true, text: (n, e) => `Hackers linked to ${nm(e.o)} knock out the power grid.`, init: (n, e) => { e.o = big(n); },
    ch: [['Retaliate', '+10 PP, opinion −12', (n, e) => { n.pp += 10; op(n.id, e.o, -12); return 'Their servers go dark too.'; }],
      ['Harden defences', '−8 days of income, +15 RP', (n) => { cash(n, -8); n.rp += 15; return 'New firewalls go up.'; }, 1]] },
  { id: 'students', title: 'Student protests', when: () => true, text: () => 'Students occupy universities over fees.',
    ch: [['Fund education', 'education +10%', (n) => { tgt(n, 'edu', 10, 50, 200); return 'Students go back to class.'; }, 1],
      ['Ignore', 'unrest +4', (n) => { n.unrest += 4; return 'Campuses stay occupied.'; }]] },
  { id: 'star', title: 'Celebrity endorsement', when: () => true, text: () => 'The country\'s biggest star praises your government.',
    ch: [['Thank them', '+20 PP', (n) => { n.pp += 20; return 'Approval rises.'; }, 1]] },
  { id: 'separat', title: 'Independence movement', when: (n) => S.P.filter((p) => p.owner === n.id).length > 3, text: (n, e) => `Activists in <b>${e.p}</b> demand independence.`, init: (n, e) => { const p = prov(n); e.p = p ? p.name : 'a region'; },
    ch: [['Grant autonomy', '−20 PP, unrest −4', (n) => { n.pp -= 20; n.unrest -= 4; return 'The region celebrates.'; }, 1],
      ['Suppress it', 'unrest +4, freedom −3', (n) => { n.unrest += 4; n.free = Math.max(0, n.free - 3); return 'Leaders are arrested.'; }]] },
  { id: 'drought', title: 'Drought', when: () => true, text: () => 'No rain for months. Crops are failing.',
    ch: [['Import food', '−12 days of income', (n) => { cash(n, -12); return 'Food ships arrive.'; }, 1],
      ['Ration', 'unrest +6', (n) => { n.unrest += 6; return 'Queues form at shops.'; }]] },
  { id: 'aid', title: 'Plea for help', when: () => true, text: (n, e) => `${nm(e.o)} asks for emergency aid after a disaster.`, init: (n, e) => { e.o = pickN(n) >= 0 ? pickN(n) : pickAny(n); },
    ch: [['Send aid', '−10 days of income, opinion +20', (n, e) => { cash(n, -10); op(n.id, e.o, 20); return 'They will remember this.'; }, 1],
      ['Refuse', 'opinion −6', (n, e) => { op(n.id, e.o, -6); return 'They are disappointed.'; }]] },
  { id: 'arms', title: 'Arms deal', when: () => true, text: (n, e) => `${nm(e.o)} offers modern weapons at a discount.`, init: (n, e) => { e.o = big(n); },
    ch: [['Buy', '−15 days of income, +3 divisions at the capital', (n, e) => { cash(n, -15); if (n.cap >= 0) spawn(n.id, n.cap, 3); op(n.id, e.o, 6); return 'New divisions are ready.'; }, 1],
      ['Decline', 'nothing happens', () => 'Maybe next time.']] },
  { id: 'tourism', title: 'Tourism boom', when: () => true, text: () => 'A viral video makes your country the hottest holiday spot.',
    ch: [['Promote it', '+8 days of income, economy +0.5%', (n) => { cash(n, 8); n.gi *= 1.005; return 'Hotels are full.'; }, 1]] },
  { id: 'cbank', title: 'Central bank warning', when: (n) => n.infl > 5, text: (n) => `Inflation is ${n.infl.toFixed(1)}%. The central bank wants higher interest rates.`,
    ch: [['Raise rates', 'interest +2 pts', (n) => { tgt(n, 'intr', 2, n.intr0 - 5, n.intr0 + 10); return 'Rates go up.'; }, 1],
      ['Overrule them', 'inflation +1, +5 PP', (n) => { n.infl += 1; n.pp += 5; return 'Prices keep climbing.'; }]] },
  { id: 'debt', title: 'Debt crisis', when: (n) => debtRatio(n) > 0.4, text: (n) => `Debt is ${Math.round(debtRatio(n) * 100)}% of GDP. Lenders are nervous.`,
    ch: [['Austerity', 'social security −10%, unrest +5', (n) => { tgt(n, 'soc', -10, 50, 200); n.unrest += 5; return 'Cuts are announced.'; }],
      ['Print money', '+20 days of income, inflation +3', (n) => { cash(n, 20); n.infl += 3; return 'The presses run all night.'; }],
      ['Ask allies for a loan', '−20 PP, +15 days of income', (n) => { n.pp -= 20; cash(n, 15); return 'A rescue loan is agreed.'; }, 1]] },
  { id: 'olympics', title: 'Olympic bid', when: () => true, text: () => 'Your capital can bid to host the Olympic Games.',
    ch: [['Bid', '−20 days of income, unrest −6, +15 PP', (n) => { cash(n, -20); n.unrest -= 6; n.pp += 15; return 'You win the bid!'; }, 1],
      ['Pass', 'nothing happens', () => 'Another city will host.']] },
  { id: 'holiday', title: 'National anniversary', when: () => true, text: () => 'The nation celebrates its founding day.',
    ch: [['Fireworks for all', '−3 days of income, unrest −4', (n) => { cash(n, -3); n.unrest -= 4; return 'A joyful night.'; }, 1],
      ['Keep it modest', '+5 PP', (n) => { n.pp += 5; return 'A quiet ceremony.'; }]] },
];
const BY = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
export const eventDef = (id) => BY[id];

// Roughly one story event every 3 weeks, never the same one twice in 90 days.
export function tickEvents() {
  const G = S.G; if (!G || G.me < 0) return;
  const n = S.NA[G.me]; if (!n || !n.alive) return;
  G.evSeen = G.evSeen || {};
  if (G.day < 6 || S.R() > 1 / 21) return;
  if (G.events.filter((e) => e.type === 'story').length >= 2) return;
  const pool = EVENTS.filter((e) => (G.day - (G.evSeen[e.id] || -999)) > 90 && e.when(n));
  if (!pool.length) return;
  const d = pool[(S.R() * pool.length) | 0];
  const e = { type: 'story', id: d.id };
  if (d.init) d.init(n, e);
  G.evSeen[d.id] = G.day;
  G.events.push(e);
}

export function storyView(e) {
  const d = BY[e.id], n = S.NA[S.G.me];
  return {
    title: d.title,
    html: `<div class="card evtxt">${d.text(n, e)}</div><div class="evch">${d.ch.map((c, i) => `<div class="sm dim">${c[0]}: ${c[1]}</div>`).join('')}</div>`,
    btns: d.ch.map((c, i) => [String(i), c[0], i === 0 ? 'or' : '']),
  };
}
export function storyPick(e, i) {
  const d = BY[e.id], n = S.NA[S.G.me], c = d.ch[+i] || d.ch[0];
  const r = c[2](n, e);
  n.unrest = Math.max(0, Math.min(100, n.unrest));
  return [`<b>${d.title}:</b> ${r}`, !!c[3]];
}
