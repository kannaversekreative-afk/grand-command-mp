// Military panel: army, air force (bases, wings, missiles), navy, and the nuclear program.
import { S } from '../../state.js';
import { fmtM, fmtN, SFX } from '../../util.js';
import { econ, readyMan, activePer, reservesOf, paramilOf, powerRank, powerLabel } from '../../economy.js';
import { recruit } from '../../military.js';
import { SHIPS, buildShip, shipCost, portsOf, myShips, navRange } from '../../navy.js';
import { basesOf, wingsOf, buildWing, baseTroops, airRange, WING_COST } from '../../airforce.js';
import { launchers, buyMissiles, MISSILE_COST } from '../../missiles.js';
import { nukeStatus, programCheck, startProgram, PROGRAM_DAYS, isNuclear, NUKE_TECH } from '../../nuclear.js';
import { me, card, sect, btn, spark, flag, bar } from '../widgets.js';
import { toast } from '../hud.js';

export function powerCards(n) {
  const rk = powerRank(n.id);
  return `<div class="pwr"><b class="warn">${powerLabel(rk.r)}</b> <span class="dim">strength ${rk.s} · #${rk.r} of ${rk.of}</span></div>
    <div class="grid2">
      <div class="card"><div class="row0"><h4>Military strength</h4>${spark(n.hist.str)}</div><b class="big warn">${Math.round(n.army || 0)}</b><div class="sm dim">divisions on the map</div></div>
      <div class="card"><div class="row0"><h4>Ready manpower (live)</h4>${spark(n.hist.man)}</div><b class="big">${fmtN(readyMan(n))}</b><div class="sm dim">people who can be called up</div></div>
      <div class="card"><h4>Active personnel</h4><b class="big">${fmtN(activePer(n))}</b>${n.def > 100 ? `<div class="sm pos">+${Math.round((n.def - 100) * 0.4)}% from the defence budget</div>` : ''}</div>
      <div class="card"><h4>Reserves · paramilitary</h4><b class="big">${fmtN(reservesOf(n))} · ${fmtN(paramilOf(n))}</b><div class="sm dim">reserves mobilise during a war</div></div>
    </div>`;
}

function army() {
  const n = me(); econ(n);
  const spots = S.P.filter((p) => p.owner === S.G.me && p.ctrl === S.G.me);
  const cap = spots.find((p) => p.cap) || spots[0];
  const c3 = 3 * n.recCost, c8 = 8 * n.recCost;
  return `${powerCards(n)}${cap ? card(`<div class="btns">${btn(`+3 divisions · ${fmtM(c3)}`, 'reccap', 3, 'or')}${btn(`+8 divisions · ${fmtM(c8)}`, 'reccap', 8, 'or')}</div><div class="sm dim" style="margin-top:6px">Or tap a province you fully control and recruit there. Tap your army, then tap where it should go.</div>`, 'RECRUIT AT ' + cap.name.toUpperCase()) : ''}
    ${card(`<div class="row0"><span>Nuclear weapons</span><b class="${isNuclear(n) ? 'neg' : ''}">☢ ${nukeStatus(n)}</b></div>`, 'STRATEGIC')}`;
}

function air() {
  const n = me(), bases = basesOf(S.G.me), wings = wingsOf(S.G.me), L = launchers(S.G.me);
  const wc = n.recCost * WING_COST, mc = n.recCost * MISSILE_COST * 2;
  return `<div class="dim sm" style="margin-bottom:8px">Planes fly up to <b>${Math.round(airRange(n))}</b> map units from an air base. Get more reach with Air Force research or by asking another country to host a base (Diplomacy › Selected country).</div>
    ${card(bases.length ? bases.map((b) => `<div class="row">${flag(b.host)}<div style="flex:1"><b>${S.P[b.pid].name}</b><div class="sm dim">${b.host === S.G.me ? 'Home air base' : 'Hosted by ' + S.NA[b.host].name}</div><div class="btns" style="margin-top:4px">${btn(`Wing here · ${fmtM(wc)}`, 'bwingat', b.pid, 'or')}${btn(`+8 troops here · ${fmtM(8 * n.recCost)}`, 'basetroops', b.pid, 'ghost')}</div></div>${btn('Show', 'showbase', b.pid, 'ghost')}</div>`).join('') : '<div class="neg">You have no working air base.</div>', `AIR BASES · ${bases.length}`)}
    <div class="btns" style="margin-bottom:10px">${btn('Build air base (tap a province)', 'basemode', null, 'ghost')}</div>
    ${card((wings.length ? wings.map((w) => `<div class="row" data-a="selwing" data-v="${w.id}"><span class="plane">✈</span><div style="flex:1"><b>Air wing ${w.id}</b><div class="sm dim">strength ${w.str.toFixed(1)}/${w.max} · ${w.mission ? (w.mission.type === 'support' ? 'Air support over ' : 'Striking ') + S.P[w.mission.pid].name : 'at ' + S.P[w.base].name}${w.cd ? ` · rearming ${w.cd}d` : ''}</div></div>${btn('Command', 'selwing', w.id, 'or')}</div>`).join('') : '<div class="dim">No air wings.</div>')
      + `<div class="btns" style="margin-top:8px">${btn(`Build air wing · ${fmtM(wc)}`, 'bwing', null, 'or', !bases.length)}</div>`, `AIR WINGS · ${wings.length}`)}
    ${card(`<div class="row0"><span>Missiles in stock</span><b>${n.missiles}</b></div><div class="sm dim" style="margin:4px 0">Conventional missiles, not nukes. They launch from destroyers, submarines and air bases, and hit armies, fleets and infrastructure in range. You have <b>${L.length}</b> launchers.</div>
      <div class="btns">${btn(`Build 2 missiles · ${fmtM(mc)}`, 'bmsl', null, 'ghost')}${btn('Missile strike (tap a target)', 'mslmode', null, 'rd', n.missiles < 1 || !L.length)}</div>`, 'MISSILES')}`;
}

