// OFF BOX dashboard: small additions to the Brand pages. Every number, graph, hover, click and edit there is the dashboard's own, fed by the marketing sheet.
// This file only adds what the dashboard has no table for: the icons of the side list, the project switch, and the list of videos with one card per video.
// It also merges pages: a pillar shows every page inside it, a parent (Social) shows its own pages, a single page shows only itself.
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
// ---- merged pages. The real pages are drawn one after the other by the dashboard, inside one frame, and stacked here, so every hover, click and form is the original one
const SUB = { Social: ['Videos', 'Community'] }, M = { n: LS.get('obx_bp_n', ''), at: '', H: {}, key: '', sw: 0, t: 0 }, mg = document.createElement('div'); mg.className = 'ds-main bp-m';
const sb = (d, k) => d.querySelector(`.ds-side .s[data-a="g-${k}"]`), BOX = ['Off track', 'Watch', 'Healthy', 'No target', 'No number'], tick = async () => { for (let i = 0; i < 8; i++) await null; };
function leaves(d) { if (!M.n) return []; if (SUB[M.n]) return sb(d, M.n) ? [M.n, ...SUB[M.n]].filter(k => sb(d, k)) : []; const p = [...d.querySelectorAll('.ds-side .ds-p > .p')].find(x => x.title === M.n), L = p ? [...p.parentNode.querySelectorAll('.s:not(.solo)')].map(x => x.dataset.a.slice(2)) : []; return L.length > 1 ? L : []; }
function nat(d) { const x = d.querySelector('.ds-side .on:not(.bp-on)'); if (x) M.at = x.dataset.a.slice(2); return M.at; }   // the page the dashboard itself is on
const go = (d, k) => { const b = sb(d, k); if (b) window.__obxAct ? window.__obxAct('g-' + k, b) : b.click(); };
function take(d, m) {   // read the page the dashboard just drew
  const hd = m.querySelector(':scope > .ds-hd'), g = m.querySelector(':scope > .ds-grid'); if (!hd || !g) return; sw.remove(); list.remove();
  const h = { cls: g.className, st: g.getAttribute('style') || '', C: [], hs: [], L: {}, rk: '', ld: '', tg: (hd.querySelector('.ds-tg') || {}).outerHTML || '', im: (hd.querySelector('img') || {}).outerHTML || '', n: new Set([...g.querySelectorAll('[data-k]')].map(x => x.dataset.k)).size, q: null }, q = hd.querySelector('.ds-dq');
  if (q) h.q = { v: parseInt((q.querySelector('b') || {}).textContent) || 0, e: parseInt((q.querySelector('em') || {}).textContent) || 0, h: q.outerHTML }; let low = false;
  [...g.children].forEach(c => { const t = (c.querySelector('header h4') || {}).textContent || ''; if (c.classList.contains('ds-hs')) { low = true; h.hs = [...c.children].map(x => [+x.querySelector('b').textContent || 0, x.getAttribute('style') || '', x.querySelector('span').textContent]); } else if (c.classList.contains('ds-ld')) { if (/Loading|Sign in/.test(c.textContent)) h.ld = c.outerHTML; } else if (t === 'Risks here') h.rk = c.outerHTML; else if (low && BOX.includes(t) && c.querySelector(':scope > .rows')) { h.L[t] = { h: c.querySelector('header').outerHTML, c: c.className, s: c.getAttribute('style') || '', r: [...c.querySelector(':scope > .rows').children].map(x => { x.setAttribute('data-bc', M.at); return x.outerHTML; }) }; } else { c.setAttribute('data-bc', M.at); h.C.push(c.outerHTML); } });
  M.H[M.at] = h; m.textContent = '';
}
async function sweep(d, L) {
  M.sw = 1; try { for (const k of L) { go(d, k); await tick(); if (nat(d) === k) take(d, d.querySelector('.ds-main')); } M.key = '?'; M.t = Date.now(); } catch (e) { console.warn('[OBX] merged page', e); } M.sw = 0; mount();
}
function put(d, L) {
  const P = S.p && L.includes('Social') ? L.filter(k => k === 'Community') : L, H = P.map(k => [k, M.H[k]]).filter(x => x[1]), one = H[0] && H[0][1], up = k => Object.keys(SUB).find(x => SUB[x].includes(k)), B = []; if (!one) return;
  const Q = H.filter(x => x[1].q && x[1].n), N = Q.reduce((a, x) => a + x[1].n, 0), v = N ? Math.round(Q.reduce((a, x) => a + x[1].q.v * x[1].n, 0) / N) : 0, e = Q.reduce((a, x) => a + x[1].q.e, 0), q = Q.slice().sort((a, b) => Math.abs(a[1].q.v - v) - Math.abs(b[1].q.v - v))[0];
  B.push(['hd', `<div class="ds-hd">${one.im}<span class="obx-label">${esc(M.n)}</span>${q ? q[1].q.h.replace(/<em>.*?<\/em>/, '').replace(/<b>\d+%<\/b>/, `<b>${v}%</b>${e ? `<em>${e} to fill</em>` : ''}`) : ''}${(H.find(x => x[1].tg) || [0, one])[1].tg}</div>`]);
  const ld = H.find(x => x[1].ld); if (ld) B.push(['ld', `<div class="ds-grid">${ld[1].ld}</div>`]); else H.forEach(([k, h]) => { if (h.C.length) B.push(['s-' + k, `<button type="button" class="bp-s" data-a="g-${esc(k)}" style="${esc(h.st)}" title="Open ${esc(k)}">${(b => b ? b.outerHTML : '')(sb(d, k) && sb(d, k).querySelector('.ti'))}<span>${esc(up(k) && M.n !== up(k) ? up(k) + ' / ' + k : k)}</span>${ti('chevron-right')}</button><div class="${esc(h.cls)}" style="${esc(h.st)}">${h.C.join('')}</div>`]); });
  const rk = (H.find(x => x[1].rk) || [0, {}])[1].rk || '', hs = (H.find(x => x[1].hs.length) || [0, { hs: [] }])[1].hs.map((x, i) => [H.reduce((a, y) => a + ((y[1].hs[i] || [0])[0]), 0), x[1], x[2]]), box = BOX.map(t => { const A = H.filter(x => x[1].L[t]).map(x => x[1].L[t]); if (!A.length) return ''; const r = A.flatMap(x => x.r); return `<section class="${esc(A[0].c)}" style="${esc(A[0].s)}">${A[0].h.replace(/(<span class="n"[^>]*>)[^<]*/, `$1${r.length} ${r.length === 1 ? 'KPI' : 'KPIs'}`)}<div class="rows">${r.join('')}</div></section>`; }).join('');
  if (!ld && (rk || hs.length)) B.push(['end', `<div class="${esc(one.cls)}" style="${esc(one.st)}">${rk}${hs.length ? `<div class="ds-hs">${hs.map(x => `<div style="${esc(x[1])}"${x[0] ? '' : ' class="z"'}><b>${x[0]}</b><span>${esc(x[2])}</span></div>`).join('')}</div>` : ''}${box}</div>`]);
  let at = null; const keep = new Set(B.map(x => x[0])); [...mg.children].forEach(c => { if (c !== sw && !keep.has(c.dataset.b)) c.remove(); });
  B.forEach(([id, h]) => { let c = [...mg.children].find(x => x.dataset.b === id); if (!c) { c = document.createElement('div'); c.dataset.b = id; c.className = 'bp-b'; } if (c._h !== h) { c._h = h; c.innerHTML = h; } const nx = at ? at.nextSibling : mg.firstChild; if (nx !== c && !(nx === sw && sw.nextSibling === c)) mg.insertBefore(c, nx); at = c; });
  const f = mg.querySelector('.kpi-f input'); if (f && !mg.contains(document.activeElement)) f.focus({ preventScroll: true });
}
function all(d) {   // true while a merged page is open
  const m = d.querySelector('.ds-main'), at = nat(d), L = leaves(d); if (!m) return false; if (M.n && !M.sw && L.length && !L.includes(at)) M.n = '';
  if (!M.n || !L.length) { if (mg.parentNode) out(d); return false; } if (M.sw) return true;
  if (mg.parentNode !== m.parentNode) { m.after(mg); d.classList.add('bp-all'); M.key = ''; } take(d, m); if (mg.classList.contains('gx-in') !== m.classList.contains('gx-in')) mg.classList.toggle('gx-in');
  const w = m.clientWidth, h = M.H[at] || {}, key = [M.n, L, w, h.tg ? /v-kpis" class="on/.test(h.tg) : '', h.ld ? 1 : 0].join('|'), busy = !!mg.querySelector('.kpi-f'); if (M.key === '?') { if (window.__dbg) console.log('K', key); M.key = key; } if (w > 100 && !busy && (key !== M.key || (Date.now() - M.t > 6e4 && !document.getElementById('obx-gxc') && !mg.querySelector('.gx-on')))) { sweep(d, L); return true; }
  put(d, L); d.classList.toggle('bp-no', false);
  const b = SUB[M.n] ? sb(d, M.n) : [...d.querySelectorAll('.ds-side .ds-p > .p')].find(x => x.title === M.n); if (b && !b.classList.contains('bp-on')) { d.querySelectorAll('.ds-side .on').forEach(x => x.classList.remove('on', 'bp-on')); b.classList.add('on', 'bp-on'); }
  const hd = mg.querySelector('[data-b="hd"]'); if (hd && L.includes('Social')) { if (hd.nextElementSibling !== sw) { drawSw(); hd.after(sw); } } else sw.remove();
  const g = M.n === 'Social' && !S.p && mg.querySelector('[data-b="s-Videos"] > .ds-grid:not(.k)'); if (g) { if (!S.sub) listen(); if (g.lastElementChild !== list) { drawList(); g.appendChild(list); } } else { list.remove(); if (S.v !== null) { S.v = null; showPop(); } } return true;
}
function out(d) { mg.remove(); mg.textContent = ''; sw.remove(); list.remove(); M.key = ''; d.classList.remove('bp-all'); const x = d.querySelector('.ds-side'), m = d.querySelector('.ds-main'); d.querySelectorAll('.bp-on').forEach(b => b.classList.remove('on', 'bp-on')); if (x) delete x.dataset.sig; if (m && !m.firstChild) { delete m.dataset.sig; go(d, M.at); } }
window.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#obx-dash [data-a]'), d = dash(); if (!b || !d || M.sw) return; const a = b.dataset.a;
  if (a.startsWith('g-')) { if (!e.isTrusted && !b.closest('.ds-side')) return; const k = a.slice(2), p = b.matches('.ds-side .p') && b.parentNode.querySelectorAll('.s:not(.solo)').length > 1, n = p ? b.title : b.matches('.ds-side .s') && SUB[k] ? k : ''; if (n) { if (n !== M.n) { M.key = ''; mg.scrollTop = 0; } } else if (M.n) { const x = d.querySelector('.ds-side'), m = d.querySelector('.ds-main'); if (x) delete x.dataset.sig; if (m) delete m.dataset.sig; } M.n = n; LS.set('obx_bp_n', n); setTimeout(mount, 0); return; }   // at once, even when the dashboard itself has nothing to redraw
  const c = mg.contains(b) && b.closest('[data-bc]'); if (c && c.dataset.bc !== M.at) { mg.querySelectorAll('.kpi-f').forEach(x => x.remove()); go(d, c.dataset.bc); M.at = c.dataset.bc; }   // the dashboard goes to that number's own page first, so its form opens here
}, true);
function showPop() { const d = dash(); if (S.v === null || !d || !S.D || !S.D.v[S.v]) { glass.remove(); return; } glass.innerHTML = pop(); if (glass.parentNode !== d) d.appendChild(glass); glass.scrollTop = 0; }
function mount() {
  const d = dash(); if (!d || M.sw) return; if (watch.on !== d) { watch.on = d; watch.ob.disconnect(); watch.ob.observe(d, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); }
  let at = ''; Object.keys(PAGE).forEach(k => { const b = d.querySelector(`.ds-side .s[data-a="g-${k}"]`); if (!b) return; if (b.classList.contains('on') && !b.classList.contains('bp-on')) at = k; if (!b.querySelector('.ti')) b.insertAdjacentHTML('afterbegin', ti(PAGE[k])); });
  if (at && at !== 'Community') d.querySelectorAll('.ds-main .ds-grid > .ds-card').forEach(c => { const h = c.querySelector('header h4'); if (h && h.textContent === 'Risks here') c.remove(); });   // the pillar's risks show once, on Community
  const so = sb(d, 'Social'); if (so) { const p = so.parentNode, f = p.querySelector('.s'); if (f !== so) p.insertBefore(so, f); let a = so; SUB.Social.forEach(k => { const x = sb(d, k); if (!x) return; if (a.nextElementSibling !== x) a.after(x); if (!x.classList.contains('bp-sub')) x.classList.add('bp-sub'); a = x; }); }   // Videos and Community live inside Social
  if (all(d)) return;
  if (SUB.Social.includes(at)) { const t = d.querySelector('.ds-main > .ds-hd .obx-label'); if (t && t.textContent === at) t.textContent = 'Social / ' + at; }
  const m = d.querySelector('.ds-main'), g = m && m.querySelector('.ds-grid'), my = !!g && !!at && at !== 'Community', gr = my && !g.classList.contains('k'); d.classList.toggle('bp-no', my && S.p > 0);
  if (my) { if (sw.parentNode !== m || sw.nextElementSibling !== g) { drawSw(); m.insertBefore(sw, g); } } else sw.remove();
  if (gr && at === 'Videos') { if (!S.sub) listen(); if (list.parentNode !== g || g.lastElementChild !== list) { drawList(); g.appendChild(list); } } else { list.remove(); if (S.v !== null) { S.v = null; showPop(); } }
}
const watch = { on: null, ob: new MutationObserver(L => { if (L.some(r => !sw.contains(r.target) && !list.contains(r.target) && !glass.contains(r.target) && !mg.contains(r.target))) mount(); }) };
function listen() { try { S.sub = onSnapshot(doc(getFirestore(getApp()), 'meta', 'marketing'), sn => { const x = sn.exists() && sn.data(); if (!x || !x.json || x.json === S.raw) return; S.raw = x.json; S.sid = x.sid || ''; S.D = JSON.parse(x.json); drawList(); if (S.v !== null) showPop(); }, e => { S.sub = null; console.warn('[OBX] videos', e.code); }); } catch (e) { S.sub = null; } }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-bp]'); if (!b) { if (S.v !== null && !e.target.closest('.bp-pop')) { S.v = null; showPop(); } setTimeout(mount, 0); return; }
  const a = b.dataset.bp, k = a.slice(2); if (a.startsWith('p-')) { S.p = +k; S.v = null; LS.set('obx_bp_p', S.p); drawSw(); if (M.n) { const d = dash(); if (d) all(d); } mount(); showPop(); } else if (a.startsWith('v-')) { S.v = S.v === +k ? null : +k; showPop(); } else if (a === 'shut') { S.v = null; showPop(); } else if (a === 'top') { S.top = !S.top; drawList(); } else if (a === 'all') { S.all = !S.all; drawList(); } else if (a.startsWith('a-')) { S.a = k; S.all = false; drawList(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.v !== null) { S.v = null; showPop(); e.stopPropagation(); } }, true);
setInterval(() => { if (!document.hidden) mount(); }, 700); mount();
