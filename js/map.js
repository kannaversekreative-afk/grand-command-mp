// Build the world: decode country outlines, rasterize, split into provinces.
import { S, CELL } from './state.js';
import { clamp, hash, hex, h2r, hyp, rng, tick, $ } from './util.js';
import { ISO, LEAD, FN, LN, SUBI, IDEO_OVR, FREE, ALLI, MTN, DES, JNG } from './catalog.js';

export const proj = (lon, lat) => [
  lon * Math.PI / 180 * 796,
  -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * Math.PI / 180)) * 796
];

function fillLeader(n) {
  const L = LEAD[n.name];
  if (L) { n.leader = L[0]; n.title = L[1]; }
  else {
    n.leader = FN[(hash(n.name + 'ld') * FN.length) | 0] + ' ' + LN[(hash(n.name + 'ln') * LN.length) | 0];
    n.title = /monarchy/i.test(n.ideo) ? 'Monarch' : n.ideo === 'Theocracy' ? 'Supreme Leader' : n.free >= 70 ? (hash(n.name + 't') > 0.5 ? 'Prime Minister' : 'President') : 'President';
  }
  const subs = SUBI[n.ideo] || ['Pragmatism'];
  n.subIdeo = subs[(hash(n.name + 'sub') * subs.length) | 0];
}

function loadMsg(m) { const e = $('#lt'); if (e) e.textContent = m; }

function rasterCountry(ci) {
  const co = S.CO[ci], bb = co.bb, Y0 = S.Y0, X0 = S.X0, GW = S.GW, GH = S.GH, cgrid = S.cgrid;
  const r0 = Math.max(0, Math.floor((bb[1] - Y0) / CELL)), r1 = Math.min(GH - 1, Math.floor((bb[3] - Y0) / CELL));
  if (r1 < r0) return;
  const rows = Array.from({ length: r1 - r0 + 1 }, () => []);
  for (const a of co.rings) {
    const n = a.length / 2;
    for (let k = 0; k < n; k++) {
      const x1 = a[k * 2], y1 = a[k * 2 + 1], kk = (k + 1) % n, x2 = a[kk * 2], y2 = a[kk * 2 + 1];
      if (y1 === y2) continue;
      const ymin = Math.min(y1, y2), ymax = Math.max(y1, y2);
      const rs = Math.max(r0, Math.ceil((ymin - Y0) / CELL - 0.5)), re = Math.min(r1, Math.floor((ymax - Y0) / CELL - 0.5));
      for (let r = rs; r <= re; r++) {
        const yc = Y0 + (r + 0.5) * CELL;
        if (yc < ymin || yc >= ymax) continue;
        rows[r - r0].push(x1 + (yc - y1) * (x2 - x1) / (y2 - y1));
      }
    }
  }
  for (let i = 0; i < rows.length; i++) {
    const xs = rows[i].sort((a, b) => a - b), r = r0 + i;
    for (let j = 0; j + 1 < xs.length; j += 2) {
      const c0 = Math.max(0, Math.ceil((xs[j] - X0) / CELL - 0.5));
      const c1 = Math.min(GW - 1, Math.floor((xs[j + 1] - X0) / CELL - 0.5));
      for (let c = c0; c <= c1; c++) cgrid[r * GW + c] = ci;
    }
  }
}

function assignTerrain() {
  const P = S.P, CO = S.CO;
  for (const p of P) {
    const nm = CO[p.c].name, lat = -(p.cy / 796);
    let t = 'Plains';
    if (lat > 1.05 || nm === 'Greenland' || nm === 'Iceland') t = 'Tundra';
    else if (MTN.has(nm) || (p.reg && /Northwest|Northeast/.test(p.reg) && hash(nm + p.id + 't') > 0.72)) t = 'Mountains';
    else if (DES.has(nm) && !p.cap) t = 'Desert';
    else if (JNG.has(nm) && !p.cap && hash(nm + p.id + 'j') > 0.4) t = 'Jungle';
    else if (hash(nm + p.id + 'x') > 0.88) t = 'Hills';
    p.terr = t; p.port = false; p.fall = 0;
  }
  const coastal = P.filter((p) => p.coast), byC = {};
  for (const p of coastal) (byC[p.c] || (byC[p.c] = [])).push(p);
  for (const ci in byC) {
    const list = byC[ci].slice().sort((a, b) => (b.cap ? 1 : 0) - (a.cap ? 1 : 0) || b.n - a.n);
    const k = Math.max(1, Math.min(3, Math.ceil(list.length / 4)));
    for (let i = 0; i < k; i++) {
      list[i].port = true;
      list[i].portName = list[i].name + (list[i].cap ? ' Port' : '');
    }
  }
}

