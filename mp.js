// Grand Command v7 — multiplayer layer.
// Nicholas's v7 game files run unchanged. This module only adds:
// rooms + Quick Match, host-authoritative snapshot sync (his own save
// format), movement sync, and relaying guest orders to the host, which
// executes them through his own act path as the acting nation.
import { S, setR } from './js/state.js';
import { applySave } from './js/save.js';
import { actAll, openModal, closeModal, renderModal, checkEvents, selUpdate, modeTap, showTakeover, showNukeEnd } from './js/ui/modals.js';
import { toast, news, hudUpdate } from './js/ui/hud.js';
import { paintAll, paintFront, updateLabels, focusNation } from './js/render.js';
import { orderMove, moveArmies } from './js/military.js';
import { orderShip, carrierStrike, moveShips } from './js/navy.js';
import { moveWings } from './js/airforce.js';
import { moveMissiles } from './js/missiles.js';
import { warCheck } from './js/diplomacy.js';
import { sliderCommit } from './js/ui/panels/economy.js';
import { TBY } from './js/research.js';
import { strongestIdeo, recalcPolitics } from './js/politics.js';
import { AU } from './js/util.js';

const enc = (k, v) => (v instanceof Set ? { __s: [...v] } : ArrayBuffer.isView(v) ? Array.from(v) : v);
const dec = (k, v) => (v && typeof v === 'object' && v.__s ? new Set(v.__s) : v);
const $ = (s, el = document) => el.querySelector(s);
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

const MP = {
  mode: 'lobby', // lobby | mp | solo
  code: null, playerId: null, name: 'Commander',
  isHost: false, seat: null, spectator: false,
  room: null, seed: null,
  playing: false, started: false,
  lastSnapSeq: 0, lastMovesSeq: 0, lastActionSeq: 0, lastSentDay: -1,
  hostPaused: false, dirtySnapshot: false,
  portfolios: {}, drafts: {}, results: [], shownResults: new Set(),
  eliminated: {}, handledElimSeat: null,
  prevSummary: null, lastNewsCount: 0, nukeShown: false,
  seatVersion: -1, prevSeats: {},
  ticketId: null, autoStartAt: 0,
  timers: [],
};
window.__MP = MP;

async function api(method, path, body) {
  const r = await fetch(path, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('Request failed (' + r.status + ')'));
  return data;
}
function every(ms, fn) { const t = setInterval(() => { try { fn(); } catch (e) { console.error(e); } }, ms); MP.timers.push(t); return t; }
function saveSession() {
  try { localStorage.setItem('gcmp_session', JSON.stringify({ code: MP.code, playerId: MP.playerId, name: MP.name })); } catch (e) {}
}
function clearSession() { try { localStorage.removeItem('gcmp_session'); } catch (e) {} }

