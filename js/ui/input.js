import { ZERO } from '../config.js';
// Pointer and touch input, nation picker, and starting a game.
import { S } from '../state.js';
import { $, $$, ac, SFX, hyp, fmtPop, fmtM } from '../util.js';
import { allied } from '../relations.js';
import { orderMove, canEnter } from '../military.js';
import { orderShip, canShipEnter, carrierStrike } from '../navy.js';
import { w2s, s2w, zoomAt, clampCam, focusNation, worldFit, paintAll, paintFront, updateLabels, makeHighlightMulti, resize, barH } from '../render.js';
import { newGame } from '../sim.js';
import { hasSave, readSave, applySave, saveGame } from '../save.js';
import { toast } from './hud.js';
import { buildNav, buildBar, hudUpdate, hudHide, flag } from './hud.js';
import { openModal, closeModal, selectProv, selectArmies, selectShip, clearSel, actAll, renderModal, modeTap, setMode, sliderLive, sliderCommit, checkEvents } from './modals.js';

export function hitArmy(x, y) {
  let best = null, bd = 1e9;
  for (const h of S.hits) {
    const d = hyp(h[0] - x, h[1] - y);
    if (d < h[3] + 6 && d < bd) { bd = d; best = h[2]; }
  }
  return best;
}
export function hitShip(x, y) {
  let best = null, bd = 1e9;
  for (const h of S.shipHits) {
    const d = hyp(h[0] - x, h[1] - y);
    if (d < h[3] + 6 && d < bd) { bd = d; best = h[2]; }
  }
  return best;
}
export function provAt(x, y) {
  const [wx, wy] = s2w(x, y);
  const cx = Math.floor((wx - S.X0) / 3), cy = Math.floor((wy - S.Y0) / 3);
  if (cx < 0 || cy < 0 || cx >= S.GW || cy >= S.GH) return -1;
  let id = S.pgrid[cy * S.GW + cx];
  if (id >= 0) return id;
  // nearby land if the tap landed just offshore
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x2 = cx + dx, y2 = cy + dy;
    if (x2 < 0 || y2 < 0 || x2 >= S.GW || y2 >= S.GH) continue;
    const p = S.pgrid[y2 * S.GW + x2];
    if (p >= 0) return p;
  }
  return -1;
}

export function onTap(x, y) {
  ac();
  const G = S.G; if (!G) return;
  if (G.phase === 'pick') {
    const pid = provAt(x, y);
    if (pid >= 0) pickNation(S.P[pid].c, true);
    return;
  }
  if (G.phase !== 'play' || S.M) return;
  if (G.mode) { const pid = provAt(x, y); if (pid >= 0) modeTap(pid); return; }
  for (const h of S.wingHits || []) if (hyp(h[0] - x, h[1] - y) < 20 && h[2].o === G.me) { setMode({ k: 'wing', w: h[2].id, type: 'support' }); SFX.click(); return; }
  if (G.selShip && G.selShip.o === G.me) {
    const pid = provAt(x, y);
    if (pid >= 0) {
      if (G.selShip.type === 'carrier' && carrierStrike(G.selShip, pid)) { SFX.boom(); return; }
      if (orderShip(G.selShip, pid)) SFX.move();
      else SFX.deny();
    }
    return;
  }
  if (G.selA && G.selA.length && G.selA[0].o === G.me) {
    const pid = provAt(x, y);
    if (pid >= 0) {
      let ok = false;
      for (const a of G.selA) if (orderMove(a, pid)) ok = true;
      if (ok) SFX.move(); else SFX.deny();
    }
    return;
  }
  const sh = hitShip(x, y);
  if (sh) { selectShip(sh); SFX.click(); return; }
  const ar = hitArmy(x, y);
  if (ar) {
    const list = G.armies.filter((a) => a.o === ar.o && a.at === ar.at && !a.path.length);
    selectArmies(list.length ? list : [ar]); SFX.click(); return;
  }
  const pid = provAt(x, y);
  if (pid >= 0) { selectProv(pid); SFX.click(); }
  else clearSel();
}

