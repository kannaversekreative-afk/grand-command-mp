// Country info (Politics / Economy / Military) and the Research tree.
import { S } from '../../state.js';
import { fmtM, fmtPop, fmtN, SFX } from '../../util.js';
import { econ, econRating, unrestLabel } from '../../economy.js';
import { IDEOS, capitalName, govSystem, freedomLabel } from '../../politics.js';
import { TECHS, TBY, startTech, techCost, techDays } from '../../research.js';
import { SHIPS } from '../../navy.js';
import { wingsOf } from '../../airforce.js';
import { nukeStatus, NUKE_TECH } from '../../nuclear.js';
import { me, card, sect, btn, kv, ciHead } from '../widgets.js';
import { powerCards } from './military.js';

function infoBody() {
  const id = S.M.nid != null ? S.M.nid : S.G.me, n = S.NA[id]; econ(n);
  const tab = S.M.tab || 'pol';
  let body;
  if (tab === 'eco') {
    const r = econRating(n);
    body = card(`<b class="${r.cls}" style="font-size:18px">${r.label}</b>${r.items.map(([c, a, b]) => `<div class="sm"><span class="${c === 'good' ? 'pos' : c === 'bad' ? 'neg' : 'warn'}">●</span> <b>${a}</b> <span class="dim">${b}</span></div>`).join('')}`, 'CURRENT SITUATION')
      + card(kv([['GDP', fmtM(n.gdp * n.gi)], ['GDP per person', '$' + fmtN(n.gpc * n.gi)], ['Treasury', fmtM(n.treasury)], ['Income / day', '+' + fmtM(n.incD)], ['Costs / day', '−' + fmtM(n.costD)], ['Taxes', n.tax.toFixed(1) + '% of GDP'], ['Interest rate', n.intr.toFixed(1) + '%'], ['Growth', n.growth.toFixed(1) + '%'], ['Unemployment', n.jobless.toFixed(1) + '%'], ['Inflation', n.infl.toFixed(1) + '%']]), 'KEY FIGURES');
  } else if (tab === 'mil') {
    const ships = S.G.ships.filter((s) => s.o === id), by = {};
    for (const s of ships) by[s.type] = (by[s.type] || 0) + 1;
    body = sect('MILITARY STRENGTH') + powerCards(n) + card(kv([['Air wings', wingsOf(id).length], ['Missiles', n.missiles], ['Warships', ships.length ? Object.entries(by).map(([k, v]) => v + ' ' + SHIPS[k].name.toLowerCase() + (v > 1 ? 's' : '')).join(', ') : 'None'], ['Nuclear weapons', '☢ ' + nukeStatus(n)], ['Casualties', fmtN(n.casualties * 1000)]]), 'FORCES');
  } else {
    const I = IDEOS[n.gov];
    body = sect('OVERVIEW') + card(kv([['Capital', capitalName(n)], ['Population', `${fmtPop(n.pop)} <span class="${n.popG >= 0 ? 'pos' : 'neg'}">${n.popG >= 0 ? '+' : ''}${n.popG.toFixed(1)}%/yr</span>`], ['Government', govSystem(n)], ['Ideology', `<span style="color:${I.col}">${I.name}</span>`], ['Sub-ideology', n.subIdeo || '—'], ['Freedom score', `${(n.free / 10).toFixed(1)} · ${freedomLabel(n.free)}`], ['Unrest', unrestLabel(n.unrest) + ' ' + Math.round(n.unrest) + '%'], ['Alliance', n.al >= 0 ? S.ALS[n.al].name : 'None'], ['Nuclear weapons', '☢ ' + nukeStatus(n)]]))
      + sect('EXECUTIVE') + card(`<b>${n.title} ${n.leader}</b><div class="sm dim">${n.gov === 'dem' && n.parl.lead ? n.parl.lead.name + ' · ' + Math.round(n.parl.govShare * 100) + '% of seats' : I.name + ' rule'}</div>`);
  }
  return `<div class="cibox">${ciHead(n)}<div class="btns" style="margin-left:auto">${id !== S.G.me ? btn('Diplomacy', 'dip', id, 'ghost') : ''}${btn('Show country', 'showc', id, 'ghost')}</div></div>${body}`;
}

