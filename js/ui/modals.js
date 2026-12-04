// Panel shell (open/close/render), events queue, selection sheet, map command modes, and the action dispatcher.
import { S } from '../state.js';
import { $, SFX } from '../util.js';
import { WAR_PP } from '../catalog.js';
import { declareWar, makePeace, formAlliance, warOf, warCheck, evalPeace, warPP } from '../diplomacy.js';
import { recruit, spawn } from '../military.js';
import { SHIPS, loadArmy, unloadShip } from '../navy.js';
import { orderWing, recallWing, buildAirBase } from '../airforce.js';
import { fireMissile } from '../missiles.js';
import { launchNuke } from '../nuclear.js';
import { dateStr } from '../sim.js';
import { IDEOS } from '../politics.js';
import { storyView, storyPick } from '../events.js';
import { toast, navBadges, hudUpdate } from './hud.js';
import { makeHighlight, focusNation, camTo } from '../render.js';
import { me, nm, btn, natCard, spend } from './widgets.js';
import { ECO, ecoActs, sliderLive, sliderCommit } from './panels/economy.js';
import { POL, polActs } from './panels/politics.js';
import { MIL, milActs } from './panels/military.js';
import { DIP, dipActs, dipTarget } from './panels/diplomacy.js';
import { INF, RES, infActs } from './panels/info.js';
import { MORE, MORE_SUB, SET, moreActs } from './panels/more.js';
import { mkActs } from './panels/market.js';
import { provinceHTML, provActs, maybeWar, afterWarDeclared, closeBuild } from './province.js';

export { dipTarget, sliderLive, sliderCommit };
const ovs = () => $('#ovs');

const MODALS = {
  eco: ECO, pol: POL, mil: MIL, dip: DIP, res: RES, inf: INF, more: MORE, set: SET,
  ev: { title: '', body() { return (S.M.ev || {}).html || ''; } },
  pickl: { title: 'Choose a nation', body() { const ban = (S.G && S.G.banned) || []; return S.NA.filter((n) => n.alive && !n.spare && !ban.includes(n.id)).sort((a, b) => a.name.localeCompare(b.name)).map((n) => natCard(n.id)).join(''); } },
};

export function openModal(id, tab, extra) {
  if (S.M && S.M.id !== id) closeModal(true);
  const D = MODALS[id];
  S.M = Object.assign({ id, tab: tab || (D && D.tabs ? D.tabs[0][0] : null), helpOn: false }, extra || {});
  if (S.G) S.G.mpause = true;
  renderModal(); SFX.click();
}
export function closeModal(keep) {
  S.M = null; ovs().innerHTML = '';
  if (S.G && !keep) { S.G.mpause = false; checkEvents(); }
  navBadges();
}
export function renderModal() {
  if (!S.M) return;
  const D = MODALS[S.M.id]; if (!D) return;
  const old = ovs().querySelector('.mb'), st = old ? old.scrollTop : 0;
  const tabs = D.tabs ? `<div class="tabs">${D.tabs.map(([k, l]) => `<button data-a="tab" data-v="${k}" class="${S.M.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : '';
  const title = S.M.id === 'ev' && S.M.ev ? S.M.ev.title : (S.M.id === 'more' && S.M.sub ? 'More' : D.title);
  const help = D.help && S.M.helpOn ? `<div class="card helpc">${D.help}</div>` : '';
  const ev = S.M.ev;
  const evBtns = S.M.id === 'ev' && ev && ev.btns ? `<div class="btns" style="margin-top:10px">${ev.btns.map(([k, l, c]) => `<button class="b ${c || ''}" data-a="evb" data-v="${k}">${l}</button>`).join('')}</div>` : '';
  const body = S.M.id === 'more' && S.M.sub ? MORE_SUB(S.M.sub) : D.body();
  ovs().innerHTML = `<div class="ov ${ev && ev.cls ? ev.cls : ''}"><div class="modal ${S.M.id}"><div class="mh"><h2>${title}</h2>${D.help ? `<button class="help" data-a="help">Help</button>` : ''}${ev && ev.noClose ? '' : '<button class="x" data-a="x">×</button>'}</div>${tabs}<div class="mb">${help}${body}${evBtns}</div></div></div>`;
  const mb = ovs().querySelector('.mb'); if (mb) mb.scrollTop = st;
  const q = ovs().querySelector('#natq');
  if (q) q.addEventListener('input', () => { S.M.q = q.value; renderModal(); const nq = ovs().querySelector('#natq'); if (nq) { nq.focus(); nq.selectionStart = nq.selectionEnd = nq.value.length; } });
  navBadges();
}

