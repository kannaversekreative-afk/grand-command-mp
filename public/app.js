'use strict';
/* Grand Command Multiplayer client — canvas pinpoint map, polling sync. */
const $ = s => document.querySelector(s);
const canvas = $('#map'), ctx = canvas.getContext('2d');
let DATA = null, state = null, code = null, playerId = null;
let selected = null, cam = { x: 0, y: 0, s: 0.2 }, dragging = null, pollTimer = null, mmTimer = null, mmTicket = null;
const fmt$ = m => '$' + (m >= 1e6 ? (m / 1e6).toFixed(2) + 'T' : m >= 1e3 ? (m / 1e3).toFixed(1) + 'B' : Math.round(m) + 'M');
const fmtN = n => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n).toLocaleString();
const C = id => DATA.countries[id];
const NS = id => state.nations[id];
const myCountry = () => state && state.you ? state.you.countryId : null;

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), 4200); }
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
async function act(type, extra) {
  try { const j = await api(`/api/rooms/${code}/action`, { playerId, type, ...extra }); state = j.state; render(); }
  catch (e) { toast(e.message); }
}

// ---------- lobby ----------
function enterRoom(j) {
  code = j.code; playerId = j.playerId; state = j.state;
  localStorage.setItem('gcmp', JSON.stringify({ code, playerId }));
  $('#lobby').classList.add('hidden'); $('#topbar').classList.remove('hidden'); $('#log').classList.remove('hidden');
  stopMM(); poll(); pollTimer = setInterval(poll, 1200); render();
}
async function poll() {
  if (!code) return;
  try { state = await api(`/api/rooms/${code}/state?playerId=${playerId}`); render(); }
  catch (e) { /* transient */ }
}
$('#btnCreate').onclick = async () => { try { enterRoom(await api('/api/rooms', { name: $('#pname').value || 'Commander', mode: 'mp' })); } catch (e) { $('#lobbyErr').textContent = e.message; } };
$('#btnPractice').onclick = async () => { try { enterRoom(await api('/api/rooms', { name: $('#pname').value || 'Commander', mode: 'practice' })); } catch (e) { $('#lobbyErr').textContent = e.message; } };
$('#btnJoin').onclick = async () => {
  const c = $('#joincode').value.trim().toUpperCase();
  if (!c) return;
  try { enterRoom(await api(`/api/rooms/${c}/join`, { name: $('#pname').value || 'Commander' })); } catch (e) { $('#lobbyErr').textContent = e.message; }
};

// ---------- matchmaking ----------
function stopMM() { if (mmTimer) clearInterval(mmTimer); mmTimer = null; mmTicket = null; const q = $('#queueBox'); if (q) q.classList.add('hidden'); }
$('#btnQuick').onclick = async () => {
  try {
    const j = await api('/api/matchmaking/join', { name: $('#pname').value || 'Commander' });
    mmTicket = j.ticketId;
    $('#queueBox').classList.remove('hidden');
    $('#queueText').textContent = `In queue — position ${j.position} of ${j.waiting} waiting. Matching you with other commanders…`;
    mmTimer = setInterval(async () => {
      try {
        const s = await api(`/api/matchmaking/status?ticketId=${mmTicket}`);
        if (s.status === 'matched') { enterRoom(s); }
        else if (s.status === 'queued') $('#queueText').textContent = `In queue — position ${s.position} of ${s.waiting} waiting. ${s.waiting >= 2 ? 'Match forming…' : 'Waiting for another commander (AI fills the rest if the wait runs long)…'}`;
        else { stopMM(); $('#lobbyErr').textContent = 'Queue ticket expired — try again.'; }
      } catch (e) { /* transient */ }
    }, 1000);
  } catch (e) { $('#lobbyErr').textContent = e.message; }
};
$('#btnLeaveQueue').onclick = async () => { if (mmTicket) await api('/api/matchmaking/leave', { ticketId: mmTicket }).catch(() => {}); stopMM(); };

