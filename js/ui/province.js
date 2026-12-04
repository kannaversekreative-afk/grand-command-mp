// Province info card, own-country build popup, and war orders on a foreign province.
import { S } from '../state.js';
import { fmtM, fmtPop, SFX } from '../util.js';
import { atWar, allied } from '../relations.js';
import { armyStr, armyStrAt, orderMove, findPath, canEnter } from '../military.js';
import { inNavRange, loadArmy, orderShip, portsOf } from '../navy.js';
import {
  DEV_MAX, FORT_MAX, COAST_MAX, MSL_MAX, devBonus, devCost, devAllCost, fortCost, coastCost, mslDefCost,
  develop, developAll, buildFort, buildCoast, buildMslDef, provPop, provGdp,
} from '../build.js';
import { me, btn, flag } from './widgets.js';
import { toast } from './hud.js';

export function closeBuild() { if (S.G) S.G.buildOpen = false; }

export function provinceHTML(p) {
  const G = S.G, owner = S.NA[p.owner], ctrl = S.NA[p.ctrl];
  const mine = p.ctrl === G.me && p.owner === G.me;
  if (mine && G.buildOpen) return buildHTML(p);
  return infoHTML(p, owner, ctrl, mine);
}

function infoHTML(p, owner, ctrl, mine) {
  const G = S.G;
  const al = owner.al >= 0 && S.ALS[owner.al] ? S.ALS[owner.al].name : 'None';
  const occ = p.ctrl !== p.owner ? `<div class="sm neg" style="margin-top:2px">Occupied by ${ctrl.name}</div>` : '';
  const rows = `
    <div class="pg">
      <div><span>Province pop</span><b>${fmtPop(provPop(p))}</b></div>
      <div><span>Province GDP</span><b>${fmtM(provGdp(p))}</b></div>
      <div><span>Country pop</span><b>${fmtPop(owner.pop)}</b></div>
      <div><span>Country GDP</span><b>${fmtM(owner.gdp * (owner.gi || 1))}</b></div>
    </div>
    <div class="row0 sm" style="margin:4px 0 8px"><span class="dim">Alliance</span><b>${al}</b></div>`;
  const acts = mine
    ? `${btn('Build here', 'buildhere', p.id, 'or')}${btn('Country info', 'info', p.owner, 'ghost')}${btn('Close', 'desel', null, 'ghost')}`
    : `${btn('Naval invasion', 'ninvade', p.id, 'rd')}${btn('Push towards here', 'pushhere', p.id, 'or')}
       ${btn('Country info', 'info', p.owner, 'ghost')}${btn('Diplomacy', 'dip', p.owner, 'ghost')}${btn('Close', 'desel', null, 'ghost')}`;
  return `<div class="cihead"><span class="fl big" style="background:${owner.hex}"></span><div style="min-width:0"><h3>${owner.name}</h3><div class="mono dim">${p.name}${p.cap ? ' · Capital' : ''}${p.port ? ' · Port' : ''}</div></div></div>${occ}${rows}<div class="btns">${acts}</div>`;
}

function bar(cur, max) {
  const p = max ? cur / max : 0;
  return `<div class="pbar"><i style="width:${Math.round(p * 100)}%"></i></div>`;
}
function buildHTML(p) {
  const n = me(), d = p.dev || 0, f = p.fort || 0, c = p.coastDef || 0, m = p.mslDef || 0;
  const next = d < DEV_MAX ? `Develop to level ${d + 1} · ${fmtM(devCost(n, p))}` : 'Fully developed';
  const need = S.P.filter((x) => x.owner === n.id && x.ctrl === n.id && (x.dev || 0) < DEV_MAX).length;
  const all = need ? `Develop all ${need} provinces · ${fmtM(devAllCost(n))}` : 'Every province is fully developed';
  const coastOk = !!(p.port || p.coast);
  return `<h3>${p.name}</h3>
    <div class="lvls">
      <div class="lv"><span>Fort</span><b>${f}/${FORT_MAX}</b>${bar(f, FORT_MAX)}</div>
      <div class="lv"><span>Coastal</span><b>${c}/${COAST_MAX}</b>${bar(c, COAST_MAX)}</div>
      <div class="lv"><span>Missile</span><b>${m}/${MSL_MAX}</b>${bar(m, MSL_MAX)}</div>
    </div>
    <div class="devbox"><div class="row0"><span>Development</span><b>${d}/${DEV_MAX}</b></div>
      ${bar(d, DEV_MAX)}<div class="sm dim">+${Math.round(devBonus(p) * 100)}% tax income</div></div>
    <div class="btns col">
      ${btn(next, 'pdev', p.id, 'or', d >= DEV_MAX)}
      ${btn(all, 'pdevall', p.id, 'gb', !need)}
      ${btn(c >= COAST_MAX ? 'Coastal defences complete' : `Build coastal defences · ${fmtM(coastCost(n, p))}`, 'pcoast', p.id, '', !coastOk || c >= COAST_MAX)}
      ${btn(m >= MSL_MAX ? 'Missile defence complete' : `Build missile defence site · ${fmtM(mslDefCost(n, p))}`, 'pmsl', p.id, '', m >= MSL_MAX)}
      ${btn(f >= FORT_MAX ? 'Fort complete' : `Build fort · ${fmtM(fortCost(n, p))}`, 'pfort', p.id, '', f >= FORT_MAX)}
    </div>
    <div class="sm dim" style="margin-top:8px">Treasury ${fmtM(n.treasury)} · ${n.treasury < 0 ? 'in debt (unrest rises)' : 'available'}</div>
    <div class="btns" style="margin-top:6px">${btn('Back', 'buildback', null, 'ghost')}</div>`;
}

