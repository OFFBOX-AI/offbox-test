// OFF BOX task side panel (BETA)
// Live layer: Firebase Firestore (team-only rules). Notion stays the record; a studio script
// pushes panel edits to Notion and pulls Notion edits back every minute.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithCredential, onAuthStateChanged, signOut as fbSignOut }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, query, where,
  onSnapshot, doc, setDoc, updateDoc, serverTimestamp, arrayUnion }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const app = initializeApp({
  apiKey: 'AIzaSyB9pLFlNY9mu2VdnOoxX1al9IMjm5pqq_s',
  authDomain: 'booming-cascade-516318-b4.firebaseapp.com',
  projectId: 'booming-cascade-516318-b4',
  appId: '1:44965388843:web:8a13f7b04389322f12c06e'
});
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// ---- constants ---------------------------------------------------------------------------
const S = {   // status -> colour (Notion colours mapped onto the log palette)
  'ACTIVE': '#43D9FF', 'TODO': '#E6E6E6', 'ㅤ': '#8A8F98', 'Backlog': '#8A8F98',
  'Review': '#FFB800', 'Testing': '#FFB800', 'Changes Requested': '#FF9F43',
  'Decision Needed': '#FF5572', 'BLOCKED': '#FF5572',
  'DONE': '#39D98A', 'APPROVED': '#39D98A', 'Cancelled': '#5c5f66', 'Archived': '#5c5f66'
};
const LABEL = { 'ㅤ': 'NO STATUS', 'Changes Requested': 'CHANGES', 'Decision Needed': 'DECIDE', 'Cancelled': 'CANCELLED' };
const CLOSED = ['DONE', 'APPROVED', 'Cancelled', 'Archived'];
const MENU_STATUSES = ['TODO', 'ACTIVE', 'Review', 'Testing', 'Changes Requested', 'Decision Needed', 'BLOCKED', 'Backlog', 'DONE', 'Cancelled'];
const GROUPS = [
  { key: 'now', title: 'IN PROGRESS', color: '#43D9FF', has: s => ['ACTIVE', 'Review', 'Testing', 'Changes Requested'].includes(s) },
  { key: 'todo', title: 'TO DO', color: '#E6E6E6', has: s => s === 'TODO' || s === 'ㅤ' || !s },
  { key: 'blocked', title: 'BLOCKED / DECISION', color: '#FF5572', has: s => s === 'BLOCKED' || s === 'Decision Needed' },
  { key: 'backlog', title: 'BACKLOG', color: '#8A8F98', has: s => s === 'Backlog', collapsed: true },
  { key: 'done', title: 'DONE TODAY', color: '#39D98A', has: s => CLOSED.includes(s) }
];
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const label = s => LABEL[s] || (s || 'NO STATUS').toUpperCase();

// ---- state ---------------------------------------------------------------------------------
const st = {
  user: null, me: '', myEmails: [], myName: '', people: [], objectives: [],
  open: new Map(), closedToday: new Map(), pending: new Set(),
  view: 'mine', fromCache: true, sync: null, unsubs: [], editing: null,
  lastParent: localStorage.getItem('obx_last_parent') || ''
};

