// Customise your nation: name, leader, map colour and a simple flag.
import { S } from '../../state.js';
import { SFX } from '../../util.js';
import { paintAll } from '../../render.js';
import { me, card, btn } from '../widgets.js';
import { toast, flagBg, buildBar, hudUpdate } from '../hud.js';

const PAL = ['#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#3949ab', '#1e88e5', '#00acc1', '#00897b', '#43a047', '#7cb342', '#fdd835', '#ffb300', '#fb8c00', '#6d4c41', '#546e7a', '#f5f5f5'];
const PATS = [['v3', 'Vertical'], ['h3', 'Horizontal'], ['h2', 'Two bands'], ['cross', 'Cross'], ['diag', 'Diagonal'], ['circle', 'Sun']];
const h2r = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function draft() {
  const n = me();
  if (!S.M.cu) S.M.cu = { name: n.name, leader: n.leader || '', col: n.hex, p: (n.cflag && n.cflag.p) || 'v3', c: (n.cflag && n.cflag.c.slice()) || [n.hex, '#ffffff', '#222222'] };
  return S.M.cu;
}
export function customBody(back) {
  const d = draft();
  const sw = (h, a, v, on) => `<button class="sw ${on ? 'on' : ''}" style="background:${h}" data-a="${a}" data-v="${v}"></button>`;
  return back + card(`<label class="lab">Country name</label><input id="cu-name" class="search" maxlength="28" value="${d.name.replace(/"/g, '&quot;')}">
    <label class="lab">Leader name</label><input id="cu-lead" class="search" maxlength="28" value="${d.leader.replace(/"/g, '&quot;')}">`, 'NAME')
    + card(`<div class="sws">${PAL.map((h) => sw(h, 'cucol', h, d.col === h)).join('')}<input type="color" id="cu-col" value="${d.col}"></div>`, 'MAP COLOUR')
    + card(`<div class="flagbig" style="background:${flagBg({ cflag: { p: d.p, c: d.c } })}"></div>
      <div class="btns">${PATS.map(([k, l]) => btn(l, 'cupat', k, d.p === k ? 'or' : 'ghost')).join('')}</div>
      ${[0, 1, 2].map((i) => `<div class="sws"><span class="sm dim" style="width:52px">Colour ${i + 1}</span>${PAL.map((h) => sw(h, 'cufc', i + ':' + h, d.c[i] === h)).join('')}</div>`).join('')}`, 'FLAG')
    + `<div class="btns">${btn('Save changes', 'cusave', null, 'or')}${btn('Reset', 'cureset', null, 'ghost')}</div>`;
}
const keep = () => { const d = S.M.cu, a = document.getElementById('cu-name'), b = document.getElementById('cu-lead'), c = document.getElementById('cu-col'); if (a) d.name = a.value; if (b) d.leader = b.value; if (c && c.value.toLowerCase() !== c.defaultValue.toLowerCase()) d.col = c.value; };
export const customActs = {
  cucol(v) { keep(); S.M.cu.col = v; },
  cupat(v) { keep(); S.M.cu.p = v; },
  cufc(v) { keep(); const [i, h] = v.split(':'); S.M.cu.c[+i] = h; },
  cureset() { S.M.cu = null; },
  cusave() {
    keep(); const n = me(), d = S.M.cu;
    n.name = d.name.trim() || n.name; n.leader = d.leader.trim() || n.leader;
    n.col = h2r(d.col); n.hex = d.col; n.cflag = { p: d.p, c: d.c.slice() };
    paintAll(); S.G.labelsDirty = true; buildBar(); hudUpdate();
    toast(`${n.name} has a new look.`, true); SFX.ok();
  },
};