// ---------- map ----------
function resize() { canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; draw(); }
addEventListener('resize', resize);
function fitCam() {
  const [x0, y0, x1, y1] = DATA.bounds;
  cam.s = Math.min(innerWidth / (x1 - x0), innerHeight / (y1 - y0)) * 0.98;
  cam.x = (x0 + x1) / 2; cam.y = (y0 + y1) / 2;
}
const w2s = (x, y) => [(x - cam.x) * cam.s + innerWidth / 2, (y - cam.y) * cam.s + innerHeight / 2];
const s2w = (x, y) => [(x - innerWidth / 2) / cam.s + cam.x, (y - innerHeight / 2) / cam.s + cam.y];
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const r = Math.min(255, ((n >> 16) & 255) * f), g = Math.min(255, ((n >> 8) & 255) * f), b = Math.min(255, (n & 255) * f); return `rgb(${r|0},${g|0},${b|0})`; }

function draw() {
  if (!DATA) return;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  ctx.fillStyle = '#050a14'; ctx.fillRect(0, 0, innerWidth, innerHeight);
  const mine = myCountry();
  for (const c of DATA.countries) {
    const ns = state ? NS(c.id) : null;
    const ownerId = ns ? ns.owner : c.id;
    const oc = C(ownerId);
    let fill = shade(oc.color, 0.55);
    if (state && mine != null) {
      if (ownerId === mine) fill = shade(oc.color, 1.05);
      else if (NS(mine).wars.includes(ownerId)) fill = '#8c2233';
      else if (NS(mine).allies.includes(ownerId)) fill = shade(oc.color, 0.85);
    }
    if (selected === c.id) fill = '#ffd75e';
    ctx.fillStyle = fill; ctx.strokeStyle = 'rgba(3,6,12,.85)'; ctx.lineWidth = Math.max(0.4, cam.s * 1.2);
    for (const ring of c.rings) {
      ctx.beginPath();
      ring.forEach((p, i) => { const [sx, sy] = w2s(p[0], p[1]); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // pinpoint glow dot at label anchor
    const [dx, dy] = w2s(c.x, c.y);
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath(); ctx.arc(dx, dy, Math.max(1, cam.s * 3), 0, 7); ctx.fill();
  }
  // war flashes: lines between warring capitals
  if (state) {
    ctx.strokeStyle = 'rgba(255,80,80,.65)'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]);
    const seen = new Set();
    for (const n of state.nations) for (const w of n.wars) {
      const k = Math.min(n.id, w) + '-' + Math.max(n.id, w); if (seen.has(k)) continue; seen.add(k);
      const [ax, ay] = w2s(C(n.id).x, C(n.id).y), [bx, by] = w2s(C(w).x, C(w).y);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}
function pickCountryAt(sx, sy) {
  const [wx, wy] = s2w(sx, sy);
  for (let i = DATA.countries.length - 1; i >= 0; i--) {
    const c = DATA.countries[i];
    for (const ring of c.rings) {
      let inside = false;
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [xi, yi] = ring[a], [xj, yj] = ring[b];
        if ((yi > wy) !== (yj > wy) && wx < (xj - xi) * (wy - yi) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) return c.id;
    }
  }
  // fallback: nearest anchor within range
  let best = null, bd = 1e18;
  for (const c of DATA.countries) { const d = (c.x - wx) ** 2 + (c.y - wy) ** 2; if (d < bd) { bd = d; best = c.id; } }
  return bd < (60 / cam.s) ** 2 ? best : null;
}
// touch + mouse: tap to select, drag to pan, pinch or wheel to zoom
const pointers = new Map(); let pinchDist = 0;
function zoomAt(f, cx, cy) {
  const [wx, wy] = s2w(cx, cy);
  cam.s = Math.max(0.03, Math.min(4, cam.s * f));
  const [nx, ny] = s2w(cx, cy); cam.x += wx - nx; cam.y += wy - ny; draw();
}
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) dragging = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinchDist = Math.hypot(a.x - b.x, a.y - b.y); if (dragging) dragging.moved = true; }
});
canvas.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0) zoomAt(d / pinchDist, (a.x + b.x) / 2, (a.y + b.y) / 2);
    pinchDist = d; return;
  }
  if (!dragging) return;
  if (Math.hypot(e.clientX - dragging.sx, e.clientY - dragging.sy) > 10) dragging.moved = true;
  if (dragging.moved) { cam.x -= (e.clientX - dragging.x) / cam.s; cam.y -= (e.clientY - dragging.y) / cam.s; dragging.x = e.clientX; dragging.y = e.clientY; draw(); }
});
function endPointer(e) {
  const wasTap = dragging && !dragging.moved && pointers.size === 1;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (wasTap) { const id = pickCountryAt(e.clientX, e.clientY); if (id != null) { selected = id; render(); } }
  if (pointers.size === 0) dragging = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.15 : 0.87, e.clientX, e.clientY); }, { passive: false });
