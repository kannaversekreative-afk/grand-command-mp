'use strict';
/*
 * Grand Command Multiplayer — public server.
 * Zero-dependency Node.js (built-in http only) so it deploys anywhere,
 * including Render's free tier, with no build step.
 *
 * Multiplayer model: authoritative server state per room, clients poll
 * GET /api/rooms/:code/state. Rooms hold up to 8 human players plus AI
 * for every unclaimed nation. State is kept in memory and snapshotted
 * to data/snapshot.json every 30s (best-effort: free-tier disks are
 * ephemeral, so rooms may reset on redeploy — see README).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'countries.json'), 'utf8'));
const COUNTRIES = DATA.countries;
const BY_NAME = new Map(COUNTRIES.map(c => [c.name, c.id]));

const INITIAL_ALLIANCES = [
  { name: 'NATO', m: ['United States of America','Canada','United Kingdom','France','Germany','Italy','Spain','Portugal','Netherlands','Belgium','Denmark','Norway','Iceland','Poland','Czechia','Slovakia','Hungary','Romania','Bulgaria','Greece','Turkey','Albania','Croatia','Slovenia','Estonia','Latvia','Lithuania','Montenegro','North Macedonia','Finland','Sweden'] },
  { name: 'CSTO', m: ['Russia','Belarus','Kazakhstan','Kyrgyzstan','Tajikistan','Armenia'] },
  { name: 'ASEAN Pact', m: ['Indonesia','Malaysia','Thailand','Vietnam','Philippines','Laos','Cambodia','Myanmar'] },
];

const DAY_MS_AT_1X = 2500; // 1 game day every ~2.5s at 1x
const MAX_PLAYERS = 8;
const SNAPSHOT = path.join(ROOT, 'data', 'snapshot.json');

// ---------- helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pairKey = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
function hash01(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10000) / 10000; }
function roomCode() { const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 6; i++) s += abc[crypto.randomInt(abc.length)]; return s; }
function fmtDate(day) { const d = new Date(Date.UTC(2026, 0, 1) + (day - 1) * 86400000); return d.toISOString().slice(0, 10); }

// v7 formulas (from nbaldwin098/grand-command js/map.js finishWorld)
function startDivisions(c) {
  const gpc = c.pop > 0 ? c.gdp * 1e6 / c.pop : 5000;
  return clamp(Math.round(c.pop * 3e-7 * (0.5 + Math.min(1.5, gpc / 25000))), 2, 150);
}

function newNation(c) {
  const A0 = startDivisions(c);
  const daily = c.gdp / 365; // $M of GDP per day
  return {
    id: c.id, alive: true, owner: c.id, // owner = ruling nation id (changes on annexation)
    pop: c.pop, gdp: c.gdp, divisions: A0, A0,
    treasury: daily * 0.3 * 25,
    nukes: 0, nukeProgress: 0, researching: false,
    aggr: 0.3 + hash01(c.name + 'a') * 1.2,
    casualties: 0,
  };
}
const recCost = n => (n.gdp / 365) * 0.0125 / n.A0 * 60;   // $M per division
const upCost = n => (n.gdp / 365) * 0.0125 / n.A0;          // $M per division per day

function newRoom(mode) {
  const room = {
    code: roomCode(), mode: mode === 'practice' ? 'practice' : 'mp',
    phase: mode === 'practice' ? 'playing' : 'pick', pickSince: Date.now(),
    day: 1, speed: 1, ended: false, endReason: '',
    players: [], // {id,name,countryId|null,host,lastSeen}
    nations: COUNTRIES.map(newNation),
    wars: new Set(), trades: new Set(), allies: new Set(),
    proposals: [], events: [], nextProposal: 1, acc: 0,
    createdAt: Date.now(),
  };
  for (const al of INITIAL_ALLIANCES) {
    const ids = al.m.map(n => BY_NAME.get(n)).filter(x => x != null);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) room.allies.add(pairKey(ids[i], ids[j]));
  }
  pushEvent(room, '🌍 A new world begins. 173 nations. One launch ends it all.');
  return room;
}

function pushEvent(room, text) {
  room.events.push({ day: room.day, date: fmtDate(room.day), text });
  if (room.events.length > 250) room.events.splice(0, room.events.length - 250);
}
const N = (room, id) => room.nations[id];
const C = id => COUNTRIES[id];
function playerNation(room, p) { return p && p.countryId != null ? N(room, p.countryId) : null; }
function isHuman(room, nationId) { return room.players.some(p => p.countryId === nationId); }
function atWar(room, a, b) { return room.wars.has(pairKey(a, b)); }
function areAllies(room, a, b) { return room.allies.has(pairKey(a, b)); }
function neighborsOf(room, id) { return C(id).nb.filter(n => N(room, n).alive); }
function warsOf(room, id) { const out = []; for (const k of room.wars) { const [a, b] = k.split('-').map(Number); if (a === id) out.push(b); else if (b === id) out.push(a); } return out; }
function tradesOf(room, id) { const out = []; for (const k of room.trades) { const [a, b] = k.split('-').map(Number); if (a === id) out.push(b); else if (b === id) out.push(a); } return out; }
function alliesOf(room, id) { const out = []; for (const k of room.allies) { const [a, b] = k.split('-').map(Number); if (a === id) out.push(b); else if (b === id) out.push(a); } return out; }

function annex(room, loserId, winnerId) {
  const L = N(room, loserId), W = N(room, winnerId);
  if (!L.alive) return;
  L.alive = false; L.owner = winnerId; L.divisions = 0;
  W.pop += L.pop; W.gdp += L.gdp; W.treasury += Math.max(0, L.treasury) * 0.5;
  W.divisions = Math.min(W.divisions + 2, W.A0 * 3);
  for (const k of [...room.wars]) { const [a, b] = k.split('-').map(Number); if (a === loserId || b === loserId) room.wars.delete(k); }
  for (const k of [...room.trades]) { const [a, b] = k.split('-').map(Number); if (a === loserId || b === loserId) room.trades.delete(k); }
  pushEvent(room, `🏳️ ${C(loserId).name} has been annexed by ${C(winnerId).name}.`);
  const p = room.players.find(x => x.countryId === loserId);
  if (p) { p.countryId = null; p.eliminated = true; pushEvent(room, `💀 ${p.name}'s nation has fallen. They may pick a new unclaimed country.`); }
}

function declareWar(room, a, b, silent) {
  if (a === b) return 'You cannot declare war on yourself.';
  if (!N(room, a).alive || !N(room, b).alive) return 'That nation no longer exists.';
  if (areAllies(room, a, b)) return `You cannot declare war on ${C(b).name} — you are allies. Break the alliance first (alliances are permanent in this build; choose a different target).`;
  if (atWar(room, a, b)) return `You are already at war with ${C(b).name}.`;
  if (!C(a).nb.includes(b)) return `${C(b).name} does not border ${C(a).name}. Wars are fought across land borders (islands can be reached by sea).`;
  room.wars.add(pairKey(a, b));
  room.trades.delete(pairKey(a, b));
  if (!silent) pushEvent(room, `⚔️ ${C(a).name} declares war on ${C(b).name}!`);
  return null;
}

function makeProposal(room, from, to, kind) {
  if (from === to) return 'Invalid target.';
  if (!N(room, to).alive) return 'That nation no longer exists.';
  if (kind === 'trade' && room.trades.has(pairKey(from, to))) return 'You already trade with them.';
  if (kind === 'alliance' && areAllies(room, from, to)) return 'You are already allies.';
  if (kind === 'peace' && !atWar(room, from, to)) return 'You are not at war with them.';
  if (room.proposals.some(p => p.from === from && p.to === to && p.kind === kind && p.status === 'pending')) return 'That offer is already on the table.';
  const p = { id: room.nextProposal++, from, to, kind, status: 'pending', day: room.day };
  room.proposals.push(p);
  const label = kind === 'trade' ? 'a trade deal' : kind === 'alliance' ? 'an alliance' : 'peace';
  pushEvent(room, `✉️ ${C(from).name} offers ${label} to ${C(to).name}.`);
  return null;
}

function resolveProposal(room, p, accept) {
  p.status = accept ? 'accepted' : 'rejected';
  if (!accept) { pushEvent(room, `✉️ ${C(p.to).name} rejects ${C(p.from).name}'s ${p.kind} offer.`); return; }
  if (p.kind === 'trade') { room.trades.add(pairKey(p.from, p.to)); pushEvent(room, `🤝 Trade deal signed: ${C(p.from).name} ⇄ ${C(p.to).name}.`); }
  if (p.kind === 'alliance') { room.allies.add(pairKey(p.from, p.to)); room.wars.delete(pairKey(p.from, p.to)); pushEvent(room, `🛡️ Alliance formed: ${C(p.from).name} + ${C(p.to).name}.`); }
  if (p.kind === 'peace') { room.wars.delete(pairKey(p.from, p.to)); pushEvent(room, `🕊️ Peace: ${C(p.from).name} and ${C(p.to).name} end their war.`); }
}

// ---------- simulation tick (1 game day) ----------
function tickDay(room) {
  if (room.ended) return;
  room.day++;
  // economy
  for (const n of room.nations) {
    if (!n.alive) continue;
    const daily = n.gdp / 365;
    const tradeBonus = Math.min(0.25, tradesOf(room, n.id).length * 0.05);
    const income = daily * 0.30 * (1 + tradeBonus);
    const upkeep = n.divisions * upCost(n);
    n.treasury += income - upkeep;
    n.gdp *= 1.00008; n.pop *= 1.00002;
    if (n.researching && n.nukeProgress < 100) {
      const cost = daily * 0.05;
      if (n.treasury > cost) { n.treasury -= cost; n.nukeProgress = Math.min(100, n.nukeProgress + 2); if (n.nukeProgress >= 100) { n.nukes++; n.researching = false; n.nukeProgress = 0; pushEvent(room, `☢️ ${C(n.id).name} has built a nuclear warhead. The world holds its breath.`); } }
    }
  }
  // battles
  for (const k of [...room.wars]) {
    const [a, b] = k.split('-').map(Number);
    const A = N(room, a), B = N(room, b);
    if (!A.alive || !B.alive) { room.wars.delete(k); continue; }
    const sA = A.divisions * (0.8 + Math.random() * 0.4);
    const sB = B.divisions * (0.8 + Math.random() * 0.4) * 1.15; // defender bonus
    const lossA = Math.min(A.divisions, sB * 0.03 + Math.random() * 0.4);
    const lossB = Math.min(B.divisions, sA * 0.03 + Math.random() * 0.4);
    A.divisions -= lossA; B.divisions -= lossB;
    A.casualties += lossA; B.casualties += lossB;
    if (A.divisions <= 0.05) { annex(room, a, b); continue; }
    if (B.divisions <= 0.05) { annex(room, b, a); continue; }
    if (Math.random() < 0.06) pushEvent(room, `⚔️ Fighting rages between ${C(a).name} and ${C(b).name} (${Math.round(A.divisions)} vs ${Math.round(B.divisions)} divisions).`);
  }
  // AI
  for (const n of room.nations) {
    if (!n.alive || isHuman(room, n.id)) continue;
    // answer proposals
    for (const p of room.proposals.filter(x => x.to === n.id && x.status === 'pending')) {
      let accept = false;
      if (p.kind === 'trade') accept = Math.random() < 0.75;
      else if (p.kind === 'alliance') accept = N(room, p.from).divisions >= n.divisions * 0.5 && Math.random() < 0.6;
      else if (p.kind === 'peace') { const foe = N(room, p.from); accept = n.divisions < foe.divisions * 0.7 || Math.random() < 0.35; }
      resolveProposal(room, p, accept);
    }
    // recruit
    const rc = recCost(n);
    if (n.treasury > rc * 8 && n.divisions < n.A0 * 1.6 && Math.random() < 0.25) {
      const add = Math.min(5, Math.floor(n.treasury / rc / 4));
      if (add > 0) { n.divisions += add; n.treasury -= add * rc; }
    }
    // sue for peace when losing
    for (const foeId of warsOf(room, n.id)) {
      if (n.divisions < N(room, foeId).divisions * 0.45 && Math.random() < 0.2) makeProposal(room, n.id, foeId, 'peace');
    }
    // declare war rarely on weaker neighbors
    if (Math.random() < 0.0016 * n.aggr) {
      const targets = neighborsOf(room, n.id).filter(t => !areAllies(room, n.id, t) && !atWar(room, n.id, t) && N(room, t).divisions < n.divisions * 0.65);
      if (targets.length) declareWar(room, n.id, targets[(Math.random() * targets.length) | 0]);
    }
    // major powers research nukes slowly
    if (n.gdp > 1500000 && n.nukes === 0 && !n.researching && Math.random() < 0.002) n.researching = true;
  }
  // expire stale proposals
  for (const p of room.proposals) if (p.status === 'pending' && room.day - p.day > 30) p.status = 'expired';
  if (room.proposals.length > 120) room.proposals = room.proposals.filter(p => p.status === 'pending').slice(-60);
}

// ---------- rooms & persistence ----------
const rooms = new Map();
function saveSnapshot() {
  try {
    const data = [...rooms.values()].map(r => ({ ...r, wars: [...r.wars], trades: [...r.trades], allies: [...r.allies] }));
    fs.writeFileSync(SNAPSHOT, JSON.stringify(data));
  } catch (e) { /* ephemeral disk: ignore */ }
}
function loadSnapshot() {
  try {
    const data = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
    for (const r of data) { r.wars = new Set(r.wars); r.trades = new Set(r.trades); r.allies = new Set(r.allies); rooms.set(r.code, r); }
    console.log(`Restored ${rooms.size} room(s) from snapshot.`);
  } catch (e) { /* fresh start */ }
}
loadSnapshot();
setInterval(saveSnapshot, 30000);
setInterval(() => { // prune rooms idle > 6h with no recent player activity
  const now = Date.now();
  for (const [code, r] of rooms) if (now - Math.max(r.createdAt, ...r.players.map(p => p.lastSeen || 0)) > 6 * 3600e3) rooms.delete(code);
}, 600000);