function ptrDown(id, x, y) {
  S.ptr.set(id, { x, y, sx: x, sy: y, t: performance.now(), mv: 0 });
  S.camT = null;
  if (S.ptr.size === 2) {
    const [a, b] = [...S.ptr.values()];
    S.pinch = { d: hyp(a.x - b.x, a.y - b.y), s: S.cam.s };
  }
}
function ptrMove(id, x, y) {
  const p = S.ptr.get(id); if (!p) return;
  const dx = x - p.x, dy = y - p.y;
  p.mv += Math.abs(dx) + Math.abs(dy);
  p.x = x; p.y = y;
  if (S.ptr.size === 2 && S.pinch) {
    const [a, b] = [...S.ptr.values()];
    const d = hyp(a.x - b.x, a.y - b.y);
    const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
    if (S.pinch.d > 8) zoomAt(midX, midY, S.pinch.s * (d / S.pinch.d));
  } else if (S.ptr.size === 1) {
    S.cam.x -= dx / S.cam.s; S.cam.y -= dy / S.cam.s; clampCam();
  }
}
function ptrUp(id, x, y, isEnd) {
  const p = S.ptr.get(id); if (!p) return;
  S.ptr.delete(id);
  if (S.ptr.size < 2) S.pinch = null;
  if (isEnd && p.mv < 12 && performance.now() - p.t < 600 && S.ptr.size === 0) onTap(x, y);
}

export function bindInput() {
  const cv = $('#cv');
  cv.addEventListener('touchstart', (e) => { e.preventDefault(); for (const t of e.changedTouches) ptrDown(t.identifier, t.clientX, t.clientY); }, { passive: false });
  cv.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) ptrMove(t.identifier, t.clientX, t.clientY); }, { passive: false });
  cv.addEventListener('touchend', (e) => { e.preventDefault(); for (const t of e.changedTouches) ptrUp(t.identifier, t.clientX, t.clientY, true); }, { passive: false });
  cv.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) ptrUp(t.identifier, t.clientX, t.clientY, false); }, { passive: false });
  cv.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') return; cv.setPointerCapture(e.pointerId); ptrDown(e.pointerId, e.clientX, e.clientY); });
  cv.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; ptrMove(e.pointerId, e.clientX, e.clientY); });
  const upPtr = (e) => { if (e.pointerType === 'touch') return; ptrUp(e.pointerId, e.clientX, e.clientY, e.type === 'pointerup'); };
  cv.addEventListener('pointerup', upPtr);
  cv.addEventListener('pointercancel', upPtr);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, S.cam.s * (e.deltaY > 0 ? 0.9 : 1.11)); }, { passive: false });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-a],[data-m],[data-sp],select[data-a]');
    if (!t) return;
    if (t.dataset.m) {
      if (S.M && S.M.id === t.dataset.m) { closeModal(); return; }
      if (!S.G || S.G.phase !== 'play') return;
      const extra = t.dataset.m === 'inf' ? { nid: (S.G.sel != null && S.G.sel >= 0 && S.P[S.G.sel].owner !== S.G.me) ? S.P[S.G.sel].owner : S.G.me } : undefined;
      openModal(t.dataset.m, t.dataset.m === 'inf' ? 'pol' : undefined, extra);
      return;
    }
    if (t.dataset.sp != null) {
      const i = +t.dataset.sp;
      if (i === 0) S.G.paused = !S.G.paused;
      else { S.G.paused = false; S.G.spi = i; S.G.speed = [0, 1, 2, 4, 8][i]; }
      SFX.click(); hudUpdate();
      if (S.M && S.M.id === 'set') renderModal();
      return;
    }
    if (t.tagName === 'SELECT' && t.dataset.a) return;
    if (t.dataset.a) actAll(t.dataset.a, t.dataset.v, t);
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.a === 'port') actAll('port', t.value, t);
    if (t.dataset.s) { sliderCommit(t.dataset.s, +t.value); renderModal(); hudUpdate(); }
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.dataset && t.dataset.s && S.M) { S.M.draft = { ...(S.M.draft || {}), [t.dataset.s]: +t.value }; sliderLive(t.dataset.s); }
  });
  document.addEventListener('keydown', (e) => {
    if (!S.G) return;
    if (e.key === 'Escape' && S.M) { closeModal(); return; }
    if (S.G.phase !== 'play' || S.M) return;
    if (e.key === ' ') { S.G.paused = !S.G.paused; e.preventDefault(); hudUpdate(); }
    else if (e.key === 'Escape') clearSel();
  });
}