function navy() {
  const n = me(), ports = portsOf(S.G.me), mine = myShips(S.G.me), r = navRange(n);
  let html = `<div class="dim sm" style="margin-bottom:8px">Fleet range: <b>${r === Infinity ? 'the whole world' : Math.round(r) + ' map units from your ports'}</b>${r === Infinity ? '' : '. Navy research extends it; Blue-water Navy reaches every ocean.'}</div>`;
  if (!ports.length) html += card('You have no ports under your control.');
  else {
    const at = (S.M.port != null && ports.some((p) => p.id === S.M.port)) ? S.M.port : ports[0].id;
    S.M.port = at;
    html += card(`<select data-a="port">${ports.map((p) => `<option value="${p.id}" ${p.id === at ? 'selected' : ''}>${p.name}</option>`).join('')}</select>
      <div class="btns" style="margin-top:8px">${Object.values(SHIPS).map((d) => btn(`${d.name} · ${fmtM(shipCost(S.G.me, d.id))}`, 'bship', d.id, 'or')).join('')}</div>
      <div class="sm dim" style="margin-top:8px">${Object.values(SHIPS).map((d) => `<div><b>${d.name}</b> — ${d.desc}${d.id === 'destroyer' || d.id === 'submarine' ? ' Fires missiles.' : ''}</div>`).join('')}</div>`, 'BUILD AT');
  }
  html += card(mine.length ? mine.map((s) => `<div class="row" data-a="selship" data-v="${s.id}">${flag(s.o)}<div style="flex:1"><b>${SHIPS[s.type].name}</b><div class="sm dim">${S.P[s.at].name} · hull ${Math.ceil(s.hp)}/${s.max}${s.cargo.length ? ` · cargo ${s.cargo.reduce((a, c) => a + c.str, 0).toFixed(0)}` : ''}</div></div></div>`).join('') : 'No ships yet.', `YOUR FLEET · ${mine.length} SHIPS · UPKEEP ${fmtM(n.navyUp || 0)} / DAY`);
  return html;
}

function nuclear() {
  const n = me(), st = n.nuke.st, c = programCheck(n);
  let h = card(`<div class="row0"><b style="font-size:18px" class="${st === 'armed' ? 'neg' : ''}">☢ ${nukeStatus(n)}</b></div>${st === 'prog' ? bar(n.nuke.prog / PROGRAM_DAYS * 100, 'var(--rd)', 10) + `<div class="sm dim" style="margin-top:4px">${PROGRAM_DAYS - n.nuke.prog} days to go. Expect sanctions, threats and maybe an invasion.</div>` : ''}
    <div class="sm dim" style="margin-top:6px">One launch by anyone causes a nuclear winter: every country dies and the game ends. Other countries fear nuclear powers and almost never attack them.</div>`, 'NUCLEAR STATUS');
  if (st === 'none') {
    h += card(`${n.techs[NUKE_TECH] ? '' : '<div class="warn">Research “Nuclear weapons”, the last Army technology.</div>'}${c.why.map((w) => `<div class="sm">• ${w}</div>`).join('')}
      <div class="btns" style="margin-top:8px">${btn(c.vote ? 'Ask parliament for a nuclear program' : 'Start nuclear program', 'nukeprog', null, 'rd', !n.techs[NUKE_TECH])}</div><div class="sm dim" style="margin-top:4px">Costs about 60 days of tax income and takes about ${Math.round(PROGRAM_DAYS / 30)} months.</div>`, 'NUCLEAR PROGRAM');
  }
  if (st === 'armed') h += `<div class="btns">${btn('☢ LAUNCH NUCLEAR WEAPON', 'nukeask', null, 'rd big')}</div>`;
  return h;
}

export const MIL = {
  title: 'Military', tabs: [['army', 'Army'], ['air', 'Air force'], ['navy', 'Navy'], ['nuke', 'Nuclear']],
  help: 'Army, air force and navy each have a research line. Tap your army, ship or air wing, then tap a target on the map. Air power only reaches so far from air bases; navies reach further with research.',
  body() { const t = S.M.tab; return t === 'air' ? air() : t === 'navy' ? navy() : t === 'nuke' ? nuclear() : army(); },
};

export const milActs = {
  reccap(v) { const n = me(); const cap = S.P.filter((p) => p.owner === S.G.me && p.ctrl === S.G.me).find((p) => p.cap) || S.P.find((p) => p.owner === S.G.me && p.ctrl === S.G.me); if (cap && recruit(S.G.me, cap.id, +v)) SFX.buy(); else SFX.deny(); },
  bship(v) { if (buildShip(S.G.me, S.M.port, v)) SFX.buy(); else SFX.deny(); },
  port(v) { S.M.port = +v; return 'norender'; },
  bwing() { const e = buildWing(S.G.me); if (e) { toast(e); SFX.deny(); } else SFX.buy(); },
  bwingat(v) { const e = buildWing(S.G.me, +v); if (e) { toast(e); SFX.deny(); } else SFX.buy(); },
  basetroops(v) { const e = baseTroops(S.G.me, +v, 8); if (e) { toast(e); SFX.deny(); } else SFX.buy(); },
  bmsl() { const e = buyMissiles(S.G.me, 2); if (e) { toast(e); SFX.deny(); } else SFX.buy(); },
  nukeprog() {
    const e = startProgram(me());
    if (e) { toast(e); SFX.deny(); } else { toast('Nuclear program started. The world is watching.'); SFX.war(); }
  },
};
