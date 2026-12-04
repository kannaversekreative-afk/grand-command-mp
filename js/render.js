import { basesOf, airRange } from './airforce.js';
import { launchers } from './missiles.js';
// Land raster, fronts, labels, armies and ship icons.
import { S, CELL } from './state.js';
import { $, clamp, lerp, hash, pack, hyp } from './util.js';
import { STRAITS } from './catalog.js';
import { SHIPS } from './catalog.js';
import { proj } from './map.js';
import { armyPos } from './military.js';
import { shipPos } from './navy.js';
import { bakeWater, drawWater, DEEP_HEX } from './render/water.js';

const cv = () => $('#cv');
let ctx, rc, rctx, img, u32, fcv, fctx, fimg, f32;
let pc, pcD, pcS, pcC, pcO, pctrl, pocc;

export function initColors() {
  const canvas = cv();
  ctx = canvas.getContext('2d');
  const { GW, GH, P } = S;
  rc = document.createElement('canvas'); rc.width = GW; rc.height = GH; rctx = rc.getContext('2d');
  img = rctx.createImageData(GW, GH); u32 = new Uint32Array(img.data.buffer);
  fcv = document.createElement('canvas'); fcv.width = GW; fcv.height = GH; fctx = fcv.getContext('2d');
  fimg = fctx.createImageData(GW, GH); f32 = new Uint32Array(fimg.data.buffer);
  const n = P.length;
  pc = new Uint32Array(n); pcD = new Uint32Array(n); pcS = new Uint32Array(n);
  pcC = new Uint32Array(n); pcO = new Uint32Array(n);
  pctrl = new Int16Array(n); pocc = new Uint8Array(n);
  for (let i = 0; i < n; i++) setProvColor(i);
  bakeWater();
}

// World Command palette: muted, dark, distinct. No neon, no white ice.
function rgbHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslRgb(h, s, l) {
  const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
}
function muteCol(c) {
  let [h, s, l] = rgbHsl(c[0], c[1], c[2]);
  if (s < 0.08 || l > 0.78) { h = 0.55; s = 0.14; l = 0.40; } // Greenland-style whites → muted ice blue-grey
  else { s = clamp(s * 0.82, 0.30, 0.68); l = clamp(l * 0.78, 0.20, 0.44); }
  return hslRgb(h, s, l);
}
function mapCol(n) {
  if (n._csk === n.hex) return n._cs;
  n._cs = muteCol(n.col); n._csk = n.hex;
  return n._cs;
}
function setProvColor(id) {
  const p = S.P[id], c = mapCol(S.NA[p.ctrl]), v = 0.97 + 0.06 * hash('p' + id);
  const f = (k) => pack(c[0] * v * k, c[1] * v * k, c[2] * v * k);
  pc[id] = f(1);
  pcD[id] = pack(10, 12, 16);           // thick near-black country borders
  pcS[id] = f(0.78);                    // thin province lines
  pcC[id] = pack(8, 14, 24);            // dark navy coast, no light halo
  const o = mapCol(S.NA[p.owner]);
  pcO[id] = pack(o[0] * v * 0.75, o[1] * v * 0.75, o[2] * v * 0.75);
  pctrl[id] = p.ctrl; pocc[id] = p.ctrl !== p.owner ? 1 : 0;
}

// Thick dark national borders (both sides darken = 2 cells), dark coast, thin province lines.
function paintRect(x0, y0, x1, y1) {
  const { GW, GH, pgrid } = S;
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(GW - 1, x1); y1 = Math.min(GH - 1, y1);
  for (let y = y0; y <= y1; y++) {
    let i = y * GW + x0;
    for (let x = x0; x <= x1; x++, i++) {
      const id = pgrid[i];
      if (id < 0) { u32[i] = 0; continue; }
      const L = x > 0 ? pgrid[i - 1] : id, R = x < GW - 1 ? pgrid[i + 1] : id;
      const U = y > 0 ? pgrid[i - GW] : id, D = y < GH - 1 ? pgrid[i + GW] : id;
      const me = pctrl[id];
      let col;
      if (L < 0 || R < 0 || U < 0 || D < 0) col = pcC[id];
      else if (pctrl[L] !== me || pctrl[R] !== me || pctrl[U] !== me || pctrl[D] !== me) col = pcD[id];
      else if (R !== id || D !== id) col = pcS[id];
      else col = pocc[id] && (((x >> 1) + (y >> 1)) & 1) ? pcO[id] : pc[id];
      u32[i] = col;
    }
  }
}