// ---- events: queued behind a "1 event waiting · Show" pill ----
export function checkEvents() {
  const G = S.G, el = $('#evpill'); if (!el) return;
  if (!G || G.phase !== 'play') { el.classList.add('hide'); return; }
  G.events = G.events.filter((e) => valid(e));
  const k = G.events.length;
  el.classList.toggle('hide', !k || !!S.M);
  el.innerHTML = `✉ ${k} event${k > 1 ? 's' : ''} waiting · <b>Show</b>`;
}
function valid(e) {
  const NA = S.NA, G = S.G;
  if (e.type === 'call') return !G.wars.some((w) => (w.a === G.me && w.b === e.foe) || (w.b === G.me && w.a === e.foe)) && NA[e.foe].alive && NA[e.ally].alive;
  if (e.type === 'demand' || e.type === 'white') return !!warOf(G.me, e.ai);
  return true;
}
function showEvent() {
  const G = S.G, e = G.events.shift(); if (!e) return checkEvents();
  let ev = null;
  if (e.type === 'call') ev = { title: 'Call to arms', html: `<div class="card">${nm(e.ally)} has been attacked by ${nm(e.foe)} and asks you to join the war.</div>`, btns: [['yes', 'Join the war', 'or'], ['no', 'Stay out']], e };
  else if (e.type === 'demand') ev = { title: 'Peace offer', html: `<div class="card">${nm(e.ai)} demands: <b>${e.dem.map((id) => S.P[id].name).join(', ')}</b>.</div>`, btns: [['yes', 'Accept', 'or'], ['no', 'Refuse']], e };
  else if (e.type === 'white') ev = { title: 'Peace offer', html: `<div class="card">${nm(e.ai)} offers a white peace.</div>`, btns: [['yes', 'Accept', 'or'], ['no', 'Refuse']], e };
  else if (e.type === 'ally') ev = { title: 'Alliance offer', html: `<div class="card">${nm(e.from)} invites you to form an alliance.</div>`, btns: [['yes', 'Accept', 'or'], ['no', 'Decline']], e };
  else if (e.type === 'base') ev = { title: 'Air base request', html: `<div class="card">${nm(e.from)} asks to open an air base in your country. It extends their air force's reach.</div>`, btns: [['yes', 'Allow', 'or'], ['no', 'Refuse']], e };
  else if (e.type === 'story') ev = { ...storyView(e), e };
  else if (e.type === 'aid') ev = { title: e.title || 'An ally helps out', html: `<div class="card evtxt">${e.html}</div>`, btns: [['ok', 'OK', 'or']], e };
  if (!ev) return showEvent();
  S.M = { id: 'ev', tab: null, ev }; G.mpause = true; renderModal(); SFX.event(); checkEvents();
}