export const INF = {
  title: 'Country info', tabs: [['pol', 'Politics'], ['eco', 'Economy'], ['mil', 'Military']],
  help: 'Politics, economy and military of the selected country, or your own.', body: infoBody,
};

const NAMES = { eco: 'Economy & Science', gov: 'Government', arm: 'Army', air: 'Air Force', nav: 'Navy' };
function resBody() {
  const n = me(), cat = S.M.cat || 'arm';
  const cats = [...new Set(TECHS.map((t) => t.cat))];
  const nodes = TECHS.filter((t) => t.cat === cat);
  const tree = `<div class="tree" style="grid-template-columns:repeat(${nodes.length},minmax(64px,1fr))">${nodes.map((t) => {
    const done = !!n.techs[t.id], cur = n.slots.some((s) => s && s.id === t.id);
    const open = !done && !cur && (t.tier === 1 || n.techs[t.cat + (t.tier - 1)]);
    return `<button class="tn ${done ? 'done' : cur ? 'cur' : open ? '' : 'lock'} ${S.M.tid === t.id ? 'sel' : ''} ${t.id === NUKE_TECH ? 'nuke' : ''}" data-a="tech" data-v="${t.id}">${t.id === NUKE_TECH ? '☢ ' : ''}${t.name}<span class="dim">Tier ${t.tier}</span></button>`;
  }).join('')}</div>`;
  const t = TBY[S.M.tid] && TBY[S.M.tid].cat === cat ? TBY[S.M.tid] : nodes.find((x) => !n.techs[x.id]) || nodes[0];
  const slots = [0, 1].map((s) => {
    const sl = n.slots[s];
    if (sl) return `<div class="slot busy"><b>${TBY[sl.id].name}</b><span class="dim">${Math.ceil(sl.left)} days left</span></div>`;
    const ok = t && !n.techs[t.id] && n.rp >= techCost(n, t) && (t.tier === 1 || n.techs[t.cat + (t.tier - 1)]) && !n.slots.some((x) => x && x.id === t.id);
    return `<button class="slot ${ok ? 'ok' : ''}" data-a="startt" data-v="${s}">${t ? `Start <b>${t.name}</b> · ${techCost(n, t)} RP · ${techDays(t)} days` : 'Empty slot'}</button>`;
  }).join('');
  return `<div class="reslay"><div class="cats">${cats.map((k) => { const all = TECHS.filter((x) => x.cat === k), d = all.filter((x) => n.techs[x.id]).length; return `<button class="cat ${cat === k ? 'on' : ''}" data-a="cat" data-v="${k}"><div style="flex:1;text-align:left"><b>${NAMES[k]}</b><div class="dim sm">${d}/${all.length}</div></div></button>`; }).join('')}</div>
    <div>${tree}<div class="slots">${slots}</div>${card(`<b>${t.name}</b><div class="dim sm">${t.desc}</div><div class="sm" style="margin-top:4px">You have <b class="warn">${Math.floor(n.rp)}</b> research points.</div>`)}</div></div>`;
}
export const RES = { title: 'Research', help: 'Two research slots. Army ends in Nuclear weapons. Air Force extends air base and missile range. Navy extends fleet range; Blue-water Navy reaches every ocean.', body: resBody };

export const infActs = {
  cat(v) { S.M.cat = v; S.M.tid = null; },
  tech(v) { S.M.tid = v; },
  startt(v) { const t = TBY[S.M.tid] || TECHS.filter((x) => x.cat === (S.M.cat || 'arm')).find((x) => !me().techs[x.id]); if (t && startTech(me(), t, +v)) SFX.ok(); else SFX.deny(); },
};
