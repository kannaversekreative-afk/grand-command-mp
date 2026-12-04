// The Think Tank — Nicholas's locked room. One problem at a time; nobody leaves until solved.
import express from 'express';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static('public'));

const DB = process.env.DB_PATH || './room.json';
const MEMBERS = {
  nicholas: 'Founder', mike: 'Chair', brian: 'Money', analyst: 'Markets',
  labs: 'Science', aqqua: 'Growth', kreative: 'Historian', jordan: 'Policy',
  mudge: 'Systems', 'aorila-com': 'Archive',
};
const ROUNDS = ['Problem set', 'First answers', 'Attack round', 'Merge', 'Red-team', 'Final answer'];

let S = { problem: null, solvedMeans: null, round: 0, status: 'waiting', messages: [], seq: 0, solved: null, history: [] };
if (existsSync(DB)) { try { S = JSON.parse(readFileSync(DB, 'utf8')); } catch {} }
const save = () => { try { writeFileSync(DB, JSON.stringify(S)); } catch {} };
const now = () => new Date().toISOString();
const sys = (text) => { S.messages.push({ seq: ++S.seq, member: 'room', role: 'Room', text, at: now(), round: ROUNDS[S.round] }); };

app.get('/api/state', (req, res) => {
  const since = parseInt(req.query.since || '0', 10);
  res.json({
    problem: S.problem, solvedMeans: S.solvedMeans, round: ROUNDS[S.round], roundIdx: S.round,
    status: S.status, solved: S.solved, members: MEMBERS, rounds: ROUNDS,
    messages: S.messages.filter((m) => m.seq > since), seq: S.seq, history: S.history,
  });
});

app.post('/api/problem', (req, res) => {
  const { problem, solvedMeans } = req.body || {};
  if (!problem) return res.status(400).json({ error: 'problem required' });
  if (S.problem && S.status === 'working') S.history.push({ problem: S.problem, solved: S.solved, at: now() });
  S.problem = String(problem).slice(0, 4000);
  S.solvedMeans = solvedMeans ? String(solvedMeans).slice(0, 2000) : null;
  S.round = 1; S.status = 'working'; S.solved = null; S.messages = [];
  sys(`PROBLEM SET BY NICHOLAS: ${S.problem}`);
  if (S.solvedMeans) sys(`Solved means: ${S.solvedMeans}`);
  sys('Round 1 — First answers. Independent answers only. Nobody leaves until this is solved.');
  save(); res.json({ ok: true });
});

app.post('/api/message', (req, res) => {
  const { member, text } = req.body || {};
  const m = String(member || '').toLowerCase();
  if (!MEMBERS[m]) return res.status(403).json({ error: 'unknown member' });
  if (!text) return res.status(400).json({ error: 'text required' });
  const msg = { seq: ++S.seq, member: m, role: MEMBERS[m], text: String(text).slice(0, 8000), at: now(), round: ROUNDS[S.round] };
  S.messages.push(msg); save(); res.json({ ok: true, seq: msg.seq });
});

app.post('/api/round', (req, res) => {
  const { to } = req.body || {};
  const idx = typeof to === 'number' ? to : ROUNDS.indexOf(to);
  if (idx < 0 || idx >= ROUNDS.length) return res.status(400).json({ error: 'bad round' });
  S.round = idx; sys(`— Round: ${ROUNDS[idx]} —`); save(); res.json({ ok: true, round: ROUNDS[idx] });
});

app.post('/api/solved', (req, res) => {
  const { answer } = req.body || {};
  if (!answer) return res.status(400).json({ error: 'answer required' });
  S.solved = String(answer).slice(0, 12000); S.status = 'solved'; S.round = 5;
  sys('SOLVED. Final answer posted. The room is released.');
  save(); res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('think-tank-room on', PORT));
