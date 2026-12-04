// Economy panel: budget sliders with build-up, parliament proposals, sanctions, research points.
import { S } from '../../state.js';
import { fmtM, SFX } from '../../util.js';
import { BUDGET, BUILD_DAYS, econ, eqFor, costsFor, taxF, baseOf, setTarget, fullDay, debtRatio, creditRating, debtUnrest } from '../../economy.js';
import { needsVote, voteChance, proposeBudget, voteOn } from '../../politics.js';
import { dateStr } from '../../sim.js';
import { me, flag, btn, card, spend } from '../widgets.js';
import { toast } from '../hud.js';

const valOf = (n, k) => (S.M.draft && S.M.draft[k] != null ? S.M.draft[k] : n.tgt[k]);
const range = (n, b) => { const base = baseOf(n, b.k); return [base + b.min, base + b.max]; };
const fmtV = (n, b, v) => (b.kind === 'pts' ? `${v.toFixed(1).replace('.0', '')}%${b.k === 'tax' ? ' of GDP' : ''} · ${v - baseOf(n, b.k) >= 0 ? '+' : ''}${(v - baseOf(n, b.k)).toFixed(1).replace('.0', '')} pts` : `${Math.round(v)}%`);

function values(n, over) {
  const v = {}; for (const b of BUDGET) v[b.k] = over ? valOf(n, b.k) : n[b.k];
  return v;
}

// One line of effects for a slider at value v, compared with the line's current level.
function effects(n, b, v) {
  const cur = values(n, false), nxt = { ...cur, [b.k]: v }, nrm = { ...cur, [b.k]: baseOf(n, b.k) };
  const e0 = eqFor(n, nrm), e1 = eqFor(n, nxt); // effects vs the normal level, like World Command
  const out = [];
  if (b.k === 'tax') { const dt = n.incD * (taxF(n, v) - taxF(n, n.tax0)) / taxF(n, n.tax); out.push(Math.abs(dt) > 0.01 ? `<span class="${dt >= 0 ? 'pos' : 'neg'}">${dt >= 0 ? '+' : '−'}${fmtM(Math.abs(dt))} a day</span>` : 'normal'); }
  else if (b.kind === '%') { const c0 = costsFor(n, nrm)[b.k], c1 = costsFor(n, nxt)[b.k], dd = c1 - c0; out.push(Math.abs(dd) > 0.01 ? `<span class="${dd > 0 ? 'neg' : 'pos'}">${dd > 0 ? '−' : '+'}${fmtM(Math.abs(dd))} a day</span>` : 'normal cost'); }
  const d = (x, lab, good, dig = 1) => { if (Math.abs(x) >= 0.05) out.push(`${lab} <span class="${(x > 0) === good ? 'pos' : 'neg'}">${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(dig)}${lab === 'research speed' ? '%' : ' pts'}</span>`); };
  d(e1.growth - e0.growth, 'growth', true);
  d(e1.jRaw - e0.jRaw, 'unemployment', false);
  d(e1.infl - e0.infl, 'inflation', false);
  d(e1.budgetUnrest - e0.budgetUnrest, 'unrest', false, 0);
  d((e1.res - e0.res) * 100, 'research speed', true, 0);
  if (b.k === 'def') out.push(v > 100 ? `military strength <span class="pos">+${Math.round((v - 100) * 0.4)}%</span> recruits` : v < 100 ? `military <span class="neg">−${Math.round(100 - v)}%</span>` : 'normal readiness');
  if (b.k === 'edu') out.push(`research <span class="${v >= 100 ? 'pos' : 'neg'}">${v >= 100 ? '+' : '−'}${Math.abs((v - 100) * 0.8).toFixed(0)}%</span> · RP <span class="${v >= 100 ? 'pos' : 'neg'}">${v >= 100 ? '+' : '−'}${Math.abs((v - 100) * 0.03).toFixed(1)}/day</span>`);
  if (b.k === 'infra' && v !== 100) out.push(`recruiting & bases <span class="${v > 100 ? 'pos' : 'neg'}">${Math.abs(Math.round((v - 100) * 0.5))}% ${v > 100 ? 'cheaper' : 'dearer'}</span>`);
  return out.join(' · ');
}

