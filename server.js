// Grand Command v7 multiplayer server.
// Serves Nicholas's v7 game files unchanged, injects /mp.js at serve time,
// and provides rooms, Quick Match, snapshot storage, and an action queue.
// Polling only; no dependencies. Host-authoritative: the host player's
// browser runs the v7 simulation exactly as written.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8;
const HOST_TIMEOUT_MS = 20000;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const rooms = new Map(); // code -> room
const STORE = path.join(ROOT, 'rooms-store.json');
const MAX_ROOMS = 300;
const ACTION_KINDS = new Set(['act', 'armyMove', 'shipOrder', 'modeTap', 'slider']);
const ACTION_RATE_MAX = 25; // per player per window
const ACTION_RATE_WINDOW_MS = 10000;
const actionRate = new Map(); // roomCode:playerId -> [timestamps]
let NATION_COUNT = 173;
try {
  const world = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'world.json'), 'utf8'));
  const list = Array.isArray(world) ? world : (world.nations || world.NA || world.countries);
  if (Array.isArray(list) && list.length) NATION_COUNT = list.length;
} catch (e) { /* keep fallback */ }
// Province ids are generated client-side; the server enforces shape and a
// generous bound, the host enforces the exact map bound before any v7 call.
const MAX_PID = 20000;
const SLIDER_KEYS = new Set(['tax', 'intr', 'def', 'edu', 'soc', 'infra', 'emp']);
const isPid = (x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= MAX_PID;
function validActionShape(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  if (a.ctx != null && (typeof a.ctx !== 'object' || Array.isArray(a.ctx))) return false;
  switch (a.kind) {
    case 'armyMove':
      return isPid(a.pid) && Array.isArray(a.armyIds) && a.armyIds.length <= 50 && a.armyIds.every((id) => Number.isInteger(id) && id >= 0);
    case 'shipOrder':
      return isPid(a.pid) && Number.isInteger(a.shipId) && a.shipId >= 0;
    case 'modeTap': {
      if (!isPid(a.pid) || !a.mode || typeof a.mode !== 'object') return false;
      if (!['wing', 'msl', 'base'].includes(a.mode.k)) return false;
      if (a.mode.k === 'wing' && !(Number.isInteger(a.mode.w) && a.mode.w >= 0)) return false;
      return true;
    }
    case 'slider':
      return SLIDER_KEYS.has(a.k) && typeof a.v === 'number' && Number.isFinite(a.v) && a.v >= -100 && a.v <= 300;
    case 'act': {
      if (typeof a.a !== 'string' || !a.a || a.a.length > 32) return false;
      const v = a.v;
      if (v == null) return true;
      if (typeof v === 'number') return Number.isFinite(v);
      if (typeof v === 'string') return v.length <= 64;
      return false;
    }
    default:
      return false;
  }
}
function persistRooms() {
  try {
    const tmp = STORE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify([...rooms.values()]));
    fs.renameSync(tmp, STORE);
  } catch (e) { console.error('persist failed', e.message); }
}
let persistTimer = null;
function schedulePersist() { if (persistTimer) return; persistTimer = setTimeout(() => { persistTimer = null; persistRooms(); }, 500); }
try {
  if (fs.existsSync(STORE)) {
    for (const room of JSON.parse(fs.readFileSync(STORE, 'utf8'))) {
      if (!room || !room.code || !Array.isArray(room.players)) continue;
      // Restored players count as disconnected until they poll again, so a
      // same-name rejoin can reclaim the seat right after a restart.
      for (const p of room.players) p.lastSeen = 0;
      room.actions = Array.isArray(room.actions) ? room.actions : [];
      room.chat = Array.isArray(room.chat) ? room.chat : [];
      room.chatSeq = Number(room.chatSeq) || room.chat.length;
      rooms.set(room.code, room);
    }
    console.log('restored', rooms.size, 'rooms from store');
  }
} catch (e) { console.error('restore failed', e.message); }
const queue = []; // {ticketId, name, at, matchedCode, playerId, host}
let queueTimer = null;
let soloTimer = null;