// Terrain-style view: procedural relief shading per province terrain, thin black borders.
const TCOL = { Plains: [118, 160, 78], Hills: [150, 140, 90], Desert: [214, 186, 120], Jungle: [46, 120, 58], Mountains: [128, 118, 108], Tundra: [214, 226, 232], Forest: [62, 112, 60] };
export function buildTerrain() {
  const { GW, GH, pgrid, P } = S;
  const cv2 = document.createElement('canvas'); cv2.width = GW; cv2.height = GH;
  const x2 = cv2.getContext('2d'), im = x2.createImageData(GW, GH), u = new Uint32Array(im.data.buffer);
  const nz = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };
  const sm = (x, y) => { const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi; const a = nz(xi, yi), b = nz(xi + 1, yi), c2 = nz(xi, yi + 1), d = nz(xi + 1, yi + 1); return a + (b - a) * fx + (c2 - a) * fy + (a - b - c2 + d) * fx * fy; };
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x, id = pgrid[i]; if (id < 0) continue;
    const t = P[id].terr, base = TCOL[t] || TCOL.Plains;
    const rough = t === 'Mountains' ? 0.55 : t === 'Hills' ? 0.32 : t === 'Desert' ? 0.12 : 0.18;
    const h = sm(x / 6, y / 6) * 0.6 + sm(x / 2.5, y / 2.5) * 0.4, h2 = sm((x + 1) / 6, (y + 1) / 6) * 0.6 + sm((x + 1) / 2.5, (y + 1) / 2.5) * 0.4;
    let k = 1 + (h - h2) * rough * 6 + (h - 0.5) * rough * 0.5;
    if (t === 'Mountains' && h > 0.72) k = 1.45;
    const R = x < GW - 1 ? pgrid[i + 1] : id, D = y < GH - 1 ? pgrid[i + GW] : id;
    if (R < 0 || D < 0) k *= 0.55;
    else if ((R !== id && P[R].owner !== P[id].owner) || (D !== id && P[D].owner !== P[id].owner)) k = 0.18;
    u[i] = pack(base[0] * k, base[1] * k, base[2] * k);
  }
  x2.putImageData(im, 0, 0); S.terrCv = cv2;
}

export function paintAll() {
  for (let i = 0; i < S.P.length; i++) setProvColor(i);
  paintRect(0, 0, S.GW - 1, S.GH - 1);
  rctx.putImageData(img, 0, 0);
}
export function paintProvs(set) {
  for (const id of set) {
    setProvColor(id);
    const p = S.P[id];
    paintRect(p.minx - 1, p.miny - 1, p.maxx + 1, p.maxy + 1);
  }
  rctx.putImageData(img, 0, 0);
}

const FY = pack(255, 214, 40), FR = pack(255, 70, 50), FO = pack(255, 140, 20, 200);
export function paintFront() {
  f32.fill(0);
  const G = S.G, { GW, GH, pgrid, ATW, N } = S;
  if (!G || !G.wars.length) { fctx.putImageData(fimg, 0, 0); return; }
  const warred = new Set();
  for (const w of G.wars) { warred.add(w.a); warred.add(w.b); }
  for (let y = 0; y < GH - 1; y++) {
    let i = y * GW;
    for (let x = 0; x < GW - 1; x++, i++) {
      const id = pgrid[i]; if (id < 0) continue;
      const ca = pctrl[id]; if (!warred.has(ca)) continue;
      let r = pgrid[i + 1];
      if (r >= 0 && r !== id && ATW[ca * N + pctrl[r]]) {
        f32[i] = FY; f32[i + 1] = FR;
        if (x > 0) f32[i - 1] = f32[i - 1] || FO;
        if (x < GW - 2) f32[i + 2] = f32[i + 2] || FO;
        if (y > 0) { f32[i - GW] = f32[i - GW] || FO; f32[i - GW + 1] = f32[i - GW + 1] || FO; }
        if (y < GH - 2) { f32[i + GW] = f32[i + GW] || FO; f32[i + GW + 1] = f32[i + GW + 1] || FO; }
      }
      r = pgrid[i + GW];
      if (r >= 0 && r !== id && ATW[ca * N + pctrl[r]]) {
        f32[i] = FY; f32[i + GW] = FR;
        if (y > 0) f32[i - GW] = f32[i - GW] || FO;
        if (y < GH - 2) f32[i + 2 * GW] = f32[i + 2 * GW] || FO;
        if (x > 0) { f32[i - 1] = f32[i - 1] || FO; f32[i + GW - 1] = f32[i + GW - 1] || FO; }
        if (x < GW - 2) { f32[i + 1] = f32[i + 1] || FO; f32[i + GW + 1] = f32[i + GW + 1] || FO; }
      }
    }
  }
  fctx.putImageData(fimg, 0, 0);
}