export function showEnd(win) { /* kept for older hooks; conquest uses showWorldAsk */ if (win) showWorldAsk(); }
export function showWorldAsk() {
  const n = me(); S.G.mpause = true;
  S.M = { id: 'ev', tab: null, ev: { title: 'Start a new game?', html: `<div class="card"><b>${n.name}</b> now controls the entire world.</div><div class="sm dim" style="margin-top:8px">The game does not end on its own. Choose Yes to start a new game, or No to keep playing.</div>`, btns: [['yes', 'Yes', 'or'], ['no', 'No', 'ghost']], e: { type: 'world' } } };
  renderModal(); SFX.peace();
}
export function showTakeover(n, k) {
  const G = S.G;
  const fac = (IDEOS[k] && IDEOS[k].name) || 'A rival faction';
  G.mpause = true;
  G.banned = G.banned || [];
  if (!G.banned.includes(G.me)) G.banned.push(G.me);
  if (S.NA[G.me]) { S.NA[G.me].gov = k; S.NA[G.me].ai = true; }
  G.repick = true;
  const others = S.NA.filter((x) => x.alive && !x.spare && !G.banned.includes(x.id));
  S.M = { id: 'ev', tab: null, ev: { title: 'You lost this country', html: `<div class="card"><b>${fac}</b> has taken over <b>${n.name}</b>. You lose this country for the rest of this game.</div><div class="sm dim" style="margin-top:8px">Pick another country to keep playing, or restart.</div>`, btns: others.length ? [['pick', 'Pick a new country', 'or'], ['new', 'Restart', 'ghost']] : [['new', 'Restart', 'or']], e: { type: 'takeover' } } };
  renderModal(); SFX.deny();
}
export function showNukeEnd(by, target) {
  const G = S.G; G.mpause = true;
  const n = S.NA[by];
  document.body.classList.add('nuked');
  S.M = { id: 'ev', tab: null, ev: { title: 'NUCLEAR WINTER', cls: 'nukeov', noClose: true, html: `<div class="nukebox"><div class="nk">☢</div><p><b style="color:${n.hex}">${n.name}</b> launched a nuclear weapon${target != null ? ` at <b>${S.NA[target].name}</b>` : ''} on <b>${dateStr(G.nukeDay)}</b>.</p><p>The firestorms and the winter that followed killed every country on Earth.</p><p class="dim">Game over for everyone.</p></div>`, btns: [['new', 'Start a new world', 'or']], e: { type: 'end' } } };
  renderModal(); SFX.war();
}

function evButton(v) {
  const e = S.M && S.M.ev && S.M.ev.e, G = S.G;
  closeModal(true); G.mpause = false;
  if (!e) return checkEvents();
  if (e.type === 'end') { if (v === 'new') { document.body.classList.remove('nuked'); S.ui.toPick(); } return; }
  if (e.type === 'world') { if (v === 'yes') S.ui.toPick(); return; }
  if (e.type === 'takeover') { if (v === 'new') S.ui.toPick(); else if (v === 'pick') { S.G.repick = true; openModal('pickl'); } return; }
  if (e.type === 'aid') return;
  if (e.type === 'warc' && v !== 'yes') S.G.pendingWar = null;
  if (e.type === 'warc' && v === 'yes') {
    if (!spend(me(), warPP())) { toast('Not enough political power.'); return; }
    declareWar(G.me, e.target, false, null, { betray: e.kind === 'ally', brokeNap: e.kind === 'nap' });
    afterWarDeclared();
  }
  if (e.type === 'nuke' && v === 'yes') { SFX.explode(); launchNuke(G.me, e.target); return; }
  if (e.type === 'story') { const [h, g] = storyPick(e, v); toast(h, g); checkEvents(); hudUpdate(); return; }
  if (e.type === 'call' && v === 'yes') { me().pp = Math.max(0, me().pp - warPP()); declareWar(G.me, e.foe, false, e.ally); }
  if (e.type === 'demand' && v === 'yes') makePeace(G.me, e.ai, e.dem);
  if (e.type === 'white' && v === 'yes') makePeace(G.me, e.ai, []);
  if (e.type === 'ally' && v === 'yes') formAlliance(G.me, e.from);
  if (e.type === 'base' && v === 'yes') { const c = me().cap; if (c >= 0) G.hosts.push({ o: e.from, host: G.me, pid: c, day: G.day }); S.OP[e.from * S.N + G.me] += 8; }
  if (e.type === 'base' && v === 'no') S.OP[e.from * S.N + G.me] -= 5;
  checkEvents(); hudUpdate();
}