const now = () => Date.now();
const uid = () => crypto.randomUUID();
function roomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c = '';
  do {
    c = Array.from({ length: 6 }, () => chars[crypto.randomInt(chars.length)]).join('');
  } while (rooms.has(c));
  return c;
}
function makeRoom(hostName, fromQuickMatch) {
  const code = roomCode();
  const host = { id: uid(), name: cleanName(hostName), seat: null, host: true, lastSeen: now(), joinedAt: now() };
  const room = {
    code,
    seed: crypto.randomInt(1, 2 ** 31 - 1),
    phase: 'lobby', // lobby -> playing -> ended
    fromQuickMatch: !!fromQuickMatch,
    hostId: host.id,
    players: [host],
    seatVersion: 0,
    snapshot: null, // {seq, day, data (string), envelope}
    snapshotSeq: 0,
    moves: null,
    movesSeq: 0,
    actions: [], // {seq, playerId, seat, action, at, result}
    actionSeq: 0,
    chat: [], // {seq, at, from, name, seat, to, toName, text}
    chatSeq: 0,
    createdAt: now(),
    lastActivity: now(),
    startedAt: null,
  };
  rooms.set(code, room);
  schedulePersist();
  return { room, host };
}
function cleanName(n) {
  const s = String(n || 'Commander').trim().slice(0, 24);
  return s || 'Commander';
}
// Player ids are bearer credentials: they are never broadcast. Each viewer
// sees only their own `you` flag and `youAreHost`.
function publicRoom(room, forPlayerId) {
  return {
    code: room.code,
    seed: room.seed,
    phase: room.phase,
    fromQuickMatch: room.fromQuickMatch,
    youAreHost: forPlayerId === room.hostId,
    players: room.players.map((p) => ({
      name: p.name, seat: p.seat, host: p.id === room.hostId,
      you: p.id === forPlayerId,
      connected: now() - p.lastSeen < 15000,
    })),
    seatVersion: room.seatVersion,
    snapshotSeq: room.snapshotSeq,
    movesSeq: room.movesSeq,
    actionSeq: room.actionSeq,
    startedAt: room.startedAt,
  };
}
function getPlayer(room, playerId) {
  return room.players.find((p) => p.id === playerId) || null;
}
function touch(room, player) {
  room.lastActivity = now();
  if (player) player.lastSeen = now();
}
// Prefer a seated, recently-seen player: a spectator host has no nation to run.
function pickHostCandidate(room, excludeId) {
  const fresh = room.players
    .filter((p) => p.id !== excludeId && now() - p.lastSeen < 10000)
    .sort((a, b) => a.joinedAt - b.joinedAt);
  const seated = fresh.find((p) => p.seat != null);
  if (seated) return seated;
  if (!room.players.some((p) => p.seat != null)) return fresh[0] || null;
  return null;
}
function setHost(room, player) {
  room.hostId = player.id;
  room.players.forEach((p) => { p.host = p.id === room.hostId; });
  room.lastActivity = now();
  schedulePersist();
}
// Promote a new host if the current host has gone quiet during play.
function maybePromoteHost(room) {
  const host = getPlayer(room, room.hostId);
  if (host && now() - host.lastSeen < HOST_TIMEOUT_MS) return;
  const candidate = pickHostCandidate(room, room.hostId);
  if (!candidate) return;
  setHost(room, candidate);
}
function seatTaken(room, seat, exceptPlayerId) {
  return room.players.some((p) => p.id !== exceptPlayerId && p.seat === seat);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function readBody(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > limit) { settled = true; reject(httpError(413, 'Request too large.')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) { return reject(httpError(400, 'Bad JSON.')); }
      // Handlers expect an object; null/scalars/arrays become {}.
      resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
    });
    req.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
  });
}
function rateLimited(room, player) {
  const key = room.code + ':' + player.id;
  const t = now();
  const arr = (actionRate.get(key) || []).filter((x) => t - x < ACTION_RATE_WINDOW_MS);
  arr.push(t);
  actionRate.set(key, arr);
  return arr.length > ACTION_RATE_MAX;
}

