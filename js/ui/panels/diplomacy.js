// Diplomacy panel: war overview, selected country, neighbours, alliance, all countries.
import { S } from '../../state.js';
import { fmtN, clamp, hyp, SFX } from '../../util.js';
import { WAR_PP } from '../../catalog.js';
import { allied, atWar } from '../../relations.js';
import {
  warOf, warScore, warCheck, frontInfo, warMood, formAlliance, leaveAlliance, warSupport, startJustify, JUSTIFY_DAYS, JUSTIFY_PP,
} from '../../diplomacy.js';
import { armyStr, alliesStr } from '../../military.js';
import { neighNations } from '../../map.js';
import { nukeStatus, isNuclear } from '../../nuclear.js';
import { hostChance, requestBase, BASE_PP } from '../../airforce.js';
import { navRange } from '../../navy.js';
import { sign } from '../../goods.js';
import { dateStr } from '../../sim.js';
import { me, card, sect, btn, ppBtn, flag, kv, natCard, ciHead, spend } from '../widgets.js';
import { toast } from '../hud.js';

export function dipTarget() {
  let t = S.G.dipN;
  if (t == null || t === S.G.me || !S.NA[t] || !S.NA[t].alive) {
    const nb = neighNations(S.G.me).filter((x) => S.NA[x].alive);
    t = nb.length ? nb.sort((a, b) => armyStr(b) - armyStr(a))[0] : (S.G.me === 0 ? 1 : 0);
  }
  return t;
}

// "You X vs Y they bring" strength card used by the War tab and Selected country.
function matchup(t) {
  const G = S.G, a = armyStr(G.me) + (atWar(G.me, t) ? 0 : 0), b = armyStr(t) + alliesStr(t);
  const r = a / Math.max(1, b);
  const lab = r >= 2 ? ['Overwhelming', 'pos'] : r >= 1.2 ? ['Stronger', 'pos'] : r >= 0.8 ? ['Even', 'warn'] : r >= 0.5 ? ['Outmatched', 'neg'] : ['Hopeless', 'neg'];
  const fi = frontInfo(G.me, t);
  const T = S.NA[t];
  const near = S.P.filter((p) => p.ctrl === G.me && p.port);
  const tp = T.cap >= 0 ? S.P[T.cap] : null;
  const dist = tp && near.length ? Math.min(...near.map((p) => hyp(p.cx - tp.cx, p.cy - tp.cy))) : Infinity;
  const nr = navRange(me());
  const sup = warSupport(G.me, t);
  return `<div class="row0"><span>You <b>${Math.round(a)}</b> vs <b>${Math.round(b)}</b> they bring${alliesStr(t) ? ' (with allies)' : ''}</span><b class="${lab[1]}">${lab[0]}</b></div>
    <div class="bar vs"><i style="width:${clamp(a / (a + b || 1) * 100, 2, 98)}%"></i></div>
    <div class="sm dim" style="margin-top:6px">Defender bonus: +10% for whoever holds the ground · front is mostly <b>${fi.terr}</b>${fi.slow ? ` (${fi.slow}% slower)` : ''} · ${fi.land} land borders, ${fi.sea} sea approaches</div>
    <div class="sm dim">Naval invasion: ${dist === Infinity ? 'no port to sail from' : `${Math.round(dist)} map units to their capital — ${dist <= nr ? '<span class="pos">in reach</span>' : '<span class="neg">out of fleet range</span>'}`}${isNuclear(T) ? ' · <span class="neg">☢ nuclear power</span>' : ''}</div>
    <div class="sm" style="margin-top:4px">War support at home: <b class="${sup >= 50 ? 'pos' : 'neg'}">${sup}%</b>${me().gov === 'dem' ? ' (parliament and public)' : ''}${me().justify[t] ? ' · <span class="pos">war justified</span>' : ''}</div>`;
}

function justifyBtn(t) {
  const n = me(), j = S.G.justify.find((x) => x.a === S.G.me && x.b === t);
  if (atWar(S.G.me, t)) return '';
  if (n.justify[t]) return '<div class="sm pos">Justified: declaring war will not anger your people or the world.</div>';
  if (j) return `<div class="sm warn">Justifying war… ready on ${dateStr(j.day)}</div>`;
  return ppBtn(`Justify war on ${S.NA[t].name} · ${JUSTIFY_DAYS} days`, JUSTIFY_PP, 'justify', t, 'ghost');
}

