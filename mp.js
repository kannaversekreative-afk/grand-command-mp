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
import { orderMove, moveArmies, armyStr } from './js/military.js';
import { orderShip, carrierStrike, moveShips } from './js/navy.js';
import { moveWings, BASE_PP } from './js/airforce.js';
import { warCheck, warOf, demandCost } from './js/diplomacy.js';
import { allied, atWar } from './js/relations.js';
import { transferLand } from './js/economy.js';
import { eventDef } from './js/events.js';
import { tryGift } from './js/aid.js';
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
  prevSummary: null, lastNewsCount: 0, hostNewsCount: 0, nukeShown: false,
  seatVersion: -1, prevSeats: {}, seatOwners: {},
  ticketId: null, autoStartAt: 0,
  timers: [],
  // Host-managed per-seat events (guests never generate their own in v7).
  seatEvents: {}, evSeenBySeat: {}, evUid: 0, ackedEv: new Set(),
  notices: [], noticeSeq: 0, shownNotices: new Set(),
  actionsInFlight: false, snapFail: { seq: -1, count: 0 },
  pickerShown: false, draftDirty: false,
  // Host war/alliance guards (diff state).
  prevWars: new Map(), prevOwners: null, prevCtrls: null, prevAl: null, prevHosts: [],
  acceptedPeace: new Set(), callAnswered: new Set(), allyActs: new Set(), baseActs: new Set(),
  warCoolDay: {}, aidCd: {}, aidPlayerOnBySeat: {}, lastEvDay: -1, flagSig: '',
  evCooldownUntil: 0,
  aiPace: true,
  aiStats: { days: 0, orders: 0, ordersBlocked: 0, wars: 0, warsBlocked: 0, recruitsMerged: 0 },
  aiPrevPaths: new Map(), aiPrevArmies: new Set(), aiPrevMats: null,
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
  #mp-bar .mp-body{display:block}
  #mp-bar b.code{color:#ffd75e;letter-spacing:3px}
  #mp-bar .pl{margin:4px 0;line-height:1.5}
  #mp-bar .off{opacity:.45}
  #mp-bar button{padding:7px 10px;border-radius:7px;border:1px solid #3a4a5f;background:#16222f;color:#fff;cursor:pointer;font-size:12px;margin:2px 2px 0 0}
  #mp-bar button.primary{background:#8a4d12;border-color:#ff9d2e;font-weight:800}
  #mp-open{position:fixed;top:max(6px,env(safe-area-inset-top));right:max(6px,env(safe-area-inset-right));z-index:55;padding:8px 12px;border-radius:10px;border:1px solid #ff9d2e;background:rgba(16,22,32,.96);color:#ffd75e;font-weight:800;cursor:pointer}
  #mp-chat-btn{position:fixed;left:max(8px,env(safe-area-inset-left));bottom:max(8px,env(safe-area-inset-bottom));z-index:56;padding:9px 12px;border-radius:10px;border:1px solid #3a4a5f;background:rgba(16,22,32,.96);color:#e8eef7;font-family:system-ui,sans-serif;font-size:13px;cursor:pointer}
  #mp-chat-btn.hide,#mp-chat.hide{display:none!important}
  #mp-chat-badge{background:#ff9d2e;color:#111;border-radius:9px;padding:0 6px;font-weight:800;margin-left:5px}
  #mp-chat{position:fixed;left:max(8px,env(safe-area-inset-left));bottom:52px;z-index:56;width:min(330px,calc(100vw - 16px));max-height:55vh;display:flex;flex-direction:column;background:rgba(16,22,32,.98);border:1px solid #3a4a5f;border-radius:12px;color:#e8eef7;font-family:system-ui,sans-serif;font-size:12px;overflow:hidden}
  #mp-chat .ch-head{display:flex;gap:4px;padding:7px 8px;border-bottom:1px solid #2b3c52;flex-wrap:wrap;align-items:center}
  #mp-chat .ch-head button{padding:4px 8px;border-radius:6px;border:1px solid #3a4a5f;background:#16222f;color:#e8eef7;cursor:pointer;font-size:11px}
  #mp-chat .ch-head button.on{background:#8a4d12;border-color:#ff9d2e;font-weight:800}
  #mp-chat .ch-players{padding:5px 8px;border-bottom:1px solid #2b3c52;line-height:1.6}
  #mp-chat .ch-players .pl-row{cursor:pointer}
  #mp-chat .ch-players .pl-row:hover{text-decoration:underline}
  #mp-chat .on-dot{color:#7dd87d}#mp-chat .off-dot{color:#5a6b80}
  #mp-chat-msgs{overflow-y:auto;padding:7px 8px;flex:1;min-height:90px;line-height:1.45}
  #mp-chat-msgs .m{margin:3px 0;word-wrap:break-word}
  #mp-chat-msgs .who{color:#ffd75e;font-weight:700}
  #mp-chat-msgs .ctry{color:#9db4d0}
  #mp-chat-msgs .ts{color:#5a6b80;font-size:10px;margin-left:4px}
  #mp-chat-msgs .dm{color:#b7a6ff}
  #mp-chat .ch-send{display:flex;gap:5px;padding:7px 8px;border-top:1px solid #2b3c52}
  #mp-chat-input{flex:1;padding:7px;border-radius:7px;border:1px solid #3a4a5f;background:#0a121c;color:#fff;font-size:13px;min-width:0}
  #mp-chat-send{padding:7px 11px;border-radius:7px;border:1px solid #ff9d2e;background:#8a4d12;color:#fff;font-weight:800;cursor:pointer}
  `;
  document.head.appendChild(style);
  const lobby = document.createElement('div');
  lobby.id = 'mp-lobby';
  lobby.innerHTML = `<div class="mp-card">
    <h2>GRAND COMMAND</h2>
    <p>Multiplayer — the real v7 world, shared. Join an open game below, Quick Match, or create a room. Up to 8 commanders, AI runs the rest.</p>
    <label>Your name</label>
    <input id="mp-name" maxlength="24" placeholder="Commander">
    <label>Open games — tap to join</label>
    <div id="mp-open-games"><p style="opacity:.7">Loading games…</p></div>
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
    if (id === 'mp-leave') leaveRoom();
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
  buildChatUi();

  $('#mp-name').value = MP.name;
  $('#mp-create').onclick = () => createRoom().catch(showErr);
  $('#mp-join').onclick = () => joinRoom($('#mp-code').value.trim().toUpperCase()).catch(showErr);
  $('#mp-quick').onclick = () => quickMatch().catch(showErr);
  $('#mp-leave-queue').onclick = () => leaveQueue().catch(showErr);
  $('#mp-solo').onclick = () => { MP.mode = 'solo'; lobby.classList.add('hide'); open.classList.remove('hide'); };
  open.onclick = () => { MP.mode = 'lobby'; open.classList.add('hide'); lobby.classList.remove('hide'); refreshOpenGames(); };
  $('#mp-open-games').addEventListener('click', (e) => {
    const code = e.target && e.target.dataset && e.target.dataset.join;
    if (code) joinRoom(code).catch(showErr);
  });
  refreshOpenGames();
  setInterval(() => { if (MP.mode === 'lobby' && !lobby.classList.contains('hide')) refreshOpenGames(); }, 5000);
}
async function refreshOpenGames() {
  const el = $('#mp-open-games'); if (!el) return;
  try {
    const d = await api('GET', '/api/rooms/public');
    if (!d.rooms.length) { el.innerHTML = '<p style="opacity:.7">No open games yet — create one below.</p>'; return; }
    el.innerHTML = d.rooms.map((r) => `<div class="mp-row" style="align-items:center;margin:4px 0">
      <span style="flex:1">${r.host}'s game · ${r.players}/8 players${r.phase === 'playing' ? ` · day ${r.day ?? '—'} (in progress)` : ' · waiting to start'}</span>
      <button data-join="${r.code}">Join</button></div>`).join('');
  } catch (e) { el.innerHTML = '<p style="opacity:.7">Could not load games. Try again in a moment.</p>'; }
}
function showErr(e) { const el = $('#mp-err'); if (el) el.textContent = e.message || String(e); }
function nationName(id) { return id != null && S.NA && S.NA[id] ? S.NA[id].name : '—'; }
function renderBar() {
  const bar = $('#mp-bar'); if (!bar || !MP.room) return;
  // Seated players see no bar during play (Nicholas's call). Spectators still
  // need Pick a country, and everyone needs a way out once the match ends.
  if (MP.room.phase === 'playing' && !MP.spectator) { bar.classList.add('hide'); return; }
  bar.classList.remove('hide');
  const r = MP.room;
  const players = r.players.map((p) => `<div class="${p.connected ? '' : 'off'}">${p.host ? '👑 ' : ''}${escapeHtml(p.name)} — ${p.seat != null ? escapeHtml(nationName(p.seat)) : 'picking…'}${p.you ? ' (you)' : ''}</div>`).join('');
  let controls = '';
  if (r.phase === 'lobby') {
    controls = `<div>${MP.seat != null ? 'You rule <b>' + escapeHtml(nationName(MP.seat)) + '</b>.' : 'Tap a country on the map, then <b>Lead</b>.'}</div>`;
    if (MP.isHost) controls += `<button id="mp-start" class="primary" ${MP.seat == null ? 'disabled' : ''}>▶ Start game</button>`;
    else controls += `<div>Waiting for the host to start…</div>`;
  } else if (r.phase === 'playing') {
    controls = `<div>Day ${S.G ? S.G.day : 0}${MP.hostPaused ? ' · ⏸ host paused' : ''}${MP.spectator ? ' · spectating' : ''}</div>`;
    if (MP.spectator) controls += `<button id="mp-pick" class="primary">Pick a country</button>`;
  } else if (r.phase === 'ended') {
    controls = `<div>Game over. Leave the room to start a new match.</div>`;
  }
  bar.innerHTML = `<div>Room <b class="code">${r.code}</b> · ${r.players.length}/8</div><div class="mp-body"><div class="pl">${players}</div>${controls}<button id="mp-leave">Leave room</button></div>`;
  // clicks handled by delegation on #mp-bar (set once in buildOverlay) so
  // re-renders never swallow a tap
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function showBar() { $('#mp-lobby').classList.add('hide'); $('#mp-open').classList.add('hide'); $('#mp-bar').classList.add('hide'); renderBar(); }

// ---------------- room chat ----------------
const CHAT = { open: false, channel: 'room', msgs: [], lastSeq: 0, unread: {}, loaded: false };
MP.chatState = CHAT;
function buildChatUi() {
  const btn = document.createElement('button');
  btn.id = 'mp-chat-btn';
  btn.className = 'hide';
  btn.innerHTML = '💬 Chat<span id="mp-chat-badge" class="hide"></span>';
  btn.onclick = () => { CHAT.open = !CHAT.open; renderChat(); };
  document.body.appendChild(btn);
  const panel = document.createElement('div');
  panel.id = 'mp-chat';
  panel.className = 'hide';
  panel.innerHTML = `<div class="ch-head" id="mp-chat-channels"></div>
    <div class="ch-players" id="mp-chat-players"></div>
    <div id="mp-chat-msgs"></div>
    <div class="ch-send"><input id="mp-chat-input" maxlength="500" placeholder="Message…"><button id="mp-chat-send">Send</button></div>`;
  document.body.appendChild(panel);
  panel.addEventListener('click', (e) => {
    const ch = e.target.closest ? e.target.closest('[data-chat-ch]') : null;
    if (ch) { CHAT.channel = ch.dataset.chatCh; CHAT.unread[CHAT.channel] = 0; renderChat(); return; }
    const pl = e.target.closest ? e.target.closest('[data-chat-dm]') : null;
    if (pl) { CHAT.channel = 'dm:' + pl.dataset.chatDm; CHAT.unread[CHAT.channel] = 0; renderChat(); const inp = $('#mp-chat-input'); if (inp) inp.focus(); }
  });
  const send = () => sendChat().catch((err) => toast(err.message));
  $('#mp-chat-send').onclick = send;
  $('#mp-chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); e.stopPropagation(); });
}
function chatVisible() { return MP.mode === 'mp' && !!MP.code; }
function chatChannelOf(m) {
  if (!m.toName && !m.mine) return 'room';
  if (m.mine && m.toName) return 'dm:' + m.toName;
  if (!m.mine && m.toName) return 'dm:' + m.name;
  return 'room';
}
function chatChannels() {
  const chans = ['room'];
  for (const p of (MP.room ? MP.room.players : [])) if (!p.you) chans.push('dm:' + p.name);
  return chans;
}
function renderChat() {
  const btn = $('#mp-chat-btn'), panel = $('#mp-chat');
  if (!btn || !panel) return;
  btn.classList.toggle('hide', !chatVisible());
  panel.classList.toggle('hide', !chatVisible() || !CHAT.open);
  const total = Object.values(CHAT.unread).reduce((s, x) => s + x, 0);
  const badge = $('#mp-chat-badge');
  if (badge) { badge.textContent = total > 0 ? String(total) : ''; badge.classList.toggle('hide', total <= 0); }
  if (!CHAT.open || !chatVisible()) return;
  if (!chatChannels().includes(CHAT.channel)) CHAT.channel = 'room';
  const head = $('#mp-chat-channels');
  head.innerHTML = chatChannels().map((c) => {
    const label = c === 'room' ? 'Room' : c.slice(3);
    const un = CHAT.unread[c] || 0;
    return `<button data-chat-ch="${escapeHtml(c)}" class="${c === CHAT.channel ? 'on' : ''}">${escapeHtml(label)}${un ? ` (${un})` : ''}</button>`;
  }).join('');
  const pl = $('#mp-chat-players');
  pl.innerHTML = (MP.room ? MP.room.players : []).map((p) =>
    `<div class="pl-row" ${p.you ? '' : `data-chat-dm="${escapeHtml(p.name)}"`}><span class="${p.connected ? 'on-dot' : 'off-dot'}">●</span> ${p.host ? '👑 ' : ''}${escapeHtml(p.name)}${p.you ? ' (you)' : ''} — ${p.seat != null ? escapeHtml(nationName(p.seat)) : 'picking…'}${p.you ? '' : ' · tap to DM'}</div>`
  ).join('');
  const box = $('#mp-chat-msgs');
  const msgs = CHAT.msgs.filter((m) => chatChannelOf(m) === CHAT.channel);
  box.innerHTML = msgs.length ? msgs.map((m) => {
    const ts = new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dm = m.toName ? ' <span class="dm">[DM]</span>' : '';
    return `<div class="m"><span class="who">${escapeHtml(m.name)}</span> <span class="ctry">${m.seat != null ? escapeHtml(nationName(m.seat)) : ''}</span>${dm}<span class="ts">${ts}</span><br>${escapeHtml(m.text)}</div>`;
  }).join('') : '<div class="m" style="color:#9db4d0">No messages yet.</div>';
  box.scrollTop = box.scrollHeight;
}
async function pollChat() {
  if (!chatVisible()) return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/chat?playerId=${MP.playerId}&since=${CHAT.lastSeq}`);
    let changed = false;
    for (const m of d.messages || []) {
      CHAT.lastSeq = Math.max(CHAT.lastSeq, m.seq);
      CHAT.msgs.push(m);
      changed = true;
      if (CHAT.loaded && !m.mine) {
        const c = chatChannelOf(m);
        if (!CHAT.open || c !== CHAT.channel) CHAT.unread[c] = (CHAT.unread[c] || 0) + 1;
      }
    }
    if (CHAT.msgs.length > 300) CHAT.msgs = CHAT.msgs.slice(-300);
    CHAT.loaded = true;
    if (changed || CHAT.open) renderChat();
    else renderChatBadgeOnly();
  } catch (e) {}
}
function renderChatBadgeOnly() {
  const btn = $('#mp-chat-btn');
  if (btn) btn.classList.toggle('hide', !chatVisible());
  const total = Object.values(CHAT.unread).reduce((s, x) => s + x, 0);
  const badge = $('#mp-chat-badge');
  if (badge) { badge.textContent = total > 0 ? String(total) : ''; badge.classList.toggle('hide', total <= 0); }
}
async function sendChat() {
  const inp = $('#mp-chat-input');
  const text = inp.value.trim();
  if (!text) return;
  const body = { playerId: MP.playerId, text };
  if (CHAT.channel.startsWith('dm:')) body.to = CHAT.channel.slice(3);
  await api('POST', `/api/rooms/${MP.code}/chat`, body);
  inp.value = '';
  pollChat();
}
function resetChat() {
  CHAT.msgs = []; CHAT.lastSeq = 0; CHAT.unread = {}; CHAT.channel = 'room'; CHAT.loaded = false;
  renderChat();
}

// ---------------- room flows ----------------
function enterRoom(code, playerId, room) {
  MP.mode = 'mp';
  MP.code = code; MP.playerId = playerId; MP.room = room;
  MP.isHost = !!room.youAreHost;
  MP.seed = room.seed;
  const me = room.players.find((p) => p.you);
  MP.seat = me ? me.seat : null;
  MP.lastActionSeq = room.actionSeq || 0;
  MP.hostNewsCount = 0;
  MP.pickerShown = false;
  MP.seatVersion = room.seatVersion;
  saveSession();
  showBar();
  resetChat();
  startPolling();
  pollChat();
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
        if (!s.room) { MP.ticketId = null; $('#mp-queue').classList.add('hide'); showErr(new Error('That match expired. Try Quick Match again.')); return; }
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
  MP.spectator = seat == null;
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
  every(1500, pollChat);
  requestAnimationFrame(guestMoveLoop);
}
async function pollState() {
  if (!MP.code || MP.mode !== 'mp') return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/state?playerId=${MP.playerId}`);
    const prevHost = MP.isHost;
    const prevHostSeat = MP.hostSeat;
    MP.room = d.room;
    MP.seed = d.room.seed;
    MP.isHost = !!d.room.youAreHost;
    const hostPlayer = d.room.players.find((p) => p.host);
    if (hostPlayer) MP.hostSeat = hostPlayer.seat;
    const me = d.room.players.find((p) => p.you);
    if (me && me.seat !== MP.seat && !MP.playing) MP.seat = me.seat;
    if (MP.playing) MP.spectator = MP.seat == null;
    if (MP.isHost) syncSeatOwners(d.room);
    if (d.room.seatVersion !== MP.seatVersion) {
      MP.seatVersion = d.room.seatVersion;
      if (MP.playing && MP.isHost) applySeatAiFlags(true);
    } else if (MP.playing && MP.isHost) {
      applySeatAiFlags(false); // picks up disconnects/reconnects
    }
    if (!prevHost && MP.isHost && MP.playing) promoteToHost(prevHostSeat);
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
    if (d.snapshot) {
      try {
        applySnapshot(d.snapshot);
        MP.lastSnapSeq = d.snapshot.seq;
        MP.snapFail = { seq: -1, count: 0 };
      } catch (e) {
        // Retry the same snapshot next poll; give up after 3 failures so a
        // single bad snapshot cannot wedge the guest forever.
        console.error('snapshot apply failed', e);
        if (MP.snapFail.seq === d.snapshot.seq) MP.snapFail.count++;
        else MP.snapFail = { seq: d.snapshot.seq, count: 1 };
        if (MP.snapFail.count >= 3) { MP.lastSnapSeq = d.snapshot.seq; MP.snapFail = { seq: -1, count: 0 }; }
      }
    }
  } catch (e) {}
}
async function pollMoves() {
  if (!MP.code || !MP.playing || MP.isHost) return;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/moves?playerId=${MP.playerId}&since=${MP.lastMovesSeq}`);
    if (d.moves) { MP.lastMovesSeq = d.moves.seq; applyMoves(d.moves.moves); }
  } catch (e) {}
}
async function pollActions() {
  if (!MP.code || !MP.playing || !MP.isHost || MP.actionsInFlight) return;
  MP.actionsInFlight = true;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/actions?playerId=${MP.playerId}&since=${MP.lastActionSeq}`);
    if (!d.actions.length) return;
    for (const rec of d.actions) {
      MP.lastActionSeq = Math.max(MP.lastActionSeq, rec.seq);
      const result = executeRemote(rec);
      MP.results.push({ seq: rec.seq, seat: rec.seat, toasts: result.toasts, ok: result.ok });
      if (MP.results.length > 30) MP.results = MP.results.slice(-30);
      api('POST', `/api/rooms/${MP.code}/action-result`, { playerId: MP.playerId, seq: rec.seq, toasts: result.toasts, ok: result.ok }).catch(() => {});
    }
    MP.dirtySnapshot = true;
    sendSnapshot();
  } catch (e) {} finally { MP.actionsInFlight = false; }
}