export function makeHighlight(pid) {
  S.hl = null;
  if (pid == null || pid < 0) return;
  const p = S.P[pid], w = p.maxx - p.minx + 3, h = p.maxy - p.miny + 3;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const cx = c.getContext('2d'), im = cx.createImageData(w, h), u = new Uint32Array(im.data.buffer);
  const { GW, GH, pgrid } = S;
  for (let y = p.miny - 1; y <= p.maxy + 1; y++) {
    for (let x = p.minx - 1; x <= p.maxx + 1; x++) {
      if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      const i = y * GW + x;
      if (pgrid[i] !== pid) continue;
      const edge = x === 0 || y === 0 || pgrid[i - 1] !== pid || pgrid[i + 1] !== pid || pgrid[i - GW] !== pid || pgrid[i + GW] !== pid;
      u[(y - p.miny + 1) * w + (x - p.minx + 1)] = edge ? pack(255, 255, 255, 255) : pack(255, 255, 255, 70);
    }
  }
  cx.putImageData(im, 0, 0);
  S.hl = { c, x: p.minx - 1, y: p.miny - 1 };
}

export function makeHighlightMulti(prs) {
  let a = 1e9, b = 1e9, c = -1, d = -1;
  for (const p of prs) { a = Math.min(a, p.minx); b = Math.min(b, p.miny); c = Math.max(c, p.maxx); d = Math.max(d, p.maxy); }
  a -= 1; b -= 1;
  const w = c - a + 2, h = d - b + 2;
  const cn = document.createElement('canvas'); cn.width = w; cn.height = h;
  const cx = cn.getContext('2d'), im = cx.createImageData(w, h), u = new Uint32Array(im.data.buffer);
  const ids = new Set(prs.map((p) => p.id));
  const { GW, GH, pgrid } = S;
  for (let y = b; y < b + h; y++) {
    for (let x = a; x < a + w; x++) {
      if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      const id = pgrid[y * GW + x];
      if (!ids.has(id)) continue;
      const edge = x === 0 || y === 0 || !ids.has(pgrid[y * GW + x - 1]) || !ids.has(pgrid[y * GW + x + 1]) || !ids.has(pgrid[(y - 1) * GW + x]) || !ids.has(pgrid[(y + 1) * GW + x]);
      u[(y - b) * w + (x - a)] = edge ? pack(255, 255, 255, 230) : pack(255, 255, 255, 50);
    }
  }
  cx.putImageData(im, 0, 0);
  S.hl = { c: cn, x: a, y: b };
}

export const w2s = (x, y) => [(x - S.cam.x) * S.cam.s + S.VW / 2, (y - S.cam.y) * S.cam.s + S.VH / 2];
export const s2w = (x, y) => [(x - S.VW / 2) / S.cam.s + S.cam.x, (y - S.VH / 2) / S.cam.s + S.cam.y];