// ---------------- overlay UI ----------------
function buildOverlay() {
  const style = document.createElement('style');
  style.textContent = `
  #mp-lobby{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;padding-top:8vh;background:rgba(4,8,14,.55)}
  #mp-lobby.hide,#mp-bar.hide,#mp-open.hide{display:none!important}
  .mp-card{background:rgba(16,22,32,.98);border:1px solid #3a4a5f;border-top:3px solid #ff9d2e;border-radius:14px;padding:18px;width:min(420px,calc(100vw - 20px));color:#e8eef7;font-family:system-ui,sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.6)}
  .mp-card h2{margin:0 0 4px;letter-spacing:2px;color:#ff9d2e;font-size:20px}
  .mp-card p{color:#9db4d0;font-size:13px;line-height:1.45;margin:6px 0}
  .mp-card label{display:block;font-size:12px;color:#9db4d0;margin:10px 0 4px}
  .mp-card input{width:100%;padding:10px;border-radius:8px;border:1px solid #3a4a5f;background:#0a121c;color:#fff;font-size:15px;box-sizing:border-box}
  .mp-card button{width:100%;padding:11px;margin-top:8px;border-radius:8px;border:1px solid #3a4a5f;background:#16222f;color:#e8eef7;font-size:15px;cursor:pointer}
  .mp-card button.primary{background:#8a4d12;border-color:#ff9d2e;font-weight:800}
  .mp-row{display:flex;gap:8px}.mp-row input{flex:1;text-transform:uppercase;letter-spacing:3px;text-align:center}.mp-row button{width:auto;margin-top:0;padding:10px 16px}
  #mp-err{color:#ff8a8a;font-size:13px;min-height:16px}
  #mp-bar{position:fixed;top:max(6px,env(safe-area-inset-top));right:max(6px,env(safe-area-inset-right));z-index:55;background:rgba(16,22,32,.96);border:1px solid #3a4a5f;border-radius:12px;padding:8px 10px;color:#e8eef7;font-family:system-ui,sans-serif;font-size:12px;max-width:min(320px,72vw)}
  #mp-bar .mp-body{display:none}
  #mp-bar.open .mp-body{display:block}
  #mp-toggle{background:none;border:0;color:#ffd75e;font-weight:800;cursor:pointer;font-size:12px;padding:2px 4px;letter-spacing:2px}
  #mp-bar b.code{color:#ffd75e;letter-spacing:3px}
  #mp-bar .pl{margin:4px 0;line-height:1.5}
  #mp-bar .off{opacity:.45}
  #mp-bar button{padding:7px 10px;border-radius:7px;border:1px solid #3a4a5f;background:#16222f;color:#fff;cursor:pointer;font-size:12px;margin:2px 2px 0 0}
  #mp-bar button.primary{background:#8a4d12;border-color:#ff9d2e;font-weight:800}
  #mp-open{position:fixed;top:max(6px,env(safe-area-inset-top));right:max(6px,env(safe-area-inset-right));z-index:55;padding:8px 12px;border-radius:10px;border:1px solid #ff9d2e;background:rgba(16,22,32,.96);color:#ffd75e;font-weight:800;cursor:pointer}
  `;
  document.head.appendChild(style);
  const lobby = document.createElement('div');
  lobby.id = 'mp-lobby';
  lobby.innerHTML = `<div class="mp-card">
    <h2>GRAND COMMAND</h2>
    <p>Multiplayer — the real v7 world, shared. Create a room, join with a code, or Quick Match. Up to 8 commanders, AI runs the rest.</p>
    <label>Your name</label>
    <input id="mp-name" maxlength="24" placeholder="Commander">
    <button id="mp-quick" class="primary">⚡ Quick Match</button>
    <div id="mp-queue" class="hide"><p id="mp-queue-text">Searching…</p><button id="mp-leave-queue">Leave queue</button></div>
    <button id="mp-create">Create private room</button>
    <label>Join with a room code</label>
    <div class="mp-row"><input id="mp-code" maxlength="6" placeholder="CODE"><button id="mp-join">Join</button></div>
    <button id="mp-solo">Play solo (original game)</button>
    <p id="mp-err"></p>
  </div>`;
  document.body.appendChild(lobby);
  const bar = document.createElement('div');
  bar.id = 'mp-bar';
  bar.addEventListener('click', (e) => {
    const id = e.target && e.target.id;
    if (id === 'mp-toggle') bar.classList.toggle('open');
    else if (id === 'mp-leave') leaveRoom();
    else if (id === 'mp-start') hostStart().catch((err) => toast(err.message));
    else if (id === 'mp-pick') openSeatPicker();
  });
  bar.className = 'hide';
  document.body.appendChild(bar);
  const open = document.createElement('button');
  open.id = 'mp-open';
  open.className = 'hide';
  open.textContent = '🌍 Multiplayer';
  document.body.appendChild(open);

  $('#mp-name').value = MP.name;
  $('#mp-create').onclick = () => createRoom().catch(showErr);
  $('#mp-join').onclick = () => joinRoom($('#mp-code').value.trim().toUpperCase()).catch(showErr);
  $('#mp-quick').onclick = () => quickMatch().catch(showErr);
  $('#mp-leave-queue').onclick = () => leaveQueue().catch(showErr);
  $('#mp-solo').onclick = () => { MP.mode = 'solo'; lobby.classList.add('hide'); open.classList.remove('hide'); };
  open.onclick = () => { MP.mode = 'lobby'; open.classList.add('hide'); lobby.classList.remove('hide'); };
}
function showErr(e) { const el = $('#mp-err'); if (el) el.textContent = e.message || String(e); }
function nationName(id) { return id != null && S.NA && S.NA[id] ? S.NA[id].name : '—'; }
function renderBar() {
  const bar = $('#mp-bar'); if (!bar || !MP.room) return;
  const r = MP.room;
  const players = r.players.map((p) => `<div class="${p.connected ? '' : 'off'}">${p.host ? '👑 ' : ''}${escapeHtml(p.name)} — ${p.seat != null ? escapeHtml(nationName(p.seat)) : 'picking…'}${p.id === MP.playerId ? ' (you)' : ''}</div>`).join('');
  let controls = '';
  if (r.phase === 'lobby') {
    controls = `<div>${MP.seat != null ? 'You rule <b>' + escapeHtml(nationName(MP.seat)) + '</b>.' : 'Tap a country on the map, then <b>Lead</b>.'}</div>`;
    if (MP.isHost) controls += `<button id="mp-start" class="primary" ${MP.seat == null ? 'disabled' : ''}>▶ Start game</button>`;
    else controls += `<div>Waiting for the host to start…</div>`;
  } else if (r.phase === 'playing') {
    controls = `<div>Day ${S.G ? S.G.day : 0}${MP.hostPaused ? ' · ⏸ host paused' : ''}${MP.spectator ? ' · spectating' : ''}</div>`;
    if (MP.spectator) controls += `<button id="mp-pick" class="primary">Pick a country</button>`;
  } else if (r.phase === 'ended') {
    controls = `<div>Game over.</div>`;
  }
  bar.innerHTML = `<button id="mp-toggle" title="Multiplayer">⚔ ${r.code}</button><div class="mp-body"><div class="pl">${players}</div>${controls}<button id="mp-leave">Leave room</button></div>`;
  // clicks handled by delegation on #mp-bar (set once in buildOverlay) so
  // re-renders never swallow a tap
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function showBar() { $('#mp-lobby').classList.add('hide'); $('#mp-open').classList.add('hide'); $('#mp-bar').classList.remove('hide'); renderBar(); }

// ---------------- room flows ----------------
function enterRoom(code, playerId, room) {
  MP.mode = 'mp';
  MP.code = code; MP.playerId = playerId; MP.room = room;
  MP.isHost = room.hostId === playerId;
  MP.seed = room.seed;
  const me = room.players.find((p) => p.id === playerId);
  MP.seat = me ? me.seat : null;
  MP.seatVersion = room.seatVersion;
  saveSession();
  showBar();
  startPolling();
  if (room.phase === 'playing' && !MP.started) {
    if (MP.isHost) resumeHost().catch((e) => toast(e.message));
    else guestStart().catch((e) => toast(e.message));
  }
}
async function createRoom() {
  MP.name = $('#mp-name').value.trim() || 'Commander';
  const d = await api('POST', '/api/rooms', { name: MP.name });
  enterRoom(d.code, d.playerId, d.room);
  toast(`Room ${d.code} created. Tap your country, then Lead.`, true);
}
async function joinRoom(code) {
  if (!code) throw new Error('Enter a room code.');
  MP.name = $('#mp-name').value.trim() || 'Commander';
  const d = await api('POST', `/api/rooms/${code}/join`, { name: MP.name });
  enterRoom(d.code, d.playerId, d.room);
  toast(`Joined room ${d.code}.`, true);
}
async function quickMatch() {
  MP.name = $('#mp-name').value.trim() || 'Commander';
  const d = await api('POST', '/api/matchmaking/join', { name: MP.name });
  MP.ticketId = d.ticketId;
  $('#mp-queue').classList.remove('hide');
  $('#mp-queue-text').textContent = 'Searching for commanders…';
  const poll = async () => {
    if (!MP.ticketId) return;
    try {
      const s = await api('GET', `/api/matchmaking/status?ticketId=${MP.ticketId}`);
      if (s.matched) {
        MP.ticketId = null;
        enterRoom(s.code, s.playerId, s.room);
        toast('Match found! Pick your country.', true);
        return;
      }
      $('#mp-queue-text').textContent = `Searching… ${s.waiting} in queue (you are #${s.position}).`;
    } catch (e) { showErr(e); return; }
    setTimeout(poll, 1000);
  };
  poll();
}
async function leaveQueue() {
  if (MP.ticketId) await api('POST', '/api/matchmaking/leave', { ticketId: MP.ticketId }).catch(() => {});
  MP.ticketId = null;
  $('#mp-queue').classList.add('hide');
}
async function leaveRoom() {
  try { await api('POST', `/api/rooms/${MP.code}/leave`, { playerId: MP.playerId }); } catch (e) {}
  clearSession();
  location.reload();
}
async function postSeat(seat) {
  const d = await api('POST', `/api/rooms/${MP.code}/seat`, { playerId: MP.playerId, seat });
  MP.room = d.room;
  MP.seat = seat;
  MP.seatVersion = d.room.seatVersion;
  renderBar();
  return d.room;
}
function openSeatPicker() {
  // Late join / spectator seat pick using his nation list modal in repick mode.
  if (!S.G) return;
  S.G.repick = true;
  openModal('pickl');
}

// ---------------- polling ----------------
let pollingStarted = false;
function startPolling() {
  if (pollingStarted) return;
  pollingStarted = true;
  every(1000, pollState);
  every(5000, () => { if (MP.code) api('POST', `/api/rooms/${MP.code}/heartbeat`, { playerId: MP.playerId }).catch(() => {}); });
  every(700, pollSnapshot);
  every(400, pollMoves);
  every(300, pollActions);
  every(250, hostTick);
  every(100, takeoverPrecheck);
  requestAnimationFrame(guestMoveLoop);
}
async function pollState() {
  if (!MP.code || MP.mode !== 'mp') return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/state?playerId=${MP.playerId}`);
    const prevHost = MP.isHost;
    MP.room = d.room;
    MP.seed = d.room.seed;
    MP.isHost = d.room.hostId === MP.playerId;
    const me = d.room.players.find((p) => p.id === MP.playerId);
    if (me && me.seat !== MP.seat && !MP.playing) MP.seat = me.seat;
    if (d.room.seatVersion !== MP.seatVersion) {
      MP.seatVersion = d.room.seatVersion;
      if (MP.playing && MP.isHost) applySeatAiFlags(true);
    }
    if (!prevHost && MP.isHost && MP.playing) promoteToHost();
    if (prevHost && !MP.isHost && MP.playing) demoteToGuest();
    if (d.room.phase === 'playing' && !MP.started) {
      if (MP.isHost) resumeHost().catch((e) => toast(e.message));
      else guestStart().catch((e) => toast(e.message));
    }
    if (MP.isHost && d.room.phase === 'lobby' && d.room.fromQuickMatch) maybeAutoStart(d.room);
    renderBar();
  } catch (e) { /* transient */ }
}
function maybeAutoStart(room) {
  const allSeated = room.players.length >= 1 && room.players.every((p) => p.seat != null);
  if (!allSeated) { MP.autoStartAt = 0; return; }
  if (!MP.autoStartAt) { MP.autoStartAt = Date.now() + 3000; toast('All commanders ready — starting…', true); }
  if (Date.now() >= MP.autoStartAt) { MP.autoStartAt = 0; hostStart().catch((e) => toast(e.message)); }
}
async function pollSnapshot() {
  if (!MP.code || !MP.playing || MP.isHost) return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/snapshot?playerId=${MP.playerId}&since=${MP.lastSnapSeq}`);
    if (d.snapshot) { MP.lastSnapSeq = d.snapshot.seq; applySnapshot(d.snapshot); }
  } catch (e) {}
}
async function pollMoves() {
  if (!MP.code || !MP.playing || MP.isHost) return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/moves?since=${MP.lastMovesSeq}`);
    if (d.moves) { MP.lastMovesSeq = d.moves.seq; applyMoves(d.moves.moves); }
  } catch (e) {}
}
async function pollActions() {
  if (!MP.code || !MP.playing || !MP.isHost) return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/actions?playerId=${MP.playerId}&since=${MP.lastActionSeq}`);
    if (!d.actions.length) return;
    for (const rec of d.actions) {
      MP.lastActionSeq = Math.max(MP.lastActionSeq, rec.seq);
      const result = executeRemote(rec);
      MP.results.push({ seq: rec.seq, playerId: rec.playerId, toasts: result.toasts, ok: result.ok });
      if (MP.results.length > 30) MP.results = MP.results.slice(-30);
      api('POST', `/api/rooms/${MP.code}/action-result`, { playerId: MP.playerId, seq: rec.seq, toasts: result.toasts, ok: result.ok }).catch(() => {});
    }
    sendSnapshot();
  } catch (e) {}
}