// ---------- matchmaking ----------
function scheduleQueue() {
  // Count only unmatched tickets: matched ones stay for status polling and
  // must not make every later solo queuer match instantly.
  const waiting = queue.filter((q) => !q.matchedCode).length;
  if (waiting >= 2 && !queueTimer) {
    queueTimer = setTimeout(() => { queueTimer = null; formMatch(); }, 3000);
  }
  if (waiting === 1 && !soloTimer) {
    soloTimer = setTimeout(() => { soloTimer = null; formMatch(); }, 20000);
  }
  if (waiting === 0) {
    if (queueTimer) { clearTimeout(queueTimer); queueTimer = null; }
    if (soloTimer) { clearTimeout(soloTimer); soloTimer = null; }
  }
  // Sweep matched tickets whose room is gone so the queue cannot grow forever.
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].matchedCode && !rooms.has(queue[i].matchedCode)) queue.splice(i, 1);
  }
}
function formMatch() {
  const waiting = queue.filter((q) => !q.matchedCode);
  if (!waiting.length) return;
  const group = waiting.slice(0, MAX_PLAYERS);
  const { room, host } = makeRoom(group[0].name, true);
  group[0].matchedCode = room.code;
  group[0].playerId = host.id;
  group[0].host = true;
  for (let i = 1; i < group.length; i++) {
    const p = { id: uid(), name: group[i].name, seat: null, host: false, lastSeen: now(), joinedAt: now() };
    room.players.push(p);
    group[i].matchedCode = room.code;
    group[i].playerId = p.id;
    group[i].host = false;
  }
  room.lastActivity = now();
  scheduleQueue();
}