setInterval(() => {
  for (const room of rooms.values()) {
    if (room.ended) continue;
    if (room.phase === 'pick') {
      // auto-start after 90s of picking; AI runs everyone unclaimed
      if (Date.now() - room.pickSince > 90000) { room.phase = 'playing'; pushEvent(room, '▶️ The game begins. Unclaimed nations are run by AI.'); }
      continue;
    }
    if (room.speed === 0) continue;
    room.acc += 250;
    const need = DAY_MS_AT_1X / room.speed;
    while (room.acc >= need) { room.acc -= need; tickDay(room); }
  }
}, 250);

// ---------- matchmaking ----------
// Queue -> matched -> country pick -> game start.
// Starts when 2+ humans are matched (3s grace to gather up to 8),
// or after a 20s wait for a lone player (AI fills the rest of the world).
const mmQueue = []; // {ticketId,name,enqueuedAt}
const mmMatched = new Map(); // ticketId -> {code,playerId}
let mmGraceSince = null;
function tryMatchmake() {
  // prune stale tickets (>3 min without status poll handled by client leave; keep simple: >5min)
  const now = Date.now();
  for (let i = mmQueue.length - 1; i >= 0; i--) if (now - mmQueue[i].enqueuedAt > 300000) mmQueue.splice(i, 1);
  if (!mmQueue.length) { mmGraceSince = null; return; }
  let group = null;
  if (mmQueue.length >= 2) {
    if (mmGraceSince == null) mmGraceSince = now;
    if (mmQueue.length >= MAX_PLAYERS || now - mmGraceSince >= 3000) group = mmQueue.splice(0, MAX_PLAYERS);
  } else if (now - mmQueue[0].enqueuedAt >= 20000) {
    group = mmQueue.splice(0, 1);
  }
  if (!group) return;
  mmGraceSince = null;
  const room = newRoom('mp');
  group.forEach((t, i) => {
    const player = { id: crypto.randomUUID(), name: t.name, countryId: null, host: i === 0, lastSeen: Date.now() };
    room.players.push(player);
    mmMatched.set(t.ticketId, { code: room.code, playerId: player.id });
  });
  pushEvent(room, `⚡ Quick Match: ${group.length} commander${group.length > 1 ? 's' : ''} matched. Pick your countries!`);
  rooms.set(room.code, room); saveSnapshot();
}
setInterval(tryMatchmake, 1000);