function track(n, b, v) {
  const [lo, hi] = range(n, b), base = baseOf(n, b.k), span = hi - lo;
  const P = (x) => ((x - lo) / span) * 100;
  const cur = P(n[b.k]), tg = P(v), bl = P(base - b.band), br = P(base + b.band);
  const a = Math.min(cur, tg), w = Math.abs(tg - cur);
  return `<div class="trk"><i class="band" style="left:${bl}%;width:${br - bl}%"></i><i class="fill" style="left:${a}%;width:${w}%;background:${tg >= cur ? 'var(--or)' : '#5ec8ff'}"></i><i class="cur" style="left:${cur}%"></i></div>`;
}

export function sliderLive(k) {
  const n = me(), b = BUDGET.find((x) => x.k === k), v = valOf(n, k);
  const set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
  set('sv-' + k, fmtV(n, b, v)); set('fx-' + k, effects(n, b, v)); set('tk-' + k, track(n, b, v));
  set('bud-sum', footer(n));
}

function slider(n, b) {
  const v = valOf(n, b.k), [lo, hi] = range(n, b);
  const building = Math.abs(n[b.k] - n.tgt[b.k]) > 0.01;
  const vote = (S.G.votes || []).find((x) => x.o === n.id && x.k === b.k);
  const draft = S.M.draft && S.M.draft[b.k] != null;
  const size = Math.abs(v - n.tgt[b.k]);
  let extra = '';
  if (building) extra += `<div class="bu">Building up: ${fmtV(n, b, n[b.k]).split(' ·')[0]} → ${fmtV(n, b, n.tgt[b.k]).split(' ·')[0]} · fully built up on ${dateStr(fullDay(n, b.k))}</div>`;
  if (draft) {
    const ev = voteOn(n, b.k, S.M.draft[b.k]);
    extra += `<div class="confirm sm">This change is bigger than ±${b.free}${b.kind === 'pts' ? ' pts' : '%'}, so parliament has to approve it. <b>${ev.reason}</b>
      <div class="btns" style="margin-top:6px">${btn('Propose to parliament', 'propose', b.k, 'or')}${btn('Cancel', 'undraft', b.k, 'ghost')}</div></div>`;
  }
  return `<div class="sl" id="sl-${b.k}"><div class="t"><span>${b.name}</span><span id="sv-${b.k}">${fmtV(n, b, v)}</span></div>
    <div class="trkw"><div id="tk-${b.k}">${track(n, b, v)}</div><input type="range" min="${lo}" max="${hi}" step="${b.kind === 'pts' ? 0.5 : 5}" value="${v}" data-s="${b.k}"></div>
    <div class="fx" id="fx-${b.k}">${effects(n, b, v)}</div>${extra}</div>`;
}

function footer(n) {
  const v = values(n, true), e = eqFor(n, v), ub = Math.round(e.budgetUnrest);
  const sum = (o) => Object.values(o).reduce((a, x) => a + x, 0);
  const net = n.netD + n.incD * (taxF(n, v.tax) / taxF(n, n.tax) - 1) - (sum(costsFor(n, v)) - sum(costsFor(n, n)));
  const cell = (k, v, cls) => `<div><small>${k}</small><b class="${cls || ''}">${v}</b></div>`;
  return `<div class="foot"><div class="sect" style="margin:0 0 6px">WHEN EVERYTHING HAS BUILT UP</div><div class="footg">
    ${cell('Growth', (e.growth >= 0 ? '+' : '') + e.growth.toFixed(1) + '%', e.growth >= 1 ? 'pos' : e.growth < 0 ? 'neg' : 'warn')}
    ${cell('Jobless', e.jobless.toFixed(1) + '%', e.jobless <= 6 ? 'pos' : e.jobless > 10 ? 'neg' : 'warn')}
    ${cell('Inflation', e.infl.toFixed(1) + '%', e.infl <= 4 && e.infl >= 0 ? 'pos' : e.infl > 8 ? 'neg' : 'warn')}
    ${cell('Unrest from the budget', (ub >= 0 ? '+' : '') + ub + ' pts', ub <= 0 ? 'pos' : ub > 5 ? 'neg' : 'warn')}
    ${cell('Research speed', (e.res >= 1 ? '+' : '') + ((e.res - 1) * 100).toFixed(0) + '%', e.res >= 1 ? 'pos' : 'neg')}
    ${cell('Budget', (net >= 0 ? '+' : '−') + fmtM(Math.abs(net)) + ' a day', net >= 0 ? 'pos' : 'neg')}</div></div>`;
}

