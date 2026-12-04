import { SFX } from '../util.js';
// Left nav, bottom bar (treasury, PP, date), news and toasts.
import { S } from '../state.js';
import { $, $$, fmtM } from '../util.js';
import { econ, unrestLabel, ppRate } from '../economy.js';
import { armyStr } from '../military.js';
import { dateStr, timeStr } from '../sim.js';
import { barH } from '../render.js';

export const IC = {
  eco: '<svg viewBox="0 0 24 24"><path d="M3 20h18v2H3zM5 11h3.5v8H5zm5.5-6H14v14h-3.5zM16 9h3.5v10H16z"/></svg>',
  pol: '<svg viewBox="0 0 24 24"><path d="M12 2l10 5v2H2V7zM4 11h3v7H4zm6.5 0h3v7h-3zM17 11h3v7h-3zM2 20h20v2H2z"/></svg>',
  mil: '<svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5zm0 4l-1.6 3.5-3.8.4 2.9 2.5-.9 3.7L12 14l3.4 2.1-.9-3.7 2.9-2.5-3.8-.4z"/></svg>',
  dip: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 2c1.5 2 2.6 4.7 2.9 8H9.1C9.4 8.7 10.5 6 12 4zM4.3 10a8 8 0 013.9-5 14 14 0 00-1.8 5zm0 4h2.1a14 14 0 001.8 5 8 8 0 01-3.9-5zm5 0h5.4c-.4 3-1.5 5.3-2.7 6.8C10.8 19.3 9.7 17 9.3 14zm7.3 0h2.1a8 8 0 01-3.9 5 14 14 0 001.8-5zm2.1-4h-2.1a14 14 0 00-1.8-5 8 8 0 013.9 5z"/></svg>',
  res: '<svg viewBox="0 0 24 24"><path d="M9 2h6v2h-1v5l5 9a2 2 0 01-1.8 3H6.8A2 2 0 015 18l5-9V4H9zm1.2 12l-2.2 4h8l-2.2-4z"/></svg>',
  inf: '<svg viewBox="0 0 24 24"><path d="M5 2h2v20H5zm3 1h12l-3 5 3 5H8z"/></svg>',
  set: '<svg viewBox="0 0 24 24"><path d="M19.14 12.94a7.5 7.5 0 000-1.88l2.03-1.58-1.92-3.32-2.39.96a7.6 7.6 0 00-1.63-.94L14.5 3h-5l-.73 2.18c-.58.22-1.13.53-1.63.94l-2.39-.96L3 9.48l2.03 1.58a7.5 7.5 0 000 1.88L3 14.52l1.92 3.32 2.39-.96c.5.41 1.05.72 1.63.94L9.5 21h5l.73-2.18c.58-.22 1.13-.53 1.63-.94l2.39.96 1.92-3.32-2.03-1.58zM12 15.5A3.5 3.5 0 1112 8.5a3.5 3.5 0 010 7z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M3 10h4v4H3zm7 0h4v4h-4zm7 0h4v4h-4z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg>',
};

export const NAV = [
  ['eco', 'Economy'], ['pol', 'Politics'], ['mil', 'Military'],
  ['dip', 'Diplomacy'], ['res', 'Research'], ['inf', 'Country info'],
  ['more', 'More'],
];

// Flags: a colour swatch, or the player's custom pattern.
export function flagBg(n) {
  const f = n.cflag; if (!f) return n.hex;
  const [a, b, c] = f.c;
  switch (f.p) {
    case 'v3': return `linear-gradient(90deg,${a} 33.3%,${b} 33.3% 66.6%,${c} 66.6%)`;
    case 'h3': return `linear-gradient(180deg,${a} 33.3%,${b} 33.3% 66.6%,${c} 66.6%)`;
    case 'h2': return `linear-gradient(180deg,${a} 50%,${b} 50%)`;
    case 'cross': return `linear-gradient(90deg,transparent 28%,${b} 28% 42%,transparent 42%),linear-gradient(180deg,${a} 42%,${b} 42% 58%,${a} 58%)`;
    case 'diag': return `linear-gradient(135deg,${a} 50%,${b} 50%)`;
    case 'circle': return `radial-gradient(circle at 50% 50%,${b} 26%,${a} 28%)`;
    default: return a;
  }
}
export const flag = (n) => `<span class="fl" style="background:${typeof n === 'number' ? flagBg(S.NA[n]) : n}"></span>`;