export function uiPad() {
  return { l: S.VW < 760 ? 58 : 64, t: S.VH < 460 ? 10 : 50, b: S.VW < 760 ? (S.VH > S.VW ? 90 : 56) : 62 };
}
export function worldS() {
  const pd = uiPad();
  return Math.min((S.VW - pd.l) / (S.X1 - S.X0), (S.VH - pd.t - pd.b) / (S.Y1 - S.Y0));
}
// In play, you cannot pinch out to a postage-stamp world, especially on a tall phone.
export function playMin() {
  return worldS() * (S.VH > S.VW ? 3.4 : 2.2);
}
export function worldFit() {
  const pd = uiPad(), cam = S.cam;
  const s = worldS();
  cam.min = (S.G && S.G.phase === 'play') ? playMin() : s * 0.9;
  cam.s = s;
  cam.x = (S.X0 + S.X1) / 2 - (pd.l / 2) / s;
  cam.y = (S.Y0 + S.Y1) / 2 + ((pd.b - pd.t) / 2) / s;
}
export function focusNation(ni, zoomK = 0.6) {
  const n = S.NA[ni]; if (!n) return;
  const pr = S.P.filter((p) => p.c === ni); if (!pr.length) return;
  // Zoom on the capital's region, ignoring far overseas holdings so Canada/Russia don't pull the camera out.
  const cap = n.cap >= 0 ? S.P[n.cap] : pr[0];
  const R2 = 420 * 420;
  let a = cap.cx, b = cap.cy, c = cap.cx, d = cap.cy;
  for (const p of pr) {
    const dx = p.cx - cap.cx, dy = p.cy - cap.cy;
    if (dx * dx + dy * dy > R2) continue;
    a = Math.min(a, p.cx); c = Math.max(c, p.cx);
    b = Math.min(b, p.cy); d = Math.max(d, p.cy);
  }
  const pd = uiPad();
  const bw = Math.min(520, Math.max(160, c - a + 80));
  const bh = Math.min(400, Math.max(130, d - b + 80));
  let s = Math.min((S.VW - pd.l) * zoomK / bw, (S.VH - pd.t - pd.b) * zoomK / bh);
  S.cam.min = playMin();
  s = clamp(s, S.cam.min, 3.6);
  const x = (a + c) / 2 - (pd.l / 2) / s, y = (b + d) / 2 + ((pd.b - pd.t) / 2) / s;
  S.cam.x = x; S.cam.y = y; S.cam.s = s; S.camT = null;
  clampCam();
}
export function camTo(x, y, s) { S.camT = { x, y, s }; }
export function clampCam() {
  const cam = S.cam;
  cam.s = clamp(cam.s, cam.min, cam.max);
  cam.x = clamp(cam.x, S.X0 - 200, S.X1 + 200);
  cam.y = clamp(cam.y, S.Y0 - 200, S.Y1 + 200);
}
export function zoomAt(px, py, s) {
  s = clamp(s, S.cam.min, S.cam.max);
  const w = s2w(px, py); S.cam.s = s;
  const w2 = s2w(px, py);
  S.cam.x += w[0] - w2[0]; S.cam.y += w[1] - w2[1];
  clampCam(); S.camT = null;
}
export function barH() {
  const b = document.getElementById('bar');
  if (b) document.documentElement.style.setProperty('--barh', b.offsetHeight + 'px');
}
export function resize() {
  S.DPR = Math.min(2, window.devicePixelRatio || 1);
  S.VW = innerWidth; S.VH = innerHeight;
  const canvas = cv();
  canvas.width = Math.round(S.VW * S.DPR);
  canvas.height = Math.round(S.VH * S.DPR);
  barH();
}

export function updateLabels() {
  S.occLabels = [];
  if (!S.G) return;
  const info = {}, tot = {};
  for (const p of S.P) {
    tot[p.owner] = (tot[p.owner] || 0) + p.val;
    if (p.ctrl === p.owner) continue;
    const k = p.owner + '_' + p.ctrl;
    const e = info[k] || (info[k] = { o: p.owner, c: p.ctrl, v: 0, x: 0, y: 0 });
    e.v += p.val; e.x += p.cx * p.val; e.y += p.cy * p.val;
  }
  for (const k in info) {
    const e = info[k]; if (e.v <= 0) continue;
    S.occLabels.push({ x: e.x / e.v, y: e.y / e.v, t: `${S.NA[e.c].name}: ${Math.round(e.v / tot[e.o] * 100)}% of ${S.NA[e.o].name}`, col: S.NA[e.c].hex });
  }
}

function drawStraits(c) {
  if (S.cam.s < 0.28) return;
  const pd = uiPad();
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 11px system-ui,sans-serif';
  for (const s of STRAITS) {
    const [wx, wy] = proj(s.lon, s.lat);
    const [px, py] = w2s(wx, wy);
    if (px < pd.l || py < pd.t || px > S.VW - 8 || py > S.VH - pd.b - 8) continue;
    c.fillStyle = '#d7e6f5'; c.beginPath(); c.arc(px, py, 4, 0, 6.3); c.fill();
    c.lineWidth = 1.5; c.strokeStyle = '#0a1520'; c.stroke();
    if (S.cam.s > 0.45) {
      const w = c.measureText(s.n).width + 8;
      c.fillStyle = 'rgba(8,14,22,.72)'; c.beginPath(); c.roundRect(px - w / 2, py + 7, w, 16, 4); c.fill();
      c.fillStyle = '#d7e6f5'; c.fillText(s.n, px, py + 15);
    }
  }
}
function drawFallout(c) {
  if (!S.G || S.cam.s < 0.4) return;
  c.font = '700 11px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const p of S.P) {
    if (!p.fall) continue;
    const [px, py] = w2s(p.cx, p.cy);
    if (px < -80 || py < -20 || px > S.VW + 80 || py > S.VH + 20) continue;
    const t = p.name + ' · fallout ' + p.fall + ' d';
    const w = c.measureText(t).width + 28;
    c.fillStyle = 'rgba(20,40,16,.82)'; c.beginPath(); c.roundRect(px - w / 2, py + 14, w, 20, 6); c.fill();
    c.strokeStyle = '#8f8'; c.lineWidth = 1; c.stroke();
    c.fillStyle = '#b6ff8a'; c.fillText('☢  ' + t, px, py + 24);
  }
}
function star(c, x, y, r, col) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.42 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath(); c.lineWidth = 2.2; c.strokeStyle = '#000'; c.stroke();
  c.lineWidth = 1.8; c.strokeStyle = col; c.stroke();
}