// ---- markup --------------------------------------------------------------------------------
function mount() {
  if (document.getElementById('obx-panel')) return;
  const tab = document.createElement('button');
  tab.id = 'obx-tab'; tab.className = 'obx-tab'; tab.type = 'button';
  tab.innerHTML = '<span class="obx-live"></span>TASKS<span class="obx-count" id="obx-count">-</span>';
  tab.onclick = () => openPanel(true);
  const scrim = document.createElement('div');
  scrim.className = 'obx-scrim'; scrim.onclick = () => openPanel(false);
  const panel = document.createElement('aside');
  panel.id = 'obx-panel'; panel.className = 'obx-panel'; panel.setAttribute('aria-label', 'Tasks');
  panel.innerHTML = `
    <div class="obx-head"><span class="obx-title">TASKS</span>
      <span class="obx-state" id="obx-state"><i></i><span>CONNECTING</span></span>
      <button class="obx-x" type="button" aria-label="Close" id="obx-close">&times;</button></div>
    <div class="obx-seg" id="obx-seg">
      <button type="button" data-view="mine" class="on">MINE<b id="obx-n-mine"></b></button>
      <button type="button" data-view="team">TEAM<b id="obx-n-team"></b></button>
      <button type="button" data-view="blocked">BLOCKED<b id="obx-n-blocked"></b></button>
    </div>
    <form class="obx-add" id="obx-add" autocomplete="off">
      <div class="obx-add-row"><input id="obx-new" maxlength="200" placeholder="Add a task, press Enter" />
        <button type="submit" id="obx-add-btn" disabled>ADD</button></div>
      <select id="obx-parent" aria-label="File under"></select>
    </form>
    <div class="obx-list" id="obx-list"><div class="obx-gate">Sign in to see your tasks.</div></div>
    <div class="obx-foot"><span id="obx-foot-sync">Notion sync: waiting</span>
      <button type="button" id="obx-to-log" hidden>ADD DONE TO LOG OUT</button></div>`;
  document.body.append(tab, scrim, panel);

  document.getElementById('obx-close').onclick = () => openPanel(false);
  document.getElementById('obx-seg').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    st.view = b.dataset.view;
    document.querySelectorAll('#obx-seg button').forEach(x => x.classList.toggle('on', x === b));
    render();
  };
  const inp = document.getElementById('obx-new');
  inp.oninput = () => { document.getElementById('obx-add-btn').disabled = !inp.value.trim() || !st.user; };
  document.getElementById('obx-add').onsubmit = e => { e.preventDefault(); addTask(); };
  document.getElementById('obx-parent').onchange = e => { st.lastParent = e.target.value; localStorage.setItem('obx_last_parent', st.lastParent); };
  document.getElementById('obx-to-log').onclick = addDoneToLog;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('obx-open') && !st.editing) openPanel(false); });
  window.addEventListener('online', paintState); window.addEventListener('offline', paintState);
  setInterval(paintFoot, 15000);
}

function openPanel(on) {
  document.body.classList.toggle('obx-open', on);
  if (on) { scan(); paintFoot(); const lb = document.getElementById('obx-to-log'); if (lb) lb.hidden = !(typeof mode !== 'undefined' && mode === 'out'); }
}
function scan(color) {
  const head = document.querySelector('.obx-head'); if (!head) return;
  const s = document.createElement('div'); s.className = 'scan-line'; s.style.setProperty('--scan-color', color || '#FFFFFF');
  head.appendChild(s); setTimeout(() => s.remove(), 700);
}

// ---- auth ---------------------------------------------------------------------------------
async function signInWithToken(idToken) {
  if (!idToken) return;
  if (auth.currentUser) return;
  try { await signInWithCredential(auth, GoogleAuthProvider.credential(idToken)); }
  catch (e) { console.warn('[OBX] Firebase sign-in failed', e.code || e); paintGate('Could not sign in to the task layer. Sign out and in again.'); }
}
onAuthStateChanged(auth, user => {
  st.unsubs.forEach(u => u()); st.unsubs = []; st.open.clear(); st.closedToday.clear();
  st.user = user; st.me = user ? String(user.email || '').toLowerCase() : '';
  if (!user) { paintGate('Sign in to see your tasks.'); paintState(); return; }
  listen();
});

function listen() {
  const opts = { includeMetadataChanges: true };
  const onErr = e => { console.warn('[OBX]', e); paintGate(e.code === 'permission-denied'
      ? 'This Google account is not on the OFF BOX team list.' : 'Connection problem: ' + (e.code || e.message)); };
  const apply = (map) => snap => {
    st.fromCache = snap.metadata.fromCache;
    snap.docChanges().forEach(ch => {
      if (ch.type === 'removed') map.delete(ch.doc.id);
      else map.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data(), _pending: ch.doc.metadata.hasPendingWrites });
    });
    snap.docs.forEach(d => { const t = map.get(d.id); if (t) t._pending = d.metadata.hasPendingWrites; });
    scheduleRender();
  };
  st.unsubs.push(onSnapshot(query(collection(db, 'tasks'), where('open', '==', true)), opts, apply(st.open), onErr));
  st.unsubs.push(onSnapshot(query(collection(db, 'tasks'), where('closedDay', '==', todayStr())), opts, apply(st.closedToday), onErr));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'objectives'), s => { st.objectives = (s.data() || {}).list || []; paintParents(); }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'people'), s => {
    st.people = (s.data() || {}).list || [];
    const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
    st.myEmails = me ? [me.email, ...(me.alt || [])] : [st.me];
    st.myName = me ? me.name : (st.user.displayName || st.me);
    scheduleRender();
  }, () => { st.myEmails = [st.me]; }));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'sync'), s => { st.sync = s.data() || null; paintFoot(); }, () => {}));
}