export function warButton(t) {
  const chk = warCheck(S.G.me, t);
  if (chk.already) return `<div class="dim sm">You are already at war with ${S.NA[t].name}.</div>`;
  const label = chk.confirm === 'ally' ? `Attack ally · ${WAR_PP} PP` : `Declare war · ${WAR_PP} PP`;
  return `<button class="b ${chk.ok ? 'rd' : 'dis'}" data-a="wartry" data-v="${t}">${label}</button>${!chk.ok ? `<div class="war-why">${chk.reason}</div>` : ''}`;
}

function warTab() {
  const G = S.G, wars = G.wars.filter((w) => w.a === G.me || w.b === G.me);
  if (!wars.length) {
    const t = dipTarget();
    return `<div class="dim sm" style="margin-bottom:8px">You are at peace. Here is how a war with ${S.NA[t].name} would look:</div>${card(`<div class="row">${flag(t)}<b style="flex:1">${S.NA[t].name}</b></div>${matchup(t)}<div class="btns" style="margin-top:8px">${justifyBtn(t)}${warButton(t)}</div>`, 'WAR')}`;
  }
  return wars.map((w) => {
    const foe = w.a === G.me ? w.b : w.a, sc = warScore(w, G.me);
    return card(`<div class="row">${flag(foe)}<b style="flex:1">${S.NA[foe].name}</b><span class="${sc >= 15 ? 'pos' : sc <= -15 ? 'neg' : 'warn'}">${warMood(sc)}</span></div>${matchup(foe)}
      ${kv([['War score', (sc >= 0 ? '+' : '') + sc.toFixed(0)], ['Your casualties', fmtN((w.a === G.me ? w.cas.a : w.cas.b) * 1000)], ['Theirs', fmtN((w.a === G.me ? w.cas.b : w.cas.a) * 1000)], ['Since', dateStr(w.start)]])}
      <div class="btns" style="margin-top:8px">${btn('Offer peace', 'offerp', foe, 'ghost')}${btn('Select', 'pickn', foe, 'ghost')}</div>`, 'AT WAR');
  }).join('');
}

function selTab() {
  const G = S.G, N = S.N, t = dipTarget(), n = S.NA[t], m = me();
  const rel = allied(G.me, t) ? 'Ally' : atWar(G.me, t) ? 'At war' : S.NAP[G.me * N + t] ? 'Non-aggression pact' : 'Neutral';
  const op = Math.round(S.OP[t * N + G.me] || 0);
  const hosted = G.hosts.find((h) => h.o === G.me && h.host === t);
  const theirs = G.hosts.find((h) => h.o === t && h.host === G.me);
  const ch = hostChance(G.me, t);
  return card(`${ciHead(n)}${kv([['Relation', rel], ['Their opinion of you', `<span class="${op >= 0 ? 'pos' : 'neg'}">${op >= 0 ? '+' : ''}${op}</span>`], ['Army', Math.round(n.army ?? n.A0) + ' divisions'], ['Alliance', n.al >= 0 ? S.ALS[n.al].name : 'None'], ['Nuclear', `<span class="${isNuclear(n) ? 'neg' : ''}">☢ ${nukeStatus(n)}</span>`], ['Your air base there', hosted ? '<span class="pos">Yes · ' + S.P[hosted.pid].name + '</span>' : 'No'], ['Their air base in your land', theirs ? 'Yes' : 'No']])}`)
    + card(matchup(t), 'IF IT CAME TO WAR')
    + `<div class="btns col">${warButton(t)}${justifyBtn(t)}
      ${ppBtn('Invite to alliance', 40, 'ally', t, 'gb')}
      ${ppBtn('Non-aggression pact', 20, 'nap', t, 'gb')}
      ${S.TRD[G.me * N + t] ? btn('End trade deal', 'untrade', t, 'ghost') : ppBtn('Sign trade deal', 15, 'trade', t, 'gb')}
      ${hosted ? btn('Close your air base there', 'closebase', t, 'ghost') : ppBtn(`Ask to host your air base (${ch}% chance)`, BASE_PP, 'askbase', t, 'gb')}
      ${S.SAN[G.me * N + t] ? btn('Lift sanctions', 'unsan', t, 'ghost') : ppBtn('Sanction', 20, 'sanction', t, 'rb')}
      ${btn('Country info', 'info', t, 'ghost')}</div>`;
}