function decodeCountries() {
  const WORLD = S.WORLD;
  S.CO = WORLD.map((c, i) => {
    const rings = [];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const r of c.r) {
      const n = (r.length - 1) / 2, a = new Float32Array(n * 2);
      let x = r[1], y = r[2]; a[0] = x; a[1] = y;
      for (let k = 1; k < n; k++) { x += r[1 + k * 2]; y += r[2 + k * 2]; a[k * 2] = x; a[k * 2 + 1] = y; }
      for (let k = 0; k < n; k++) { x0 = Math.min(x0, a[k * 2]); x1 = Math.max(x1, a[k * 2]); y0 = Math.min(y0, a[k * 2 + 1]); y1 = Math.max(y1, a[k * 2 + 1]); }
      rings.push(a);
    }
    let lb = null, bs = -1;
    rings.forEach((a) => {
      let ax0 = 1e9, ax1 = -1e9, ay0 = 1e9, ay1 = -1e9;
      for (let q = 0; q < a.length; q += 2) { ax0 = Math.min(ax0, a[q]); ax1 = Math.max(ax1, a[q]); ay0 = Math.min(ay0, a[q + 1]); ay1 = Math.max(ay1, a[q + 1]); }
      const ar = (ax1 - ax0) * (ay1 - ay0);
      if (ar > bs) { bs = ar; lb = [ax0, ay0, ax1, ay1]; }
    });
    return { i, lb, name: c.n, cont: c.k, pop: c.p, gdp: c.g, area: c.a, ax: c.x, ay: c.y, col: h2r(c.c), rings, bb: [x0, y0, x1, y1] };
  });
  S.N = S.CO.length;
  S.BYN = {};
  S.CO.forEach((c) => { S.BYN[c.name] = c.i; });
  S.Y0 = 1e9; S.Y1 = -1e9;
  S.CO.forEach((c) => { S.Y0 = Math.min(S.Y0, c.bb[1]); S.Y1 = Math.max(S.Y1, c.bb[3]); });
  S.Y0 -= 20; S.Y1 += 20;
  S.GW = Math.ceil((S.X1 - S.X0) / CELL);
  S.GH = Math.ceil((S.Y1 - S.Y0) / CELL);
  S.cgrid = new Int16Array(S.GW * S.GH).fill(-1);
  S.pgrid = new Int16Array(S.GW * S.GH).fill(-1);
}

