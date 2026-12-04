// Baked ocean depth plus a cheap animated shimmer and coastal foam.
import { S } from '../state.js';
import { pack } from '../util.js';

const DEEP = [12, 24, 52];
const MID = [16, 34, 70];
const SHAL = [26, 52, 98];
const LITTORAL = [44, 82, 134];
const FOAM = [70, 110, 160];

let waterCv, foamCv, noiseCv, baked = false;

function lerpC(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function makeNoise(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const im = x.createImageData(size, size);
  const u = im.data;
  // Low-frequency soft noise so the shimmer stays gentle.
  const cell = 16;
  const gx = size / cell, gy = size / cell;
  const g = [];
  for (let i = 0; i < (gx + 1) * (gy + 1); i++) g.push(Math.random());
  for (let y = 0; y < size; y++) {
    for (let x0 = 0; x0 < size; x0++) {
      const fx = x0 / cell, fy = y / cell;
      const ix = fx | 0, iy = fy | 0;
      const tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v00 = g[iy * (gx + 1) + ix], v10 = g[iy * (gx + 1) + ix + 1];
      const v01 = g[(iy + 1) * (gx + 1) + ix], v11 = g[(iy + 1) * (gx + 1) + ix + 1];
      const v = v00 * (1 - sx) * (1 - sy) + v10 * sx * (1 - sy) + v01 * (1 - sx) * sy + v11 * sx * sy;
      const i = (y * size + x0) * 4;
      const k = 180 + v * 70;
      u[i] = k; u[i + 1] = k + 8; u[i + 2] = k + 16; u[i + 3] = 40 + v * 50;
    }
  }
  x.putImageData(im, 0, 0);
  return c;
}

function chamfer(pgrid, GW, GH) {
  const dist = new Float32Array(GW * GH);
  const INF = 1e5;
  for (let i = 0; i < dist.length; i++) dist[i] = pgrid[i] >= 0 ? 0 : INF;
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - GW] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - GW - 1] + 1.414);
      if (x < GW - 1 && y > 0) d = Math.min(d, dist[i - GW + 1] + 1.414);
      dist[i] = d;
    }
  }
  for (let y = GH - 1; y >= 0; y--) {
    for (let x = GW - 1; x >= 0; x--) {
      const i = y * GW + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x < GW - 1) d = Math.min(d, dist[i + 1] + 1);
      if (y < GH - 1) d = Math.min(d, dist[i + GW] + 1);
      if (x < GW - 1 && y < GH - 1) d = Math.min(d, dist[i + GW + 1] + 1.414);
      if (x > 0 && y < GH - 1) d = Math.min(d, dist[i + GW - 1] + 1.414);
      dist[i] = d;
    }
  }
  return dist;
}

export function bakeWater() {
  const { GW, GH, pgrid } = S;
  const dist = chamfer(pgrid, GW, GH);
  waterCv = document.createElement('canvas');
  waterCv.width = GW; waterCv.height = GH;
  foamCv = document.createElement('canvas');
  foamCv.width = GW; foamCv.height = GH;
  const wx = waterCv.getContext('2d'), fx = foamCv.getContext('2d');
  const wim = wx.createImageData(GW, GH), fim = fx.createImageData(GW, GH);
  const wu = new Uint32Array(wim.data.buffer), fu = new Uint32Array(fim.data.buffer);
  for (let i = 0; i < GW * GH; i++) {
    const d = dist[i];
    if (d === 0) { wu[i] = 0; fu[i] = 0; continue; }
    let col;
    if (d < 3) col = lerpC(LITTORAL, SHAL, d / 3);
    else if (d < 10) col = lerpC(SHAL, MID, (d - 3) / 7);
    else if (d < 28) col = lerpC(MID, DEEP, (d - 10) / 18);
    else col = DEEP;
    wu[i] = pack(col[0], col[1], col[2], 255);
    if (d > 0 && d < 2.4) {
      const a = Math.round((1 - d / 2.4) * 70);
      fu[i] = pack(FOAM[0], FOAM[1], FOAM[2], a);
    }
  }
  wx.putImageData(wim, 0, 0);
  fx.putImageData(fim, 0, 0);
  noiseCv = makeNoise(256);
  baked = true;
}

export const DEEP_HEX = '#0c1834';

export function drawWater(c, now, ox, oy, sc) {
  if (!baked) return;
  c.save();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'low';
  c.drawImage(waterCv, ox, oy, S.GW * sc, S.GH * sc);
  // Scrolling soft-light shimmer.
  const t = now * 0.018;
  c.globalCompositeOperation = 'soft-light';
  c.globalAlpha = 0.22;
  const nw = 256 * Math.max(0.6, sc * 0.9);
  const oxn = ox + (t % nw) - nw, oyn = oy + ((t * 0.55) % nw) - nw;
  const W = S.GW * sc + nw * 2, H = S.GH * sc + nw * 2;
  for (let y = oyn; y < oy + S.GH * sc + nw; y += nw) {
    for (let x = oxn; x < ox + S.GW * sc + nw; x += nw) c.drawImage(noiseCv, x, y, nw, nw);
  }
  c.globalCompositeOperation = 'source-over';
  // Pulsing coastal foam.
  c.globalAlpha = 0.10 + 0.05 * Math.sin(now / 900);
  c.drawImage(foamCv, ox, oy, S.GW * sc, S.GH * sc);
  c.globalAlpha = 1;
  c.restore();
}