function nbTab() { const nb = neighNations(S.G.me).filter((i) => S.NA[i].alive); return nb.length ? nb.map((i) => natCard(i)).join('') : card('No land neighbours.'); }
function alTab() {
  const m = me();
  if (m.al < 0) return card('You are not in an alliance.') + `<div class="btns">${ppBtn('Found an alliance', 60, 'create', null, 'or')}</div>`;
  const A = S.ALS[m.al];
  return card([...A.members].filter((i) => S.NA[i].alive).map((i) => natCard(i)).join(''), A.name.toUpperCase()) + `<div class="btns">${btn('Leave alliance', 'leave', null, 'rd')}</div>`;
}
function allTab() {
  const q = (S.M.q || '').toLowerCase();
  const list = S.NA.filter((n) => n.alive && n.id !== S.G.me && (!q || n.name.toLowerCase().includes(q) || (n.iso || '').toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  return `<input id="natq" placeholder="Search any country…" value="${S.M.q || ''}" class="search"><div class="list">${list.slice(0, 80).map((n) => natCard(n.id)).join('')}</div>`;
}

export const DIP = {
  title: 'Diplomacy', tabs: [['war', 'War'], ['sel', 'Selected country'], ['nb', 'Neighbours'], ['al', 'Alliance'], ['all', 'All countries']],
  help: 'Every country has a war button, allies too (that breaks the alliance). If it cannot be used it says why. Justify a war first to avoid unrest and anger. Ask friendly countries to host your air bases to extend your air force.',
  body() { const t = S.M.tab; return t === 'sel' ? selTab() : t === 'nb' ? nbTab() : t === 'al' ? alTab() : t === 'all' ? allTab() : warTab(); },
};

const res = (e, ok) => { if (e) { toast(e); SFX.deny(); } else { SFX.ok(); if (ok) toast(ok); } };
export const dipActs = {
  justify(v) { res(startJustify(S.G.me, +v), `Justifying war. Ready in ${JUSTIFY_DAYS} days.`); },
  ally(v) {
    const t = +v, m = me();
    if (atWar(S.G.me, t) || allied(S.G.me, t)) return res('Not possible right now.');
    if (!spend(m, 40)) return;
    const ok = (S.OP[t * S.N + S.G.me] || 0) > -10 && S.R() < 0.75;
    if (ok && formAlliance(S.G.me, t)) toast('Alliance formed.'); else toast(`${S.NA[t].name} declined.`);
  },
  nap(v) { if (S.NAP[S.G.me * S.N + +v] || atWar(S.G.me, +v)) return res('Not possible right now.'); if (!spend(me(), 20)) return; S.NAP[S.G.me * S.N + +v] = S.NAP[+v * S.N + S.G.me] = 1; toast('Pact signed.'); },
  leave() { leaveAlliance(S.G.me); toast('You left the alliance.'); },
  create() { const m = me(); if (!spend(m, 60)) return; const i = S.ALS.length; S.ALS.push({ name: m.name.split(' ')[0] + ' Pact', members: new Set([S.G.me]) }); m.al = i; toast('Alliance founded.'); },
  sanction(v) { if (!spend(me(), 20)) return; S.SAN[S.G.me * S.N + +v] = 1; S.OP[+v * S.N + S.G.me] -= 15; toast(`You sanctioned ${S.NA[+v].name}.`); },
  unsan(v) { S.SAN[S.G.me * S.N + +v] = 0; },
  askbase(v) { res(requestBase(S.G.me, +v), `${S.NA[+v].name} agreed to host your air base.`); },
  closebase(v) { S.G.hosts = S.G.hosts.filter((h) => !(h.o === S.G.me && h.host === +v)); },
  trade(v) {
    const t = +v, N = S.N, G = S.G;
    if (S.SAN[t * N + G.me] || S.SAN[G.me * N + t]) return toast('Sanctions block trade.');
    if (atWar(G.me, t)) return toast('You cannot trade while at war.');
    if (!spend(me(), 15)) return;
    if ((S.OP[t * N + G.me] || 0) < -20) { toast(`${S.NA[t].name} refused.`); return; }
    sign(G.me, t); SFX.ok(); toast(`Trade deal signed with ${S.NA[t].name}.`);
  },
  untrade(v) { S.TRD[S.G.me * S.N + +v] = S.TRD[+v * S.N + S.G.me] = 0; toast('Trade deal ended.'); },
};