function drawShipIcon(c, x, y, type, col, sel, small) {
  c.save();
  c.translate(x, y);
  const sc = small ? 0.7 : 1;
  c.scale(sc, sc);
  c.lineWidth = 1.6; c.strokeStyle = sel ? '#fff' : '#061018'; c.fillStyle = col;
  c.beginPath();
  if (type === 'carrier') {
    c.moveTo(-16, -5); c.lineTo(16, -4); c.lineTo(18, 2); c.lineTo(-15, 4); c.closePath();
    c.fill(); c.stroke();
    c.strokeStyle = '#ffd23f'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(-10, -1); c.lineTo(10, 0); c.stroke();
  } else if (type === 'submarine') {
    c.ellipse(0, 1, 12, 4, 0, 0, 6.3); c.fill(); c.stroke();
    c.fillRect(-2, -6, 4, 5);
  } else if (type === 'transport') {
    c.moveTo(-13, -4); c.lineTo(11, -4); c.lineTo(14, 4); c.lineTo(-14, 4); c.closePath();
    c.fill(); c.stroke();
    c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(-8, -3, 14, 5);
  } else { // destroyer
    c.moveTo(-14, 0); c.lineTo(-6, -5); c.lineTo(14, -2); c.lineTo(16, 0); c.lineTo(12, 4); c.lineTo(-10, 4); c.closePath();
    c.fill(); c.stroke();
    c.fillRect(-2, -8, 3, 5);
  }
  c.restore();
}

