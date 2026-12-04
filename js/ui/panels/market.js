// Trade tile: the stock market. Trade deals live on Diplomacy, not here.
import { S } from '../../state.js';
import { fmtM, SFX } from '../../util.js';
import { MARKETS, change, buy, sell, value, weights, produce, surplus } from '../../goods.js';
import { me, card, sect, btn, flag, spark } from '../widgets.js';
import { toast } from '../hud.js';

const px = (v) => fmtM(v);
export function marketBody(back) {
  const G = S.G, mk = G.mk, n = me();
  const sel = (S.M.mk && S.M.mk !== 'svc') ? S.M.mk : 'idx';
  const rows = MARKETS.map((m) => {
    const c = change(m.k), up = c >= 0, val = value(m.k), pl = val - mk.paid[m.k];
    return `<div class="mrow ${sel === m.k ? 'on' : ''}" data-a="mksel" data-v="${m.k}"><div style="flex:1;min-width:0"><b>${m.name}</b><div class="sm dim">${val > 0.01 ? `You hold ${fmtM(val)} · <span class="${pl >= 0 ? 'pos' : 'neg'}">${pl >= 0 ? '+' : '−'}${fmtM(Math.abs(pl))}</span>` : m.desc}</div></div>
      <div class="mchart">${spark(mk.hist[m.k].slice(-90), up ? '#3dba6e' : '#ff5d5d')}</div><div class="mpx"><b>${px(mk.px[m.k])}</b><div class="sm ${up ? 'pos' : 'neg'}">${up ? '▲' : '▼'} ${Math.abs(c).toFixed(1)}%</div></div></div>`;
  }).join('');
  const m = MARKETS.find((x) => x.k === sel), amt = Math.max(n.daily * 2, n.treasury * 0.05), big = Math.max(n.daily * 8, n.treasury * 0.2);
  const trade = card(`<div class="row0"><b>${m.name}</b><span class="dim sm">30-day change ${change(sel).toFixed(1)}% · 1-year ${change(sel, 364).toFixed(1)}%</span></div>
    <div class="bigchart">${spark(mk.hist[sel], change(sel, 364) >= 0 ? '#3dba6e' : '#ff5d5d')}</div>
    <div class="btns">${btn(`Buy ${fmtM(amt)}`, 'mkbuy', 0.05, 'gb')}${btn(`Buy ${fmtM(big)}`, 'mkbuy', 0.2, 'gb')}${btn('Sell half', 'mksell', 0.5, 'ghost', mk.hold[sel] <= 0)}${btn('Sell all', 'mksell', 1, 'rb', mk.hold[sel] <= 0)}</div>`, 'TRADE');
  const idx = sel === 'idx' ? card(weights(10).map(([c, w]) => `<div class="row0 sm">${flag(c.id)} <span style="flex:1;margin-left:6px">${c.name}</span><b>${(w * 100).toFixed(1)}%</b></div>`).join(''), 'BIGGEST WEIGHTS (BY GDP)') : '';
  const g = (k, label) => {
    const s = surplus(n, k), p = produce(n, k);
    return `<div class="row0 sm"><span style="flex:1">${label}</span><span class="dim">makes ${fmtM(p)}/d</span> <b class="${s >= 0 ? 'pos' : 'neg'}">${s >= 0 ? 'sells' : 'imports'} ${fmtM(Math.abs(s))}/d</b></div>`;
  };
  const prod = card(g('food', 'Food') + g('com', 'Commodities') + g('oil', 'Oil') + g('svc', 'Services')
    + `<div class="sm dim" style="margin-top:6px">Countries make food, commodities and services. Surplus is sold each day; shortages are imported. Oil is also a stock. Services add income but are not a stock. Trade deals are signed in Diplomacy.</div>`
    + (n.sellD != null ? `<div class="row0" style="margin-top:4px"><span>Net from production</span><b class="${n.sellD >= 0 ? 'pos' : 'neg'}">${n.sellD >= 0 ? '+' : '−'}${fmtM(Math.abs(n.sellD))}/d</b></div>` : ''), 'YOUR PRODUCTION');
  return back + sect('STOCK MARKET') + rows + trade + idx + prod;
}

export const mkActs = {
  mksel(v) { S.M.mk = v; },
  mkbuy(v) { const n = me(); const e = buy(S.M.mk || 'idx', Math.max(n.daily * (+v > 0.1 ? 8 : 2), n.treasury * +v)); if (e) { toast(e); SFX.deny(); } else SFX.buy(); },
  mksell(v) { const e = sell(S.M.mk || 'idx', +v); if (e) { toast(e); SFX.deny(); } else SFX.ok(); },
};