function tryWar(t) {
  const chk = warCheck(S.G.me, t);
  if (!chk.ok) { toast(chk.reason); SFX.deny(); S.G.pendingWar = null; return; }
  if (chk.confirm) {
    S.M = { id: 'ev', tab: null, ev: { title: chk.confirm === 'ally' ? 'Attack an ally?' : 'Break a pact?', html: `<div class="confirm">${chk.reason}</div><div class="dim">This costs ${warPP()} political power.</div>`, btns: [['yes', chk.confirm === 'ally' ? 'Betray and declare war' : 'Break the pact and declare war', 'rd'], ['no', 'Cancel']], e: { type: 'warc', target: t, kind: chk.confirm } } };
    S.G.mpause = true; renderModal(); return;
  }
  spend(me(), warPP()); declareWar(S.G.me, t); closeModal(); afterWarDeclared(); hudUpdate();
}
function askNuke() {
  const t = dipTarget();
  S.M = { id: 'ev', tab: null, ev: { title: '☢ Launch a nuclear weapon?', cls: 'warnov', html: `<div class="confirm big"><b>THIS ENDS THE WORLD.</b><br>One launch causes a nuclear winter. Every country dies, including yours. The game ends for everyone.</div><div class="card">Target: <b>${S.NA[t].name}</b> <span class="dim">(change it in Diplomacy › Selected country)</span></div>`, btns: [['no', 'Cancel', 'or'], ['yes', 'Launch and end the world', 'rd']], e: { type: 'nuke', target: t } } };
  S.G.mpause = true; renderModal();
}

// ---- map command modes (air wing missions, missile strikes, new air base) ----
export function setMode(m) { S.G.mode = m; if (m) S.G.selA = null; selUpdate(true); }
export function modeTap(pid) {
  const G = S.G, m = G.mode; if (!m) return false;
  let err = null;
  if (m.k === 'wing') { const w = G.wings.find((x) => x.id === m.w); err = w ? orderWing(w, pid, m.type) : 'Wing lost.'; if (!err) { toast(`${m.type === 'support' ? 'Air support' : 'Air strike'} ordered over ${S.P[pid].name}.`, true); SFX.move(); } }
  else if (m.k === 'msl') { err = fireMissile(G.me, pid); if (!err) { SFX.boom(); toast(`Missile launched at ${S.P[pid].name}.`, true); } }
  else if (m.k === 'base') { err = buildAirBase(G.me, pid); if (!err) { toast(`Air base built at ${S.P[pid].name}.`, true); SFX.buy(); G.mode = null; } }
  if (err) { toast(err); SFX.deny(); }
  hudUpdate(); selUpdate(true);
  return true;
}

export function selectProv(pid) { S.G.sel = pid; S.G.selA = null; S.G.selShip = null; S.G.buildOpen = false; makeHighlight(pid); selUpdate(true); }
export function selectArmies(list) { S.G.selA = list; S.G.sel = null; S.G.selShip = null; S.G.mode = null; makeHighlight(null); selUpdate(true); }
export function selectShip(s) { S.G.selShip = s; S.G.selA = null; S.G.sel = s.at; S.G.mode = null; makeHighlight(s.at); selUpdate(true); }
export function clearSel() { const G = S.G; G.sel = null; G.selA = null; G.selShip = null; G.mode = null; G.buildOpen = false; makeHighlight(null); selUpdate(true); }