// ---- derive + render -----------------------------------------------------------------------
function allTasks() {
  const m = new Map(st.open);
  st.closedToday.forEach((v, k) => m.set(k, v));
  return [...m.values()].filter(t => !t.archived && (t.level === undefined || Number(t.level) >= 2));
}
const isMine = t => (t.assigneeEmails || []).some(e => st.myEmails.includes(e));
function viewTasks(list) {
  if (st.view === 'mine') return list.filter(isMine);
  if (st.view === 'blocked') return list.filter(t => t.status === 'BLOCKED' || t.status === 'Decision Needed');
  return list;
}

let _raf = 0;
function scheduleRender() { if (_raf) return; _raf = requestAnimationFrame(() => { _raf = 0; render(); }); }

function render() {
  paintState();
  if (!st.user) return;
  const list = document.getElementById('obx-list'); if (!list) return;
  if (st.editing) return;                                   // never redraw under an open edit
  const all = allTasks();
  const openMine = all.filter(t => isMine(t) && !CLOSED.includes(t.status));
  setText('obx-count', openMine.length);
  setText('obx-n-mine', openMine.length || '');
  setText('obx-n-team', all.filter(t => !CLOSED.includes(t.status)).length || '');
  setText('obx-n-blocked', all.filter(t => t.status === 'BLOCKED' || t.status === 'Decision Needed').length || '');

  const tasks = viewTasks(all);
  if (!tasks.length) {
    list.innerHTML = st.fromCache && !all.length ? '<div class="obx-empty">Loading tasks...</div>'
      : st.view === 'blocked' ? '<div class="obx-empty"><b>NOTHING BLOCKED</b><br>The team is clear.</div>'
      : '<div class="obx-empty"><b>ALL CLEAR</b><br>No open tasks here. Add one above.</div>';
    return;
  }
  const collapsed = JSON.parse(localStorage.getItem('obx_collapsed') || '{"backlog":true}');
  const sortKey = t => (t.deadline || '9999') + (t.name || '');
  list.innerHTML = GROUPS.map(g => {
    const rows = tasks.filter(t => g.has(t.status)).sort((a, b) => sortKey(a) < sortKey(b) ? -1 : 1);
    if (!rows.length) return '';
    const isCol = collapsed[g.key];
    return `<div class="obx-group ${g.collapsed ? 'collapsible' : ''} ${isCol && g.collapsed ? 'collapsed' : ''}" data-g="${g.key}" style="--g-color:${g.color}">
      <div class="obx-group-h">${g.title} &middot; ${rows.length}${g.collapsed ? (isCol ? ' &#9656;' : ' &#9662;') : ''}</div>
      ${rows.map(rowHTML).join('')}</div>`;
  }).join('');
  bindRows(list);
}

function rowHTML(t) {
  const c = S[t.status] || '#8A8F98';
  const today = todayStr();
  let due = '';
  if (t.deadline) {
    const cls = !CLOSED.includes(t.status) && t.deadline < today ? 'late' : (t.deadline === today ? 'due-today' : '');
    due = `<span class="${cls}">${t.deadline === today ? 'today' : t.deadline.slice(5)}</span>`;
  }
  const who = st.view !== 'mine' ? (t.assigneeNames || []).join(', ') : '';
  const sub = [t.parentName && esc(t.parentName), due, who && esc(who)].filter(Boolean).join(' &middot; ');
  let sync, tip;
  if (t._pending) { sync = '<span class="obx-sync pending" title="Saving">&#9679;</span>'; }
  else if (t.syncError) { tip = 'Notion: ' + t.syncError + ' (retrying every minute)'; sync = `<span class="obx-sync err" title="${esc(tip)}">!</span>`; }
  else if (t.dirty) { sync = '<span class="obx-sync live" title="Saved live. Sending to Notion">&#10003;</span>'; }
  else { sync = '<span class="obx-sync notion" title="Saved in Notion">&#10003;&#10003;</span>'; }
  return `<div class="obx-row" data-id="${esc(t.id)}" style="--s-color:${c}">
    <button class="obx-st" type="button" title="Tap: next status">${esc(label(t.status))}</button>
    <div class="obx-main"><div class="obx-name" title="Click to rename">${esc(t.name)}</div>${sub ? `<div class="obx-sub">${sub}</div>` : ''}</div>
    ${sync}<button class="obx-more" type="button" aria-label="More">&#8943;</button></div>`;
}