// ---------------- game start / sync ----------------
function applySeatAiFlags(sendSnap) {
  if (!S.NA || !MP.room) return;
  const seated = new Set(MP.room.players.map((p) => p.seat).filter((s) => s != null));
  for (const n of S.NA) {
    if (!n.alive || n.spare) continue;
    n.ai = !seated.has(n.id);
  }
  if (sendSnap && MP.isHost) sendSnapshot();
}
async function hostStart() {
  if (MP.seat == null) { toast('Pick your country first.'); return; }
  const d = await api('POST', `/api/rooms/${MP.code}/start`, { playerId: MP.playerId });
  MP.room = d.room;
  window.__GC.startGame(MP.seat, { seed: MP.seed });
  MP.started = true; MP.playing = true; MP.spectator = false;
  applySeatAiFlags(false);
  MP.portfolios = {};
  for (const p of MP.room.players) if (p.seat != null) MP.portfolios[p.seat] = { hold: { ...S.G.mk.hold }, paid: { ...S.G.mk.paid } };
  MP.lastSentDay = -1;
  sendSnapshot();
  sendMoves();
  renderBar();
  toast('The world is live. Good luck, Commander.', true);
}
async function resumeHost() {
  // Host rejoining a playing room: rebuild from the last snapshot if one exists.
  MP.started = true; MP.playing = true;
  const seat = MP.seat != null ? MP.seat : (MP.room.players.find((p) => p.seat != null) || {}).seat;
  if (seat == null) { MP.started = false; MP.playing = false; return; }
  MP.seat = seat;
  window.__GC.startGame(seat, { seed: MP.seed });
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/snapshot?playerId=${MP.playerId}&since=0`);
    if (d.snapshot) {
      MP.lastSnapSeq = d.snapshot.seq;
      applySnapshot(d.snapshot, true);
      setR(MP.seed + S.G.day * 7919);
    }
  } catch (e) {}
  S.G.me = MP.seat; S.G.paused = false; S.G.phase = 'play';
  applySeatAiFlags(false);
  MP.lastSentDay = -1;
  sendSnapshot();
  renderBar();
}
async function guestStart() {
  if (MP.started) return;
  MP.started = true;
  const viewSeat = MP.seat != null ? MP.seat : ((MP.room.players.find((p) => p.seat != null) || {}).seat ?? 0);
  MP.spectator = MP.seat == null;
  window.__GC.startGame(viewSeat, { seed: MP.seed });
  S.G.paused = true;
  // Wait for the host's first snapshot, then apply it.
  for (let i = 0; i < 40; i++) {
    try {
      const d = await api('GET', `/api/rooms/${MP.code}/snapshot?playerId=${MP.playerId}&since=0`);
      if (d.snapshot) {
        MP.lastSnapSeq = d.snapshot.seq;
        MP.playing = true;
        applySnapshot(d.snapshot);
        renderBar();
        return;
      }
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 500));
  }
  toast('Waiting for the host world…');
  MP.started = false;
}
function promoteToHost() {
  MP.isHost = true;
  if (!S.G) return;
  setR(MP.seed + S.G.day * 7919);
  S.G.me = MP.seat;
  S.G.paused = false;
  applySeatAiFlags(false);
  MP.lastSentDay = -1;
  sendSnapshot();
  toast('You are now the host — the world continues.', true);
  renderBar();
}
function demoteToGuest() {
  MP.isHost = false;
  if (S.G) S.G.paused = true;
  MP.lastSnapSeq = 0;
  toast('Another commander is hosting now.', true);
}

// Snapshot in his exact save format (js/save.js), built without touching
// localStorage so the host's own save slot is not churned every day.
function buildSnapshot() {
  const G = S.G;
  const g = { ...G, selA: null, sel: null, selShip: null, mode: null, pdirty: null, pending: [], flash: [] };
  const NA = S.NA.map((n) => { const o = {}; for (const k in n) if (k[0] !== '_') o[k] = n[k]; return o; });
  const data = {
    v: 6, me: G.me, G: g, NA,
    P: S.P.map((p) => [p.owner, p.ctrl, p.occ, p.prog, p.progBy, p.fall, p.ruin || 0, p.dev || 0, p.fort || 0, p.coastDef || 0, p.mslDef || 0, p.unrest || 0]),
    ATW: S.ATW, NAP: S.NAP, TRD: S.TRD, SAN: S.SAN, OP: S.OP,
    ALS: S.ALS.map((a) => ({ name: a.name, members: [...a.members] })),
  };
  return JSON.stringify(data, enc);
}
function hostPausedNow() {
  return !!(S.G && (S.G.paused || (S.M && S.M.id === 'ev')));
}
function buildEnvelope() {
  const G = S.G;
  if (G.mk && MP.seat != null) MP.portfolios[MP.seat] = { hold: { ...G.mk.hold }, paid: { ...G.mk.paid } };
  if (S.M && S.M.draft && MP.seat != null) MP.drafts[MP.seat] = { ...S.M.draft };
  const eliminated = { ...MP.eliminated };
  for (const p of MP.room.players) {
    if (p.seat != null && S.NA[p.seat] && !S.NA[p.seat].alive && !eliminated[p.seat]) eliminated[p.seat] = { reason: 'wiped' };
  }
  return {
    portfolios: MP.portfolios,
    drafts: MP.drafts,
    results: MP.results,
    eliminated,
    hostPaused: hostPausedNow(),
    over: G.over || false,
    nukeBy: G.nukeBy != null ? G.nukeBy : null,
    nukeTarget: G.nukeTarget != null ? G.nukeTarget : null,
  };
}
let snapSending = false;
async function sendSnapshot() {
  if (!MP.isHost || !MP.playing || !S.G || snapSending) return;
  snapSending = true;
  try {
    const data = buildSnapshot();
    const d = await api('POST', `/api/rooms/${MP.code}/snapshot`, { playerId: MP.playerId, day: S.G.day, data, envelope: buildEnvelope() });
    MP.lastSnapSeq = d.seq;
    MP.lastSentDay = S.G.day;
    MP.dirtySnapshot = false;
  } catch (e) { console.error(e); } finally { snapSending = false; }
}
function buildMoves() {
  const G = S.G;
  return {
    day: G.day, tod: G.tod, speed: G.speed, paused: hostPausedNow(),
    armies: G.armies.map((a) => [a.id, a.at, a.p, a.path, a.str, a.fight]),
    ships: (G.ships || []).map((s) => [s.id, s.at, s.p, s.path, s.hp]),
    wings: (G.wings || []).map((w) => [w.id, w.x, w.y, w.mission, w.cd, w.str, w.base]),
    msl: G.msl || [],
  };
}
let movesSending = false;
async function sendMoves() {
  if (!MP.isHost || !MP.playing || !S.G || movesSending) return;
  movesSending = true;
  try {
    const d = await api('POST', `/api/rooms/${MP.code}/moves`, { playerId: MP.playerId, moves: buildMoves() });
    MP.lastMovesSeq = d.seq;
  } catch (e) {} finally { movesSending = false; }
}
function hostTick() {
  if (!MP.isHost || !MP.playing || !S.G) return;
  // His panels pause the sim while open (mpause). In multiplayer the world
  // keeps running while the host reads a panel; only event decisions pause it.
  if (S.M && S.M.id !== 'ev' && S.G.mpause) S.G.mpause = false;
  if (S.G.day !== MP.lastSentDay || MP.dirtySnapshot) sendSnapshot();
  sendMoves();
  checkOwnElimination();
}
function takeoverPrecheck() {
  if (!MP.isHost || !MP.playing || !S.G || !MP.room) return;
  const G = S.G;
  for (const p of MP.room.players) {
    const seat = p.seat;
    if (seat == null || seat === MP.seat || MP.eliminated[seat]) continue;
    const n = S.NA[seat];
    if (!n || !n.alive) continue;
    // His resolvePowerCheck treats every non-host nation as AI. For human
    // seats, apply his takeover rule before the tick resolves it as AI.
    if (G.day + 1 >= n.nextElection) {
      const k = strongestIdeo(n);
      if (k !== n.gov) {
        n.gov = k; recalcPolitics(n); n.nextElection = G.day + 365; n.ai = true;
        MP.eliminated[seat] = { reason: 'takeover', k };
        sendSnapshot();
      }
    }
  }
}
function checkOwnElimination() {
  if (MP.seat == null || !S.NA[MP.seat]) return;
  if (S.NA[MP.seat].alive) return;
  if (MP.handledElimSeat === MP.seat) return;
  MP.handledElimSeat = MP.seat;
  toast('Your nation has fallen. Pick a new country to keep playing.');
  S.G.repick = true;
  openModal('pickl');
}

// ---------------- snapshot apply (guest) ----------------
function summarize() {
  const G = S.G, me = MP.seat;
  if (!G || me == null || !S.NA[me]) return null;
  const n = S.NA[me];
  return {
    techs: Object.keys(n.techs || {}),
    wars: G.wars.filter((w) => w.a === me || w.b === me).map((w) => w.a + '-' + w.b),
    al: n.al, alive: n.alive,
    justify: Object.keys(n.justify || {}),
    capCtrl: n.cap >= 0 && S.P[n.cap] ? S.P[n.cap].ctrl : null,
    nukes: S.NA.map((x) => (x.nuke ? x.nuke.st : 'none')),
  };
}
function diffToasts(prev, cur) {
  if (!prev || !cur || MP.seat == null) return;
  const me = MP.seat;
  for (const t of cur.techs) if (!prev.techs.includes(t)) { news(`Research complete: <b>${TBY[t] ? TBY[t].name : t}</b>`); }
  for (const w of cur.wars) if (!prev.wars.includes(w)) {
    const [a, b] = w.split('-').map(Number);
    toast(`War: ${nationName(a)} vs ${nationName(b)}.`);
  }
  for (const w of prev.wars) if (!cur.wars.includes(w)) {
    const [a, b] = w.split('-').map(Number);
    toast(`Peace between ${nationName(a)} and ${nationName(b)}.`, true);
  }
  if (cur.al !== prev.al) toast(cur.al >= 0 ? 'Your alliance status changed.' : 'You are no longer in an alliance.', true);
  for (const j of cur.justify) if (!prev.justify.includes(j)) toast(`War on ${nationName(+j)} is justified. You can now declare war without the unjustified-war penalty.`, true);
  if (prev.capCtrl === me && cur.capCtrl !== me) toast('Your capital has fallen!');
  if (prev.capCtrl !== me && cur.capCtrl === me) toast('Your capital is liberated.', true);
  cur.nukes.forEach((st, i) => {
    if (st !== prev.nukes[i] && st === 'armed') news(`<b>${nationName(i)}</b> now has nuclear weapons`);
    if (st !== prev.nukes[i] && st === 'prog') news(`<b>${nationName(i)}</b> has started a nuclear weapons program`);
  });
}
function applySnapshot(snap, asHostResume) {
  const d = JSON.parse(snap.data, dec);
  const G = S.G;
  if (!G) return;
  const prevSummary = summarize();
  const local = {
    sel: G.sel, selA: (G.selA || []).map((a) => a.id), selShip: G.selShip ? G.selShip.id : null,
    mode: G.mode ? { ...G.mode } : null, dipN: G.dipN, buildOpen: G.buildOpen,
    banned: G.banned || [], events: G.events || [], newsCount: (G.news || []).length,
  };
  applySave(d);
  const env = snap.envelope || {};
  MP.hostPaused = !!env.hostPaused;
  if (env.portfolios) MP.portfolios = env.portfolios;
  if (env.drafts) MP.drafts = env.drafts;
  if (!asHostResume) {
    G.me = MP.seat != null ? MP.seat : G.me;
    G.paused = true;
  }
  G.phase = 'play';
  G.mpause = false;
  G.banned = local.banned;
  G.events = local.events;
  // Restore local selection against the fresh arrays.
  G.sel = local.sel;
  G.selA = local.selA.map((id) => G.armies.find((a) => a.id === id)).filter(Boolean);
  if (!G.selA.length) G.selA = null;
  G.selShip = local.selShip != null ? (G.ships || []).find((s) => s.id === local.selShip) || null : null;
  G.mode = local.mode;
  if (G.mode && G.mode.k === 'wing' && !(G.wings || []).some((w) => w.id === G.mode.w && w.o === G.me)) G.mode = null;
  G.dipN = local.dipN;
  G.buildOpen = local.buildOpen;
  // Per-player market portfolio (his G.mk hold/paid is single-player).
  const pf = env.portfolios && MP.seat != null ? env.portfolios[MP.seat] : null;
  if (pf && G.mk) { G.mk.hold = { ...pf.hold }; G.mk.paid = { ...pf.paid }; }
  if (S.M && env.drafts && MP.seat != null && env.drafts[MP.seat]) S.M.draft = { ...env.drafts[MP.seat] };
  paintAll(); paintFront(); updateLabels();
  hudUpdate(); selUpdate(); checkEvents();
  if (S.M) renderModal();
  // Replay world news the host generated.
  const hostNews = d.G.news || [];
  if (hostNews.length > local.newsCount) {
    for (const item of hostNews.slice(local.newsCount, local.newsCount + 5)) news(item);
    G.news = hostNews.slice();
  }
  MP.lastNewsCount = hostNews.length;
  diffToasts(prevSummary, summarize());
  // Action result toasts for my orders.
  for (const r of env.results || []) {
    if (r.playerId !== MP.playerId || MP.shownResults.has(r.seq)) continue;
    MP.shownResults.add(r.seq);
    for (const t of r.toasts || []) toast(t, r.ok);
  }
  // Elimination / takeover for my seat.
  const elim = env.eliminated && MP.seat != null ? env.eliminated[MP.seat] : null;
  if (!asHostResume && MP.seat != null && S.NA[MP.seat] && !S.NA[MP.seat].alive && MP.handledElimSeat !== MP.seat) {
    MP.handledElimSeat = MP.seat;
    toast('Your nation has fallen. Pick a new country to keep playing.');
    G.repick = true;
    openModal('pickl');
  } else if (!asHostResume && elim && elim.reason === 'takeover' && MP.handledElimSeat !== MP.seat) {
    MP.handledElimSeat = MP.seat;
    showTakeover(S.NA[MP.seat], elim.k);
  }
  if (env.over === 'nuke' && !MP.nukeShown) {
    MP.nukeShown = true;
    showNukeEnd(env.nukeBy, env.nukeTarget);
  }
  renderBar();
}
function applyMoves(m) {
  const G = S.G;
  if (!G || !m) return;
  MP.hostPaused = !!m.paused;
  G.speed = m.speed || 1;
  G.tod = m.tod || 0;
  const byId = (arr) => new Map((arr || []).map((x) => [x.id, x]));
  const am = byId(G.armies);
  for (const [id, at, p, path, str, fight] of m.armies || []) {
    const a = am.get(id); if (!a) continue;
    a.at = at; a.p = p; a.path = path; a.str = str; a.fight = fight;
  }
  const sm = byId(G.ships);
  for (const [id, at, p, path, hp] of m.ships || []) {
    const s = sm.get(id); if (!s) continue;
    s.at = at; s.p = p; s.path = path; s.hp = hp;
  }
  const wm = byId(G.wings);
  for (const [id, x, y, mission, cd, str, base] of m.wings || []) {
    const w = wm.get(id); if (!w) continue;
    w.x = x; w.y = y; w.mission = mission; w.cd = cd; w.str = str; w.base = base;
  }
  G.msl = m.msl || [];
}
let lastMoveT = performance.now();
function guestMoveLoop(nowMs) {
  requestAnimationFrame(guestMoveLoop);
  const dt = Math.min(0.1, (nowMs - lastMoveT) / 1000);
  lastMoveT = nowMs;
  if (!MP.playing || MP.isHost || !S.G || S.G.phase !== 'play' || MP.hostPaused) return;
  const dd = dt * (S.G.speed || 1) / 3;
  moveArmies(dd); moveShips(dd); moveWings(dd); moveMissiles(dd);
  S.G.tod = ((S.G.tod || 0) + dd) % 1;
}

// ---------------- actions: capture, relay, host execution ----------------
const LOCAL_ACTS = new Set(['x', 'tab', 'help', 'dip', 'info', 'showc', 'selship', 'selwing', 'wtype', 'desel', 'selhere', 'allhere', 'mksel', 'cat', 'tech', 'ideo', 'port', 'more', 'snd', 'terrmap', 'buildhere', 'buildback', 'cucol', 'cupat', 'cufc', 'cureset', 'undraft', 'save', 'evshow', 'nukeask']);
function captureCtx() {
  const G = S.G;
  let cu = null;
  if (S.M && S.M.cu) {
    cu = { ...S.M.cu, c: (S.M.cu.c || []).slice() };
    const a = document.getElementById('cu-name'), b = document.getElementById('cu-lead'), c = document.getElementById('cu-col');
    if (a) cu.name = a.value;
    if (b) cu.leader = b.value;
    if (c && c.value.toLowerCase() !== c.defaultValue.toLowerCase()) cu.col = c.value;
  }
  return {
    sel: G.sel, selA: (G.selA || []).map((a) => a.id), selShip: G.selShip ? G.selShip.id : null,
    dipN: G.dipN, mode: G.mode ? { ...G.mode } : null, pendingWar: G.pendingWar || null,
    M: S.M ? { id: S.M.id, tab: S.M.tab, sub: S.M.sub, nid: S.M.nid, tid: S.M.tid, cat: S.M.cat, mk: S.M.mk, port: S.M.port, draft: S.M.draft ? { ...S.M.draft } : undefined, ideo: S.M.ideo, q: S.M.q, cu } : null,
    ev: S.M && S.M.ev ? clone(S.M.ev.e) : null,
  };
}
async function relay(action) {
  try {
    await api('POST', `/api/rooms/${MP.code}/actions`, { playerId: MP.playerId, action });
    setTimeout(pollSnapshot, 500);
  } catch (e) { toast(e.message); }
}
function applyCtx(ctx) {
  const G = S.G;
  if (!ctx) { S.M = null; return; }
  G.sel = ctx.sel;
  G.selA = (ctx.selA || []).map((id) => G.armies.find((a) => a.id === id)).filter(Boolean);
  if (!G.selA.length) G.selA = null;
  G.selShip = ctx.selShip != null ? (G.ships || []).find((s) => s.id === ctx.selShip) || null : null;
  G.dipN = ctx.dipN;
  G.mode = ctx.mode || null;
  G.pendingWar = ctx.pendingWar || null;
  S.M = ctx.M ? { ...ctx.M } : null;
  if (ctx.ev) S.M = { id: 'ev', tab: null, ev: { e: ctx.ev } };
}
function toastTexts() {
  const box = $('#toasts');
  return box ? [...box.children].map((e) => e.textContent) : [];
}
function executeRemote(rec) {
  const G = S.G;
  if (!G || G.phase !== 'play') return { ok: false, toasts: [] };
  const seat = rec.seat;
  const act = rec.action || {};
  const saved = {
    me: G.me, sel: G.sel, selA: G.selA, selShip: G.selShip, mode: G.mode, dipN: G.dipN,
    pendingWar: G.pendingWar, M: S.M, mpause: G.mpause, paused: G.paused,
    toastsHtml: $('#toasts') ? $('#toasts').innerHTML : '', toastList: toastTexts(), au: AU.on,
  };
  AU.on = false;
  let ok = true;
  try {
    G.me = seat;
    if (G.mk) {
      const pf = MP.portfolios[seat] || { hold: { ...G.mk.hold }, paid: { ...G.mk.paid } };
      G.mk.hold = { ...pf.hold }; G.mk.paid = { ...pf.paid };
    }
    applyCtx(act.ctx);
    if (act.kind === 'act') {
      actAll(act.a, act.v, null);
    } else if (act.kind === 'slider') {
      S.M = { id: 'eco', draft: (act.ctx && act.ctx.draft) || {} };
      sliderCommit(act.k, act.v);
    } else if (act.kind === 'armyMove') {
      ok = false;
      for (const id of act.armyIds || []) {
        const a = G.armies.find((x) => x.id === id && x.o === seat);
        if (a && orderMove(a, act.pid)) ok = true;
      }
    } else if (act.kind === 'shipOrder') {
      const s = (G.ships || []).find((x) => x.id === act.shipId && x.o === seat);
      ok = false;
      if (s) ok = (s.type === 'carrier' && carrierStrike(s, act.pid)) || orderShip(s, act.pid);
    } else if (act.kind === 'modeTap') {
      G.mode = act.mode;
      modeTap(act.pid);
    }
    if (G.mk) MP.portfolios[seat] = { hold: { ...G.mk.hold }, paid: { ...G.mk.paid } };
    if (S.M && S.M.draft) MP.drafts[seat] = { ...S.M.draft };
    const after = toastTexts();
    const fresh = after.slice(saved.toastList.length);
    return { ok, toasts: fresh };
  } catch (e) {
    console.error('remote action failed', e);
    return { ok: false, toasts: ['That order could not be carried out.'] };
  } finally {
    G.me = saved.me; G.sel = saved.sel; G.selA = saved.selA; G.selShip = saved.selShip;
    G.mode = saved.mode; G.dipN = saved.dipN; G.pendingWar = saved.pendingWar;
    S.M = saved.M; G.mpause = saved.mpause; G.paused = saved.paused;
    if (G.mk && MP.portfolios[MP.seat]) { G.mk.hold = { ...MP.portfolios[MP.seat].hold }; G.mk.paid = { ...MP.portfolios[MP.seat].paid }; }
    AU.on = saved.au;
    const box = $('#toasts'); if (box) box.innerHTML = saved.toastsHtml;
    hudUpdate(); selUpdate(); if (S.M) renderModal();
  }
}

// Capture-phase interception: runs before his document click handler.
document.addEventListener('click', (e) => {
  if (MP.mode !== 'mp' || !MP.code) return;
  const G = S.G;
  // Seat picking in the lobby uses his pick screen's Lead button.
  if (e.target && e.target.id === 'go-lead') {
    e.stopPropagation(); e.preventDefault();
    const seat = S.pickId;
    if (seat == null || seat < 0) return;
    postSeat(seat).then(() => {
      toast(`You rule ${nationName(seat)}.`, true);
      focusNation(seat, 0.6);
      if (MP.isHost && MP.room && MP.room.fromQuickMatch) maybeAutoStart(MP.room);
    }).catch((err) => toast(err.message));
    return;
  }
  if (e.target && e.target.id === 'go-cont') {
    e.stopPropagation(); e.preventDefault();
    toast('Continue is single-player only. Pick a country for this room.');
    return;
  }
  if (!MP.playing || !G || G.phase !== 'play') return;
  const t = e.target.closest ? e.target.closest('[data-a],[data-m],[data-sp],select[data-a]') : null;
  if (!t) return;
  if (t.dataset.m) return; // opening panels is local
  if (t.dataset.sp != null) {
    if (!MP.isHost) { e.stopPropagation(); e.preventDefault(); toast('The host controls game speed.'); }
    return;
  }
  if (t.tagName === 'SELECT' && t.dataset.a) return;
  const a = t.dataset.a;
  if (!a) return;
  const v = t.dataset.v;
  // Repick after elimination / late-join seat pick.
  if (a === 'pickn' && G.repick) {
    e.stopPropagation(); e.preventDefault();
    const seat = +v;
    const oldSeat = MP.seat;
    postSeat(seat).then(() => {
      if (oldSeat != null && oldSeat !== seat && !G.banned.includes(oldSeat)) G.banned.push(oldSeat);
      delete MP.eliminated[seat];
      MP.handledElimSeat = null;
      MP.spectator = false;
      closeModal(true);
      window.__GC.takeCountry(seat);
      if (MP.isHost) { applySeatAiFlags(false); sendSnapshot(); }
      toast(`You now rule ${nationName(seat)}.`, true);
    }).catch((err) => toast(err.message));
    return;
  }
  if (a === 'new' || a === 'load') {
    e.stopPropagation(); e.preventDefault();
    toast('Multiplayer: leave the room to start over.');
    return;
  }
  if (MP.isHost) {
    if (!LOCAL_ACTS.has(a)) MP.dirtySnapshot = true;
    return;
  }
  // Guest from here.
  if (MP.spectator) {
    if (!LOCAL_ACTS.has(a)) { e.stopPropagation(); e.preventDefault(); toast('Pick a country to give orders.'); }
    return;
  }
  if (LOCAL_ACTS.has(a)) return;
  if (a === 'wartry') {
    const chk = warCheck(G.me, +v);
    if (!chk.ok || chk.confirm) return; // his code toasts the reason or opens the confirm locally
    e.stopPropagation(); e.preventDefault();
    relay({ kind: 'act', a, v, ctx: captureCtx() });
    return;
  }
  if (a === 'ninvade' || a === 'pushhere') {
    const target = S.P[+v].ctrl;
    const atWarNow = G.wars.some((w) => (w.a === G.me && w.b === target) || (w.b === G.me && w.a === target));
    if (!atWarNow) {
      const chk = warCheck(G.me, target);
      if (!chk.ok || chk.confirm) return; // local confirm / reason toast
    }
    e.stopPropagation(); e.preventDefault();
    relay({ kind: 'act', a, v, ctx: captureCtx() });
    return;
  }
  if (a === 'evb') {
    const ev = S.M && S.M.ev ? S.M.ev.e : null;
    if (!ev || ev.type === 'aid' || (ev.type === 'warc' && v !== 'yes') || ev.type === 'end' || ev.type === 'world' || ev.type === 'takeover') return;
    e.stopPropagation(); e.preventDefault();
    const ctx = captureCtx();
    closeModal(true); G.mpause = false;
    relay({ kind: 'act', a, v, ctx });
    return;
  }
  e.stopPropagation(); e.preventDefault();
  relay({ kind: 'act', a, v, ctx: captureCtx() });
}, true);

document.addEventListener('change', (e) => {
  if (MP.mode !== 'mp' || !MP.playing) return;
  const t = e.target;
  if (t.dataset && t.dataset.s) {
    if (MP.isHost) { MP.dirtySnapshot = true; return; }
    if (MP.spectator) return;
    e.stopPropagation();
    relay({ kind: 'slider', k: t.dataset.s, v: +t.value, ctx: captureCtx() });
  }
}, true);

document.addEventListener('keydown', (e) => {
  if (MP.mode !== 'mp' || !MP.playing || MP.isHost) return;
  if (e.key === ' ') { e.stopPropagation(); e.preventDefault(); toast('The host controls game speed.'); }
}, true);

// Map taps: relay orders, let selection taps run locally.
const tapPtrs = new Map();
function tapDown(key, raw, x, y) { tapPtrs.set(key, { raw, x, y, sx: x, sy: y, t: performance.now(), mv: 0 }); }
function tapMove(key, x, y) { const p = tapPtrs.get(key); if (!p) return; p.mv += Math.abs(x - p.x) + Math.abs(y - p.y); p.x = x; p.y = y; }
function tapUp(key, x, y, e) {
  const p = tapPtrs.get(key);
  tapPtrs.delete(key);
  if (!p || tapPtrs.size > 0) return;
  if (p.mv >= 12 || performance.now() - p.t >= 600) return;
  maybeInterceptTap(x, y, e, p.raw);
}
function maybeInterceptTap(x, y, e, rawId) {
  if (MP.mode !== 'mp' || !MP.playing || MP.isHost || MP.spectator) return;
  const G = S.G;
  if (!G || G.phase !== 'play' || S.M) return;
  const pid = window.__GC.provAt(x, y);
  if (pid < 0) return;
  let action = null;
  if (G.mode) action = { kind: 'modeTap', mode: { ...G.mode }, pid, ctx: captureCtx() };
  else if (G.selShip && G.selShip.o === G.me) action = { kind: 'shipOrder', shipId: G.selShip.id, pid, ctx: captureCtx() };
  else if (G.selA && G.selA.length && G.selA[0].o === G.me) action = { kind: 'armyMove', armyIds: G.selA.map((a) => a.id), pid, ctx: captureCtx() };
  if (!action) return;
  e.stopPropagation(); e.preventDefault();
  S.ptr.delete(rawId);
  if (S.ptr.size < 2) S.pinch = null;
  relay(action);
}
document.addEventListener('touchstart', (e) => { for (const t of e.changedTouches) tapDown('t' + t.identifier, t.identifier, t.clientX, t.clientY); }, { capture: true, passive: true });
document.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) tapMove('t' + t.identifier, t.clientX, t.clientY); }, { capture: true, passive: true });
document.addEventListener('touchend', (e) => { for (const t of e.changedTouches) tapUp('t' + t.identifier, t.clientX, t.clientY, e); }, { capture: true, passive: false });
document.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) tapPtrs.delete('t' + t.identifier); }, { capture: true, passive: true });
document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') return; tapDown('p' + e.pointerId, e.pointerId, e.clientX, e.clientY); }, true);
document.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; tapMove('p' + e.pointerId, e.clientX, e.clientY); }, true);
document.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') return; tapUp('p' + e.pointerId, e.clientX, e.clientY, e); }, true);
document.addEventListener('pointercancel', (e) => { tapPtrs.delete('p' + e.pointerId); }, true);

// ---------------- boot ----------------
function gameReady() {
  return !!(window.__GC && S.WORLD && S.G && (S.G.phase === 'pick' || S.G.phase === 'play') && S.NA && S.NA.length);
}
async function bootMp() {
  buildOverlay();
  MP.name = (() => { try { return localStorage.getItem('gcmp_name') || 'Commander'; } catch (e) { return 'Commander'; } })();
  $('#mp-name').value = MP.name;
  $('#mp-name').addEventListener('change', () => { try { localStorage.setItem('gcmp_name', $('#mp-name').value.trim()); } catch (e) {} });
  while (!gameReady()) await new Promise((r) => setTimeout(r, 100));
  // Restore a previous session if the room still exists.
  try {
    const saved = JSON.parse(localStorage.getItem('gcmp_session') || 'null');
    if (saved && saved.code && saved.playerId) {
      const d = await api('GET', `/api/rooms/${saved.code}/state?playerId=${saved.playerId}`);
      if (d.room.players.some((p) => p.id === saved.playerId)) {
        MP.name = saved.name || MP.name;
        enterRoom(saved.code, saved.playerId, d.room);
        return;
      }
      clearSession();
    }
  } catch (e) { clearSession(); }
}
bootMp().catch((e) => console.error(e));