function finishWorld() {
  const { CO, P, N, BYN, pgrid, GW, GH, X0, Y0 } = S;
  S.NA = CO.map((co, i) => {
    const provs = P.filter((p) => p.c === i);
    const gpc = co.pop > 0 ? co.gdp * 1e6 / co.pop : 5000;
    const A0 = clamp(Math.round(co.pop * 3e-7 * (0.5 + Math.min(1.5, gpc / 25000))), 2, 150);
    const daily = co.gdp / 365;
    const n = {
      id: i, name: co.name, iso: ISO[co.name] || co.name.slice(0, 3).toUpperCase(), col: co.col, hex: hex(co.col), pop: co.pop, gdp: co.gdp, gpc, A0, daily,
      alive: provs.length > 0, absent: provs.length === 0, cap: -1,
      treasury: daily * 0.3 * 25, pp: 150, tax: 30, intr: 5, def: 40, infra: 30, emp: 40,
      unrest: 15, growth: 2, jobless: 10, infl: 3, gi: 1,
      mod: { inc: 0, pp: 0, res: 0, atk: 0, def: 0, spd: 0, sea: 0, unrest: 0, eco: 0 },
      rp: 80, slots: [null, null], techs: {}, al: -1, aggr: 0.3 + hash(co.name + 'a') * 1.2, cont: co.cont,
      incD: 0, costD: 0, netD: 0, upD: 0, recCost: 0, rpD: 1, casualties: 0, navyCost: 0,
      free: FREE[co.name] != null ? FREE[co.name] : Math.round(25 + hash(co.name + 'f') * 50), ideo: '',
      hist: { str: [], man: [] }, pop0: co.pop
    };
    n.ideo = IDEO_OVR[co.name] || (n.free >= 80 ? 'Liberal democracy' : n.free >= 60 ? 'Democracy' : n.free >= 40 ? 'Hybrid regime' : n.free >= 20 ? 'Authoritarian' : 'Dictatorship');
    fillLeader(n);
    n.former = n.ideo === 'Liberal democracy' ? (hash(co.name + 'fg') > 0.5 ? 'Constitutional monarchy' : 'Parliamentary republic') : n.ideo === 'Constitutional monarchy' ? 'Absolute monarchy' : n.ideo === 'Democracy' ? 'Liberal democracy' : n.ideo === 'Authoritarian' ? 'Democracy' : 'Provisional government';
    n.popG = clamp(1.4 - n.gpc / 40000 + (n.free - 50) * 0.008 + (hash(co.name + 'pg') - 0.4), -1.2, 3.2);
    n.upDiv = n.daily * 0.29 / n.A0; n.recCost = n.upDiv * 200; // Nicholas 2026-12-04: armies bleed money daily and cost real money to raise — a few batches should nearly break the treasury
    return n;
  });
  for (const n of S.NA) {
    const provs = P.filter((p) => p.c === n.id);
    const tot = provs.reduce((a, p) => a + p.n, 0) || 1;
    for (const p of provs) p.val = n.daily * p.n / tot;
    if (provs.length) {
      const co = CO[n.id];
      const cx = Math.floor((co.ax - X0) / CELL), cy = Math.floor((co.ay - Y0) / CELL);
      let pid = -1;
      if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) { pid = pgrid[cy * GW + cx]; if (pid >= 0 && P[pid].c !== n.id) pid = -1; }
      if (pid < 0) pid = provs.slice().sort((a, b) => b.n - a.n)[0].id;
      P[pid].cap = true; n.cap = pid; P[pid].reg = 'Capital Region';
      P[pid].name = provs.length > 1 ? co.name + ' Capital Region' : co.name;
    }
  }
  assignTerrain();
  S.ALS = ALLI.map((a) => ({ name: a.name, members: new Set() }));
  ALLI.forEach((a, ai) => a.m.forEach((m) => {
    const i = BYN[m];
    if (i != null && !S.NA[i].absent) { S.ALS[ai].members.add(i); S.NA[i].al = ai; }
  }));
  // Spare slots so rebel breakaways don't resize relation matrices or break saves.
  for (let i = 0; i < 16; i++) {
    S.NA.push({
      id: S.NA.length, name: 'Rebel force', iso: 'RBL', col: [80, 40, 40], hex: '#502828',
      pop: 0, gdp: 0, gpc: 2000, A0: 2, daily: 1, pop0: 0, gdp0: 0,
      alive: false, absent: true, spare: true, cap: -1, treasury: 0, pp: 0,
      tax: 20, intr: 5, def: 40, infra: 30, emp: 40,
      unrest: 40, growth: 1, jobless: 15, infl: 5, gi: 1,
      mod: { inc: 0, pp: 0, res: 0, atk: 0, def: 0, spd: 0, sea: 0, unrest: 0, eco: 0 },
      rp: 0, slots: [null, null], techs: {}, al: -1, aggr: 1.2, cont: '',
      incD: 0, costD: 0, netD: 0, upD: 0, recCost: 1, rpD: 0, casualties: 0, navyCost: 0,
      free: 20, ideo: 'Anarchy', hist: { str: [], man: [] }, leader: 'Rebel council', title: 'Commander',
      former: '', popG: 0, upDiv: 1,
    });
  }
  S.N = S.NA.length;
  const Nrel = S.N;
  S.OP = new Float32Array(Nrel * Nrel);
  const rr = rng(777);
  for (let a = 0; a < Nrel; a++) for (let b = 0; b < Nrel; b++) {
    if (a === b) continue;
    let v = (rr() - 0.5) * 40;
    if (S.NA[a].cont === S.NA[b].cont) v += 6;
    if (S.NA[a].al >= 0 && S.NA[a].al === S.NA[b].al) v += 45;
    S.OP[a * Nrel + b] = v;
  }
  S.ATW = new Uint8Array(Nrel * Nrel);
  S.NAP = new Uint8Array(Nrel * Nrel);
  S.TRD = new Uint8Array(Nrel * Nrel);
  S.SAN = new Uint8Array(Nrel * Nrel);
}

