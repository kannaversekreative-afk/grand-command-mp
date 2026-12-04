// Boot the game, run the frame loop, and expose a test hook.
import { S, Q } from './state.js';
import { $, tick, ac, fmtM } from './util.js';
import { buildWorld } from './map.js';
import { newGame, dayTick, stepDay } from './sim.js';
import { moveArmies } from './military.js';
import { moveShips } from './navy.js';
import { moveWings } from './airforce.js';
import { econ, powerOf, powerRank, eqFor, transferLand, tickEconomy } from './economy.js';
import { mixOf, gdpOf, livePrices, worldOut, isOilProducer } from './goods.js';
import { declareWar, makePeace, warOf, frontInfo } from './diplomacy.js';
import { spawn, orderMove, armyStr } from './military.js';
import { aiThink, aiArmies } from './ai.js';
import {
  initColors, paintAll, paintFront, paintProvs, updateLabels, render,
  resize, worldFit, uiPad, zoomAt, clampCam, focusNation, camTo, w2s,
} from './render.js';
import { news, hudUpdate, toast } from './ui/hud.js';
import { formAlliance as fa } from './diplomacy.js';
import { openModal, closeModal, renderModal, showEnd, showWorldAsk, showTakeover, showNukeEnd, checkEvents, selUpdate, actAll, selectProv, selectArmies } from './ui/modals.js';
import { bindInput, startGame, toPick, pickNation, takeCountry, onTap, provAt, wireUi } from './ui/input.js';
import { callElection, strongestIdeo } from './politics.js';
import { splitOff } from './rebels.js';
import { tryGift } from './aid.js';

S.onNews = news;
S.onEnd = showEnd;
S.onWorldAsk = showWorldAsk;
S.onTakeover = showTakeover;
S.onToast = (h, good) => toast(h, good);
S.onNuke = (by, t) => { closeModal(true); showNukeEnd(by, t); };
S.onWarHook = (a, b, why) => declareWar(a, b, false, null, { reason: why });
S.onAllyHook = (a, b) => fa(a, b);

let last = performance.now(), lastHud = 0, acc = 0;
window.__gcFrames = 0;
window.__gcLastMs = 0;

export function afterDay() {
  const G = S.G;
  if (G.pdirty && G.pdirty.size) { paintProvs(G.pdirty); G.pdirty = new Set(); }
  if (G.fdirty) { paintFront(); G.fdirty = false; }
  if (G.labelsDirty) { updateLabels(); G.labelsDirty = false; }
  checkEvents();
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const G = S.G;
  if (G && G.phase === 'play' && !G.paused && !G.mpause && !G.over) {
    const dd = dt * G.speed / 3; // 1x = 3 real seconds per game day
    moveArmies(dd); moveShips(dd); moveWings(dd);
    acc += dd; G.tod = acc % 1;
    let g = 0;
    while (acc >= 1 && g++ < 3) { acc -= 1; G.tod = acc % 1; dayTick(); afterDay(); }
  }
  if (S.camT) {
    const k = 1 - Math.pow(0.002, dt);
    S.cam.x += (S.camT.x - S.cam.x) * k;
    S.cam.y += (S.camT.y - S.cam.y) * k;
    S.cam.s += (S.camT.s - S.cam.s) * k;
    if (Math.abs(S.cam.x - S.camT.x) < 0.5 && Math.abs(S.cam.s - S.camT.s) < 0.002) S.camT = null;
  }
  const t0 = performance.now();
  render(now);
  window.__gcLastMs = performance.now() - t0;
  window.__gcFrames++;
  if (G && G.phase === 'play' && now - lastHud > 300) { lastHud = now; hudUpdate(); selUpdate(false); }
  requestAnimationFrame(frame);
}

async function boot() {
  wireUi();
  resize();
  addEventListener('resize', () => { resize(); if (S.G && S.G.phase === 'pick') worldFit(); });
  bindInput();
  $('#lt').textContent = 'Loading the map…';
  await tick();
  const res = await fetch('./data/world.json');
  S.WORLD = await res.json();
  await buildWorld();
  initColors();
  newGame(-1, { quiet: true, seed: 5 });
  S.G.phase = 'pick'; S.G.paused = true;
  worldFit(); paintAll(); paintFront();
  $('#load').classList.add('hide');
  if (Q.has('nation')) {
    const id = S.BYN[Q.get('nation')];
    if (id != null) startGame(id, { seed: +(Q.get('seed') || 3) });
    else toPick();
  } else toPick();
  requestAnimationFrame(frame);
}

window.__GC = {
  get G() { return S.G; },
  get P() { return S.P; },
  get NA() { return S.NA; },
  get CO() { return S.CO; },
  get N() { return S.N; },
  get cam() { return S.cam; },
  get M() { return S.M; },
  get ALS() { return S.ALS; },
  get BYN() { return S.BYN; },
  get hits() { return S.hits; },
  get shipHits() { return S.shipHits; },
  get GW() { return S.GW; },
  get GH() { return S.GH; },
  aiThink, aiArmies, stepDay, startGame, toPick, openModal, closeModal,
  focusNation, camTo, onTap, provAt, w2s, act: actAll, econ,
  declareWar, makePeace, spawn, orderMove, render, selectProv, selectArmies,
  armyStr, warOf, renderModal, dayTick, paintAll, pickNation, worldFit,
  uiPad, zoomAt, clampCam, frontInfo, powerOf, powerRank, afterDay,
  S, step() { stepDay(); afterDay(); },
  mixOf, gdpOf, livePrices, worldOut, isOilProducer, eqFor, transferLand, tickEconomy, fmtM, econ,
  get fps() { return window.__gcLastMs; },
  stopCam() { S.camT = null; },
  setCam(x, y, s) { S.cam.x = x; S.cam.y = y; if (s != null) S.cam.s = s; S.camT = null; clampCam(); },
  callElection, strongestIdeo, splitOff, tryGift, takeCountry,
};

boot().catch((err) => {
  const el = $('#lt');
  if (el) el.textContent = 'Failed to load: ' + (err && err.message ? err.message : err);
  console.error(err);
});