// ---------- HTTP ----------
function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise(resolve => {
    let s = ''; req.on('data', d => { s += d; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { resolve({}); } });
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function publicState(room, playerId) {
  const me = room.players.find(p => p.id === playerId) || null;
  if (me) me.lastSeen = Date.now();
  return {
    code: room.code, mode: room.mode, phase: room.phase, day: room.day, date: fmtDate(room.day),
    speed: room.speed, ended: room.ended, endReason: room.endReason,
    you: me ? { id: me.id, name: me.name, countryId: me.countryId, host: !!me.host, eliminated: !!me.eliminated } : null,
    players: room.players.map(p => ({ name: p.name, countryId: p.countryId, host: !!p.host })),
    nations: room.nations.map(n => ({
      id: n.id, alive: n.alive, owner: n.owner,
      pop: Math.round(n.pop), gdp: Math.round(n.gdp),
      divisions: Math.round(n.divisions * 10) / 10, treasury: Math.round(n.treasury),
      nukes: n.nukes, nukeProgress: Math.round(n.nukeProgress), researching: n.researching,
      recCost: Math.round(recCost(n) * 10) / 10,
      wars: warsOf(room, n.id), trades: tradesOf(room, n.id), allies: alliesOf(room, n.id),
      human: isHuman(room, n.id),
    })),
    proposals: room.proposals.filter(p => p.status === 'pending').map(p => ({ id: p.id, from: p.from, to: p.to, kind: p.kind, day: p.day })),
    events: room.events.slice(-80),
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] === 'api') {
      if (parts[1] === 'matchmaking') {
        if (req.method === 'POST' && parts[2] === 'join') {
          const b = await readBody(req);
          const t = { ticketId: crypto.randomUUID(), name: String(b.name || 'Commander').slice(0, 24), enqueuedAt: Date.now() };
          mmQueue.push(t);
          return send(res, 200, { ticketId: t.ticketId, position: mmQueue.length, waiting: mmQueue.length });
        }
        if (req.method === 'GET' && parts[2] === 'status') {
          const tid = url.searchParams.get('ticketId');
          const m = mmMatched.get(tid);
          if (m) { const room = rooms.get(m.code); if (room) return send(res, 200, { status: 'matched', code: m.code, playerId: m.playerId, state: publicState(room, m.playerId) }); }
          const idx = mmQueue.findIndex(t => t.ticketId === tid);
          if (idx >= 0) return send(res, 200, { status: 'queued', position: idx + 1, waiting: mmQueue.length });
          return send(res, 200, { status: 'expired' });
        }
        if (req.method === 'POST' && parts[2] === 'leave') {
          const b = await readBody(req);
          const idx = mmQueue.findIndex(t => t.ticketId === b.ticketId);
          if (idx >= 0) mmQueue.splice(idx, 1);
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'Not found.' });
      }
      if (req.method === 'POST' && parts[1] === 'rooms' && parts.length === 2) {
        const b = await readBody(req);
        const room = newRoom(b.mode);
        const player = { id: crypto.randomUUID(), name: String(b.name || 'Player').slice(0, 24), countryId: null, host: true, lastSeen: Date.now() };
        room.players.push(player);
        if (room.mode === 'practice') { player.countryId = BY_NAME.get('United States of America'); pushEvent(room, `🎮 ${player.name} starts a practice game as the United States of America.`); }
        rooms.set(room.code, room); saveSnapshot();
        return send(res, 200, { code: room.code, playerId: player.id, state: publicState(room, player.id) });
      }
      const room = rooms.get((parts[2] || '').toUpperCase());
      if (!room) return send(res, 404, { error: 'Room not found. Check the code.' });
      if (req.method === 'POST' && parts[3] === 'join') {
        const b = await readBody(req);
        if (room.players.length >= MAX_PLAYERS) return send(res, 400, { error: 'Room is full (8 players).' });
        const player = { id: crypto.randomUUID(), name: String(b.name || 'Player').slice(0, 24), countryId: null, host: false, lastSeen: Date.now() };
        room.players.push(player);
        pushEvent(room, `👋 ${player.name} joined the room.`);
        return send(res, 200, { code: room.code, playerId: player.id, state: publicState(room, player.id) });
      }
      if (req.method === 'GET' && parts[3] === 'state') return send(res, 200, publicState(room, url.searchParams.get('playerId')));
      if (req.method === 'POST' && parts[3] === 'action') {
        const b = await readBody(req);
        const me = room.players.find(p => p.id === b.playerId);
        if (!me) return send(res, 403, { error: 'Unknown player. Rejoin the room.' });
        me.lastSeen = Date.now();
        let err = null;
        const my = playerNation(room, me);
        switch (b.type) {
          case 'pickCountry': {
            const cid = Number(b.countryId);
            if (!COUNTRIES[cid] || !N(room, cid).alive) err = 'That country is not available.';
            else if (room.players.some(p => p.countryId === cid)) err = 'Another player already rules that country.';
            else { me.countryId = cid; me.eliminated = false; pushEvent(room, `👑 ${me.name} takes command of ${C(cid).name}.`); if (room.phase === 'pick' && room.players.every(p => p.countryId != null)) { room.phase = 'playing'; pushEvent(room, '▶️ All commanders have picked. The game begins!'); } }
            break;
          }
          case 'startGame': if (!me.host) err = 'Only the host can start the game.'; else if (room.phase === 'pick') { room.phase = 'playing'; pushEvent(room, '▶️ The host starts the game. Unclaimed nations are run by AI.'); } break;
          case 'setSpeed': if (!me.host) err = 'Only the host controls speed.'; else room.speed = [0, 1, 2, 4, 8].includes(Number(b.speed)) ? Number(b.speed) : 1; break;
          case 'recruit': {
            if (!my) { err = 'Pick a country first.'; break; }
            const count = clamp(Number(b.count) || 5, 1, 50), cost = count * recCost(my);
            if (my.treasury < cost) err = `Not enough treasury (need $${Math.round(cost).toLocaleString()}M).`;
            else { my.treasury -= cost; my.divisions += count; pushEvent(room, `🪖 ${C(my.id).name} recruits ${count} divisions.`); }
            break;
          }
          case 'declareWar': if (!my) err = 'Pick a country first.'; else err = declareWar(room, my.id, Number(b.target)); break;
          case 'propose': if (!my) err = 'Pick a country first.'; else err = makeProposal(room, my.id, Number(b.target), b.kind); break;
          case 'respond': {
            const p = room.proposals.find(x => x.id === Number(b.proposalId) && x.status === 'pending');
            if (!p || !my || p.to !== my.id) err = 'That offer is no longer available.';
            else resolveProposal(room, p, !!b.accept);
            break;
          }
          case 'researchNuke': if (!my) err = 'Pick a country first.'; else if (my.researching) err = 'Already researching.'; else { my.researching = true; pushEvent(room, `🔬 ${C(my.id).name} begins nuclear research.`); } break;
          case 'launchNuke': {
            if (!my) { err = 'Pick a country first.'; break; }
            if (my.nukes < 1) { err = 'You have no nuclear warheads.'; break; }
            room.ended = true; room.endReason = `${C(my.id).name} launched a nuclear weapon at ${C(Number(b.target)).name}. The world ends in fire.`;
            pushEvent(room, `☢️💥 ${room.endReason}`);
            break;
          }
          default: err = 'Unknown action.';
        }
        if (err) return send(res, 400, { error: err });
        return send(res, 200, { state: publicState(room, me.id) });
      }
      return send(res, 404, { error: 'Not found.' });
    }
    // static
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const base = file.startsWith('/data/') ? ROOT : PUBLIC;
    const fp = path.join(base, file);
    if (!fp.startsWith(base) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': file.includes('countries.json') ? 'public, max-age=86400' : 'no-cache' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) { console.error(e); send(res, 500, { error: 'Server error.' }); }
});

server.listen(PORT, () => console.log(`Grand Command Multiplayer listening on :${PORT} — ${COUNTRIES.length} countries loaded.`));
