// Allies occasionally gift a small percentage of what they actually have.
// The giver always loses the gift. Croatia cannot hand out a trillion dollars.
import { S } from './state.js';
import { fmtM } from './util.js';
import { allied } from './relations.js';
import { armyStr, addTroops } from './military.js';
import { surplus, gdpOf } from './goods.js';

const PAIR_CD = 90;   // days before the same pair gifts again
const PLAYER_CD = 55; // days between popups for the player
const P_PLAYER = 0.018; // ~once every 2 months if you have allies
const P_AI = 0.004;

function relK(a, b) {
  const op = (S.OP && S.OP[a.id * S.N + b.id]) || 0;
  return 0.6 + Math.max(-20, Math.min(80, op)) / 200; // 0.5–1.0
}
function pct() {
  // Small slice of what they have: 2–8%, nudged by the roll.
  return 0.02 + S.R() * 0.06;
}
function alliesOf(id) {
  return S.NA.filter((n) => n.alive && n.id !== id && !n.spare && !n.absent && allied(n.id, id) && !S.G.wars.some((w) => (w.a === n.id && w.b === id) || (w.b === n.id && w.a === id)));
}
function pairKey(a, b) { return a < b ? a + ':' + b : b + ':' + a; }

function takeMoney(g, frac) {
  const have = Math.max(0, g.treasury);
  const amt = Math.min(have * frac, have);
  // Must be a real slice of what they have, but even a small treasury can give a little.
  if (amt < 1 || amt > have) return 0;
  g.treasury -= amt;
  return amt;
}
function takeTroops(g, frac) {
  const have = armyStr(g.id);
  const want = Math.floor(have * frac);
  if (want < 1 || have - want < 1) return 0;
  let left = want;
  const stacks = S.G.armies.filter((a) => a.o === g.id && a.str > 0).sort((a, b) => b.str - a.str);
  for (const a of stacks) {
    if (left <= 0) break;
    const t = Math.min(left, Math.max(0, a.str - 0.3));
    if (t < 0.3) continue;
    a.str -= t; left -= t;
  }
  S.G.armies = S.G.armies.filter((a) => a.str >= 0.3);
  return want - left;
}
function takeGoods(g, k, frac) {
  g.store = g.store || { oil: 0, food: 0, com: 0 };
  const have = Math.max(0, g.store[k] || 0);
  const amt = have * frac;
  if (amt < 0.2) return 0;
  g.store[k] = have - amt;
  return amt;
}
function takeStockCash(g, frac) {
  // Ally spends a slice of its treasury to buy market shares for the recipient.
  return takeMoney(g, frac);
}

const CASH_LINE = [
  (a, n, v) => `Since you and ${a.name} are allies, they invested in an AI startup that just launched in ${n.name}. <b>+${fmtM(v)}</b>`,
  (a, n, v) => `${a.name} wired a development grant to ${n.name} — a slice of their own treasury. <b>+${fmtM(v)}</b>`,
  (a, n, v) => `Your ally ${a.name} sold a sovereign bond issue and sent the proceeds to ${n.name}. <b>+${fmtM(v)}</b>`,
  (a, n, v) => `${a.name}'s finance ministry approved an aid package for ${n.name}. <b>+${fmtM(v)}</b>`,
  (a, n, v) => `A state fund in ${a.name} took a stake in ${n.name}'s industry and transferred the cash. <b>+${fmtM(v)}</b>`,
];
// fix the broken template - I'll just not use index 3
CASH_LINE[3] = (a, n, v) => `As allies, ${a.name} covered a budget shortfall in ${n.name}. <b>+${fmtM(v)}</b>`;

const TROOP_LINE = [
  (a, n, v) => `${a.name} has deployed <b>${v} divisions</b> to stand with ${n.name}. They came out of ${a.name}'s own army.`,
  (a, n, v) => `Volunteer brigades from ${a.name} arrived in ${n.name}: <b>+${v} divisions</b>.`,
  (a, n, v) => `${a.name} rotated a share of its forces to ${n.name} under the alliance. <b>+${v} divisions</b>.`,
];
const GOOD_NAME = { oil: 'oil', food: 'food', com: 'commodities' };
const GOOD_LINE = [
  (a, n, v, k) => `${a.name} shipped a share of its ${GOOD_NAME[k]} stores to ${n.name}. <b>+${fmtM(v)}</b> of ${GOOD_NAME[k]}.`,
  (a, n, v, k) => `As allies, ${a.name} released strategic ${GOOD_NAME[k]} reserves to ${n.name}. <b>+${fmtM(v)}</b>.`,
  (a, n, v, k) => `${a.name} diverted part of its ${GOOD_NAME[k]} production stockpile to ${n.name}. <b>+${fmtM(v)}</b>.`,
];
const STOCK_LINE = [
  (a, n, v, k, label) => `${a.name} bought ${label} shares for ${n.name} with its own treasury. <b>+${fmtM(v)}</b> in holdings.`,
  (a, n, v, k, label) => `Since you and ${a.name} are allies, their sovereign fund picked up ${label} on ${n.name}'s behalf. <b>+${fmtM(v)}</b>.`,
  (a, n, v, k, label) => `${a.name} transferred a market position in ${label} to ${n.name}. <b>+${fmtM(v)}</b>.`,
];

function pick(arr) { return arr[(S.R() * arr.length) | 0]; }