function ok(msg) { toast(msg, true); SFX.ok(); }
function no(msg) { toast(msg); SFX.deny(); }
function spent(fn, pid, done) {
  const p = S.P[pid], n = me();
  const err = fn(n, p);
  if (err) { no(err); return; }
  ok(done);
}

export const provActs = {
  buildhere() { S.G.buildOpen = true; },
  buildback() { S.G.buildOpen = false; },
  pdev(v) { spent(develop, +v, `Development ${S.P[+v].dev}/${DEV_MAX}`); },
  pdevall(v) { spent((n) => developAll(n), +v, 'Every owned province developed one level.'); },
  pfort(v) { spent(buildFort, +v, `Fort ${S.P[+v].fort}/${FORT_MAX}`); },
  pcoast(v) { spent(buildCoast, +v, `Coastal defences ${S.P[+v].coastDef}/${COAST_MAX}`); },
  pmsl(v) { spent(buildMslDef, +v, `Missile defence ${S.P[+v].mslDef}/${MSL_MAX}`); },
};

// Returns 'declare' if the player must declare war first; otherwise runs the order.
export function maybeWar(k, pid) {
  const p = S.P[pid], t = p.ctrl, G = S.G;
  if (t === G.me) return 'ok';
  if (!atWar(G.me, t)) {
    G.pendingWar = { k, pid };
    return 'declare';
  }
  G.pendingWar = null;
  if (k === 'invade') navalInvade(pid);
  else pushHere(pid);
  return 'ok';
}

export function afterWarDeclared() {
  const p = S.G && S.G.pendingWar;
  if (!p) return;
  S.G.pendingWar = null;
  if (!atWar(S.G.me, S.P[p.pid].ctrl)) return;
  if (p.k === 'invade') navalInvade(p.pid);
  else if (p.k === 'push') pushHere(p.pid);
}

export function navalInvade(pid) {
  const G = S.G, p = S.P[pid], meId = G.me;
  if (!(p.coast || p.port || (p.sea && p.sea.length))) { no('No coast to land on.'); return; }
  if (!inNavRange(meId, pid)) { no('Your navy cannot reach this province.'); return; }
  const ships = (G.ships || []).filter((s) => s.o === meId && s.type === 'transport');
  let loaded = 0, sailed = 0;
  for (const s of ships) {
    const here = G.armies.filter((a) => a.o === meId && a.at === s.at && !a.path.length);
    for (const a of here) if (loadArmy(s, a)) loaded++;
    if (s.cargo && s.cargo.length) { s.invade = true; if (orderShip(s, pid)) sailed++; }
  }
  let marched = 0;
  for (const a of G.armies.filter((x) => x.o === meId)) {
    if (findPath(meId, a.at, pid, true) && orderMove(a, pid, true)) marched++;
  }
  if (!sailed && !marched) {
    const ports = portsOf(meId);
    if (!ports.length) { no('You need a port and a fleet in range to land here.'); return; }
    const dest = ports[0].id;
    let heading = 0;
    for (const a of G.armies.filter((x) => x.o === meId)) if (orderMove(a, dest)) heading++;
    if (!heading) { no('Move armies to a port and load them onto transports first.'); return; }
    ok(`Armies are heading to port. Load them, then invade ${p.name}.`);
    return;
  }
  ok(`Naval invasion of ${p.name} is under way.`);
}

export function pushHere(pid) {
  const G = S.G, p = S.P[pid], meId = G.me, foe = p.ctrl;
  const atk = armyStr(meId), def = armyStr(foe) + armyStrAt(pid) * 0.25;
  const armies = G.armies.filter((a) => a.o === meId);
  if (!armies.length) { no('You have no army to push with.'); return; }
  if (atk < def * 0.9) { no('Your army is not strong enough to push here.'); return; }
  const even = atk < def * 1.1;
  let moved = 0;
  if (even) {
    for (const a of armies) {
      const hold = holdTile(meId, a.at, pid);
      if (hold != null && hold !== a.at && orderMove(a, hold)) moved++;
      else if (hold === a.at) moved++;
    }
    if (!moved) { no('Your army cannot reach a front line here.'); return; }
    ok(`Front held at the border — strengths are even. Defending equally.`);
    return;
  }
  for (const a of armies) if (orderMove(a, pid)) moved++;
  if (!moved) { no('Your army cannot reach this province.'); return; }
  ok(`Army is pushing toward ${p.name}.`);
}

// Last friendly (or enterable) tile on the path to the target — stand there, do not enter.
function holdTile(o, from, target) {
  if (from === target) {
    const nb = S.P[target].nb.find((q) => S.P[q].ctrl === o || allied(o, S.P[q].ctrl));
    return nb != null ? nb : from;
  }
  const path = findPath(o, from, target);
  if (!path || !path.length) {
    const near = S.P[target].nb.find((q) => canEnter(o, q) && q !== target && (S.P[q].ctrl === o || allied(o, S.P[q].ctrl)));
    return near != null ? near : null;
  }
  let dest = from;
  for (const step of path) {
    if (step === target) break;
    if (S.P[step].ctrl === o || allied(o, S.P[step].ctrl)) dest = step;
    else break;
  }
  return dest;
}
