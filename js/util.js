// Shared helpers and tiny sound effects.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const hyp = Math.hypot;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const h2r = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export const hex = (c) => '#' + [c[0], c[1], c[2]].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export const pack = (r, g, b, a = 255) => ((a << 24) | (clamp(b | 0, 0, 255) << 16) | (clamp(g | 0, 0, 255) << 8) | clamp(r | 0, 0, 255)) >>> 0;

export const fmtM = (m) => {
  if (!Number.isFinite(m)) return '—';
  const a = Math.abs(m), s = m < 0 ? '−' : '';
  // m is millions of USD: M, B, T, Qa (quadrillion), Qi (quintillion), Sx, Sp.
  const u = [[1e18,'Sp'],[1e15,'Sx'],[1e12,'Qi'],[1e9,'Qa'],[1e6,'T'],[1e3,'B']];
  for (const [cut, suf] of u) {
    if (a >= cut) {
      const v = a / cut;
      return s + '$' + v.toFixed(v >= 100 ? 1 : 2) + suf;
    }
  }
  return s + '$' + a.toFixed(a >= 100 ? 0 : 1) + 'M';
};
export const fmtPop = (p) => {
  if (!Number.isFinite(p)) return '—';
  if (p >= 1e15) return (p / 1e15).toFixed(2) + ' Qa';
  if (p >= 1e12) return (p / 1e12).toFixed(2) + ' T';
  if (p >= 1e9) return (p / 1e9).toFixed(2) + ' B';
  if (p >= 1e6) return (p / 1e6).toFixed(1) + ' M';
  return Math.round(p / 1e3) + ' K';
};
export const fmtN = (n) => Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '—';
export const fmtPct = (g) => {
  if (!Number.isFinite(g)) return '—';
  const s = g >= 0 ? '+' : '';
  return s + (Math.abs(g) >= 100 ? g.toFixed(0) : g.toFixed(1)) + '%';
};

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

// --- audio ---
export const AU = { ctx: null, on: localStorage.getItem('gc_snd') !== '0', last: {} };

export function ac() {
  if (!AU.ctx) {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      AU.ctx = new A();
      AU.m = AU.ctx.createGain();
      AU.m.gain.value = 0.5;
      const cp = AU.ctx.createDynamicsCompressor();
      AU.m.connect(cp);
      cp.connect(AU.ctx.destination);
    } catch (e) { /* audio optional */ }
  }
  if (AU.ctx && AU.ctx.state === 'suspended') AU.ctx.resume();
  return AU.ctx;
}

function tone(f, d, type = 'sine', v = 0.15, slide = 0, delay = 0) {
  if (!AU.on || !AU.ctx) return;
  const c = AU.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t + d);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(AU.m);
  o.start(t); o.stop(t + d + 0.05);
}

function noise(d, f0, f1, v = 0.15, delay = 0, type = 'lowpass') {
  if (!AU.on || !AU.ctx) return;
  const c = AU.ctx, t = c.currentTime + delay, n = (c.sampleRate * d) | 0, b = c.createBuffer(1, n, c.sampleRate), a = b.getChannelData(0);
  for (let i = 0; i < n; i++) a[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = b;
  const f = c.createBiquadFilter(); f.type = type;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + d);
  const g = c.createGain();
  g.gain.setValueAtTime(v, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(f); f.connect(g); g.connect(AU.m);
  s.start(t);
}

export const th = (k, ms) => {
  const n = performance.now();
  if (AU.last[k] && n - AU.last[k] < ms) return false;
  AU.last[k] = n;
  return true;
};

export const SFX = {
  click() { if (th('c', 50)) tone(700, 0.07, 'square', 0.06, 1.3); },
  ok() { tone(520, 0.1, 'triangle', 0.12); tone(780, 0.16, 'triangle', 0.12, 1, 0.08); },
  deny() { if (th('d', 150)) tone(150, 0.2, 'sawtooth', 0.1, 0.7); },
  move() { if (th('m', 120)) { tone(300, 0.12, 'square', 0.05, 1.4); noise(0.12, 900, 400, 0.04); } },
  war() { noise(0.9, 500, 80, 0.25); tone(110, 0.7, 'sawtooth', 0.15, 0.5); tone(165, 0.7, 'sawtooth', 0.1, 0.5, 0.1); },
  peace() { [392, 494, 587, 784].forEach((f, i) => tone(f, 0.4, 'triangle', 0.12, 1, i * 0.12)); },
  cap() { if (th('cap', 150)) { tone(440, 0.1, 'square', 0.08); tone(660, 0.2, 'square', 0.08, 1, 0.09); } },
  boom() { if (th('b', 90)) { noise(0.35, 1200, 80, 0.12); tone(80, 0.25, 'sine', 0.14, 0.5); } },
  buy() { tone(988, 0.07, 'square', 0.07); tone(1319, 0.12, 'square', 0.07, 1, 0.06); },
  toast(good) { if (th('t', 400)) good ? (tone(880, 0.08, 'sine', 0.06), tone(1175, 0.12, 'sine', 0.06, 1, 0.07)) : tone(520, 0.09, 'sine', 0.05); },
  explode() { noise(1.2, 900, 40, 0.3); tone(55, 1, 'sine', 0.25, 0.4); },
  battle() { if (th('bt', 700)) { noise(0.18, 2200, 300, 0.05); noise(0.14, 1800, 200, 0.04, 0.12); } },
  event() { tone(660, 0.15, 'triangle', 0.12); tone(880, 0.2, 'triangle', 0.12, 1, 0.15); },
};

export function setSnd(v) {
  AU.on = v;
  localStorage.setItem('gc_snd', v ? '1' : '0');
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