export function tryGift(giver, recv, forPlayer) {
  const frac = pct() * relK(giver, recv);
  const kinds = [];
  if (giver.treasury > Math.max(5, giver.daily)) kinds.push('cash');
  if (armyStr(giver.id) >= 4) kinds.push('troops');
  giver.store = giver.store || { oil: 0, food: 0, com: 0 };
  for (const k of ['oil', 'food', 'com']) if ((giver.store[k] || 0) > 1) kinds.push('good:' + k);
  if (giver.treasury > Math.max(8, giver.daily * 2) && S.G.mk && S.G.mk.px) kinds.push('stock');
  if (!kinds.length) return null;
  // Try the rolled kind first, then the others, so a failed type doesn't eat the gift.
  const first = kinds[(S.R() * kinds.length) | 0];
  const order = [first, ...kinds.filter((k) => k !== first)];
  for (const kind of order) {
  let title = 'An ally helps out', html = '', applied = false;

  if (kind === 'cash') {
    const amt = takeMoney(giver, frac);
    if (!amt) continue;
    recv.treasury += amt;
    html = pick(CASH_LINE)(giver, recv, amt);
    title = `${giver.name} sent money`;
    applied = true;
  } else if (kind === 'troops') {
    const at = recv.cap >= 0 && S.P[recv.cap] && S.P[recv.cap].ctrl === recv.id ? recv.cap : (S.P.find((p) => p.ctrl === recv.id) || {}).id;
    if (at == null) continue;
    const div = takeTroops(giver, frac);
    if (!div) continue;
    addTroops(recv.id, at, div);
    html = pick(TROOP_LINE)(giver, recv, Math.round(div));
    title = `${giver.name} sent troops`;
    applied = true;
  } else if (kind.startsWith('good:')) {
    const k = kind.slice(5);
    const amt = takeGoods(giver, k, frac);
    if (!amt) continue;
    recv.store = recv.store || { oil: 0, food: 0, com: 0 };
    recv.store[k] = (recv.store[k] || 0) + amt;
    html = pick(GOOD_LINE)(giver, recv, amt, k);
    title = `${giver.name} sent ${GOOD_NAME[k]}`;
    applied = true;
  } else if (kind === 'stock') {
    const cash = takeStockCash(giver, frac);
    if (!cash) continue;
    const mk = S.G.mk;
    const opts = ['oil', 'food', 'com', 'idx'];
    const k = opts[(S.R() * opts.length) | 0];
    const px = mk.px[k] || 1;
    if (forPlayer) { mk.hold[k] = (mk.hold[k] || 0) + cash / px; }
    else recv.treasury += cash;
    const label = k === 'idx' ? 'the world index' : k === 'com' ? 'commodities' : k;
    html = pick(STOCK_LINE)(giver, recv, cash, k, label);
    title = `${giver.name} bought stocks`;
    applied = true;
  }
  if (applied) {
    // A real gift also lifts growth for a while. Size follows the gift vs the receiver's GDP.
    const worth = kind === 'cash' ? 1 : 0.6;
    const g = Math.max(1, gdpOf(recv) || recv.gdp || 1);
    recv.giftG = (recv.giftG || 0) + Math.min(2.5, 0.15 * worth + (giver.daily || 1) * frac * worth / g * 40);
    return { title, html, giver: giver.id, recv: recv.id };
  }
  }
  return null;
}

export function tickAid() {
  const G = S.G; if (!G || G.over) return;
  G.aidCd = G.aidCd || {};
  const day = G.day, me = G.me;
  const cool = (a, b) => (G.aidCd[pairKey(a, b)] || 0) <= day;

  // Player gifts: occasional popup, never spammy.
  if ((G.aidPlayerOn || 0) <= day && S.R() < P_PLAYER) {
    const mine = S.NA[me];
    const als = alliesOf(me).filter((a) => cool(a.id, me) && a.treasury + armyStr(a.id) > 0);
    if (als.length && mine && mine.alive) {
      const giver = als[(S.R() * als.length) | 0];
      const ev = tryGift(giver, mine, true);
      if (ev) {
        G.aidCd[pairKey(giver.id, me)] = day + PAIR_CD + ((S.R() * 40) | 0);
        G.aidPlayerOn = day + PLAYER_CD + ((S.R() * 30) | 0);
        G.events.push({ type: 'aid', title: ev.title, html: ev.html });
      }
    }
  }

  // AI allies help each other the same way, quietly, even rarer.
  if (S.R() < P_AI) {
    const live = S.NA.filter((n) => n.alive && !n.spare && n.id !== me);
    const a = live[(S.R() * live.length) | 0];
    if (a) {
      const als = alliesOf(a.id).filter((b) => b.id !== me && cool(a.id, b.id));
      if (als.length) {
        const b = als[(S.R() * als.length) | 0];
        const ev = tryGift(a, b, false);
        if (ev) {
          G.aidCd[pairKey(a.id, b.id)] = day + PAIR_CD + 40;
          if (S.R() < 0.35) S.onNews && S.onNews(`<b style="color:${a.hex}">${a.name}</b> sent aid to ally <b style="color:${b.hex}">${b.name}</b>.`);
        }
      }
    }
  }
}

// Stockpiles grow from daily surplus so gifts come from real stores.
export function storeGoods(n) {
  if (!n.alive) return;
  n.store = n.store || { oil: 0, food: 0, com: 0 };
  for (const k of ['oil', 'food', 'com']) {
    const s = surplus(n, k);
    if (s > 0) n.store[k] += s;
  }
}
