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
function persistRooms() {
  try { fs.writeFileSync(STORE, JSON.stringify([...rooms.values()])); } catch (e) { console.error('persist failed', e.message); }
}
let persistTimer = null;
function schedulePersist() { if (persistTimer) return; persistTimer = setTimeout(() => { persistTimer = null; persistRooms(); }, 500); }
try {
  if (fs.existsSync(STORE)) {
    for (const room of JSON.parse(fs.readFileSync(STORE, 'utf8'))) rooms.set(room.code, room);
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
function publicRoom(room, forPlayerId) {
  return {
    code: room.code,
    seed: room.seed,
    phase: room.phase,
    fromQuickMatch: room.fromQuickMatch,
    hostId: room.hostId,
    youAreHost: forPlayerId === room.hostId,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, seat: p.seat, host: p.id === room.hostId,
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
function touch(room, player) { schedulePersist();
  room.lastActivity = now();
  if (player) player.lastSeen = now();
}
// Promote a new host if the current host has gone quiet during play.
function maybePromoteHost(room) {
  const host = getPlayer(room, room.hostId);
  if (host && now() - host.lastSeen < HOST_TIMEOUT_MS) return;
  const candidate = room.players
    .filter((p) => p.id !== room.hostId && now() - p.lastSeen < 10000)
    .sort((a, b) => a.joinedAt - b.joinedAt)[0];
  if (!candidate) return;
  room.hostId = candidate.id;
  room.players.forEach((p) => { p.host = p.id === room.hostId; });
  room.lastActivity = now();
}
function seatTaken(room, seat, exceptPlayerId) {
  return room.players.some((p) => p.id !== exceptPlayerId && p.seat === seat);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

// ---------- matchmaking ----------
function scheduleQueue() {
  if (queue.length >= 2 && !queueTimer) {
    queueTimer = setTimeout(() => { queueTimer = null; formMatch(); }, 3000);
  }
  if (queue.length === 1 && !soloTimer) {
    soloTimer = setTimeout(() => { soloTimer = null; formMatch(); }, 20000);
  }
  if (queue.length === 0) {
    if (queueTimer) { clearTimeout(queueTimer); queueTimer = null; }
    if (soloTimer) { clearTimeout(soloTimer); soloTimer = null; }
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
  // POST /api/rooms
  if (method === 'POST' && parts[1] === 'rooms' && parts.length === 2) {
    const b = await readBody(req);
    const { room, host } = makeRoom(b.name, false);
    return sendJson(res, 201, { code: room.code, playerId: host.id, room: publicRoom(room, host.id) });
  }
  // matchmaking
  if (parts[1] === 'matchmaking') {
    if (method === 'POST' && parts[2] === 'join') {
      const b = await readBody(req);
      const ticket = { ticketId: uid(), name: cleanName(b.name), at: now(), matchedCode: null, playerId: null, host: false };
      queue.push(ticket);
      scheduleQueue();
      return sendJson(res, 201, { ticketId: ticket.ticketId, waiting: queue.filter((q) => !q.matchedCode).length });
    }
    if (method === 'GET' && parts[2] === 'status') {
      const t = queue.find((q) => q.ticketId === query.get('ticketId'));
      if (!t) return sendJson(res, 404, { error: 'Ticket not found. Rejoin the queue.' });
      if (t.matchedCode) {
        const room = rooms.get(t.matchedCode);
        return sendJson(res, 200, { matched: true, code: t.matchedCode, playerId: t.playerId, host: t.host, room: room ? publicRoom(room, t.playerId) : null });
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
      const existing = room.players.find((pl) => pl.name.toLowerCase() === name.toLowerCase());
      if (existing) { touch(room, existing); schedulePersist(); return sendJson(res, 200, { code: room.code, playerId: existing.id, room: publicRoom(room, existing.id) }); }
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
      if (p) touch(room, p);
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
      if (seat != null && (!Number.isInteger(seat) || seat < 0 || seat > 1000)) return sendJson(res, 400, { error: 'Bad country.' });
      if (seat != null && seatTaken(room, seat, p.id)) return sendJson(res, 409, { error: 'Another player already rules that country.' });
      p.seat = seat;
      room.seatVersion++;
      touch(room, p);
      return sendJson(res, 200, { room: publicRoom(room, p.id) });
    }
    if (method === 'POST' && sub === 'start') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host can start the game.' });
      if (p.seat == null) return sendJson(res, 400, { error: 'Pick your country first.' });
      if (room.phase === 'playing') return sendJson(res, 200, { room: publicRoom(room, p.id) });
      room.phase = 'playing';
      room.startedAt = now();
      touch(room, p);
      return sendJson(res, 200, { room: publicRoom(room, p.id) });
    }
    if (method === 'POST' && sub === 'snapshot') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host sends snapshots.' });
      if (typeof b.data !== 'string' || b.data.length > 14 * 1024 * 1024) return sendJson(res, 400, { error: 'Bad snapshot.' });
      room.snapshotSeq++;
      room.snapshot = { seq: room.snapshotSeq, day: Number(b.day) || 0, data: b.data, envelope: b.envelope || {}, at: now() };
      if (b.envelope && b.envelope.over) room.phase = 'ended';
      touch(room, p);
      return sendJson(res, 200, { seq: room.snapshotSeq });
    }
    if (method === 'GET' && sub === 'snapshot') {
      const pid = query.get('playerId');
      const p = pid ? getPlayer(room, pid) : null;
      if (p) touch(room, p);
      if (!room.snapshot) return sendJson(res, 200, { seq: 0, snapshot: null });
      const since = Number(query.get('since') || 0);
      if (since >= room.snapshot.seq) return sendJson(res, 200, { seq: room.snapshot.seq, snapshot: null });
      return sendJson(res, 200, { seq: room.snapshot.seq, snapshot: room.snapshot });
    }
    if (method === 'POST' && sub === 'moves') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p || room.hostId !== p.id) return sendJson(res, 403, { error: 'Only the host sends movement.' });
      room.movesSeq++;
      room.moves = { seq: room.movesSeq, moves: b.moves || {}, at: now() };
      touch(room, p);
      return sendJson(res, 200, { seq: room.movesSeq });
    }
    if (method === 'GET' && sub === 'moves') {
      if (!room.moves) return sendJson(res, 200, { seq: 0, moves: null });
      const since = Number(query.get('since') || 0);
      if (since >= room.moves.seq) return sendJson(res, 200, { seq: room.moves.seq, moves: null });
      return sendJson(res, 200, { seq: room.moves.seq, moves: room.moves });
    }
    if (method === 'POST' && sub === 'actions') {
      const b = await readBody(req);
      const p = getPlayer(room, b.playerId);
      if (!p) return sendJson(res, 403, { error: 'Unknown player. Rejoin the room.' });
      if (p.seat == null) return sendJson(res, 400, { error: 'Pick a country before giving orders.' });
      if (!b.action || typeof b.action !== 'object') return sendJson(res, 400, { error: 'Bad action.' });
      room.actionSeq++;
      const rec = { seq: room.actionSeq, playerId: p.id, seat: p.seat, action: b.action, at: now(), result: null };
      room.actions.push(rec);
      if (room.actions.length > 500) room.actions = room.actions.slice(-500);
      touch(room, p);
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
      if (rec) rec.result = { toasts: Array.isArray(b.toasts) ? b.toasts.slice(0, 6) : [], ok: !!b.ok, at: now() };
      touch(room, p);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && sub === 'leave') {
      const b = await readBody(req);
      const i = room.players.findIndex((p) => p.id === b.playerId);
      if (i >= 0) {
        const wasHost = room.hostId === b.playerId;
        room.players.splice(i, 1);
        room.seatVersion++;
        if (wasHost && room.players.length) {
          room.hostId = room.players.slice().sort((a, c) => a.joinedAt - c.joinedAt)[0].id;
          room.players.forEach((p) => { p.host = p.id === room.hostId; });
        }
        if (!room.players.length) rooms.delete(room.code);
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found.' });
  }
  return sendJson(res, 404, { error: 'Not found.' });
}

// ---------- static ----------
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch (e) { res.writeHead(400); return res.end('Bad path'); }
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api') return await api(req, res, parts, url.searchParams);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('Method not allowed'); }
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Server error.' });
  }
});

// Sweep idle rooms and stale queue tickets.
setInterval(() => {
  const t = now();
  for (const [code, room] of rooms) if (t - room.lastActivity > ROOM_IDLE_MS) rooms.delete(code);
  for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].matchedCode && t - queue[i].at > 5 * 60 * 1000) queue.splice(i, 1);
  scheduleQueue();
}, 60000).unref();

server.listen(PORT, () => console.log(`Grand Command v7 multiplayer listening on :${PORT}`));