export function pickNation(id, focus) {
  S.pickId = id;
  const n = S.NA[id];
  const pr = S.P.filter((p) => p.c === id);
  if (pr.length) makeHighlightMulti(pr);
  if (focus) focusNation(id, 0.7);
  const el = $('#pick');
  el.classList.remove('hide');
  el.innerHTML = `<div class="n">${flag(id)} ${n.name}</div>
    <div class="dim">${n.iso} · ${fmtPop(n.pop)} · ${fmtM(n.gdp)} · ${n.ideo}</div>
    <div class="btns" style="margin-top:8px">
      <button class="b or" id="go-lead">Lead ${n.name}</button>
      <button class="b" id="go-list">All countries</button>
    </div>${hasSave() ? `<button class="b cont" id="go-cont">▶ Continue: ${hasSave().name} · ${hasSave().date}</button>` : ''}`;
  $('#go-lead').onclick = () => startGame(id);
  $('#go-list').onclick = () => openModal('pickl');
  const gc = $('#go-cont'); if (gc) gc.onclick = () => continueGame();
}

export function toPick() {
  newGame(-1, { quiet: true, seed: 5 });
  S.G.phase = 'pick'; S.G.paused = true;
  paintAll(); paintFront(); updateLabels();
  hudHide(true); worldFit();
  $('#pick').classList.remove('hide');
  const wb = $('#warbar'); if (wb) wb.classList.remove('show');
  const italy = S.BYN['Italy'];
  pickNation(italy != null ? italy : 0, false);
}

export function takeCountry(id) {
  const G = S.G;
  if (!G || !S.NA[id] || !S.NA[id].alive || (G.banned || []).includes(id)) return;
  if (S.NA[G.me]) S.NA[G.me].ai = true;
  G.me = id; S.NA[id].ai = false; G.repick = false; G.mpause = false; G.sel = null; G.selA = null;
  paintAll(); paintFront(); updateLabels();
  hudHide(false); buildNav(); buildBar(); hudUpdate();
  focusNation(id, 0.6);
}

export function startGame(id, opts) {
  setTimeout(barH, 60);
  newGame(id, opts || {});
  const G = S.G;
  G.phase = 'play'; G.spi = 1; G.speed = 1; G.paused = false; G.mpause = false;
  G.selA = null; G.sel = null; G.selShip = null; S.hl = null;
  paintAll(); paintFront(); updateLabels();
  hudHide(false); buildNav(); buildBar(); hudUpdate(); checkEvents();
  focusNation(id, 0.6);
  setTimeout(() => { barH(); if (S.G && S.G.phase === 'play') focusNation(id, 0.6); }, 240);
  SFX.ok();
  if (ZERO) setTimeout(() => toast('You start with nothing but land. Raise taxes in Economy, then recruit your first division in Military.', true), 800);
}

export function continueGame() {
  const d = readSave(); if (!d) return false;
  setTimeout(barH, 60);
  newGame(d.me, { quiet: true });
  applySave(d);
  const G = S.G;
  G.phase = 'play'; G.paused = false; G.mpause = false; G.over = false;
  G.selA = null; G.sel = null; G.selShip = null; G.mode = null; S.hl = null; S.M = null;
  paintAll(); paintFront(); updateLabels();
  hudHide(false); buildNav(); buildBar(); hudUpdate(); checkEvents();
  focusNation(d.me, 0.6);
  setTimeout(() => { barH(); if (S.G && S.G.phase === 'play') focusNation(d.me, 0.6); }, 240);
  SFX.ok();
  return true;
}

export function wireUi() {
  S.ui = { toPick, pickNation, startGame, takeCountry, openModal, closeModal, continueGame };
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });
  window.addEventListener('pagehide', () => saveGame());
}