function budget() {
  const n = me(); econ(n);
  const st = (k, v, cls) => `<div class="stat"><small>${k}</small><b class="${cls}">${v}</b></div>`;
  return `<div class="grid4"><div class="stat"><small>Treasury</small><b class="${n.treasury >= 0 ? '' : 'neg'}">${fmtM(n.treasury)}</b><div class="sm pos">Trade +${fmtM(n.tradeD || 0)} a day</div></div>${st('Income / day', '+' + fmtM(n.incD), 'pos')}${st('Costs / day', '−' + fmtM(n.costD), 'neg')}${st('Net / day', (n.netD >= 0 ? '+' : '−') + fmtM(Math.abs(n.netD)), n.netD >= 0 ? 'pos' : 'neg')}</div>
    ${n.treasury < 0 ? `<div class="debt">National debt <b class="neg">${fmtM(-n.treasury)}</b> · Debt/GDP <b class="neg">${Math.round(debtRatio(n) * 100)}%</b> · credit ${creditRating(n)} · interest <b class="neg">−${fmtM(n.debtD)}/day</b> · unrest <b class="neg">+${debtUnrest(n)}</b>. Growth, war wins, trade deals and market gains can pay it off.</div>` : ''}
    <div class="dim sm" style="margin:8px 0 2px">Green = normal range. Grey mark = where it is now. Changes build up over about ${BUILD_DAYS} days.${needsVote(n) ? ' Big changes need a vote in parliament.' : ''}</div>
    ${BUDGET.map((b) => slider(n, b)).join('')}<div id="bud-sum">${footer(n)}</div>`;
}

function sanctions() {
  const n = me(), list = [];
  for (let i = 0; i < S.N; i++) if (S.SAN[S.G.me * S.N + i] && S.NA[i].alive) list.push(i);
  const against = []; for (let i = 0; i < S.N; i++) if (S.SAN[i * S.N + S.G.me] && S.NA[i].alive) against.push(i);
  return card(list.length ? list.map((i) => `<div class="row">${flag(i)}<div style="flex:1"><b>${S.NA[i].name}</b></div>${btn('Lift', 'unsan', i, 'ghost')}</div>`).join('') : '<div class="dim">You have not sanctioned anyone. Sanction a country from Diplomacy › Selected country.</div>', 'Your sanctions')
    + card(against.length ? against.map((i) => `<div class="row">${flag(i)}<div style="flex:1"><b>${S.NA[i].name}</b></div><span class="neg sm">cuts your income</span></div>`).join('') : '<div class="dim">Nobody sanctions you.</div>', 'Sanctions on you');
}

function rpTab() {
  const n = me(), buy = Math.max(40, n.daily * 0.15);
  return `<div class="grid2"><div class="stat"><small>Research points</small><b>${Math.floor(n.rp)}</b></div><div class="stat"><small>RP / day</small><b class="pos">+${(n.rpD * 0.5).toFixed(1)}</b></div></div>
    <div class="dim sm" style="margin:8px 0">Education & science and infrastructure spending raise RP per day.</div>${btn(`Buy 20 RP · ${fmtM(buy)}`, 'buyrp', null, 'or')}`;
}

export const ECO = {
  title: 'Economy', tabs: [['bud', 'Budget'], ['san', 'Sanctions'], ['rp', 'Research points']],
  help: 'Drag a slider to set a new target. It builds up over about three weeks. The footer shows where growth, jobs, prices and unrest settle once everything has built up. Democracies must win a parliament vote for big changes.',
  body() { return S.M.tab === 'san' ? sanctions() : S.M.tab === 'rp' ? rpTab() : budget(); },
};

// Slider released: apply now, or ask parliament for big changes.
export function sliderCommit(k, v) {
  const n = me(), b = BUDGET.find((x) => x.k === k);
  if (needsVote(n) && Math.abs(v - n.tgt[k]) > b.free + 1e-6) { S.M.draft = { ...(S.M.draft || {}), [k]: v }; return true; }
  setTarget(n, k, v); if (S.M.draft) delete S.M.draft[k]; return true;
}

export const ecoActs = {
  propose(v) { const n = me(); const r = proposeBudget(n, v, S.M.draft[v]); delete S.M.draft[v]; toast(r.reason, r.pass); r.pass ? SFX.ok() : SFX.deny(); },
  undraft(v) { if (S.M.draft) delete S.M.draft[v]; },
  unsan(v) { S.SAN[S.G.me * S.N + +v] = 0; },
  buyrp() { const n = me(), buy = Math.max(40, n.daily * 0.15); n.treasury -= buy; n.rp += 20; SFX.buy(); },
};
