// Small HTML building blocks shared by every panel.
import { S } from '../state.js';
import { fmtM, fmtPop, SFX } from '../util.js';
import { flag } from './hud.js';
import { nukeStatus } from '../nuclear.js';

export { flag };
export const me = () => S.NA[S.G.me];
export const nm = (id) => `<b style="color:${S.NA[id].hex}">${S.NA[id].name}</b>`;
export const sign = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
export function spend(n, pp) { if (n.pp < pp) { SFX.deny(); return false; } n.pp -= pp; return true; }
export const kv = (rows) => `<div class="kv">${rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div>`;
export const card = (h, title) => `<div class="card">${title ? `<h4>${title}</h4>` : ''}${h}</div>`;
export const sect = (t) => `<div class="sect">${t}</div>`;
export const btn = (label, a, v, cls = '', off = false) => `<button class="b ${cls} ${off ? 'off' : ''}" data-a="${a}"${v != null ? ` data-v="${v}"` : ''}>${label}</button>`;
export const ppBtn = (label, pp, a, v, cls = 'gb') => btn(`${label} <span class="pp">${pp} PP</span>`, a, v, cls, me().pp < pp);
export const bar = (pct, col, h = 8) => `<div class="bar" style="height:${h}px"><i style="width:${Math.max(0, Math.min(100, pct))}%;background:${col || 'var(--or)'}"></i></div>`;
export function pm(plus, minus) {
  return `<div class="pmg"><div><div class="pmh pos">STRENGTHS</div>${plus.map((t) => `<div class="pmr"><span class="pmi p">+</span>${t}</div>`).join('')}</div>
    <div><div class="pmh neg">WEAKNESSES</div>${minus.map((t) => `<div class="pmr"><span class="pmi m">−</span>${t}</div>`).join('')}</div></div>`;
}
export function spark(arr, col) {
  const a = (!arr || arr.length < 2) ? [1, 1, 1] : arr;
  const mn = Math.min(...a), mx = Math.max(...a), sp = mx - mn || 1;
  const pts = a.map((v, i) => `${(i / (a.length - 1)) * 100},${26 - ((v - mn) / sp) * 22}`).join(' ');
  return `<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none"><polyline fill="none" stroke="${col || '#3dba6e'}" stroke-width="2.2" points="${pts}"/></svg>`;
}
export function natCard(id, right) {
  const n = S.NA[id];
  return `<div class="row" data-a="pickn" data-v="${id}">${flag(id)}<div style="flex:1;min-width:0"><b>${n.name}</b><div class="dim sm">${n.iso} · ${fmtPop(n.pop)} · ${fmtM(n.gdp)} · ☢ ${nukeStatus(n)}</div></div>${right != null ? right : `<b>${Math.round(n.army ?? n.A0)} div</b>`}</div>`;
}
export function ciHead(n) {
  const status = n.alive ? 'SOVEREIGN STATE' : 'DEFEATED';
  return `<div class="cihead"><span class="fl big" style="background:${n.hex}"></span><div style="min-width:0"><h3>${n.name}</h3><div class="mono dim">${n.iso} · ${status} · Led by <b style="color:#fff">${n.title} ${n.leader}</b></div></div></div>`;
}