function bindRows(list) {
  list.querySelectorAll('.obx-group.collapsible .obx-group-h').forEach(h => h.onclick = () => {
    const key = h.parentElement.dataset.g;
    const c = JSON.parse(localStorage.getItem('obx_collapsed') || '{"backlog":true}'); c[key] = !c[key];
    localStorage.setItem('obx_collapsed', JSON.stringify(c)); render();
  });
  list.querySelectorAll('.obx-row').forEach(row => {
    const id = row.dataset.id;
    row.querySelector('.obx-st').onclick = () => { const t = find(id); if (t) setStatus(t, nextStatus(t.status), row); };
    row.querySelector('.obx-name').onclick = () => startRename(id, row);
    row.querySelector('.obx-more').onclick = e => openMenu(id, e.currentTarget);
  });
}
function find(id) { return st.open.get(id) || st.closedToday.get(id); }
function nextStatus(s) {
  if (s === 'ACTIVE' || s === 'Review' || s === 'Testing' || s === 'Changes Requested') return 'DONE';
  if (CLOSED.includes(s)) return 'TODO';
  return 'ACTIVE';   // TODO, no status, Backlog, BLOCKED, Decision Needed -> start it
}

// ---- writes (optimistic: Firestore shows the change instantly, then confirms) ---------------
function stamp(fields) {
  return { ...fields, updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true };
}
async function write(id, fields, dirtyFields) {
  try { await updateDoc(doc(db, 'tasks', id), stamp({ ...fields, dirtyFields: arrayUnion(...dirtyFields) })); }
  catch (e) { toast('Not saved: ' + (e.code === 'permission-denied' ? 'not allowed' : (e.code || e.message)) + '. Try again.'); console.warn(e); }
}
function setStatus(t, status, row) {
  const closed = CLOSED.includes(status);
  if (row && closed) { row.classList.add('just-done'); }
  if (typeof haptic === 'function') haptic(closed ? 24 : 10);
  write(t.id, { status, open: !closed, closedDay: closed ? todayStr() : '' }, ['status']);
}
function startRename(id, row) {
  const t = find(id); if (!t) return;
  const box = row.querySelector('.obx-name');
  st.editing = id;
  box.outerHTML = `<input class="obx-name-input" maxlength="200" value="${esc(t.name)}">`;
  const inp = row.querySelector('.obx-name-input'); inp.focus(); inp.select();
  let done = false;
  const finish = save => {
    if (done) return; done = true; st.editing = null;
    const v = inp.value.trim();
    if (save && v && v !== t.name) write(id, { name: v }, ['name']);
    render();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
  inp.onblur = () => finish(true);
}
function openMenu(id, anchor) {
  closeMenu();
  const t = find(id); if (!t) return;
  const m = document.createElement('div'); m.className = 'obx-menu'; m.id = 'obx-menu';
  m.innerHTML = MENU_STATUSES.map(s => `<button type="button" data-s="${esc(s)}"><i class="sw" style="--s-color:${S[s]}"></i>${esc(label(s))}</button>`).join('')
    + '<hr><button type="button" data-a="rename">Rename</button>'
    + (t.notionUrl ? `<button type="button" data-a="notion">Open in Notion</button>` : '');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8) + 'px';
  m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const row = document.querySelector(`.obx-row[data-id="${CSS.escape(id)}"]`);
    if (b.dataset.s) setStatus(t, b.dataset.s, row);
    if (b.dataset.a === 'rename' && row) startRename(id, row);
    if (b.dataset.a === 'notion') window.open(t.notionUrl, '_blank', 'noopener');
    closeMenu();
  };
  setTimeout(() => document.addEventListener('click', closeMenuOutside, { once: true }), 0);
}
function closeMenuOutside(e) { if (!e.target.closest('#obx-menu')) closeMenu(); else document.addEventListener('click', closeMenuOutside, { once: true }); }
function closeMenu() { const m = document.getElementById('obx-menu'); if (m) m.remove(); }