export function selUpdate() {
  const el = $('#sel'), G = S.G; if (!el) return;
  if (!G || G.phase !== 'play') { el.classList.add('hide'); return; }
  el.classList.remove('hide');
  if (G.mode) {
    const m = G.mode, w = m.k === 'wing' ? G.wings.find((x) => x.id === m.w) : null;
    const t = m.k === 'wing' ? `Air wing ${m.w} · ${w ? w.str.toFixed(1) : 0} strength` : m.k === 'msl' ? `Missile strike · ${me().missiles} left` : 'Build an air base';
    el.innerHTML = `<h3>${t}</h3><div class="sub">${m.k === 'wing' ? `Tap a province inside the circles. ${w && w.mission ? 'Now: ' + (w.mission.type === 'support' ? 'air support over ' : 'striking ') + S.P[w.mission.pid].name : 'Idle at base.'}` : m.k === 'msl' ? 'Tap an enemy province, army or fleet inside a launcher circle.' : 'Tap a province you own and control. Costs 6× a division.'}</div>
      <div class="btns">${m.k === 'wing' ? `${btn('Air support', 'wtype', 'support', m.type === 'support' ? 'or' : '')}${btn('Strike', 'wtype', 'strike', m.type === 'strike' ? 'or' : '')}${btn('Return to base', 'wrecall', m.w, 'ghost')}` : ''}${btn('Done', 'desel', null, 'ghost')}</div>`;
    return;
  }
  if (G.selShip) {
    const s = G.selShip, p = S.P[s.at], d = SHIPS[s.type];
    el.innerHTML = `<h3>${d.name}</h3><div class="sub">${S.NA[s.o].name} · ${p.name} · hull ${Math.ceil(s.hp)}/${s.max}</div>
      ${s.o === G.me ? `<div class="btns">${s.type === 'transport' ? `${btn('Load army', 'load')}${btn('Unload', 'unload')}` : ''}${s.type === 'destroyer' || s.type === 'submarine' ? btn('Missile strike', 'mslmode', null, 'rd') : ''}${btn('Deselect', 'desel', null, 'ghost')}</div><div class="dim sm">Tap the sea or a coast to sail there${s.type === 'carrier' ? ', or a nearby enemy coast to strike' : ''}.</div>`
      : `<div class="btns">${btn('Country info', 'info', s.o)}${btn('Close', 'desel', null, 'ghost')}</div>`}`;
    return;
  }
  if (G.selA && G.selA.length) {
    const a = G.selA[0], p = S.P[a.at], str = G.selA.reduce((s, x) => s + x.str, 0);
    el.innerHTML = `<h3>${G.selA.length > 1 ? G.selA.length + ' stacks' : 'Army'} · ${Math.round(str)} div</h3><div class="sub">${S.NA[a.o].name} · ${p.name}${a.path.length ? ' · moving' : ''}</div>
      ${a.o === G.me ? `<div class="btns">${btn('All here', 'allhere')}${btn('Merge', 'merge')}${btn('Split', 'split')}${btn('Stop', 'stop')}${btn('Deselect', 'desel', null, 'ghost')}</div><div class="dim sm">Tap a province to march there.</div>` : `<div class="btns">${btn('Country info', 'info', a.o)}${btn('Close', 'desel', null, 'ghost')}</div>`}`;
    return;
  }
  if (G.sel == null) { el.classList.add('hide'); return; }
  const p = S.P[G.sel];
  el.classList.toggle('build', !!(G.buildOpen && p.ctrl === G.me && p.owner === G.me));
  el.innerHTML = provinceHTML(p);
}
const fmtCost = (k) => { const v = k * me().recCost; return v >= 1000 ? '$' + (v / 1000).toFixed(1) + 'B' : '$' + Math.round(v) + 'M'; };