window.zoomBtn = f => zoomAt(f, innerWidth / 2, innerHeight / 2);
window.resetCam = () => { fitCam(); draw(); };

// ---------- render UI ----------
function render() {
  draw();
  if (!state) return;
  $('#roomInfo').innerHTML = `Room <b>${state.code}</b> · ${state.players.length} player${state.players.length > 1 ? 's' : ''} · ${state.mode === 'practice' ? 'Practice' : 'Multiplayer'}`;
  $('#clock').textContent = state.phase === 'pick' ? '⏳ Country pick — clock starts when everyone has picked' : `Day ${state.day} · ${state.date}${state.speed === 0 ? ' · ⏸ Paused' : ''}`;
  // speed controls (host)
  const sc = $('#speedCtl'); sc.innerHTML = '';
  if (state.you && state.you.host) {
    if (state.phase === 'pick') {
      const b = document.createElement('button'); b.textContent = '▶ Start game'; b.className = 'on';
      b.onclick = () => act('startGame'); sc.appendChild(b);
    }
    for (const s of [0, 1, 2, 4, 8]) { const b = document.createElement('button'); b.textContent = s === 0 ? '⏸' : s + '×'; if (state.speed === s) b.className = 'on'; b.onclick = () => act('setSpeed', { speed: s }); sc.appendChild(b); }
  }
  // pick bar
  const needPick = state.you && state.you.countryId == null;
  $('#pickbar').classList.toggle('hidden', !needPick);
  if (needPick) $('#pickbar').querySelector('span').textContent = state.you.eliminated ? '💀 Your nation fell. Tap an unclaimed country to continue.' : `👑 Tap a country to take command. ${state.players.filter(p => p.countryId == null).length} player(s) still picking.`;
  // inbox
  const mine = myCountry();
  const inbox = $('#inbox'); inbox.innerHTML = '';
  if (mine != null) for (const p of state.proposals.filter(x => x.to === mine)) {
    const d = document.createElement('div'); d.className = 'offer';
    d.innerHTML = `<b>${C(p.from).name}</b> offers ${p.kind === 'trade' ? 'a trade deal 🤝' : p.kind === 'alliance' ? 'an alliance 🛡️' : 'peace 🕊️'}<br>`;
    const yes = document.createElement('button'); yes.textContent = 'Accept'; yes.onclick = () => act('respond', { proposalId: p.id, accept: true });
    const no = document.createElement('button'); no.textContent = 'Reject'; no.className = 'no'; no.onclick = () => act('respond', { proposalId: p.id, accept: false });
    d.append(yes, no); inbox.appendChild(d);
  }
  inbox.classList.toggle('hidden', !inbox.children.length);
  // log
  $('#logBody').innerHTML = state.events.slice(-30).map(e => `<div><span class="d">${e.date}</span>${e.text}</div>`).join('');
  $('#logBody').scrollTop = 1e6;
  // ended
  if (state.ended) { $('#ended').classList.remove('hidden'); $('#endReason').textContent = state.endReason; }
  renderPanel();
}
function relLine(label, ids) { return ids.length ? `<div class="rel"><b>${label}:</b> ${ids.map(i => C(i).name).join(', ')}</div>` : ''; }
function renderPanel() {
  const panel = $('#panel');
  if (selected == null || !state) { panel.classList.add('hidden'); return; }
  const c = C(selected), n = NS(selected), mine = myCountry();
  const isMine = mine === selected, ruler = state.players.find(p => p.countryId === selected);
  let html = `<h2>${c.name}</h2><div class="meta">${c.cont}${ruler ? ' · ruled by ' + ruler.name : n.human ? '' : ' · AI'}${!n.alive ? ' · annexed by ' + C(n.owner).name : ''}</div>`;
  html += `<div class="stat"><span>Population</span><b>${fmtN(n.pop)}</b></div>
  <div class="stat"><span>GDP</span><b>${fmt$(n.gdp)}</b></div>
  <div class="stat"><span>Divisions</span><b>${Math.round(n.divisions)}</b></div>
  <div class="stat"><span>Treasury</span><b>${fmt$(n.treasury)}</b></div>
  <div class="stat"><span>Nuclear warheads</span><b>${n.nukes}${n.researching ? ` (research ${n.nukeProgress}%)` : ''}</b></div>`;
  html += relLine('⚔️ At war with', n.wars) + relLine('🛡️ Allies', n.allies.slice(0, 8)) + relLine('🤝 Trading with', n.trades);
  html += '<div class="actions">';
  if (mine == null && n.alive && !ruler) html += `<button onclick="act('pickCountry',{countryId:${selected}})">👑 Rule ${c.name}</button>`;
  if (isMine) {
    html += `<button onclick="act('recruit',{count:5})">🪖 Recruit 5 (${fmt$(n.recCost * 5)})</button>
    <button onclick="act('recruit',{count:20})">🪖 Recruit 20 (${fmt$(n.recCost * 20)})</button>
    <button onclick="act('researchNuke')" ${n.researching ? 'disabled' : ''}>🔬 Nuclear research</button>
    <button class="danger" onclick="if(confirm('Launch a nuclear weapon? One launch ends the world for everyone.'))act('launchNuke',{target:${selected}})" ${n.nukes ? '' : 'disabled'}>☢️ Launch nuke</button>`;
  } else if (mine != null && n.alive) {
    const myN = NS(mine);
    const borders = C(mine).nb.includes(selected);
    if (myN.wars.includes(selected)) html += `<button onclick="act('propose',{target:${selected},kind:'peace'})">🕊️ Offer peace</button>`;
    else html += `<button class="danger" onclick="act('declareWar',{target:${selected}})" ${borders ? '' : 'disabled'}>⚔️ Declare war${borders ? '' : ' (no border)'}</button>`;
    if (!myN.trades.includes(selected)) html += `<button onclick="act('propose',{target:${selected},kind:'trade'})">🤝 Offer trade</button>`;
    if (!myN.allies.includes(selected)) html += `<button onclick="act('propose',{target:${selected},kind:'alliance'})">🛡️ Offer alliance</button>`;
    html += `<button class="danger" onclick="if(confirm('Launch a nuclear weapon at ${c.name}? One launch ends the world for everyone.'))act('launchNuke',{target:${selected}})" ${myN.nukes ? '' : 'disabled'}>☢️ Nuke ${c.name}</button>`;
  }
  html += '</div>';
  $('#panelBody').innerHTML = html;
  panel.classList.remove('hidden');
}
$('#panelClose').onclick = () => { selected = null; renderPanel(); };
$('#pickSearch').addEventListener('input', e => {
  const q = e.target.value.toLowerCase(); const box = $('#pickResults'); box.innerHTML = '';
  if (!q || !state) return;
  DATA.countries.filter(c => c.name.toLowerCase().includes(q) && NS(c.id).alive && !state.players.some(p => p.countryId === c.id)).slice(0, 6)
    .forEach(c => { const b = document.createElement('button'); b.textContent = `${c.name} — ${fmtN(NS(c.id).pop)} people, ${Math.round(NS(c.id).divisions)} divisions`; b.onclick = () => act('pickCountry', { countryId: c.id }); box.appendChild(b); });
});
window.act = act;

// ---------- boot ----------
(async () => {
  for (let i = 0; ; i++) {
    try { DATA = await (await fetch('/data/countries.json')).json(); break; }
    catch (e) { if (i > 4) { document.querySelector('#lobbyErr').textContent = 'Map data failed to load — check connection and reload.'; return; } await new Promise(r => setTimeout(r, 800)); }
  }
  fitCam(); resize(); requestAnimationFrame(() => { resize(); draw(); }); setTimeout(() => { fitCam(); draw(); }, 350);
  addEventListener('orientationchange', () => setTimeout(() => { resize(); draw(); }, 250));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
  const saved = JSON.parse(localStorage.getItem('gcmp') || 'null');
  if (saved) {
    try { const s = await api(`/api/rooms/${saved.code}/state?playerId=${saved.playerId}`); if (s.you) { code = saved.code; playerId = saved.playerId; state = s; $('#lobby').classList.add('hidden'); $('#topbar').classList.remove('hidden'); $('#log').classList.remove('hidden'); pollTimer = setInterval(poll, 1200); render(); } } catch (e) { /* room gone */ }
  }
})();