export async function buildWorld() {
  decodeCountries();
  loadMsg('Drawing borders…'); await tick();
  const order = S.CO.map((c) => c.i).sort((a, b) => S.CO[b].area - S.CO[a].area);
  order.forEach(rasterCountry);

  loadMsg('Dividing provinces…'); await tick();
  const { GW, GH, cgrid, pgrid, X0, Y0, N, CO } = S;
  const comp = new Int32Array(GW * GH).fill(-1), csz = [], cown = [], stack = new Int32Array(GW * GH);
  let nc = 0;
  for (let i = 0; i < GW * GH; i++) {
    if (cgrid[i] < 0 || comp[i] >= 0) continue;
    const ci = cgrid[i]; let sp = 0, cnt = 0; stack[sp++] = i; comp[i] = nc;
    while (sp) {
      const j = stack[--sp]; cnt++;
      const x = j % GW;
      const nb = [x > 0 ? j - 1 : -1, x < GW - 1 ? j + 1 : -1, j >= GW ? j - GW : -1, j < GW * (GH - 1) ? j + GW : -1];
      for (const k of nb) { if (k >= 0 && comp[k] < 0 && cgrid[k] === ci) { comp[k] = nc; stack[sp++] = k; } }
    }
    csz.push(cnt); cown.push(ci); nc++;
  }
  const byComp = Array.from({ length: nc }, (_, k) => new Int32Array(csz[k]));
  const fillc = new Int32Array(nc);
  for (let i = 0; i < GW * GH; i++) { const k = comp[i]; if (k >= 0) byComp[k][fillc[k]++] = i; }
  const compsOf = Array.from({ length: N }, () => []);
  for (let k = 0; k < nc; k++) compsOf[cown[k]].push(k);

  const rr = rng(12345); S.P = [];
  for (let ci = 0; ci < N; ci++) {
    const cs = compsOf[ci];
    if (!cs.length) continue;
    cs.sort((a, b) => csz[b] - csz[a]);
    const total = cs.reduce((a, k) => a + csz[k], 0);
    if (total < 3) { cs.forEach((k) => { for (const i of byComp[k]) cgrid[i] = -1; }); continue; }
    const K = clamp(Math.round(1.1 + 2.1 * Math.sqrt(CO[ci].area / 5000)), 1, 28);
    const real = cs.filter((k, idx) => idx === 0 || csz[k] >= 28), tiny = cs.filter((k) => !real.includes(k));
    const provs = [];
    for (const k of real) {
      const cells = byComp[k];
      const kc = Math.max(1, Math.round(K * csz[k] / total));
      let mx = 0, my = 0;
      for (const i of cells) { mx += i % GW; my += (i / GW) | 0; }
      mx /= cells.length; my /= cells.length;
      const seeds = [];
      if (kc === 1) seeds.push([mx, my]);
      else {
        const step = Math.max(1, Math.floor(cells.length / 2500)), smp = [];
        for (let q = 0; q < cells.length; q += step) { const i = cells[q]; smp.push([i % GW, (i / GW) | 0]); }
        seeds.push(smp[(rr() * smp.length) | 0]);
        while (seeds.length < kc) {
          let best = null, bd = -1;
          for (const p of smp) {
            let d = 1e9;
            for (const s of seeds) { const dd = (p[0] - s[0]) ** 2 + (p[1] - s[1]) ** 2; if (dd < d) d = dd; }
            if (d > bd) { bd = d; best = p; }
          }
          seeds.push(best);
        }
        for (let it = 0; it < 6; it++) {
          const sx = seeds.map(() => 0), sy = seeds.map(() => 0), sn = seeds.map(() => 0);
          for (const p of smp) {
            let b = 0, bd = 1e9;
            for (let s = 0; s < seeds.length; s++) { const dd = (p[0] - seeds[s][0]) ** 2 + (p[1] - seeds[s][1]) ** 2; if (dd < bd) { bd = dd; b = s; } }
            sx[b] += p[0]; sy[b] += p[1]; sn[b]++;
          }
          for (let s = 0; s < seeds.length; s++) if (sn[s]) seeds[s] = [sx[s] / sn[s], sy[s] / sn[s]];
        }
      }
      const recs = seeds.map(() => ({ cells: [], sx: 0, sy: 0 }));
      for (const i of cells) {
        const x = i % GW, y = (i / GW) | 0;
        let b = 0, bd = 1e9;
        for (let s = 0; s < seeds.length; s++) { const dd = (x - seeds[s][0]) ** 2 + (y - seeds[s][1]) ** 2; if (dd < bd) { bd = dd; b = s; } }
        recs[b].cells.push(i); recs[b].sx += x; recs[b].sy += y;
      }
      for (const r of recs) if (r.cells.length) provs.push(r);
    }
    for (const k of tiny) {
      const cells = byComp[k];
      let mx = 0, my = 0;
      for (const i of cells) { mx += i % GW; my += (i / GW) | 0; }
      mx /= cells.length; my /= cells.length;
      let b = 0, bd = 1e9;
      provs.forEach((r, idx) => { const dd = (r.sx / r.cells.length - mx) ** 2 + (r.sy / r.cells.length - my) ** 2; if (dd < bd) { bd = dd; b = idx; } });
      for (const i of cells) { provs[b].cells.push(i); provs[b].sx += i % GW; provs[b].sy += (i / GW) | 0; }
    }
    const co = CO[ci], bbc = [(co.bb[0] + co.bb[2]) / 2, (co.bb[1] + co.bb[3]) / 2], bw = co.bb[2] - co.bb[0], bh = co.bb[3] - co.bb[1];
    const nm = {};
    for (const r of provs) {
      const id = S.P.length;
      let mx = r.sx / r.cells.length, my = r.sy / r.cells.length, bi = r.cells[0], bd = 1e9;
      for (const i of r.cells) { const x = i % GW, y = (i / GW) | 0, dd = (x - mx) ** 2 + (y - my) ** 2; if (dd < bd) { bd = dd; bi = i; } }
      let minx = 1e9, miny = 1e9, maxx = -1, maxy = -1;
      for (const i of r.cells) { pgrid[i] = id; const x = i % GW, y = (i / GW) | 0; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
      const cx = X0 + ((bi % GW) + 0.5) * CELL, cy = Y0 + (((bi / GW) | 0) + 0.5) * CELL;
      let nme = '';
      if (provs.length > 1) {
        const dx = (cx - bbc[0]) / (bw || 1), dy = (cy - bbc[1]) / (bh || 1);
        nme = (dy < -0.17 ? 'North' : dy > 0.17 ? 'South' : '') + (dx < -0.17 ? 'west' : dx > 0.17 ? 'east' : '');
        if (!nme) nme = 'Central';
        nme = nme.replace(/^(North|South)(west|east)$/, (m, a, b) => a + b);
      }
      if (nme) { nm[nme] = (nm[nme] || 0) + 1; if (nm[nme] > 1) nme += ' ' + (['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII'][nm[nme]] || nm[nme]); }
      S.P.push({ id, c: ci, name: nme ? co.name + ' ' + nme : co.name, reg: nme || 'Homeland', n: r.cells.length, cx, cy, minx, miny, maxx, maxy, nb: [], sea: [], coast: false, owner: ci, ctrl: ci, occ: 0, val: 0, cap: false, fall: 0 });
    }
  }

  loadMsg('Linking provinces…'); await tick();
  const NP = S.P.length, nbs = S.P.map(() => new Set());
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x, a = pgrid[i]; if (a < 0) continue;
    if (x < GW - 1) { const b = pgrid[i + 1]; if (b >= 0 && b !== a) { nbs[a].add(b); nbs[b].add(a); } else if (b < 0) S.P[a].coast = true; } else S.P[a].coast = true;
    if (y < GH - 1) { const b = pgrid[i + GW]; if (b >= 0 && b !== a) { nbs[a].add(b); nbs[b].add(a); } else if (b < 0) S.P[a].coast = true; }
    if (x > 0 && pgrid[i - 1] < 0) S.P[a].coast = true;
    if (y > 0 && pgrid[i - GW] < 0) S.P[a].coast = true;
  }
  S.P.forEach((p, i) => { p.nb = [...nbs[i]]; });

  let lc = 0; const seen = new Int32Array(NP).fill(-1);
  for (let i = 0; i < NP; i++) {
    if (seen[i] >= 0) continue;
    const q = [i]; seen[i] = lc;
    while (q.length) { const a = q.pop(); for (const b of S.P[a].nb) if (seen[b] < 0) { seen[b] = lc; q.push(b); } }
    lc++;
  }
  S.P.forEach((p, i) => { p.comp = seen[i]; });
  const coastal = S.P.filter((p) => p.coast);
  for (const p of coastal) {
    const cand = [];
    for (const q of coastal) { if (q.comp === p.comp) continue; const d = hyp(p.cx - q.cx, p.cy - q.cy); if (d < 430) cand.push([d, q.id]); }
    cand.sort((a, b) => a[0] - b[0]);
    const used = new Set(); let k = 0;
    for (const [d, qid] of cand) {
      if (used.has(S.P[qid].comp)) continue;
      used.add(S.P[qid].comp);
      if (!p.sea.includes(qid)) { p.sea.push(qid); S.P[qid].sea.push(p.id); }
      if (++k >= 2) break;
    }
  }
  const uf = Array.from({ length: lc }, (_, i) => i);
  const fd = (a) => (uf[a] === a ? a : (uf[a] = fd(uf[a])));
  for (const p of S.P) for (const q of p.sea) uf[fd(p.comp)] = fd(S.P[q].comp);
  const sizes = {}; S.P.forEach((p) => { sizes[fd(p.comp)] = (sizes[fd(p.comp)] || 0) + 1; });
  const mainRoot = Object.keys(sizes).sort((a, b) => sizes[b] - sizes[a])[0] | 0;
  for (let guard = 0; guard < 80; guard++) {
    const roots = new Set(S.P.map((p) => fd(p.comp)));
    if (roots.size <= 1) break;
    const r0 = [...roots].find((r) => r !== fd(mainRoot)); if (r0 == null) break;
    let best = null, bd = 1e9;
    for (const p of coastal) {
      if (fd(p.comp) !== r0) continue;
      for (const q of coastal) {
        if (fd(q.comp) === r0) continue;
        const d = hyp(p.cx - q.cx, p.cy - q.cy);
        if (d < bd) { bd = d; best = [p.id, q.id]; }
      }
    }
    if (!best) break;
    S.P[best[0]].sea.push(best[1]); S.P[best[1]].sea.push(best[0]);
    uf[fd(S.P[best[0]].comp)] = fd(S.P[best[1]].comp);
  }
  finishWorld();
  return true;
}

export function neighNations(ni) {
  const s = new Set();
  for (const p of S.P) {
    if (p.c !== ni) continue;
    for (const q of p.nb) if (S.P[q].c !== ni) s.add(S.P[q].c);
    for (const q of p.sea) if (S.P[q].c !== ni) s.add(S.P[q].c);
  }
  return [...s];
}
