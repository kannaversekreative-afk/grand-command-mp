// Politics panel: overview (unrest, demands, government), actions, cabinet, factions, parliament, ideologies.
import { S } from '../../state.js';
import { fmtM, SFX } from '../../util.js';
import { econ, unrestBand, ppRate } from '../../economy.js';
import {
  IDEOS, IDEO_ORDER, FACTIONS, POSTS, ACTIONS, DECISIONS, actionCost, actionBlock, runAction,
  supportParty, promoteIdeo, meetFaction, giveIn, appoint, govLean, strongestIdeo, callElection,
} from '../../politics.js';
import { dateStr } from '../../sim.js';
import { me, card, sect, btn, ppBtn, bar, pm } from '../widgets.js';
import { toast } from '../hud.js';

const BANDS = [
  ['Stable', 0, '#3dba6e', 'Political power +10%.'],
  ['Protests', 30, '#e0b23a', 'Political power −25%. Research −10%.'],
  ['Strikes', 50, '#ff9d2e', 'Political power −40%. Tax income −10%.'],
  ['Riots', 65, '#ff5d5d', 'Political power −60%. Tax income −10%. Factions turn on you.'],
  ['Uprising', 80, '#b3261e', 'Coups and revolts become likely.'],
];

function overview() {
  const n = me(); econ(n);
  const b = unrestBand(n.unrest), u = Math.round(n.unrest);
  const segs = BANDS.map((x, i) => { const end = i < 4 ? BANDS[i + 1][1] : 100; return `<i style="left:${x[1]}%;width:${end - x[1]}%;background:${x[2]};opacity:${i === b.i ? 1 : 0.35}"></i>`; }).join('');
  const why = (n.why || []).filter((w) => w[0]).map((w) => `<span class="${w[0] > 0 ? 'neg' : 'pos'}">${w[0] > 0 ? '+' : '−'}${Math.abs(w[0])}</span> ${w[1]}`);
  if (n.warEx > 1) why.push(`<span class="neg">+${Math.round(n.warEx * 0.25)}</span> war exhaustion`);
  const ex = Math.round(n.warEx || 0);
  const d = n.demand;
  const I = IDEOS[n.gov];
  return `${card(`<div class="row0"><b style="font-size:18px;color:${BANDS[b.i][2]}">${b.name}</b><span class="dim">Unrest ${u}%</span></div>
      <div class="ubar"><div class="useg">${segs}</div><i class="umark" style="left:${u}%"></i></div>
      <div class="ulab">${BANDS.map((x) => `<span>${x[0]}</span>`).join('')}</div>
      <div class="sm" style="margin-top:6px">${BANDS[b.i][3]}</div>
      <div class="sm dim" style="margin-top:6px"><b>Why:</b> ${why.join(' · ') || 'nothing much'}</div>`, 'UNREST')}
    ${card(`<div class="row0"><span>War exhaustion</span><b class="${ex > 40 ? 'neg' : ex > 15 ? 'warn' : 'pos'}">${ex}%</b></div>${bar(ex / 81 * 100, ex > 40 ? 'var(--rd)' : 'var(--or)')}<div class="sm dim" style="margin-top:4px">Grows during wars${n.gov === 'dem' ? ' (faster in a democracy)' : ''} and adds unrest. Fades in peace.</div>`, 'WAR EXHAUSTION')}
    ${d ? card(`<b>${d.who}</b> demand: <b class="warn">${d.text}</b><div class="sm dim">${d.days} days left · meet it for +25 PP, ignore it and people get angrier.</div>`, 'DEMAND') : ''}
    ${card(`<div class="row0"><b style="font-size:17px;color:${I.col}">${I.name}</b><span class="dim sm">${govLean(n)}${n.emergency ? ' · emergency powers' : ''}</span></div><div class="sm dim" style="margin:4px 0 8px">${I.desc}</div>${pm(I.str, I.weak)}
      ${n.subIdeo ? `<div class="sm" style="margin-top:8px">Sub-ideology: <b>${n.subIdeo}</b></div>` : ''}
      <div class="sm" style="margin-top:6px">Political power <b>${Math.floor(n.pp)}</b> <span class="pos">+${ppRate(n).toFixed(1)} a day</span></div>`, 'YOUR GOVERNMENT')}`;
}