export function news(h) {
  if (S.G) S.G.news.push(h);
  const box = $('#news'); if (!box) return;
  const e = document.createElement('div'); e.innerHTML = h; box.appendChild(e);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => e.remove(), 7000);
}
// Toast stack (green bar = good news).
export function toast(h, good) {
  const box = $('#toasts'); if (!box) return;
  const e = document.createElement('div'); e.className = 'tst' + (good ? ' good' : ''); e.innerHTML = h; box.appendChild(e);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => e.remove(), 5000);
  SFX.toast(good);
}

export function buildNav() {
  $('#nav').innerHTML = NAV.map(([k, t]) => `<button data-m="${k}" aria-label="${t}">${IC[k]}<span class="nl">${t}</span></button>`).join('');
}

export function navBadges() {
  const G = S.G, M = S.M;
  if (!G || G.phase !== 'play') return;
  const n = S.NA[G.me];
  const dips = G.wars.filter((w) => w.a === G.me || w.b === G.me).length;
  const marks = { dip: dips, pol: (n.unrest >= 50 || n.demand) ? 1 : 0, res: (n.slots.some((s) => !s) && n.rp >= 30) ? 1 : 0, mil: n.nuke && n.nuke.st === 'prog' ? 1 : 0, more: G.events.length ? 1 : 0 };
  $$('#nav button').forEach((b) => {
    const k = b.dataset.m;
    b.classList.toggle('on', !!(M && M.id === k));
    let d = b.querySelector('.dot');
    if (marks[k]) {
      if (!d) { d = document.createElement('span'); d.className = 'dot'; b.appendChild(d); }
      d.textContent = marks[k] > 1 ? String(marks[k]) : '';
      d.style.display = 'grid';
    } else if (d) d.remove();
  });
}

export function buildBar() {
  $('#bar').innerHTML = `
    <div class="cell"><div><small>Treasury</small><b id="b-tr"></b></div></div>
    <div class="cell" id="b-ppwrap"><div><small>Political power</small><b id="b-pp"></b></div></div>
    <div class="cell" id="b-datec"><div><small>Date</small><b id="b-date"></b></div></div>`;
  barH();
}

export function warBarUpdate() {
  const el = $('#warbar'); if (!el) return;
  const G = S.G;
  if (!G || G.phase !== 'play') { el.classList.remove('show'); return; }
  const ws = G.wars.filter((w) => w.a === G.me || w.b === G.me);
  if (!ws.length) { el.classList.remove('show'); return; }
  const w = ws[0], foe = w.a === G.me ? w.b : w.a;
  const a = Math.max(0, armyStr(G.me)), b = Math.max(0, armyStr(foe));
  el.classList.add('show');
  el.innerHTML = `${flag(G.me)}${flag(foe)}<div style="flex:1;min-width:0"><div class="wb-s">Strength ${Math.round(a)} vs ${Math.round(b)}</div><div class="bar"><i style="width:${a / (a + b || 1) * 100}%"></i></div></div>`;
}

export function hudUpdate() {
  const G = S.G;
  if (!G || G.phase !== 'play') return;
  const n = S.NA[G.me];
  econ(n);
  const tr = $('#b-tr'), pp = $('#b-pp'), dt = $('#b-date');
  if (!tr) return;
  tr.className = n.treasury < 0 ? 'neg' : '';
  tr.innerHTML = (n.treasury < 0 ? '−' + fmtM(-n.treasury) + ' <small style="display:inline">debt</small>' : fmtM(n.treasury)) + ` <span class="${n.netD >= 0 ? 'pos' : 'neg'}" style="font-size:12px">${n.netD >= 0 ? '+' : ''}${fmtM(n.netD)}</span>`;
  pp.innerHTML = Math.floor(n.pp) + ` <span class="pos" style="font-size:12px">+${ppRate(n).toFixed(1)}</span>`;
  dt.innerHTML = dateStr(G.day) + ` <span class="dim" style="font-size:11px">${timeStr()}</span>`;
  warBarUpdate();
  navBadges();
}

export function hudHide(pick) {
  for (const id of ['#nav', '#bar', '#sel']) $(id).classList.toggle('hide', pick);
  $('#title').classList.toggle('hide', !pick);
  $('#pick').classList.toggle('hide', !pick);
  const wb = $('#warbar');
  if (wb) wb.classList.toggle('show', !pick && S.G && S.G.phase === 'play' && S.G.wars.some((w) => w.a === S.G.me || w.b === S.G.me));
  if (pick) $('#news').innerHTML = '';
}

export { unrestLabel };