// ---------------- game start / sync ----------------
function humanSeats() {
  return new Set((MP.room ? MP.room.players : []).map((p) => p.seat).filter((s) => s != null));
}
function syncSeatOwners(room) {
  // A seat changing hands clears any stale takeover record for that nation.
  const cur = {};
  for (const p of room.players) if (p.seat != null) cur[p.seat] = p.name;
  for (const seat of Object.keys(cur)) {
    if (MP.seatOwners[seat] && MP.seatOwners[seat] !== cur[seat]) delete MP.eliminated[seat];
  }
  MP.seatOwners = cur;
}
function applySeatAiFlags(sendSnap) {
  if (!S.NA || !MP.room) return;
  // A nation is human-run only while its player is connected. A disconnected
  // player's nation goes back to the AI until they return, and a nation lost
  // to a takeover stays AI-run even though its old owner still holds the seat.
  const humanRun = new Set();
  for (const p of MP.room.players) {
    if (p.seat == null) continue;
    if (p.connected || p.seat === MP.seat) humanRun.add(p.seat);
  }
  let sig = '';
  for (const n of S.NA) {
    if (!n.alive || n.spare) continue;
    n.ai = !humanRun.has(n.id) || !!MP.eliminated[n.id];
    sig += n.ai ? '1' : '0';
  }
  if (MP.isHost && sig !== MP.flagSig) {
    MP.flagSig = sig;
    if (sendSnap) sendSnapshot();
    else MP.dirtySnapshot = true;
  }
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
  MP.lastActionSeq = MP.room ? (MP.room.actionSeq || 0) : 0;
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
        MP.playing = true;
        applySnapshot(d.snapshot);
        MP.lastSnapSeq = d.snapshot.seq;
        renderBar();
        return;
      }
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 500));
  }
  toast('Waiting for the host world…');
  MP.started = false;
}
async function promoteToHost(prevHostSeat) {
  MP.isHost = true;
  // A promoted host must adopt the latest server snapshot into its local
  // sim BEFORE hosting. Without this, a host whose client has no synced
  // world (fresh reconnect, snapshot never applied) sends nothing — or
  // sends a day-0 world the server rejects — and the game freezes forever
  // with the snapshot sequence stuck.
  let adopted = false;
  try {
    const d = await api('GET', `/api/rooms/${MP.code}/snapshot?playerId=${MP.playerId}&since=0`);
    if (!S.G) {
      const viewSeat = MP.seat != null ? MP.seat : ((MP.room.players.find((p) => p.seat != null) || {}).seat ?? 0);
      window.__GC.startGame(viewSeat, { seed: MP.seed });
    }
    if (d.snapshot) {
      applySnapshot(d.snapshot, true);
      MP.lastSnapSeq = d.snapshot.seq;
      adopted = !!(S.G && S.G.phase === 'play' && S.G.day >= (d.snapshot.day || 0));
    } else {
      // No snapshot yet: the seeded fresh world IS the world.
      adopted = !!(S.G && S.G.phase === 'play');
    }
  } catch (e) { adopted = false; }
  if (!adopted) {
    // Cannot host: pass hosting to a player who can adopt the world.
    try {
      await api('POST', `/api/rooms/${MP.code}/pass-host`, { playerId: MP.playerId });
      MP.isHost = false;
      toast('Could not load the world — hosting passed to another commander.');
      return;
    } catch (e) {
      // Nobody else can take it right now: keep retrying adoption.
      toast('Loading the world before hosting…');
      setTimeout(() => { if (MP.isHost && MP.playing) promoteToHost(); }, 3000);
      return;
    }
  }
  MP.playing = true;
  // The adopted snapshot carries the previous host's pending events; they
  // belong to that seat's queue now, not to mine.
  if (prevHostSeat != null && prevHostSeat !== MP.seat && S.G.events && S.G.events.length) {
    MP.seatEvents[prevHostSeat] = [...(MP.seatEvents[prevHostSeat] || []), ...S.G.events];
    S.G.events = [];
  }
  setR(MP.seed + S.G.day * 7919);
  // Never re-execute orders the previous host already handled.
  MP.lastActionSeq = MP.room ? (MP.room.actionSeq || 0) : MP.lastActionSeq;
  if (MP.seat != null) {
    S.G.me = MP.seat;
    MP.spectator = false;
    // My own pending events become host events (already in G.events via the
    // last snapshot; merge any envelope copies not yet shown).
    const mine = MP.seatEvents[MP.seat] || [];
    const have = new Set((S.G.events || []).map((e) => e.uid));
    for (const e of mine) if (!have.has(e.uid)) S.G.events.push(e);
    delete MP.seatEvents[MP.seat];
  }
  // Spectator host (only possible when no seated player remains): keep the
  // current view nation and let the AI run the world; never set me=null.
  S.G.paused = false;
  applySeatAiFlags(false);
  MP.lastSentDay = -1;
  MP.prevWars = new Map(); MP.prevOwners = null; MP.prevAl = null; MP.prevHosts = [];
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
    seatEvents: clone(MP.seatEvents),
    notices: MP.notices.slice(-20),
    hostPaused: hostPausedNow(),
    over: G.over || false,
    nukeBy: G.nukeBy != null ? G.nukeBy : null,
    nukeTarget: G.nukeTarget != null ? G.nukeTarget : null,
  };
}
function pushNotice(seat, text, ok) {
  MP.notices.push({ id: ++MP.noticeSeq, seat, text: String(text).slice(0, 200), ok: !!ok });
  if (MP.notices.length > 40) MP.notices = MP.notices.slice(-40);
  MP.dirtySnapshot = true;
}
let snapSending = false;
async function sendSnapshot() {
  if (!MP.isHost || !MP.playing || !S.G) return;
  if (snapSending) { MP.dirtySnapshot = true; return; }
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
    ships: (G.ships || []).map((s) => [s.id, s.at, s.p, s.path, s.hp, s.cargo || [], s.strikeCd || 0, s.fight || 0]),
    wings: (G.wings || []).map((w) => [w.id, w.x, w.y, w.mission, w.cd, w.str, w.base, w.arrived ? 1 : 0, w.max]),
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
// Belt-and-braces: repair any corrupted unit state before v7's frame loop
// can trip on it (bad path entries or NaNs would otherwise freeze the host).
function stateSanitySweep() {
  const G = S.G, P = S.P;
  if (!G || !P) return;
  const okPid = (x) => Number.isInteger(x) && x >= 0 && x < P.length;
  G.armies = (G.armies || []).filter((a) => a && Number.isFinite(a.str) && a.str > 0 && okPid(a.at));
  for (const a of G.armies) {
    if (!Array.isArray(a.path) || a.path.some((x) => !okPid(x))) { a.path = []; a.p = 0; }
    if (!Number.isFinite(a.p)) a.p = 0;
  }
  for (const s of G.ships || []) {
    if (!Array.isArray(s.path) || s.path.some((x) => !okPid(x))) { s.path = []; s.p = 0; }
    if (!Number.isFinite(s.hp)) s.hp = s.max || 1;
    if (!Number.isFinite(s.p)) s.p = 0;
  }
  for (const w of G.wings || []) {
    if (w.mission && !okPid(w.mission.pid)) w.mission = null;
    if (!Number.isFinite(w.str)) w.str = w.max || 1;
  }
  if (Array.isArray(G.msl)) G.msl = G.msl.filter((m) => m && okPid(m.pid));
  for (const n of S.NA || []) {
    if (!Number.isFinite(n.treasury)) n.treasury = 0;
    if (!Number.isFinite(n.pp)) n.pp = 0;
    if (!Number.isFinite(n.missiles)) n.missiles = 0;
  }
}
// AI pacing (multiplayer layer only; v7 AI code untouched). The v7 AI
// re-plans every nation every day and issues orders at machine speed. The
// host layer budgets what stands each day: per AI nation at most 3 new
// movement/mission orders, at most 1 new recruited stack (extras merge
// into it — troops are not lost), and at most 4 new AI-initiated wars per
// day world-wide (extras are undeclared and re-decided tomorrow). Excess
// orders simply hold position that day, so the AI stays competent but
// reacts at a human pace. Orders are counted every day; budgets are
// enforced only while MP.aiPace is on.
function aiPaceTick() {
  const G = S.G;
  if (!G || G.day === MP.lastPaceDay) return;
  const first = MP.lastPaceDay == null;
  MP.lastPaceDay = G.day;
  const humans = humanSeats();
  const isAi = (o) => !humans.has(o) && S.NA[o] && S.NA[o].alive;
  const pathKey = (u) => (u.path && u.path.length ? u.path.join(',') : '');
  const ordersByNation = new Map();
  const noteOrder = (o, undo) => {
    if (!ordersByNation.has(o)) ordersByNation.set(o, []);
    ordersByNation.get(o).push(undo);
    MP.aiStats.orders++;
  };
  // Movement / mission orders: a unit whose path or mission changed.
  for (const a of G.armies || []) {
    const key = 'a' + a.id, pk = pathKey(a);
    if (!first && MP.aiPrevPaths.get(key) !== pk && pk && isAi(a.o)) {
      noteOrder(a.o, () => { a.path = []; a.p = 0; });
    }
    MP.aiPrevPaths.set(key, pk);
  }
  for (const s of G.ships || []) {
    const key = 's' + s.id, pk = pathKey(s) + '|' + (s.mission ? s.mission.pid : '');
    if (!first && MP.aiPrevPaths.get(key) !== pk && (s.path && s.path.length) && isAi(s.o)) {
      noteOrder(s.o, () => { s.path = []; s.p = 0; });
    }
    MP.aiPrevPaths.set(key, pk);
  }
  for (const w of G.wings || []) {
    const key = 'w' + w.id, pk = w.mission ? String(w.mission.pid) : '';
    if (!first && MP.aiPrevPaths.get(key) !== pk && pk && isAi(w.o)) {
      noteOrder(w.o, () => { w.mission = null; });
    }
    MP.aiPrevPaths.set(key, pk);
  }
  // Recruits: new AI armies beyond the first per nation merge into it.
  const newByNation = new Map();
  for (const a of G.armies || []) {
    if (!MP.aiPrevArmies.has(a.id) && isAi(a.o)) {
      if (!newByNation.has(a.o)) newByNation.set(a.o, []);
      newByNation.get(a.o).push(a);
    }
  }
  MP.aiPrevArmies = new Set((G.armies || []).map((a) => a.id));
  // Wars: new AI-initiated wars beyond the daily budget are undeclared.
  const newWars = [];
  if (!first && MP.aiPrevMats) {
    for (const w of G.wars || []) {
      if (isAi(w.atk) && !MP.aiPrevMats.ATW[w.atk * 1000 + w.def]) newWars.push(w);
    }
  }
  if (!first) {
    MP.aiStats.days++;
    MP.aiStats.wars += newWars.length;
    if (MP.aiPace) {
      for (const [o, undos] of ordersByNation) {
        for (const undo of undos.slice(3)) { undo(); MP.aiStats.ordersBlocked++; }
      }
      for (const [, list] of newByNation) {
        if (list.length > 1) {
          const keep = list[0];
          for (const extra of list.slice(1)) {
            keep.str += extra.str;
            G.armies = G.armies.filter((x) => x !== extra);
            MP.aiPrevArmies.delete(extra.id);
            MP.aiStats.recruitsMerged++;
          }
        }
      }
      for (const w of newWars.slice(4)) {
        const i = w.atk * 1000 + w.def, j = w.def * 1000 + w.atk;
        G.wars = G.wars.filter((x) => x !== w);
        S.ATW[i] = 0; S.ATW[j] = 0;
        S.NAP[i] = MP.aiPrevMats.NAP[i]; S.NAP[j] = MP.aiPrevMats.NAP[j];
        S.TRD[i] = MP.aiPrevMats.TRD[i]; S.TRD[j] = MP.aiPrevMats.TRD[j];
        S.OP[i] = Math.min(100, (S.OP[i] || 0) + 60);
        S.OP[j] = Math.min(100, (S.OP[j] || 0) + 60);
        MP.aiStats.warsBlocked++;
      }
    }
  }
  MP.aiPrevMats = { ATW: Uint8Array.from(S.ATW), NAP: Uint8Array.from(S.NAP), TRD: Uint8Array.from(S.TRD) };
  // Keep the path map from growing without bound.
  if (MP.aiPrevPaths.size > 4000) {
    const alive = new Set();
    for (const a of G.armies || []) alive.add('a' + a.id);
    for (const s of G.ships || []) alive.add('s' + s.id);
    for (const w of G.wings || []) alive.add('w' + w.id);
    for (const k of [...MP.aiPrevPaths.keys()]) if (!alive.has(k)) MP.aiPrevPaths.delete(k);
  }
}
function hostTick() {
  if (!MP.isHost || !MP.playing || !S.G) return;
  // His panels pause the sim while open (mpause). In multiplayer the world
  // keeps running while the host reads a panel; only event decisions pause it.
  if (S.M && S.M.id !== 'ev' && S.G.mpause) S.G.mpause = false;
  stateSanitySweep();
  // Minor informational events (ally gifts) become toasts, not modals.
  if (S.G.events && S.G.events.some((e) => e.type === 'aid')) {
    for (const e of S.G.events.filter((x) => x.type === 'aid')) toast(`🤝 ${e.title || 'Ally gift received'}`, true);
    S.G.events = S.G.events.filter((e) => e.type !== 'aid');
  }
  aiPaceTick();
  warGuardTick();
  if (S.G.day !== MP.lastEvDay) { MP.lastEvDay = S.G.day; guestEventTick(); }
  takeoverPrecheck();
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
    // Emergency rule suspends the power check in his politics tick; mirror it.
    if (n.emergency) continue;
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

// ---------------- guest events (host-generated) ----------------
// v7 generates every event for G.me only, so guests would never see peace
// offers, calls to arms, story events, or ally gifts, and AI-vs-AI logic
// would settle their wars without consent. The host mirrors his event
// generation per guest seat and ships the queues in the snapshot envelope.
const STORY_IDS = ['protest', 'scandal', 'quake', 'flood', 'oil', 'coup', 'refugee', 'tech', 'elect', 'border', 'trade', 'strike', 'pandemic', 'harvest', 'discovery', 'spy', 'parade', 'crash', 'cyber', 'students', 'star', 'separat', 'drought', 'aid', 'arms', 'tourism', 'cbank', 'debt', 'olympics', 'holiday'];
const warKey = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
function queueEvent(seat, ev) {
  ev.uid = ++MP.evUid;
  ev.day = S.G ? S.G.day : 0;
  const list = seat === MP.seat ? S.G.events : (MP.seatEvents[seat] || (MP.seatEvents[seat] = []));
  const dup = list.some((e) => e.type === ev.type && e.ai === ev.ai && e.from === ev.from && e.ally === ev.ally && e.foe === ev.foe && e.id === ev.id);
  if (dup) return false;
  // Major decisions jump ahead of minor white-peace offers, and a white
  // offer never pushes a major decision out of a full queue.
  const major = ['demand', 'call', 'ally', 'base'].includes(ev.type);
  if (major) {
    const wi = list.findIndex((e) => e.type === 'white');
    if (wi >= 0) list.splice(wi, 0, ev); else list.push(ev);
  } else list.push(ev);
  while (list.length > 6) {
    let i = list.findIndex((e) => e.type === 'story' || e.type === 'aid');
    if (i < 0) i = list.findIndex((e) => e.type === 'white');
    if (i < 0) { if (!major) { list.pop(); break; } i = 0; }
    list.splice(i, 1);
  }
  MP.dirtySnapshot = true;
  return true;
}
function pruneSeatEvents() {
  const G = S.G;
  for (const seatKey of Object.keys(MP.seatEvents)) {
    const seat = +seatKey;
    MP.seatEvents[seat] = (MP.seatEvents[seat] || []).filter((e) => {
      try {
        if (e.type === 'demand' || e.type === 'white') return !!warOf(seat, e.ai);
        if (e.type === 'call') return !!warOf(e.ally, e.foe) && !atWar(seat, e.foe);
        if (e.type === 'ally') return S.NA[e.from] && S.NA[e.from].alive && !allied(seat, e.from);
        if (e.type === 'base') return S.NA[e.from] && S.NA[e.from].alive;
        if (e.type === 'story') return G.day - (e.day || 0) < 90;
        return true;
      } catch (err) { return false; }
    });
  }
}
function guestEventTick() {
  if (!MP.isHost || !MP.playing || !S.G || !MP.room) return;
  const G = S.G, NA = S.NA, P = S.P;
  const humans = humanSeats();
  pruneSeatEvents();
  for (const seat of humans) {
    if (seat === MP.seat) continue;
    const n = NA[seat];
    if (!n || !n.alive || MP.eliminated[seat]) continue;
    const mine = MP.seatEvents[seat] || [];
    // Story events, mirroring his tickEvents cadence (~1 per 21 days).
    MP.evSeenBySeat[seat] = MP.evSeenBySeat[seat] || {};
    if (G.day >= 6 && S.R() <= 1 / 21 && mine.filter((e) => e.type === 'story').length < 2) {
      const pool = [];
      for (const id of STORY_IDS) {
        const d = eventDef(id);
        if (!d) continue;
        if (G.day - (MP.evSeenBySeat[seat][id] || -999) <= 90) continue;
        try { if (d.when(n)) pool.push(d); } catch (e) {}
      }
      if (pool.length) {
        const d = pool[(S.R() * pool.length) | 0];
        const e = { type: 'story', id: d.id };
        try { if (d.init) d.init(n, e); } catch (err) {}
        MP.evSeenBySeat[seat][d.id] = G.day;
        queueEvent(seat, e);
      }
    }
    // Peace offers from AI opponents, mirroring his aiWar human branch.
    for (const w of G.wars) {
      if (w.a !== seat && w.b !== seat) continue;
      const other = w.a === seat ? w.b : w.a;
      if (humans.has(other)) continue; // human opponents use Offer peace
      const key = warKey(w.a, w.b);
      if (MP.warCoolDay[key] !== G.day) { MP.warCoolDay[key] = G.day; w.cool = (w.cool || 0) - 1; }
      const age = G.day - w.start;
      if (w.cool > 0 || age <= 25) continue;
      const sAi = warScoreSafe(w, other);
      if (sAi > 35) {
        const dem = P.filter((p) => p.owner === seat && p.ctrl === other).sort((x, y) => demandCost(y) - demandCost(x));
        let tot = 0; const pick = [];
        for (const p of dem) { const c = demandCost(p); if (tot + c <= sAi) { pick.push(p.id); tot += c; } }
        if (pick.length) { queueEvent(seat, { type: 'demand', ai: other, dem: pick }); w.cool = 45; w.start = G.day - 19; } else w.cool = 15;
      } else if (age > 120 && Math.abs(sAi) < 15 && S.R() < 0.05) {
        queueEvent(seat, { type: 'white', ai: other });
        w.cool = 120;
        w.start = G.day - 19;
      }
      // w.start reset above keeps the war under the AI-vs-AI peace-roll age
      // threshold while the guest decides, so terms cannot be imposed.
    }
    // Ally gifts, mirroring his tickAid player branch.
    if ((MP.aidPlayerOnBySeat[seat] || 0) <= G.day && S.R() < 0.018) {
      const als = NA.filter((a) => a.alive && !a.spare && a.id !== seat && a.al >= 0 && a.al === n.al
        && (MP.aidCd[warKey(a.id, seat)] || 0) <= G.day && a.treasury + armyStr(a.id) > 0);
      if (als.length) {
        const giver = als[(S.R() * als.length) | 0];
        try {
          const ev = tryGift(giver, n, true);
          if (ev) {
            MP.aidCd[warKey(giver.id, seat)] = G.day + 90 + ((S.R() * 40) | 0);
            MP.aidPlayerOnBySeat[seat] = G.day + 55 + ((S.R() * 30) | 0);
            queueEvent(seat, { type: 'aid', title: ev.title, html: ev.html });
          }
        } catch (e) {}
      }
    }
  }
}
function warScoreSafe(w, id) { return id === w.a ? w.s : -w.s; }

// Guards against v7 paths that treat guest nations as AI: imposed peace,
// auto-joined calls to arms, auto-formed alliances, auto-granted air bases.
// Runs on the host every tick and converts each into a proper event.
function warGuardTick() {
  if (!MP.isHost || !MP.playing || !S.G || !MP.room || !S.P) return;
  const G = S.G, NA = S.NA, P = S.P, N = S.N;
  const humans = humanSeats();
  const guestSeats = new Set([...humans].filter((s) => s !== MP.seat));
  const curWars = new Map(G.wars.map((w) => [warKey(w.a, w.b), w]));
  const curOwners = P.map((p) => p.owner);
  const curCtrls = P.map((p) => [p.ctrl, p.occ || 0]);
  const curAl = NA.map((n) => n.al);
  const curHosts = (G.hosts || []).map((h) => ({ ...h }));
  const first = !MP.prevOwners;

  if (!first) {
    // --- wars that ended since last tick ---
    for (const [key, pw] of MP.prevWars) {
      if (curWars.has(key)) continue;
      if (MP.acceptedPeace.has(key)) { MP.acceptedPeace.delete(key); continue; }
      const a = pw.a, b = pw.b;
      if (!guestSeats.has(a) && !guestSeats.has(b)) continue;
      // Who gained land? Owner changes between the two belligerents.
      const gained = [];
      let winner = -1, loser = -1;
      for (let i = 0; i < P.length; i++) {
        if (MP.prevOwners[i] !== curOwners[i] && (MP.prevOwners[i] === a || MP.prevOwners[i] === b) && (curOwners[i] === a || curOwners[i] === b)) {
          gained.push(i); loser = MP.prevOwners[i]; winner = curOwners[i];
        }
      }
      if (loser < 0) { // white peace imposed: the guest side is the one denied a choice
        loser = guestSeats.has(a) ? a : b;
        winner = loser === a ? b : a;
      }
      if (!guestSeats.has(loser)) continue; // guest won land from an AI: stands
      // Repair: restore the war and turn the imposed terms into an offer.
      for (const pid of gained) { try { transferLand(P[pid], loser); } catch (e) {} }
      for (let i = 0; i < P.length; i++) {
        if (P[i].owner === a || P[i].owner === b) { P[i].ctrl = MP.prevCtrls[i][0]; P[i].occ = MP.prevCtrls[i][1]; }
      }
      S.ATW[a * N + b] = 1; S.ATW[b * N + a] = 1;
      S.OP[a * N + b] -= 25; S.OP[b * N + a] -= 25;
      if (NA[loser] && !NA[loser].alive && P.some((p) => p.owner === loser)) NA[loser].alive = true;
      const restored = { ...pw, cool: 45, start: G.day - 19 };
      G.wars.push(restored);
      curWars.set(key, restored);
      const dem = gained.filter((pid) => P[pid].ctrl === winner);
      if (dem.length) queueEvent(loser, { type: 'demand', ai: winner, dem });
      else queueEvent(loser, { type: 'white', ai: winner });
      if (humans.has(winner) && winner !== MP.seat) pushNotice(winner, `${NA[loser].name} is considering peace terms.`, true);
      G.fdirty = true; G.dirty = true;
      MP.dirtySnapshot = true;
    }
    // --- wars that started since last tick ---
    for (const [key, w] of curWars) {
      if (MP.prevWars.has(key)) continue;
      // v7 auto-joins a defender's human ally 40% of the time when the ally
      // is not G.me. Undo that and ask properly instead.
      if (w.called != null && humans.has(w.a) && !MP.callAnswered.has(`${w.a}-${w.called}-${w.b}`)) {
        G.wars = G.wars.filter((x) => x !== w);
        curWars.delete(key);
        S.ATW[w.a * N + w.b] = 0; S.ATW[w.b * N + w.a] = 0;
        S.OP[w.a * N + w.b] += 60; S.OP[w.b * N + w.a] += 60;
        queueEvent(w.a, { type: 'call', ally: w.called, foe: w.b });
        MP.dirtySnapshot = true;
        continue;
      }
      // Call to arms for every human ally of the defender.
      const atk = w.atk != null ? w.atk : w.a, def = w.def != null ? w.def : w.b;
      if (G.day > 3) {
        for (const x of humans) {
          if (x === atk || x === def) continue;
          if (NA[x].al >= 0 && NA[x].al === NA[def].al && !atWar(x, atk) && !allied(x, atk)) {
            queueEvent(x, { type: 'call', ally: def, foe: atk });
          }
        }
      }
    }
    // --- alliances auto-formed with a guest ---
    for (const seat of guestSeats) {
      if (NA[seat].al === MP.prevAl[seat] || NA[seat].al < 0) continue;
      const al = NA[seat].al;
      let inviter = -1;
      for (const m of S.ALS[al].members) {
        if (m === seat) continue;
        if (MP.prevAl[m] !== NA[m].al) { inviter = m; break; }
        if (inviter < 0) inviter = m;
      }
      if (inviter < 0) continue;
      if (MP.allyActs.has(`${seat}-${inviter}`) || MP.allyActs.has(`${inviter}-${seat}`)) continue;
      S.ALS[al].members.delete(seat);
      NA[seat].al = MP.prevAl[seat];
      if (NA[seat].al >= 0 && S.ALS[NA[seat].al]) S.ALS[NA[seat].al].members.add(seat);
      S.OP[seat * N + inviter] -= 20; S.OP[inviter * N + seat] -= 20;
      curAl[seat] = NA[seat].al;
      queueEvent(seat, { type: 'ally', from: inviter });
      MP.dirtySnapshot = true;
    }
    // --- air bases auto-granted on guest territory ---
    const prevHostKeys = new Set(MP.prevHosts.map((h) => `${h.o}:${h.host}:${h.pid}`));
    for (const h of curHosts) {
      const k = `${h.o}:${h.host}:${h.pid}`;
      if (prevHostKeys.has(k)) continue;
      if (!guestSeats.has(h.host) || humans.has(h.o)) continue;
      if (MP.baseActs.has(`${h.o}-${h.host}`)) continue;
      G.hosts = G.hosts.filter((x) => !(x.o === h.o && x.host === h.host && x.pid === h.pid));
      queueEvent(h.host, { type: 'base', from: h.o });
      MP.dirtySnapshot = true;
    }
    // --- AI-style demands generated against the host by a human guest ---
    if (G.events && G.events.some((e) => e.type === 'demand' && guestSeats.has(e.ai) && !e.fromOffer)) {
      G.events = G.events.filter((e) => !(e.type === 'demand' && guestSeats.has(e.ai) && !e.fromOffer));
    }
  }
  MP.prevWars = new Map([...curWars].map(([k, w]) => [k, { ...w }]));
  MP.prevOwners = curOwners;
  MP.prevCtrls = curCtrls;
  MP.prevAl = curAl;
  MP.prevHosts = (G.hosts || []).map((h) => ({ ...h }));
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
  if (env.seatEvents) MP.seatEvents = env.seatEvents;
  if (env.eliminated) MP.eliminated = env.eliminated;
  if (!asHostResume) {
    G.me = MP.seat != null ? MP.seat : G.me;
    G.paused = true;
    G.banned = local.banned;
    // Host-managed events for my seat replace the snapshot's (host) queue;
    // locally generated confirms (war / nuke) stay mine.
    const managed = MP.seat != null && env.seatEvents ? (env.seatEvents[MP.seat] || []) : [];
    // Ally gifts are informational: toast them and acknowledge, no modal.
    for (const e of managed) {
      if (e.type === 'aid' && e.uid != null && !MP.ackedEv.has(e.uid)) {
        MP.ackedEv.add(e.uid);
        toast(`🤝 ${e.title || 'Ally gift received'}`, true);
        relay({ kind: 'act', a: 'evb', v: 'ok', ctx: { ev: JSON.parse(JSON.stringify(e)) } }).catch(() => {});
      }
    }
    const confirms = local.events.filter((e) => e.type === 'warc' || e.type === 'nuke');
    G.events = [...managed.filter((e) => !MP.ackedEv.has(e.uid)), ...confirms];
  }
  // Host resume keeps the snapshot's own events/banned (they are the host's).
  G.phase = 'play';
  G.mpause = false;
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
  // A seat with no portfolio yet starts empty — never with the host's holdings.
  if (G.mk && MP.seat != null) {
    const pf = env.portfolios ? env.portfolios[MP.seat] : null;
    if (pf) { G.mk.hold = { ...pf.hold }; G.mk.paid = { ...pf.paid }; }
    else {
      const zero = {};
      for (const k of Object.keys(G.mk.hold || {})) zero[k] = 0;
      G.mk.hold = { ...zero }; G.mk.paid = { ...zero };
    }
  }
  if (S.M && MP.seat != null) {
    const envDraft = env.drafts ? env.drafts[MP.seat] : null;
    if (envDraft) S.M.draft = { ...envDraft };
    else if (!MP.draftDirty) S.M.draft = undefined;
  }
  paintAll(); paintFront(); updateLabels();
  hudUpdate(); selUpdate(); checkEvents();
  if (S.M) { try { renderModal(); } catch (e) { console.error(e); } }
  // Replay world news the host generated (tracked against the host's own
  // news length, so guest-local news cannot skew the offset).
  const hostNews = d.G.news || [];
  if (hostNews.length > MP.hostNewsCount) {
    for (const item of hostNews.slice(MP.hostNewsCount).slice(-5)) news(item);
  }
  G.news = hostNews.slice();
  MP.hostNewsCount = hostNews.length;
  MP.lastNewsCount = hostNews.length;
  diffToasts(prevSummary, summarize());
  // Action result toasts for my orders (matched by seat, never by player id).
  for (const r of env.results || []) {
    if (r.seat !== MP.seat || MP.shownResults.has(r.seq)) continue;
    MP.shownResults.add(r.seq);
    for (const t of r.toasts || []) toast(t, r.ok);
  }
  for (const nt of env.notices || []) {
    if (nt.seat !== MP.seat || MP.shownNotices.has(nt.id)) continue;
    MP.shownNotices.add(nt.id);
    toast(nt.text, nt.ok);
  }
  // Late joiners spectate until they pick: open the picker for them.
  if (!asHostResume && MP.spectator && MP.seat == null && !MP.pickerShown) {
    MP.pickerShown = true;
    openSeatPicker();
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
  for (const [id, at, p, path, hp, cargo, strikeCd, fight] of m.ships || []) {
    const s = sm.get(id); if (!s) continue;
    s.at = at; s.p = p; s.path = path; s.hp = hp;
    if (cargo !== undefined) s.cargo = cargo;
    if (strikeCd !== undefined) s.strikeCd = strikeCd;
    if (fight !== undefined) s.fight = fight;
  }
  const wm = byId(G.wings);
  for (const [id, x, y, mission, cd, str, base, arrived, max] of m.wings || []) {
    const w = wm.get(id); if (!w) continue;
    w.x = x; w.y = y; w.mission = mission; w.cd = cd; w.str = str; w.base = base;
    if (arrived !== undefined) w.arrived = !!arrived;
    if (max !== undefined) w.max = max;
  }
  G.msl = m.msl || [];
}
let lastMoveT = performance.now();
function guestMoveLoop(nowMs) {
  requestAnimationFrame(guestMoveLoop);
  const dt = Math.min(0.1, (nowMs - lastMoveT) / 1000);
  lastMoveT = nowMs;
  if (!MP.playing || MP.isHost || !S.G || S.G.phase !== 'play' || MP.hostPaused) return;
  const dd = dt * (S.G.speed || 1) / 8; // Nicholas 2026-12-04: time runs slower (1 day ≈ 8s at 1x)
  // Missiles come from the host's movement packets; simulating impacts
  // locally would show ghost damage the next snapshot has to undo.
  moveArmies(dd); moveShips(dd); moveWings(dd);
  S.G.tod = ((S.G.tod || 0) + dd) % 1;
}

// ---------------- actions: capture, relay, host execution ----------------
const LOCAL_ACTS = new Set(['x', 'tab', 'help', 'dip', 'info', 'showc', 'selship', 'selwing', 'wtype', 'desel', 'selhere', 'allhere', 'mksel', 'cat', 'tech', 'ideo', 'port', 'more', 'snd', 'terrmap', 'buildhere', 'buildback', 'cucol', 'cupat', 'cufc', 'cureset', 'save', 'evshow', 'nukeask', 'mslmode', 'basemode', 'showbase', 'pickn', 'sugsave', 'sugdel']);
// Acts a guest may never execute on the host, even with a crafted request.
const REMOTE_BLOCKED = new Set([...LOCAL_ACTS, 'new', 'load']);
const MANAGED_EV_TYPES = new Set(['story', 'demand', 'white', 'call', 'ally', 'base']);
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
function applyCtx(ctx, seat) {
  const G = S.G;
  if (!ctx) { S.M = null; return; }
  G.sel = typeof ctx.sel === 'number' && Number.isInteger(ctx.sel) && S.P && S.P[ctx.sel] ? ctx.sel : null;
  // Guest-supplied selections are honoured only for the guest's own units.
  G.selA = (ctx.selA || []).map((id) => G.armies.find((a) => a.id === id && a.o === seat)).filter(Boolean);
  if (!G.selA.length) G.selA = null;
  G.selShip = ctx.selShip != null ? (G.ships || []).find((s) => s.id === ctx.selShip && s.o === seat) || null : null;
  G.dipN = ctx.dipN;
  G.mode = ctx.mode || null;
  if (G.mode && G.mode.k === 'wing' && !(G.wings || []).some((w) => w.id === G.mode.w && w.o === seat)) G.mode = null;
  G.pendingWar = ctx.pendingWar || null;
  S.M = ctx.M ? { ...ctx.M } : null;
  // Custom-nation names flow into v7 toasts/news (innerHTML): strip markup.
  if (S.M && S.M.cu && typeof S.M.cu.name === 'string') {
    S.M.cu = { ...S.M.cu, name: S.M.cu.name.replace(/[<>&"']/g, '').slice(0, 28) };
  }
  if (ctx.ev) S.M = { id: 'ev', tab: null, ev: { e: ctx.ev } };
}
// Diplomacy between two human seats becomes an offer event for the target,
// never an AI dice roll. Returns a result object when intercepted.
function humanDiploIntercept(seat, a, v) {
  const G = S.G, NA = S.NA;
  const humans = humanSeats();
  const target = +v;
  if (!Number.isInteger(target) || !NA[target]) return null;
  if (a === 'ally' && humans.has(target) && target !== seat) {
    if (atWar(seat, target) || allied(seat, target)) return { ok: false, toasts: ['Not possible right now.'] };
    if (NA[seat].pp < 40) return { ok: false, toasts: ['Not enough political power.'] };
    NA[seat].pp -= 40;
    queueEvent(target, { type: 'ally', from: seat });
    return { ok: true, toasts: [`Alliance offer sent to ${NA[target].name}.`] };
  }
  if (a === 'askbase' && humans.has(target) && target !== seat) {
    if (NA[seat].pp < BASE_PP) return { ok: false, toasts: [`Needs ${BASE_PP} PP.`] };
    NA[seat].pp -= BASE_PP;
    queueEvent(target, { type: 'base', from: seat });
    return { ok: true, toasts: [`Air base request sent to ${NA[target].name}.`] };
  }
  if (a === 'offerp' && humans.has(target) && target !== seat) {
    const w = warOf(seat, target);
    if (!w) return { ok: false, toasts: ['You are not at war with them.'] };
    const dem = S.P.filter((p) => p.owner === target && p.ctrl === seat).map((p) => p.id);
    const ev = dem.length ? { type: 'demand', ai: seat, dem } : { type: 'white', ai: seat };
    if (target === MP.seat) ev.fromOffer = true;
    queueEvent(target, ev);
    return { ok: true, toasts: [`Peace offer sent to ${NA[target].name}.`] };
  }
  return null;
}
function toastTexts() {
  const box = $('#toasts');
  return box ? [...box.children].map((e) => e.textContent) : [];
}
// Strict shape checks for guest orders. An invalid province id reaching
// v7's findPath loops forever (prev[badId] is undefined, never < 0), which
// froze a live host at day 85 — every id is validated before any v7 call.
const validPid = (x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && S.P && x < S.P.length;
const validNation = (x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && S.NA && x < S.NA.length;
const SLIDER_KEYS = new Set(['tax', 'intr', 'def', 'edu', 'soc', 'infra', 'emp']);
function executeRemote(rec) {
  const G = S.G;
  if (!G || G.phase !== 'play') return { ok: false, toasts: [] };
  const seat = rec.seat;
  const act = rec.action || {};
  if (seat == null || !S.NA[seat]) return { ok: false, toasts: ['That order could not be carried out.'] };
  if (!S.NA[seat].alive) return { ok: false, toasts: ['Your nation has fallen — pick a new country.'] };
  const saved = {
    me: G.me, sel: G.sel, selA: G.selA, selShip: G.selShip, mode: G.mode, dipN: G.dipN,
    pendingWar: G.pendingWar, M: S.M, mpause: G.mpause, paused: G.paused,
    events: (G.events || []).slice(), au: AU.on,
  };
  const box = $('#toasts');
  const beforeEls = new Set(box ? [...box.children] : []);
  AU.on = false;
  let ok = true;
  let intercepted = null;
  try {
    G.me = seat;
    if (G.mk) {
      const pf = MP.portfolios[seat];
      if (pf) { G.mk.hold = { ...pf.hold }; G.mk.paid = { ...pf.paid }; }
      else {
        const zero = {};
        for (const k of Object.keys(G.mk.hold || {})) zero[k] = 0;
        G.mk.hold = { ...zero }; G.mk.paid = { ...zero };
      }
    }
    applyCtx(act.ctx, seat);
    if (act.kind === 'act') {
      const a = act.a, v = act.v;
      if (typeof a !== 'string' || a.length > 32 || REMOTE_BLOCKED.has(a)) {
        return { ok: false, toasts: ['That order is not available in multiplayer.'] };
      }
      if (v != null && typeof v !== 'string' && typeof v !== 'number') return { ok: false, toasts: ['That order could not be carried out.'] };
      if (typeof v === 'string' && v.length > 64) return { ok: false, toasts: ['That order could not be carried out.'] };
      if (typeof v === 'number' && !Number.isFinite(v)) return { ok: false, toasts: ['That order could not be carried out.'] };
      if ((a === 'ninvade' || a === 'pushhere' || a === 'mslhere' || a === 'basehere') && !validPid(Number(v))) return { ok: false, toasts: ['That order could not be carried out.'] };
      const vn = Number(v);
      if (a === 'rec' && !(v != null && v !== '' && Number.isFinite(vn) && vn >= 1 && vn <= 100)) return { ok: false, toasts: ['That order could not be carried out.'] };
      if ((a === 'reccap' || a === 'bmsl') && !(v != null && v !== '' && Number.isFinite(vn) && vn >= 1 && vn <= 1000)) return { ok: false, toasts: ['That order could not be carried out.'] };
      intercepted = humanDiploIntercept(seat, a, v);
      if (!intercepted && a === 'evb') intercepted = remoteEvb(seat, act);
      if (!intercepted && a === 'wrecall') {
        const w = (G.wings || []).find((x) => x.id === +v);
        if (!w || w.o !== seat) intercepted = { ok: false, toasts: ['That wing is not yours.'] };
      }
      if (!intercepted) {
        if (a === 'ally') MP.allyActs.add(`${seat}-${+v}`);
        actAll(a, v, null);
        if (a === 'undraft') delete MP.drafts[seat];
      }
    } else if (act.kind === 'slider') {
      if (!SLIDER_KEYS.has(act.k) || typeof act.v !== 'number' || !Number.isFinite(act.v) || act.v < -100 || act.v > 300) return { ok: false, toasts: ['That order could not be carried out.'] };
      S.M = { id: 'eco', draft: (act.ctx && act.ctx.M && act.ctx.M.draft) || {} };
      sliderCommit(act.k, act.v);
    } else if (act.kind === 'armyMove') {
      ok = false;
      if (!validPid(act.pid)) return { ok: false, toasts: ['That order could not be carried out.'] };
      const ids = Array.isArray(act.armyIds) ? act.armyIds.filter((id) => Number.isInteger(id)).slice(0, 50) : [];
      for (const id of ids) {
        const a = G.armies.find((x) => x.id === id && x.o === seat);
        if (a && orderMove(a, act.pid)) ok = true;
      }
    } else if (act.kind === 'shipOrder') {
      ok = false;
      if (!validPid(act.pid) || !Number.isInteger(act.shipId)) return { ok: false, toasts: ['That order could not be carried out.'] };
      const s = (G.ships || []).find((x) => x.id === act.shipId && x.o === seat);
      if (s) ok = (s.type === 'carrier' && carrierStrike(s, act.pid)) || orderShip(s, act.pid);
    } else if (act.kind === 'modeTap') {
      const mode = act.mode || {};
      if (!validPid(act.pid)) return { ok: false, toasts: ['That order could not be carried out.'] };
      if (mode.k === 'wing') {
        if (!Number.isInteger(mode.w)) return { ok: false, toasts: ['That order could not be carried out.'] };
        const w = (G.wings || []).find((x) => x.id === mode.w);
        if (!w || w.o !== seat) return { ok: false, toasts: ['That wing is not yours.'] };
      }
      if (!['wing', 'msl', 'base'].includes(mode.k)) return { ok: false, toasts: ['That order could not be carried out.'] };
      G.mode = mode;
      modeTap(act.pid);
    } else {
      return { ok: false, toasts: ['That order could not be carried out.'] };
    }
    if (intercepted) return intercepted;
    if (G.mk) MP.portfolios[seat] = { hold: { ...G.mk.hold }, paid: { ...G.mk.paid } };
    if (S.M && S.M.draft && Object.keys(S.M.draft).length) MP.drafts[seat] = { ...S.M.draft };
    if (act.kind === 'act' && act.a === 'undraft') delete MP.drafts[seat];
    const fresh = box ? [...box.children].filter((el) => !beforeEls.has(el)) : [];
    const toasts = fresh.map((el) => el.textContent);
    if (fresh.length) ok = !fresh.some((el) => !el.classList.contains('good'));
    return { ok, toasts };
  } catch (e) {
    console.error('remote action failed', e);
    return { ok: false, toasts: ['That order could not be carried out.'] };
  } finally {
    // Events v7 pushed while acting as the guest belong to the guest's
    // queue; events queueEvent placed here (uid set) were already routed to
    // the host and stay. The host's own queue is then re-validated as host.
    const pushed = (G.events || []).filter((e) => !(saved.events || []).includes(e));
    G.events = saved.events;
    for (const e of pushed) {
      if (e.uid != null) { G.events.push(e); continue; }
      if (MANAGED_EV_TYPES.has(e.type) || e.type === 'aid') queueEvent(seat, e);
    }
    G.me = saved.me; G.sel = saved.sel; G.selA = saved.selA; G.selShip = saved.selShip;
    G.mode = saved.mode; G.dipN = saved.dipN; G.pendingWar = saved.pendingWar;
    S.M = saved.M; G.mpause = saved.mpause; G.paused = saved.paused;
    if (G.mk && MP.portfolios[MP.seat]) { G.mk.hold = { ...MP.portfolios[MP.seat].hold }; G.mk.paid = { ...MP.portfolios[MP.seat].paid }; }
    AU.on = saved.au;
    if (box) for (const el of [...box.children]) if (!beforeEls.has(el)) el.remove();
    checkEvents();
    hudUpdate(); selUpdate(); if (S.M) { try { renderModal(); } catch (e) {} }
  }
}
// Guest event-button answers. Managed events must still be open for that
// seat; war/nuke confirms are generated locally by the guest's own UI.
function remoteEvb(seat, act) {
  const G = S.G;
  const ev = act.ctx && act.ctx.ev;
  const v = act.v;
  if (!ev || typeof ev.type !== 'string') return { ok: false, toasts: ['That offer is no longer open.'] };
  if (ev.type === 'aid') {
    const list = MP.seatEvents[seat] || [];
    MP.seatEvents[seat] = list.filter((e) => e.uid !== ev.uid);
    return { ok: true, toasts: [] };
  }
  if (MANAGED_EV_TYPES.has(ev.type)) {
    const list = MP.seatEvents[seat] || [];
    const open = list.find((e) => e.uid === ev.uid && e.type === ev.type);
    if (!open) return { ok: false, toasts: ['That offer is no longer open.'] };
    MP.seatEvents[seat] = list.filter((e) => e !== open);
    if (open.type === 'demand') {
      const w = warOf(seat, open.ai);
      // Cede only provinces the demander still holds; if none remain, the
      // terms have collapsed.
      open.dem = (open.dem || []).filter((pid) => S.P[pid] && S.P[pid].ctrl === open.ai && S.P[pid].owner === seat);
      if (!w || !open.dem.length) return { ok: false, toasts: ['Those peace terms are no longer valid.'] };
      if (v === 'yes') MP.acceptedPeace.add(warKey(seat, open.ai));
    }
    if (open.type === 'white') {
      if (!warOf(seat, open.ai)) return { ok: false, toasts: ['That offer is no longer open.'] };
      if (v === 'yes') MP.acceptedPeace.add(warKey(seat, open.ai));
    }
    if (open.type === 'call') {
      if (!warOf(open.ally, open.foe) || atWar(seat, open.foe)) return { ok: false, toasts: ['That call to arms has passed.'] };
      if (v === 'yes') MP.callAnswered.add(`${seat}-${open.ally}-${open.foe}`);
    }
    if (open.type === 'ally' && v === 'yes') MP.allyActs.add(`${seat}-${open.from}`);
    if (open.type === 'base' && v === 'yes') MP.baseActs.add(`${open.from}-${seat}`);
    S.M = { id: 'ev', tab: null, ev: { e: open } };
    actAll('evb', v, null);
    return { ok: true, toasts: [] };
  }
  if (ev.type === 'warc' && v === 'yes') {
    if (!validNation(ev.target) || ev.target === seat) return { ok: false, toasts: ['That order could not be carried out.'] };
    actAll('evb', v, null); return { ok: true, toasts: [] };
  }
  if (ev.type === 'nuke' && v === 'yes') {
    if (!validNation(ev.target) || ev.target === seat) return { ok: false, toasts: ['That order could not be carried out.'] };
    actAll('evb', v, null); return { ok: true, toasts: [] };
  }
  return { ok: false, toasts: ['That offer is no longer open.'] };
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
  // Popup management: one event modal at a time, with a short cooldown
  // between them so decisions arrive at a human pace. The clock keeps
  // running while events wait behind the pill.
  if (a === 'evshow' && Date.now() < MP.evCooldownUntil) {
    e.stopPropagation(); e.preventDefault();
    const waiting = (S.G && S.G.events ? S.G.events.length : 0);
    toast(`Next event in ${Math.max(1, Math.ceil((MP.evCooldownUntil - Date.now()) / 1000))}s — ${waiting} waiting.`);
    return;
  }
  if (a === 'evb') MP.evCooldownUntil = Date.now() + 4000;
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
    // Human-to-human diplomacy becomes an offer event for the target.
    const diplo = humanDiploIntercept(MP.seat, a, v);
    if (diplo) { e.stopPropagation(); e.preventDefault(); toast(diplo.toasts[0], diplo.ok); return; }
    if (a === 'ally') MP.allyActs.add(`${MP.seat}-${+v}`);
    if (a === 'evb' && S.M && S.M.ev && S.M.ev.e) {
      const e2 = S.M.ev.e;
      if (e2.type === 'call' && v === 'yes') MP.callAnswered.add(`${MP.seat}-${e2.ally}-${e2.foe}`);
      if ((e2.type === 'demand' || e2.type === 'white') && v === 'yes') MP.acceptedPeace.add(warKey(MP.seat, e2.ai));
      if (e2.type === 'ally' && v === 'yes') MP.allyActs.add(`${MP.seat}-${e2.from}`);
      if (e2.type === 'base' && v === 'yes') MP.baseActs.add(`${e2.from}-${MP.seat}`);
    }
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
    if (!ev || (ev.type === 'warc' && v !== 'yes') || ev.type === 'end' || ev.type === 'world' || ev.type === 'takeover') return;
    e.stopPropagation(); e.preventDefault();
    const ctx = captureCtx();
    if (ev.uid != null) MP.ackedEv.add(ev.uid);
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
    MP.draftDirty = false;
    relay({ kind: 'slider', k: t.dataset.s, v: +t.value, ctx: captureCtx() });
  }
}, true);
document.addEventListener('input', (e) => {
  if (e.target && e.target.dataset && e.target.dataset.s) MP.draftDirty = true;
}, true);

document.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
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
// Only canvas taps are map orders. A tap that starts on UI (buttons, sheets,
// panels) must reach the UI, never become an army move behind it.
function isUiTarget(e) {
  const t = e.target;
  if (!t || !t.closest) return true;
  if (t.id === 'cv') return false;
  return !!t.closest('[data-a],[data-m],[data-sp],button,select,input,#sel,#nav,#bar,#mp-bar,#mp-lobby,.modal,#modal,#toasts');
}
document.addEventListener('touchstart', (e) => { if (isUiTarget(e)) return; for (const t of e.changedTouches) tapDown('t' + t.identifier, t.identifier, t.clientX, t.clientY); }, { capture: true, passive: true });
document.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) tapMove('t' + t.identifier, t.clientX, t.clientY); }, { capture: true, passive: true });
document.addEventListener('touchend', (e) => { for (const t of e.changedTouches) tapUp('t' + t.identifier, t.clientX, t.clientY, e); }, { capture: true, passive: false });
document.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) tapPtrs.delete('t' + t.identifier); }, { capture: true, passive: true });
document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' || isUiTarget(e)) return; tapDown('p' + e.pointerId, e.pointerId, e.clientX, e.clientY); }, true);
document.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; tapMove('p' + e.pointerId, e.clientX, e.clientY); }, true);
document.addEventListener('pointerup', (e) => {
  if (MP.isHost && MP.playing && S.G && S.G.mode) MP.dirtySnapshot = true;
  if (e.pointerType === 'touch') return; tapUp('p' + e.pointerId, e.clientX, e.clientY, e);
}, true);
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
      if (d.room.players.some((p) => p.you)) {
        MP.name = saved.name || MP.name;
        enterRoom(saved.code, saved.playerId, d.room);
        return;
      }
      clearSession();
    }
  } catch (e) { clearSession(); }
}
bootMp().catch((e) => console.error(e));