export function render(now) {
  const c = ctx, cam = S.cam, G = S.G;
  if (!c) return;
  c.setTransform(S.DPR, 0, 0, S.DPR, 0, 0);
  c.fillStyle = DEEP_HEX;
  c.fillRect(0, 0, S.VW, S.VH);
  const sc = cam.s * CELL;
  const ox = (S.X0 - cam.x) * cam.s + S.VW / 2, oy = (S.Y0 - cam.y) * cam.s + S.VH / 2;
  drawWater(c, now, ox, oy, sc);
  c.imageSmoothingEnabled = sc < 1;
  c.imageSmoothingQuality = 'low';
  c.drawImage(S.terrMap && S.terrCv ? S.terrCv : rc, ox, oy, S.GW * sc, S.GH * sc);
  if (G && G.wars.length) {
    c.save(); c.imageSmoothingEnabled = sc < 1;
    c.shadowColor = 'rgba(255,140,20,.98)';
    c.shadowBlur = (14 + Math.sin(now / 260) * 6) * (S.DPR > 1 ? 1.4 : 1.15);
    c.globalAlpha = 0.95;
    c.drawImage(fcv, ox, oy, S.GW * sc, S.GH * sc);
    c.restore();
  }
  if (S.hl && G) {
    c.imageSmoothingEnabled = false;
    c.globalAlpha = 0.65 + 0.35 * Math.sin(now / 200);
    c.drawImage(S.hl.c, ox + S.hl.x * sc, oy + S.hl.y * sc, S.hl.c.width * sc, S.hl.c.height * sc);
    c.globalAlpha = 1;
  }
  if (!G) return;
  S.hits.length = 0; S.shipHits.length = 0;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const labs = [];
  for (const n of S.NA) {
    if (!n.alive) continue;
    const co = S.CO[n.id];
    let aw, ah, ax, ay;
    if (co && co.lb) {
      aw = Math.max(8, (co.lb[2] - co.lb[0]) * cam.s); ah = Math.max(8, (co.lb[3] - co.lb[1]) * cam.s);
      ax = co.ax; ay = co.ay;
    } else {
      const pr = S.P.filter((p) => p.owner === n.id);
      if (!pr.length) continue;
      const xs = pr.map((p) => p.cx), ys = pr.map((p) => p.cy);
      aw = Math.max(8, (Math.max(...xs) - Math.min(...xs) + 20) * cam.s);
      ah = Math.max(8, (Math.max(...ys) - Math.min(...ys) + 20) * cam.s);
      ax = xs.reduce((s, v) => s + v, 0) / xs.length; ay = ys.reduce((s, v) => s + v, 0) / ys.length;
    }
    const area = aw * ah;
    if (aw < 36 && n.id !== G.me) continue;
    const [px, py] = w2s(ax, ay);
    if (px < -140 || py < -30 || px > S.VW + 140 || py > S.VH + 30) continue;
    const fs = clamp(Math.sqrt(area) / (n.name.length * 0.72 + 6), 8, 16);
    if (fs < 9 && n.id !== G.me) continue;
    labs.push({ n, px, py, fs, tw: n.name.length * fs * 0.54 + 8, th: fs + 6, area, me: n.id === G.me });
  }
  labs.sort((A, B) => B.area - A.area || (B.me - A.me));
  const placed = [];
  const hit = (A, B) => A[0] < B[2] && A[2] > B[0] && A[1] < B[3] && A[3] > B[1];
  for (const L of labs) {
    const box = [L.px - L.tw / 2, L.py - L.th / 2, L.px + L.tw / 2, L.py + L.th / 2];
    if (placed.some((p) => hit(box, p))) {
      if (!L.me) continue; // never cover a bigger country's label
    }
    placed.push(box);
    c.font = `700 ${L.fs | 0}px system-ui,sans-serif`;
    c.shadowColor = 'rgba(0,0,0,.9)'; c.shadowBlur = 3; c.shadowOffsetX = 0; c.shadowOffsetY = 1;
    c.fillStyle = L.me ? '#ffe9a8' : 'rgba(255,255,255,.9)';
    c.fillText(L.n.name, L.px, L.py);
    c.shadowBlur = 0; c.shadowOffsetY = 0;
  }
  if (cam.s > 0.42) {
    c.font = '800 12px system-ui,sans-serif';
    for (const L of S.occLabels) {
      const [px, py] = w2s(L.x, L.y);
      if (px < -120 || py < -20 || px > S.VW + 120 || py > S.VH + 20) continue;
      const w = c.measureText(L.t).width + 14;
      c.fillStyle = 'rgba(0,0,0,.72)'; c.beginPath(); c.roundRect(px - w / 2, py - 11, w, 22, 6); c.fill();
      c.lineWidth = 2; c.strokeStyle = L.col; c.stroke();
      c.fillStyle = '#fff'; c.fillText(L.t, px, py + 1);
    }
  }
  drawStraits(c); drawFallout(c);
  for (const n of S.NA) {
    if (!n.alive || n.cap < 0) continue;
    const important = n.id === G.me || G.wars.some((w) => w.a === n.id || w.b === n.id);
    if (cam.s < 0.5 && !important) continue;
    const p = S.P[n.cap];
    const [px, py] = w2s(p.cx, p.cy);
    if (px < -20 || py < -20 || px > S.VW + 20 || py > S.VH + 20) continue;
    star(c, px, py, cam.s > 1 ? 10 : 7, '#ffd23f');
  }
  // ships under armies so land stacks stay on top near ports
  const small = cam.s < 0.42;
  if (G.ships) {
    for (const s of G.ships) {
      const [wx, wy] = shipPos(s);
      const [px, py] = w2s(wx, wy);
      if (px < -30 || py < -30 || px > S.VW + 30 || py > S.VH + 30) continue;
      const mine = s.o === G.me, sel = G.selShip && G.selShip.id === s.id;
      const war = G.wars.some((w) => (w.a === G.me && w.b === s.o) || (w.b === G.me && w.a === s.o));
      if (!mine && !war && !sel) continue;
      if (s.fight > 0) {
        c.fillStyle = 'rgba(40,160,255,' + (0.3 + 0.3 * Math.sin(now / 90)) + ')';
        c.beginPath(); c.arc(px, py, 16, 0, 6.3); c.fill();
      }
      drawShipIcon(c, px, py, s.type, S.NA[s.o].hex, sel, small);
      if (!small && (cam.s > 0.95 || mine || sel)) {
        c.font = '800 10px system-ui,sans-serif';
        c.fillStyle = '#e8f4ff'; c.strokeStyle = 'rgba(0,0,0,.75)'; c.lineWidth = 3;
        const lab = SHIPS[s.type].abbr;
        c.strokeText(lab, px, py + 14); c.fillText(lab, px, py + 14);
      }
      S.shipHits.push([px, py, s, small ? 14 : 22]);
    }
    if (G.selShip && G.selShip.path && G.selShip.path.length) {
      const s = G.selShip;
      const [wx, wy] = shipPos(s);
      let [px, py] = w2s(wx, wy);
      c.strokeStyle = '#7ad7ff'; c.lineWidth = 3; c.setLineDash([8, 6]); c.lineDashOffset = -now / 40;
      c.beginPath(); c.moveTo(px, py);
      for (const q of s.path) { const [qx, qy] = w2s(S.P[q].cx, S.P[q].cy); c.lineTo(qx, qy); }
      c.stroke(); c.setLineDash([]);
    }
  }
  const groups = new Map();
  for (const a of G.armies) {
    const k = a.path.length && a.p > 0 ? 'm' + a.id : a.o + '_' + a.at;
    const g = groups.get(k);
    if (g) { g.str += a.str; g.list.push(a); if (a.fight > 0) g.fight = 1; } else groups.set(k, { a, str: a.str, list: [a], fight: a.fight > 0 ? 1 : 0 });
  }
  const atPid = new Map();
  for (const g of groups.values()) {
    const a = g.a;
    const [wx, wy] = armyPos(a);
    const [px, py] = w2s(wx, wy);
    if (px < -30 || py < -30 || px > S.VW + 30 || py > S.VH + 30) continue;
    const mine = a.o === G.me, sel = G.selA && g.list.some((x) => G.selA.includes(x));
    const war = G.wars.some((w) => (w.a === G.me && w.b === a.o) || (w.b === G.me && w.a === a.o));
    if (!mine && !war && !sel) continue;
    const idx = atPid.get(a.at + ':' + a.o) || 0; atPid.set(a.at + ':' + a.o, idx + 1);
    const col = S.NA[a.o].hex;
    const X = px + (idx ? 8 * idx : 0), Y = py - idx * 4;
    a._gs = g.str; a._gf = g.fight;
    const w = Math.max(18, String(Math.round(a._gs)).length * 7 + 10), h = 14;
    if (a._gf > 0) { c.fillStyle = 'rgba(255,60,40,' + (0.35 + 0.3 * Math.sin(now / 90)) + ')'; c.beginPath(); c.arc(X, Y, 14, 0, 6.3); c.fill(); }
    c.fillStyle = col; c.beginPath(); c.roundRect(X - w / 2, Y - h / 2, w, h, 3); c.fill();
    const lm = (S.NA[a.o].col[0] * 0.3 + S.NA[a.o].col[1] * 0.59 + S.NA[a.o].col[2] * 0.11) > 150;
    c.lineWidth = sel ? 2 : 1; c.strokeStyle = sel ? '#ffd23f' : '#000'; c.stroke();
    c.fillStyle = lm ? '#000' : '#fff'; c.font = '800 10px system-ui,sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(Math.round(a._gs), X, Y + 1);
    S.hits.push([X, Y, a, Math.max(16, w / 2 + 4)]);
  }
  if (G.selA) {
    for (const a of G.selA) {
      if (!a.path.length) continue;
      const [wx, wy] = armyPos(a);
      let [px, py] = w2s(wx, wy);
      c.strokeStyle = '#ffd23f'; c.lineWidth = 3; c.setLineDash([8, 6]); c.lineDashOffset = -now / 40;
      c.beginPath(); c.moveTo(px, py);
      for (const q of a.path) { const [qx, qy] = w2s(S.P[q].cx, S.P[q].cy); c.lineTo(qx, qy); }
      c.stroke(); c.setLineDash([]);
      const last = S.P[a.path[a.path.length - 1]];
      const [lx, ly] = w2s(last.cx, last.cy);
      c.beginPath(); c.arc(lx, ly, 9, 0, 6.3); c.lineWidth = 3; c.strokeStyle = '#ffd23f'; c.stroke();
    }
  }
  drawAir(c, now);
  for (let i = S.fxList.length - 1; i >= 0; i--) {
    const f = S.fxList[i]; f.t += 0.03;
    if (f.t > 1) { S.fxList.splice(i, 1); continue; }
    const p = S.P[f.pid]; const [px, py] = w2s(p.cx, p.cy);
    const col = f.sea || f.air ? `rgba(120,210,255,${1 - f.t})` : f.big ? `rgba(255,255,255,${1 - f.t})` : `rgba(255,120,40,${1 - f.t})`;
    c.strokeStyle = col; c.lineWidth = 3;
    c.beginPath(); c.arc(px, py, 8 + f.t * (f.big ? 50 : 26), 0, 6.3); c.stroke();
  }
}