// ---------- API ----------
async function api(req, res, parts, query) {
  const method = req.method;
  // GET /api/rooms/public — open games list (Nicholas, 2026-12-04: matches are
  // not password protected; anyone can see and join an already-made game)
  if (method === 'GET' && parts[1] === 'rooms' && parts[2] === 'public') {
    const list = [...rooms.values()].map((room) => {
      const host = room.players.find((p) => p.host);
      return {
        code: room.code,
        phase: room.phase,
        host: host ? host.name : '—',
        players: room.players.filter((p) => p.connected !== false).length,
        seated: room.players.filter((p) => p.seat != null).length,
        maxPlayers: 8,
        day: room.snapshot ? room.snapshot.day : null,
      };
    }).sort((a, b) => (a.phase === 'lobby' ? 0 : 1) - (b.phase === 'lobby' ? 0 : 1));
    return sendJson(res, 200, { rooms: list });
  }
  // POST /api/rooms
  if (method === 'POST' && parts[1] === 'rooms' && parts.length === 2) {
    const b = await readBody(req);
    if (rooms.size >= MAX_ROOMS) return sendJson(res, 503, { error: 'Too many rooms right now. Try again shortly.' });
    const { room, host } = makeRoom(b.name, false);
    return sendJson(res, 201, { code: room.code, playerId: host.id, room: publicRoom(room, host.id) });
  }
  // matchmaking
  if (parts[1] === 'matchmaking') {
    if (method === 'POST' && parts[2] === 'join') {
      const b = await readBody(req);
      const name = cleanName(b.name);
      // One ticket per name: a duplicate join returns the existing ticket
      // instead of matching a player against themselves.
      const existing = queue.find((q) => q.name.toLowerCase() === name.toLowerCase());
      if (existing) return sendJson(res, 200, { ticketId: existing.ticketId, waiting: queue.filter((q) => !q.matchedCode).length });
      const ticket = { ticketId: uid(), name, at: now(), matchedCode: null, playerId: null, host: false };
      queue.push(ticket);
      scheduleQueue();
      return sendJson(res, 201, { ticketId: ticket.ticketId, waiting: queue.filter((q) => !q.matchedCode).length });
    }
    if (method === 'GET' && parts[2] === 'status') {
      const t = queue.find((q) => q.ticketId === query.get('ticketId'));
      if (!t) return sendJson(res, 404, { error: 'Ticket not found. Rejoin the queue.' });
      if (t.matchedCode) {
        const room = rooms.get(t.matchedCode);
        if (!room) { queue.splice(queue.indexOf(t), 1); return sendJson(res, 404, { error: 'That match expired. Rejoin the queue.' }); }
        return sendJson(res, 200, { matched: true, code: t.matchedCode, playerId: t.playerId, host: t.host, room: publicRoom(room, t.playerId) });
      }
      const waiting = queue.filter((q) => !q.matchedCode);
      return sendJson(res, 200, { matched: false, position: waiting.indexOf(t) + 1, waiting: waiting.length });
    }
    if (method === 'POST' && parts[2] === 'leave') {
      const b = await readBody(req);
      const i = queue.findIndex((q) => q.ticketId === b.ticketId);
      if (i >= 0 && !queue[i].matchedCode) queue.splice(i, 1);
      scheduleQueue();
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found.' });
  }
  // room-scoped
  if (parts[1] === 'rooms' && parts[2]) {
    const room = rooms.get(String(parts[2]).toUpperCase());
    if (!room) return sendJson(res, 404, { error: 'Room not found. Check the code.' });
    maybePromoteHost(room);
    const sub = parts[3];

    if (method === 'POST' && sub === 'join') {
      const b = await readBody(req);
      const name = cleanName(b.name);
      // Reclaim rules: presenting your own playerId always reclaims; a
      // same-name reclaim works only once that player has gone quiet, so a
      // second person cannot steal a connected player's seat by name alone.
      const byId = b.playerId ? getPlayer(room, b.playerId) : null;
      if (byId) { touch(room, byId); return sendJson(res, 200, { code: room.code, playerId: byId.id, room: publicRoom(room, byId.id) }); }
      const existing = room.players.find((pl) => pl.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        if (now() - existing.lastSeen < 15000) return sendJson(res, 409, { error: 'That name is already playing in this room. Wait a few seconds and retry, or pick another name.' });
        touch(room, existing);
        return sendJson(res, 200, { code: room.code, playerId: existing.id, room: publicRoom(room, existing.id) });
      }
      if (room.players.length >= MAX_PLAYERS) return sendJson(res, 409, { error: 'Room is full (8 players).' });
      const p = { id: uid(), name, seat: null, host: false, lastSeen: now(), joinedAt: now() };
      room.players.push(p);
      touch(room, p);
      schedulePersist();
      return sendJson(res, 201, { code: room.code, playerId: p.id, room: publicRoom(room, p.id) });
    }
    if (method === 'GET' && sub === 'state') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      touch(room, p);
      return sendJson(res, 200, { room: publicRoom(room, pid) });
    }
    if (method === 'POST' && sub === 'heartbeat') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      touch(room, p);
      maybePromoteHost(room);
      return sendJson(res, 200, { room: publicRoom(room, p.id) });
    }
    if (method === 'POST' && sub === 'seat') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      const seat = b.seat == null ? null : Number(b.seat);
      if (seat != null && (!Number.isInteger(seat) || seat < 0 || seat >= NATION_COUNT)) return sendJson(res, 400, { error: 'Bad country.' });
      if (seat != null && seatTaken(room, seat, p.id)) return sendJson(res, 409, { error: 'Another player already rules that country.' });
      // Mid-game seat hopping is not allowed: a seated player may change
      // country only when their nation was eliminated (host-reported).
      if (room.phase === 'playing' && p.seat != null && seat !== p.seat) {
        const elim = room.eliminatedSeats || {};
        if (!elim[p.seat]) return sendJson(res, 409, { error: 'You already rule a country. Seat changes open when your nation falls.' });
      }
      if (room.phase === 'ended') return sendJson(res, 409, { error: 'This match has ended.' });
      p.seat = seat;
      room.seatVersion++;
      touch(room, p);
      schedulePersist();
      return sendJson(res, 200, { room: publicRoom(room, p.id) });
    }
    if (method === 'POST' && sub === 'start') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host can start the game.' });
      if (p.seat == null) return sendJson(res, 400, { error: 'Pick your country first.' });
      if (room.phase === 'playing') return sendJson(res, 200, { room: publicRoom(room, p.id) });
      if (room.phase === 'ended') return sendJson(res, 409, { error: 'This match has ended. Create a new room.' });
      room.phase = 'playing';
      room.startedAt = now();
      touch(room, p);
      schedulePersist();
      return sendJson(res, 200, { room: publicRoom(room, p.id) });
    }
    if (method === 'POST' && sub === 'snapshot') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host sends snapshots.' });
      if (typeof b.data !== 'string' || b.data.length > 14 * 1024 * 1024) return sendJson(res, 400, { error: 'Bad snapshot.' });
      const envelope = b.envelope && typeof b.envelope === 'object' && !Array.isArray(b.envelope) ? b.envelope : {};
      if (JSON.stringify(envelope).length > 1024 * 1024) return sendJson(res, 413, { error: 'Snapshot envelope too large.' });
      const day = Number(b.day) || 0;
      if (room.phase === 'ended') return sendJson(res, 409, { error: 'This match has ended.' });
      // The world never rolls back: reject a snapshot from an earlier day.
      if (room.snapshot && day < room.snapshot.day) return sendJson(res, 409, { error: 'Snapshot day regression rejected.' });
      room.snapshotSeq++;
      room.snapshot = { seq: room.snapshotSeq, day, data: b.data, envelope, at: now() };
      // Host-reported eliminated seats gate mid-game repicks.
      if (envelope.eliminated && typeof envelope.eliminated === 'object') {
        room.eliminatedSeats = {};
        for (const k of Object.keys(envelope.eliminated)) {
          const n = Number(k);
          if (Number.isInteger(n) && n >= 0 && n < NATION_COUNT) room.eliminatedSeats[n] = true;
        }
      }
      if (envelope.over) room.phase = 'ended';
      touch(room, p);
      schedulePersist();
      return sendJson(res, 200, { seq: room.snapshotSeq });
    }
    if (method === 'GET' && sub === 'snapshot') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      touch(room, p);
      if (!room.snapshot) return sendJson(res, 200, { seq: 0, snapshot: null });
      const since = Number(query.get('since') || 0);
      if (since >= room.snapshot.seq) return sendJson(res, 200, { seq: room.snapshot.seq, snapshot: null });
      return sendJson(res, 200, { seq: room.snapshot.seq, snapshot: room.snapshot });
    }
    if (method === 'POST' && sub === 'moves') {
      const b = await readBody(req, 2 * 1024 * 1024);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host sends movement.' });
      if (!b.moves || typeof b.moves !== 'object' || Array.isArray(b.moves)) return sendJson(res, 400, { error: 'Bad movement packet.' });
      room.movesSeq++;
      room.moves = { seq: room.movesSeq, moves: b.moves, at: now() };
      touch(room, p);
      schedulePersist();
      return sendJson(res, 200, { seq: room.movesSeq });
    }
    if (method === 'GET' && sub === 'moves') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      touch(room, p);
      if (!room.moves) return sendJson(res, 200, { seq: 0, moves: null });
      const since = Number(query.get('since') || 0);
      if (since >= room.moves.seq) return sendJson(res, 200, { seq: room.moves.seq, moves: null });
      return sendJson(res, 200, { seq: room.moves.seq, moves: room.moves });
    }
    if (method === 'POST' && sub === 'actions') {
      const b = await readBody(req, 128 * 1024);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      if (room.phase !== 'playing') return sendJson(res, 409, { error: 'The game is not running yet.' });
      if (p.seat == null) return sendJson(res, 400, { error: 'Pick a country before giving orders.' });
      if (!b.action || typeof b.action !== 'object' || Array.isArray(b.action) || !ACTION_KINDS.has(b.action.kind) || !validActionShape(b.action)) return sendJson(res, 400, { error: 'Bad action.' });
      if (rateLimited(room, p)) return sendJson(res, 429, { error: 'Too many orders at once. Slow down.' });
      // Never silently drop unprocessed orders: refuse new ones when the
      // host is far behind, and trim only completed records.
      const pending = room.actions.filter((a) => !a.result).length;
      if (pending >= 500) return sendJson(res, 429, { error: 'The host is catching up. Try again in a moment.' });
      room.actionSeq++;
      const rec = { seq: room.actionSeq, playerId: p.id, seat: p.seat, action: b.action, at: now(), result: null };
      room.actions.push(rec);
      const done = room.actions.filter((a) => a.result);
      if (done.length > 200) {
        const keepDone = new Set(done.slice(-200).map((a) => a.seq));
        room.actions = room.actions.filter((a) => !a.result || keepDone.has(a.seq));
      }
      touch(room, p);
      schedulePersist();
      return sendJson(res, 201, { seq: rec.seq });
    }
    if (method === 'GET' && sub === 'actions') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host reads the action queue.' });
      touch(room, p);
      const since = Number(query.get('since') || 0);
      return sendJson(res, 200, { actions: room.actions.filter((a) => a.seq > since && !a.result), actionSeq: room.actionSeq });
    }
    if (method === 'POST' && sub === 'action-result') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host reports results.' });
      const rec = room.actions.find((a) => a.seq === Number(b.seq));
      if (rec) rec.result = { toasts: Array.isArray(b.toasts) ? b.toasts.slice(0, 6).map((t) => String(t).slice(0, 200)) : [], ok: !!b.ok, at: now() };
      touch(room, p);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && sub === 'chat') {
      const b = await readBody(req, 16 * 1024);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text) return sendJson(res, 400, { error: 'Message is empty.' });
      if (text.length > 500) return sendJson(res, 400, { error: 'Message too long (500 characters max).' });
      let to = null, toName = null;
      if (b.to != null && b.to !== '') {
        const target = room.players.find((pl) => pl.name.toLowerCase() === String(b.to).trim().toLowerCase());
        if (!target) return sendJson(res, 404, { error: 'That player is not in this room.' });
        if (target.id === p.id) return sendJson(res, 400, { error: 'You cannot message yourself.' });
        to = target.id; toName = target.name;
      }
      const key = room.code + ':chat:' + p.id;
      const t = now();
      const arr = (actionRate.get(key) || []).filter((x) => t - x < 10000);
      arr.push(t);
      actionRate.set(key, arr);
      if (arr.length > 10) return sendJson(res, 429, { error: 'Slow down — too many messages.' });
      room.chatSeq++;
      const msg = { seq: room.chatSeq, at: t, from: p.id, name: p.name, seat: p.seat, to, toName, text };
      room.chat.push(msg);
      if (room.chat.length > 400) room.chat = room.chat.slice(-400);
      touch(room, p);
      schedulePersist();
      return sendJson(res, 201, { seq: msg.seq });
    }
    if (method === 'GET' && sub === 'chat') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      touch(room, p);
      const since = Math.max(0, Number(query.get('since') || 0) || 0);
      const visible = room.chat.filter((m) => m.seq > since && (m.to === null || m.to === p.id || m.from === p.id));
      return sendJson(res, 200, {
        chatSeq: room.chatSeq,
        messages: visible.slice(-100).map((m) => ({
          seq: m.seq, at: m.at, name: m.name, seat: m.seat,
          toName: m.toName, mine: m.from === p.id, text: m.text,
        })),
      });
    }
    if (method === 'POST' && sub === 'pass-host') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      if (room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host can pass hosting.' });
      // Hand hosting to the best other candidate: seated + recently seen
      // first, then any recently seen player. Nobody else -> keep hosting.
      const others = room.players.filter((pl) => pl.id !== p.id && now() - pl.lastSeen < 20000);
      const next = others.find((pl) => pl.seat != null) || others[0];
      if (!next) return sendJson(res, 409, { error: 'No other commander can take hosting right now.' });
      room.hostId = next.id;
      touch(room, p);
      schedulePersist();
      return sendJson(res, 200, { room: publicRoom(room, p) });
    }
    if (method === 'POST' && sub === 'leave') {
      const b = await readBody(req);
      const i = room.players.findIndex((p) => p.id === b.playerId);
      if (i >= 0) {
        const wasHost = room.hostId === b.playerId;
        room.players.splice(i, 1);
        room.seatVersion++;
        if (wasHost && room.players.length) {
          const cand = pickHostCandidate(room, b.playerId) || room.players.slice().sort((a, c) => a.joinedAt - c.joinedAt)[0];
          setHost(room, cand);
        }
        if (!room.players.length) rooms.delete(room.code);
        schedulePersist();
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found.' });
  }
  return sendJson(res, 404, { error: 'Not found.' });
}

