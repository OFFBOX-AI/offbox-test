// OFF BOX dashboard: small additions to the Brand pages. Every number, graph, hover, click and edit there is the dashboard's own, fed by the marketing sheet.
// This file only adds what the dashboard has no table for: the icons of the side list, the project switch, and the list of videos with one card per video.
// An empty number is shown as empty, never as 0.
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const APP = [['youtube', 'YouTube', 'brand-youtube-filled', '#FF4D4D'], ['tiktok', 'TikTok', 'brand-tiktok-filled', '#3EE6DF'], ['instagram', 'Instagram', 'brand-instagram', '#C77BFF'], ['x', 'X', 'brand-x-filled', '#E6E6E6']];
const PAGE = { Community: 'brand-discord-filled', Videos: 'player-play', Social: 'users-group', 'Steam page': 'brand-steam', Creators: 'speakerphone' }, S = { p: 0, a: '', v: null, all: false, top: false, D: null, sid: '', sub: null, raw: '' };
const LS = { get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
S.p = Math.min(2, Math.max(0, +LS.get('obx_bp_p', 0) || 0));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]), f = n => Number(n).toLocaleString('en-US'), nil = v => v === null || v === undefined, ti = (n, c) => `<i class="ti ti-${n}"${c ? ` style="color:${c}"` : ''}></i>`, link = u => /^https?:\/\//i.test(u || '') ? u : '';
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const ago = d => { if (!d) return ''; const n = Math.round((Date.parse(today()) - Date.parse(d)) / 864e5), t = (k, w) => k + ' ' + w + (k === 1 ? '' : 's') + ' ago'; return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 14 ? t(n, 'day') : n < 60 ? t(Math.round(n / 7), 'week') : n < 548 ? t(Math.round(n / 30.4), 'month') : t(Math.round(n / 365), 'year'); };
const sheet = t => S.D && S.D.gid && t in S.D.gid && S.sid ? 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(S.sid) + '/edit#gid=' + S.D.gid[t] : '';
const views = (v, a) => { const L = (a ? [a] : APP.map(x => x[0])).map(k => (v.a[k] || {}).v).filter(x => !nil(x)); return L.length ? L.reduce((x, y) => x + y, 0) : null; }, wl3 = v => { let n = 0; for (let i = 0; i < 3; i++) { const q = S.D.wl[plus(v.d, i)]; if (nil(q)) return null; n += q; } return n; };
const th = v => { const y = v.a.youtube || {}; return `<span class="bp-th">${y.id ? `<img src="https://i.ytimg.com/vi/${encodeURIComponent(y.id)}/mqdefault.jpg" alt="" loading="lazy">` : ti('player-play-filled')}</span>`; };