const ALL = { ...ecoActs, ...polActs, ...milActs, ...dipActs, ...infActs, ...moreActs, ...mkActs, ...provActs };
export function actAll(a, v, el) {
  const G = S.G;
  switch (a) {
    case 'x': closeModal(); return;
    case 'tab': S.M.tab = v; S.M.sub = null; renderModal(); return;
    case 'help': S.M.helpOn = !S.M.helpOn; renderModal(); return;
    case 'evb': evButton(v); return;
    case 'evshow': showEvent(); return;
    case 'wartry': tryWar(+v); return;
    case 'nukeask': askNuke(); return;
    case 'dip': G.dipN = +v; closeModal(true); openModal('dip', 'sel'); return;
    case 'info': closeModal(true); openModal('inf', 'pol', { nid: +v }); return;
    case 'showc': closeModal(); focusNation(+v, 0.6); return;
    case 'pickn':
      if (G.repick) { closeModal(true); G.mpause = false; S.ui.takeCountry(+v); return; }
      if (G.phase === 'pick' || (S.M && S.M.id === 'pickl')) { closeModal(true); G.mpause = false; S.ui.pickNation(+v, true); return; }
      G.dipN = +v; if (S.M && S.M.id === 'dip') { S.M.tab = 'sel'; renderModal(); } else { closeModal(true); openModal('dip', 'sel'); } return;
    case 'offerp': {
      const foe = +v, w = warOf(G.me, foe); if (!w) return;
      const dem = S.P.filter((p) => p.owner === foe && p.ctrl === G.me).map((p) => p.id);
      if (evalPeace(foe, G.me, dem)) { makePeace(G.me, foe, dem); toast('Peace signed.', true); } else { toast('They refuse those terms.'); SFX.deny(); }
      closeModal(); hudUpdate(); return;
    }
    case 'selship': { const s = G.ships.find((x) => x.id === +v); if (s) { closeModal(); selectShip(s); } return; }
    case 'selwing': { closeModal(); setMode({ k: 'wing', w: +v, type: 'support' }); return; }
    case 'wtype': G.mode.type = v; selUpdate(); return;
    case 'wrecall': { const w = G.wings.find((x) => x.id === +v); if (w) recallWing(w); selUpdate(); return; }
    case 'mslmode': closeModal(); setMode({ k: 'msl' }); return;
    case 'mslhere': modeTapOnce({ k: 'msl' }, +v); return;
    case 'basemode': closeModal(); setMode({ k: 'base' }); return;
    case 'basehere': modeTapOnce({ k: 'base' }, +v); return;
    case 'showbase': { const p = S.P[+v]; closeModal(); camTo(p.cx, p.cy, Math.max(S.cam.s, 0.5)); setMode({ k: 'base' }); return; }
    case 'rec': { if (recruit(G.me, G.sel, +v)) SFX.buy(); else SFX.deny(); selUpdate(); hudUpdate(); return; }
    case 'selhere': selectArmies(G.armies.filter((x) => x.o === G.me && x.at === G.sel)); return;
    case 'allhere': { const at = G.selA[0].at; selectArmies(G.armies.filter((x) => x.o === G.me && x.at === at)); return; }
    case 'merge': {
      const at = G.selA[0].at, l = G.armies.filter((x) => x.o === G.me && x.at === at && !x.path.length);
      if (l.length > 1) { const m = l[0]; for (let i = 1; i < l.length; i++) { m.str += l[i].str; l[i].str = 0; } G.armies = G.armies.filter((x) => x.str > 0); selectArmies([m]); SFX.click(); }
      return;
    }
    case 'split': { const a = G.selA[0]; if (a.str >= 2 && !a.path.length) { const h = Math.floor(a.str / 2); a.str -= h; selectArmies([spawn(a.o, a.at, h)]); SFX.click(); } return; }
    case 'stop': for (const a of G.selA) { a.path = []; a.p = 0; } selUpdate(); return;
    case 'ninvade': {
      const pid = +v, t = S.P[pid].ctrl;
      if (maybeWar('invade', pid) === 'declare') tryWar(t);
      selUpdate(); hudUpdate(); return;
    }
    case 'pushhere': {
      const pid = +v, t = S.P[pid].ctrl;
      if (maybeWar('push', pid) === 'declare') tryWar(t);
      selUpdate(); hudUpdate(); return;
    }
    case 'desel': clearSel(); return;
    case 'load': { const s = G.selShip, army = G.armies.find((x) => x.o === G.me && x.at === s.at && !x.path.length); if (s && army && loadArmy(s, army)) SFX.click(); else SFX.deny(); selUpdate(); return; }
    case 'unload': if (G.selShip && unloadShip(G.selShip)) SFX.click(); else SFX.deny(); selUpdate(); return;
    default: {
      const f = ALL[a]; if (!f) return;
      const r = f(v, el);
      if (r !== 'norender' && S.M) renderModal();
      if (G.sel != null) selUpdate();
      hudUpdate();
    }
  }
}
function modeTapOnce(m, pid) { const keep = S.G.mode; S.G.mode = m; modeTap(pid); S.G.mode = keep; selUpdate(); }