// ---------- static ----------
// Allowlist only: the game files. server.js, package.json, the room store,
// and docs are never served.
function staticAllowed(rel) {
  if (rel === '/index.html' || rel === '/mp.js') return true;
  return rel.startsWith('/css/') || rel.startsWith('/js/') || rel.startsWith('/data/');
}
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch (e) { res.writeHead(400); return res.end('Bad path'); }
  if (!staticAllowed(rel)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const fp = path.join(ROOT, rel);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const ext = path.extname(fp).toLowerCase();
  if (rel === '/index.html') {
    // Inject the multiplayer layer at serve time; his index.html on disk is untouched.
    let html = fs.readFileSync(fp, 'utf8');
    if (!html.includes('/mp.js')) {
      html = html.replace('</body>', '<script type="module" src="/mp.js"></script>\n</body>');
    }
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return res.end(html);
  }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': rel.includes('world.json') ? 'public, max-age=86400' : 'no-cache',
  });
  fs.createReadStream(fp).pipe(res);
}

const ipRate = new Map(); // ip -> [timestamps], coarse abuse cap
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api') {
      const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
      const t = now();
      const arr = (ipRate.get(ip) || []).filter((x) => t - x < 60000);
      arr.push(t);
      ipRate.set(ip, arr);
      if (arr.length > 3000) return sendJson(res, 429, { error: 'Too many requests.' });
      return await api(req, res, parts, url.searchParams);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('Method not allowed'); }
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (e && (e.code === 'ECONNRESET' || e.code === 'EPIPE' || /aborted/i.test(e.message || ''))) {
      try { res.end(); } catch (_) {}
      return;
    }
    if (e && e.status) {
      if (!res.headersSent) sendJson(res, e.status, { error: e.message });
      if (e.status === 413) res.on('finish', () => { try { req.destroy(); } catch (_) {} });
      return;
    }
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Server error.' });
  }
});

// Sweep idle rooms and stale queue tickets.
setInterval(() => {
  const t = now();
  let swept = false;
  for (const [code, room] of rooms) if (t - room.lastActivity > ROOM_IDLE_MS) { rooms.delete(code); swept = true; }
  // Lobby ghosts: players silent 10+ minutes in a lobby lose their slot so
  // closed tabs cannot hold a room hostage. Playing rooms keep seats.
  for (const room of rooms.values()) {
    if (room.phase !== 'lobby') continue;
    const before = room.players.length;
    room.players = room.players.filter((p) => t - p.lastSeen < 10 * 60 * 1000 || room.hostId === p.id);
    if (room.players.length !== before) { room.seatVersion++; swept = true; }
  }
  if (swept) schedulePersist();
  for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].matchedCode && t - queue[i].at > 5 * 60 * 1000) queue.splice(i, 1);
  for (const [key, arr] of actionRate) if (!arr.length || t - arr[arr.length - 1] > ACTION_RATE_WINDOW_MS) actionRate.delete(key);
  scheduleQueue();
}, 60000).unref();

server.listen(PORT, () => console.log(`Grand Command v7 multiplayer listening on :${PORT}`));