// Air wings, missiles in flight, range circles for command modes, and the terrain overlay.
function drawAir(c, now) {
  const G = S.G, cam = S.cam;
  S.wingHits = [];
  if (S.terrMap && !S.terrCv) {
    c.font = '800 11px system-ui,sans-serif'; c.textAlign = 'center';
    const col = { Plains: '#cfe8a0', Hills: '#e8c88a', Desert: '#ffd36b', Jungle: '#6fdc7a', Mountains: '#d0d0d0', Tundra: '#bfe3ff' };
    for (const p of S.P) { const [x, y] = w2s(p.cx, p.cy); if (x < -10 || y < -10 || x > S.VW + 10 || y > S.VH + 10) continue; c.fillStyle = col[p.terr] || '#fff'; c.fillText(p.terr[0], x, y); }
  }
  const m = G.mode;
  const circ = (x, y, r, col) => { const [sx, sy] = w2s(x, y); c.beginPath(); c.arc(sx, sy, r * cam.s, 0, 6.3); c.fillStyle = col.replace('A', '.08'); c.fill(); c.setLineDash([8, 6]); c.lineDashOffset = -now / 60; c.lineWidth = 2; c.strokeStyle = col.replace('A', '.85'); c.stroke(); c.setLineDash([]); c.beginPath(); c.arc(sx, sy, 5, 0, 6.3); c.fillStyle = col.replace('A', '1'); c.fill(); };
  if (m && m.k === 'wing') { const r = airRange(S.NA[G.me]); for (const b of basesOf(G.me)) circ(S.P[b.pid].cx, S.P[b.pid].cy, r, 'rgba(94,200,255,A)'); }
  if (m && m.k === 'msl') for (const l of launchers(G.me)) circ(l.x, l.y, l.r, 'rgba(255,93,93,A)');
  if (m && m.k === 'base') for (const b of basesOf(G.me)) circ(S.P[b.pid].cx, S.P[b.pid].cy, 30, 'rgba(255,210,63,A)');
  const airMode = m && m.k === 'wing';
  for (const w of G.wings || []) {
    const mine = w.o === G.me, sel = m && m.k === 'wing' && m.w === w.id;
    if (!airMode && !sel) continue;
    const war = G.wars.some((x) => (x.a === G.me && x.b === w.o) || (x.b === G.me && x.a === w.o));
    if (!mine && !war && !sel) continue;
    const [x, y] = w2s(w.x, w.y);
    if (x < -20 || y < -20 || x > S.VW + 20 || y > S.VH + 20) continue;
    const tg = w.mission ? S.P[w.mission.pid] : null;
    const ang = tg ? Math.atan2(tg.cy - w.y, tg.cx - w.x) : -Math.PI / 2;
    c.save(); c.translate(x, y); c.rotate(ang + Math.PI / 2);
    c.fillStyle = S.NA[w.o].hex; c.strokeStyle = sel ? '#ffd23f' : '#000'; c.lineWidth = sel ? 3 : 1.5;
    c.beginPath(); c.moveTo(0, -10); c.lineTo(3, -2); c.lineTo(11, 3); c.lineTo(3, 3); c.lineTo(2, 9); c.lineTo(-2, 9); c.lineTo(-3, 3); c.lineTo(-11, 3); c.lineTo(-3, -2); c.closePath(); c.fill(); c.stroke();
    c.restore();
    if (sel && tg) { const [tx, ty] = w2s(tg.cx, tg.cy); c.strokeStyle = '#5ec8ff'; c.lineWidth = 2; c.setLineDash([6, 6]); c.beginPath(); c.moveTo(x, y); c.lineTo(tx, ty); c.stroke(); c.setLineDash([]); }
    S.wingHits.push([x, y, w]);
  }
  for (const ms of G.msl || []) {
    const p = S.P[ms.pid], k = Math.min(1, ms.t);
    const wx = ms.x0 + (p.cx - ms.x0) * k, wy = ms.y0 + (p.cy - ms.y0) * k - Math.sin(k * Math.PI) * 60;
    const [x, y] = w2s(wx, wy);
    c.fillStyle = '#ffdf6b'; c.beginPath(); c.arc(x, y, 4, 0, 6.3); c.fill();
    c.strokeStyle = 'rgba(255,200,120,.5)'; c.lineWidth = 2; const [sx, sy] = w2s(ms.x0, ms.y0); c.beginPath(); c.moveTo(sx, sy); c.lineTo(x, y); c.stroke();
  }
}