function actRow(n, a) {
  const c = actionCost(n, a), bl = actionBlock(n, a);
  return `<div class="arow"><div style="flex:1;min-width:0"><b>${a.name}</b><div class="sm pos">${a.good}</div>${a.bad ? `<div class="sm neg">${a.bad}</div>` : ''}${c.money ? `<div class="sm dim">Costs ${fmtM(c.money)}</div>` : ''}${c.k !== 1 ? `<div class="sm warn">${c.k > 1 ? 'Dearer' : 'Cheaper'} for your government's agenda</div>` : ''}${bl ? `<div class="sm dim">${bl}</div>` : ''}</div>
    ${btn(`${c.pp} PP`, 'pact', a.id, 'gb', !!bl || n.pp < c.pp)}</div>`;
}
const actions = () => { const n = me(); return sect('GOVERNMENT ACTIONS') + ACTIONS.map((a) => actRow(n, a)).join('') + sect('DECISIONS') + DECISIONS.map((a) => actRow(n, a)).join(''); };

function cabinet() {
  const n = me();
  return POSTS.map((p) => {
    const m = n.cabinet[p];
    return `${sect(p.toUpperCase())}<div class="arow"><div style="flex:1;min-width:0">${m ? `<b>${m.name}</b> <span class="tag">${m.trait}</span>
      <div class="sm">${m.plus.map((x) => `<span class="pos">+ ${x[0]}</span>`).join(' ')} ${m.minus.map((x) => `<span class="neg">− ${x[0]}</span>`).join(' ')}</div>` : '<b class="neg">No minister yet</b><div class="sm dim">An empty post gives no bonus.</div>'}</div>
      ${ppBtn('Appoint new', 25, 'appoint', p)}</div>`;
  }).join('');
}

function factions() {
  const n = me();
  return FACTIONS.map((f) => {
    const st = n.factions[f.k], ap = Math.round(st.app), tr = st.prev != null ? st.app - st.prev : 0;
    const col = ap >= 60 ? 'var(--gr)' : ap >= 35 ? '#e0b23a' : 'var(--rd)';
    return `<div class="arow"><div style="flex:1;min-width:0"><div class="row0"><b>${f.name}</b><span class="dim sm">power ${f.power}%</span><b style="color:${col}">${ap}% ${tr > 0.01 ? '▲' : tr < -0.01 ? '▼' : ''}</b></div>${bar(ap, col)}
      <div class="sm dim" style="margin:4px 0">${f.wants}</div><div class="btns">${ppBtn('Meet', 40, 'meet', f.k)}${btn('Give in: ' + f.give, 'givein', f.k, 'ghost')}</div></div></div>`;
  }).join('') + `<div class="sm dim">Factions below 35% approval add unrest, weighted by their power.</div>`;
}

function parliament() {
  const n = me();
  if (n.gov !== 'dem') return card(`${IDEOS[n.gov].name} has no free parliament. You decide alone: no votes on budgets, wars or nuclear weapons.`);
  if (n.emergency) return card('You rule by decree under emergency powers. Parliament is suspended.');
  const pr = n.parl;
  const hemi = pr.parties.map((p) => `<i style="width:${p.share}%;background:${p.col}"></i>`).join('');
  return `${card(`<div class="hemi">${hemi}</div><div class="row0 sm" style="margin-top:6px"><span>${pr.seats} seats · government holds <b class="${pr.govShare > 0.5 ? 'pos' : 'neg'}">${Math.round(pr.govShare * 100)}%</b></span><span class="dim">Next power check ${dateStr(n.nextElection)}</span></div>`, 'PARLIAMENT')}
    ${pr.parties.map((p, i) => `<div class="arow"><span class="pdot" style="background:${p.col}"></span><div style="flex:1;min-width:0"><b>${p.name}</b> <span class="dim sm">${p.lean}</span>${p.gov ? ' <span class="tag gtag">GOVERNMENT</span>' : ''}<div class="sm">${p.share.toFixed(1)}% · ${p.seatsN} seats</div></div>
      <div class="btns">${ppBtn('Support', 30, 'psup', i)}${ppBtn('Smear', 40, 'psmear', i, 'rb')}</div></div>`).join('')}`;
}

function ideologies() {
  const n = me();
  const top = strongestIdeo(n);
  const rows = IDEO_ORDER.map((k) => {
    const I = IDEOS[k], v = Math.round(n.ideoSup[k] || 0);
    const on = (S.M.ideo || n.gov) === k;
    return `<div class="arow ${on ? 'on' : ''}" data-a="ideo" data-v="${k}"><span class="iic" style="background:${I.col}"></span><div style="flex:1"><div class="row0"><b>${I.name}</b>${k === n.gov ? '<span class="tag gtag">IN POWER</span>' : k === top ? '<span class="tag">STRONGEST</span>' : ''}<b>${v}%</b></div>${bar(v, I.col)}</div>
      <div class="btns">${btn('Promote · 35 PP', 'promote', k, 'gb')}</div></div>`;
  }).join('');
  const k = S.M.ideo || n.gov;
  const I = IDEOS[k], v = Math.round(n.ideoSup[k] || 0);
  const canCall = k !== n.gov && v > (n.ideoSup[n.gov] || 0);
  return `${sect('WHO THE PEOPLE BACK')}
    <div class="sm dim" style="margin:0 0 8px">Promote any faction, including ones that are not yours. Promoting does not change the government. You stay ${IDEOS[n.gov].name} as long as it is strongest. Call an election only when your chosen faction is strongest to switch without losing the country. If a rival is strongest at the next check (${dateStr(n.nextElection)}), they take over and you lose this country.</div>
    ${rows}
    ${card(`<div class="row0"><b style="font-size:17px;color:${I.col}">${I.name}</b><b>${v}%</b></div><div class="sm dim" style="margin:4px 0 8px">${I.desc}</div>${pm(I.str, I.weak)}
      <div class="btns">${btn('Promote · 35 PP', 'promote', k, 'gb')}${btn('Suppress rivals · 35 PP', 'suppress', k, 'rb')}
        ${btn(canCall ? `Call election · switch to ${I.name}` : (k === n.gov ? 'Already in power' : 'Call election (need this faction strongest)'), 'callelec', k, canCall ? 'or' : 'ghost', !canCall)}</div>`)}`;
}

export const POL = {
  title: 'Politics', tabs: [['ov', 'Overview'], ['act', 'Actions'], ['cab', 'Cabinet'], ['fac', 'Factions'], ['parl', 'Parliament'], ['ideo', 'Ideologies']],
  help: 'Unrest, factions, cabinet, parliament and ideology live here. Spend political power (PP) on actions. Promote any faction with PP. Government only changes if you call an election or a rival takes over.',
  body() { const t = S.M.tab; return t === 'act' ? actions() : t === 'cab' ? cabinet() : t === 'fac' ? factions() : t === 'parl' ? parliament() : t === 'ideo' ? ideologies() : overview(); },
};

const res = (err, ok) => { if (err) { toast(err); SFX.deny(); } else { SFX.ok(); if (ok) toast(ok); } };
export const polActs = {
  pact(v) { res(runAction(me(), v), 'Done.'); },
  appoint(v) { res(appoint(me(), v), 'New minister appointed.'); },
  meet(v) { res(meetFaction(me(), v)); },
  givein(v) { res(giveIn(me(), v), 'Budget target changed. It builds up over the next weeks.'); },
  psup(v) { res(supportParty(me(), +v, 1)); },
  psmear(v) { res(supportParty(me(), +v, -1)); },
  ideo(v) { S.M.ideo = v; },
  promote(v) { res(promoteIdeo(me(), v, 1)); },
  suppress(v) { res(promoteIdeo(me(), v, -1)); },
  callelec(v) { const n = me(), r = callElection(n, v); if (r) res(r); else res(null, `${IDEOS[v].name} now rules. You keep the country.`); },
};