const sw = document.createElement('div'), list = document.createElement('section'), glass = document.createElement('div'); sw.className = 'bp-pj'; list.className = 'ds-card wide list bp-l'; glass.className = 'bp-pop pp-pop';
function drawSw() { sw.innerHTML = [0, 1, 2].map(i => `<button type="button" data-bp="p-${i}" class="${S.p === i ? 'on' : ''}"${i ? '' : ' title="Fling Up Together"'}><img src="pillars/experience.png" alt="">Project ${i + 1}</button>`).join('') + (S.p ? `<p>Project ${S.p + 1} has no marketing numbers yet</p>` : ''); }
function drawList() {
  if (!S.D) { list.innerHTML = '<header><h4>All videos</h4></header>'; return; }
  const all = S.D.v.filter(v => v.g === 'P1'), L = all.filter(v => !S.a || v.a[S.a]).sort((a, b) => S.top ? (views(b, S.a) || 0) - (views(a, S.a) || 0) : a.d < b.d ? 1 : -1), Z = S.all ? L : L.slice(0, 5), u = sheet('Video_Readings');
  list.innerHTML = `<header>${ti('player-play')}<h4>All videos</h4>${u ? `<a class="ds-add" href="${u}" target="_blank" rel="noopener" title="Add a video's numbers in the sheet">${ti('plus')}</a>` : ''}<button type="button" class="ds-add" data-bp="top" title="${S.top ? 'Newest first' : 'Most watched first'}">${ti(S.top ? 'calendar-down' : 'sort-descending-numbers')}</button><div class="ds-seg">${[['', 'All apps', 'apps', '']].concat(APP).map(x => `<button type="button" data-bp="a-${x[0]}" class="${S.a === x[0] ? 'on' : ''}" title="${x[1]}">${ti(x[2], x[3])}<b>${all.filter(v => !x[0] || v.a[x[0]]).length}</b></button>`).join('')}</div></header>
    <div class="bp-r">${Z.map(v => { const n = views(v, S.a), w = wl3(v); return `<button type="button" class="ds-t" data-bp="v-${S.D.v.indexOf(v)}" title="${esc(v.t)}">${th(v)}<span>${esc(v.t)}<small>${ago(v.d)}</small></span><b>${nil(n) ? '' : f(n)}<small>views</small></b><b class="w">${nil(w) ? '' : '+' + f(w)}<small>${nil(w) ? '' : 'wishlists'}</small></b></button>`; }).join('') || `<p>No ${esc((APP.find(x => x[0] === S.a) || [])[1] || '')} videos filled in yet</p>`}${L.length > 5 ? `<button type="button" class="bp-more" data-bp="all">${S.all ? 'Show less' : 'Show all ' + L.length}</button>` : ''}</div>`;
}
function pop() {
  const v = S.D.v[S.v], M = [['Views', 'v'], ['Average watched', 'aw', v.len && v.len < 35 ? 80 : 0, '%'], ['Stayed past start', 'st', 60, '%'], ['Likes', 'l'], ['Comments', 'c'], ['Shares', 'sh'], ['Saves', 'sv'], ['New followers', 'fo']], w = wl3(v), u = sheet('Video_Readings');
  return `<div class="bp-ph">${th(v)}<div><h3>${esc(v.t)}</h3><small>${ago(v.d)}${v.len ? ' · ' + v.len + ' seconds' : ''}${nil(w) ? '' : ` · <em>+${f(w)} wishlists in 3 days</em>`}</small></div><button type="button" data-bp="shut" title="Close">${ti('x')}</button></div>
    <div class="bp-tb"><span></span>${APP.map(x => { const q = v.a[x[0]], a = q && link(q.u); return a ? `<a href="${esc(a)}" target="_blank" rel="noopener" title="Watch it on ${x[1]}">${ti(x[2], x[3])}</a>` : `<span title="${x[1]}">${ti(x[2], q ? x[3] : '#4a4a4a')}</span>`; }).join('')}${M.map(r => `<span class="l">${r[0]}${r[2] ? `<small>Goal ${r[2]}%</small>` : ''}</span>` + APP.map(x => { const n = (v.a[x[0]] || {})[r[1]]; return nil(n) ? (u ? `<a class="e" href="${u}" target="_blank" rel="noopener" title="Empty. Ammar fills it in the sheet">${ti('plus')}</a>` : '<span></span>') : `<b class="${r[2] ? n >= r[2] ? 'g' : 'b' : ''}">${f(n)}${r[3] || ''}</b>`; }).join('')).join('')}</div>`;
}
const dash = () => document.getElementById('obx-dash');
function showPop() { const d = dash(); if (S.v === null || !d || !S.D || !S.D.v[S.v]) { glass.remove(); return; } glass.innerHTML = pop(); if (glass.parentNode !== d) d.appendChild(glass); glass.scrollTop = 0; }
function mount() {
  const d = dash(); if (!d) return; if (watch.on !== d) { watch.on = d; watch.ob.disconnect(); watch.ob.observe(d, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); }
  let at = ''; Object.keys(PAGE).forEach(k => { const b = d.querySelector(`.ds-side .s[data-a="g-${k}"]`); if (!b) return; if (b.classList.contains('on')) at = k; if (!b.querySelector('.ti')) b.insertAdjacentHTML('afterbegin', ti(PAGE[k])); });
  if (at && at !== 'Community') d.querySelectorAll('.ds-main .ds-grid > .ds-card').forEach(c => { const h = c.querySelector('header h4'); if (h && h.textContent === 'Risks here') c.remove(); });   // the pillar's risks show once, on Community
  const so = d.querySelector('.ds-side .s[data-a="g-Social"]'), vi = d.querySelector('.ds-side .s[data-a="g-Videos"]'); if (so && vi && so.parentNode === vi.parentNode) { if (so.nextElementSibling !== vi) so.after(vi); if (!vi.classList.contains('bp-sub')) vi.classList.add('bp-sub'); }   // Videos lives inside Social
  if (at === 'Videos') { const t = d.querySelector('.ds-main > .ds-hd .obx-label'); if (t && t.textContent === 'Videos') t.textContent = 'Social / Videos'; }
  const m = d.querySelector('.ds-main'), g = m && m.querySelector('.ds-grid'), my = !!g && !!at && at !== 'Community', gr = my && !g.classList.contains('k'); d.classList.toggle('bp-no', my && S.p > 0);
  if (my) { if (sw.parentNode !== m || sw.nextElementSibling !== g) { drawSw(); m.insertBefore(sw, g); } } else sw.remove();
  if (gr && at === 'Videos') { if (!S.sub) listen(); if (list.parentNode !== g || g.lastElementChild !== list) { drawList(); g.appendChild(list); } } else { list.remove(); if (S.v !== null) { S.v = null; showPop(); } }
}
const watch = { on: null, ob: new MutationObserver(L => { if (L.some(r => !sw.contains(r.target) && !list.contains(r.target) && !glass.contains(r.target))) mount(); }) };
function listen() { try { S.sub = onSnapshot(doc(getFirestore(getApp()), 'meta', 'marketing'), sn => { const x = sn.exists() && sn.data(); if (!x || !x.json || x.json === S.raw) return; S.raw = x.json; S.sid = x.sid || ''; S.D = JSON.parse(x.json); drawList(); if (S.v !== null) showPop(); }, e => { S.sub = null; console.warn('[OBX] videos', e.code); }); } catch (e) { S.sub = null; } }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-bp]'); if (!b) { if (S.v !== null && !e.target.closest('.bp-pop')) { S.v = null; showPop(); } setTimeout(mount, 0); return; }
  const a = b.dataset.bp, k = a.slice(2); if (a.startsWith('p-')) { S.p = +k; S.v = null; LS.set('obx_bp_p', S.p); drawSw(); mount(); showPop(); } else if (a.startsWith('v-')) { S.v = S.v === +k ? null : +k; showPop(); } else if (a === 'shut') { S.v = null; showPop(); } else if (a === 'top') { S.top = !S.top; drawList(); } else if (a === 'all') { S.all = !S.all; drawList(); } else if (a.startsWith('a-')) { S.a = k; S.all = false; drawList(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.v !== null) { S.v = null; showPop(); e.stopPropagation(); } }, true);
setInterval(() => { if (!document.hidden) mount(); }, 700); mount();