async function addTask() {
  const inp = document.getElementById('obx-new');
  const name = inp.value.trim(); if (!name || !st.user) return;
  const sel = document.getElementById('obx-parent');
  const parent = st.objectives.find(o => o.id === sel.value);
  if (!parent) { toast('Pick where the task goes (objective) first.'); sel.focus(); return; }
  const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
  const id = 'local_' + crypto.getRandomValues(new Uint32Array(3)).reduce((a, n) => a + n.toString(36), '').replace(/[^a-z0-9]/gi, '').slice(0, 20).padEnd(10, '0');
  inp.value = ''; document.getElementById('obx-add-btn').disabled = true;
  try {
    await setDoc(doc(db, 'tasks', id), {
      name, status: 'TODO', open: true, parentId: parent.id, parentName: parent.name, pillarName: parent.pillar || '',
      objectiveId: parent.id, level: 2, assigneeEmails: [me ? me.email : st.me], assigneeNames: [me ? me.name : st.myName],
      deadline: todayStr(), priority: '', source: 'panel', createdBy: st.me, createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: ['name', 'status', 'deadline'],
      notionId: null, closedDay: ''
    });
    scan('#39D98A');
  } catch (e) { inp.value = name; toast('Not added: ' + (e.code || e.message)); console.warn(e); }
}

function paintParents() {
  const sel = document.getElementById('obx-parent'); if (!sel) return;
  const cur = sel.value || st.lastParent;
  let lastPillar = null, html = '<option value="">File under objective...</option>';
  st.objectives.forEach(o => {
    if (o.pillar !== lastPillar) { if (lastPillar !== null) html += '</optgroup>'; html += `<optgroup label="${esc(o.pillar || 'Other')}">`; lastPillar = o.pillar; }
    html += `<option value="${esc(o.id)}">${esc(o.name)}</option>`;
  });
  if (lastPillar !== null) html += '</optgroup>';
  sel.innerHTML = html;
  if (cur && st.objectives.some(o => o.id === cur)) sel.value = cur;
}

// Log out: drop today's done tasks into "What got done" (hours left for the person to fill).
function addDoneToLog() {
  if (typeof state === 'undefined' || !Array.isArray(state.completed)) return;
  const done = allTasks().filter(t => isMine(t) && CLOSED.includes(t.status) && t.closedDay === todayStr());
  const have = new Set(state.completed.map(c => (c.text || '').trim().toLowerCase()));
  const add = done.filter(t => !have.has(t.name.trim().toLowerCase()));
  if (!add.length) { toast(done.length ? 'Already in your log out.' : 'No tasks marked done today yet.'); return; }
  add.forEach(t => state.completed.push({ text: t.name, projectCostCenter: null, hoursSpentMinutes: null }));
  try { renderCompletedList(); refreshCombo(); updateCard('completed', allTasksComplete()); updateTotalHoursDisplay(); updateSubmitState(); } catch (e) { console.warn(e); }
  if (typeof runPageScan === 'function') runPageScan('#39D98A');
  toast(add.length + ' done task' + (add.length > 1 ? 's' : '') + ' added. Fill in the hours.');
  openPanel(false);
}

// ---- small UI helpers -------------------------------------------------------------------
function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
function paintGate(msg) { const l = document.getElementById('obx-list'); if (l) l.innerHTML = `<div class="obx-gate">${esc(msg)}</div>`; setText('obx-count', '-'); }
function paintState() {
  const el = document.getElementById('obx-state'), tab = document.getElementById('obx-tab'); if (!el) return;
  const online = navigator.onLine;
  let cls = '', txt = 'CONNECTING';
  if (!st.user) { txt = 'SIGNED OUT'; }
  else if (!online) { cls = 'off'; txt = 'OFFLINE, SAVED ON DEVICE'; }
  else if (!st.fromCache) { cls = 'live'; txt = 'LIVE'; }
  el.className = 'obx-state ' + cls; el.querySelector('span').textContent = txt;
  if (tab) tab.classList.toggle('is-live', cls === 'live');
}
function paintFoot() {
  const s = st.sync; if (!s || !s.lastTick) return setText('obx-foot-sync', 'Notion sync: waiting');
  const secs = Math.max(0, Math.round((Date.now() - new Date(s.lastTick).getTime()) / 1000));
  const ago = secs < 90 ? secs + 's ago' : Math.round(secs / 60) + 'm ago';
  setText('obx-foot-sync', (s.lastError ? 'Notion sync error, retrying' : 'Notion synced ' + ago));
}
function toast(msg) { if (typeof showFormToast === 'function') showFormToast(msg); else console.log('[OBX]', msg); }

// ---- wire into the log page's Google sign-in -----------------------------------------------
window.OBXTasks = {
  onCredential: signInWithToken,
  signOut: () => fbSignOut(auth).catch(() => {}),
  open: () => openPanel(true)
};
mount();
try {
  const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null');
  if (a && a.token && a.exp * 1000 > Date.now() + 30000) signInWithToken(a.token);
} catch (e) {}
