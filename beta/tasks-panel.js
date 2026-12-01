// OFF BOX tasks card (BETA)
// Live layer: Firebase Firestore (team-only rules). Notion stays the record; the studio's sync script
// pushes edits to Notion and pulls Notion edits back every minute.
// Marking a task done adds it to "What got done" automatically; reopening removes it again.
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

// ---- constants -------------------------------------------------------------------------------
const S = {
  'ACTIVE': '#43D9FF', 'TODO': '#E6E6E6', 'ㅤ': '#8A8F98', 'Backlog': '#8A8F98',
  'Review': '#FFB800', 'Testing': '#FFB800', 'Changes Requested': '#FFB800',
  'Decision Needed': '#FF5572', 'BLOCKED': '#FF5572',
  'DONE': '#39D98A', 'APPROVED': '#39D98A', 'Cancelled': '#8A8F98', 'Archived': '#8A8F98'
};
const ICON = {   // Tabler icons, same set the log page loads
  'ACTIVE': 'ti-player-play-filled', 'TODO': 'ti-circle', 'ㅤ': 'ti-circle-dashed', 'Backlog': 'ti-circle-dashed',
  'Review': 'ti-eye', 'Testing': 'ti-flask', 'Changes Requested': 'ti-arrow-back-up',
  'Decision Needed': 'ti-help', 'BLOCKED': 'ti-lock', 'DONE': 'ti-check', 'APPROVED': 'ti-checks',
  'Cancelled': 'ti-x', 'Archived': 'ti-archive'
};
const CLOSED = ['DONE', 'APPROVED', 'Cancelled', 'Archived'];
const MENU = ['TODO', 'ACTIVE', 'Review', 'BLOCKED', 'Decision Needed', 'Backlog', 'DONE', 'Cancelled'];
const SECTIONS = [
  { title: 'Now', color: '#43D9FF', has: s => ['ACTIVE', 'Review', 'Testing', 'Changes Requested'].includes(s) },
  { title: 'Blocked', color: '#FF5572', has: s => s === 'BLOCKED' || s === 'Decision Needed' },
  { title: 'To do', color: '#E6E6E6', has: s => s === 'TODO' || s === 'ㅤ' || !s },
  { title: 'Done today', color: '#39D98A', has: s => CLOSED.includes(s) && s !== 'Cancelled' && s !== 'Archived' }
];
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

// ---- state -------------------------------------------------------------------------------------
const st = {
  user: null, me: '', myEmails: [], people: [], profiles: {}, objectives: [],
  open: new Map(), closedToday: new Map(), fromCache: true, sync: null, unsubs: [], editing: null,
  team: LS.get('obx_team', false), side: LS.get('obx_side', 'left'), lastParent: LS.get('obx_last_parent', ''),
  logDay: null
};

// ---- markup: one more question card + one more square button in the name strip -----------------
function mount() {
  if (document.getElementById('obx-card')) return;
  const btns = document.querySelector('.name-export-btns');
  if (btns) {
    const t = document.createElement('button');
    t.type = 'button'; t.id = 'obx-toggle'; t.className = 'icon-sq-btn name-act-btn obx-toggle';
    t.title = 'Show or hide my tasks'; t.setAttribute('aria-label', 'Show or hide my tasks');
    t.innerHTML = '<i class="ti ti-checklist"></i>';
    t.onclick = () => setOpen(!document.body.classList.contains('obx-open'));
    btns.insertBefore(t, btns.firstChild);
  }
  const card = document.createElement('div');
  card.id = 'obx-card'; card.className = 'question-card'; card.style.setProperty('--q-color', '#43D9FF');
  card.innerHTML = `
    <div class="q-header-block" style="background:#43D9FF">
      <div class="num" id="obx-me"><i class="ti ti-user"></i></div>
      <i class="ti ti-checklist q-icon" aria-hidden="true"></i>
      <div class="title">Tasks<span class="obx-sub-title" id="obx-scope">MINE</span></div>
      <div class="q-actions">
        <button type="button" class="q-act" id="obx-team" title="Mine / whole team"><i class="ti ti-users"></i></button>
        <button type="button" class="q-act" id="obx-side" title="Move to the other side"><i class="ti ti-arrows-left-right"></i></button>
        <button type="button" class="q-act q-info-btn" data-tip="Tap the coloured square to move a task on (to do, doing, done). Click a name to rename. Done tasks go into What got done by themselves. Notion updates within a minute." aria-label="How this works"><i class="ti ti-info-circle"></i></button>
        <button type="button" class="q-act q-reset-btn" id="obx-close" title="Hide"><i class="ti ti-x"></i></button>
      </div>
    </div>
    <div class="q-content active">
      <form class="obx-add" id="obx-add" autocomplete="off">
        <input type="text" id="obx-new" maxlength="200" placeholder="New task, press Enter" enterkeyhint="done">
        <select id="obx-parent" aria-label="Goes under"></select>
      </form>
      <div class="obx-list" id="obx-list"><div class="obx-empty">SIGN IN TO SEE YOUR TASKS</div></div>
      <div class="obx-foot" id="obx-foot"><i class="dot"></i><span id="obx-foot-txt">Connecting</span></div>
    </div>`;
  const grid = document.getElementById('questions-grid');
  (grid && grid.parentNode ? grid.parentNode : document.body).insertBefore(card, grid || null);

  document.getElementById('obx-close').onclick = () => setOpen(false);
  document.getElementById('obx-side').onclick = () => { st.side = st.side === 'left' ? 'right' : 'left'; LS.set('obx_side', st.side); applySide(); };
  document.getElementById('obx-team').onclick = () => { st.team = !st.team; LS.set('obx_team', st.team); render(); };
  document.getElementById('obx-add').onsubmit = e => { e.preventDefault(); addTask(); };
  document.getElementById('obx-parent').onchange = e => { st.lastParent = e.target.value; LS.set('obx_last_parent', st.lastParent); };
  window.addEventListener('online', paintFoot); window.addEventListener('offline', paintFoot);
  setInterval(paintFoot, 15000);
  applySide();
  setOpen(LS.get('obx_open', true), true);
}
function applySide() {
  document.body.classList.toggle('obx-left', st.side === 'left');
  document.body.classList.toggle('obx-right', st.side !== 'left');
}
function setOpen(on, silent) {
  document.body.classList.toggle('obx-open', !!on);
  LS.set('obx_open', !!on);
  const t = document.getElementById('obx-toggle'); if (t) t.classList.toggle('on', !!on);
  if (on && !silent && typeof runScanEffect === 'function') runScanEffect(document.getElementById('obx-card'), '#43D9FF');
}

// ---- auth -------------------------------------------------------------------------------------
async function signInWithToken(idToken) {
  if (!idToken || auth.currentUser) return;
  try { await signInWithCredential(auth, GoogleAuthProvider.credential(idToken)); }
  catch (e) { console.warn('[OBX] sign-in', e.code || e); paintList('COULD NOT CONNECT. SIGN OUT AND IN AGAIN.'); }
}
onAuthStateChanged(auth, user => {
  st.unsubs.forEach(u => u()); st.unsubs = []; st.open.clear(); st.closedToday.clear();
  st.user = user; st.me = user ? String(user.email || '').toLowerCase() : '';
  if (!user) { paintList('SIGN IN TO SEE YOUR TASKS'); paintMe(); paintFoot(); return; }
  st.myEmails = [st.me];
  saveProfile(user);
  listen();
  paintMe();
});

// Each person's Google photo, saved at sign-in so the whole team sees it on their tasks.
function saveProfile(user) {
  let picture = user.photoURL || '';
  try { const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null'); if (a && a.picture) picture = a.picture; } catch (e) {}
  setDoc(doc(db, 'profiles', st.me), { name: user.displayName || '', photo: picture, updatedAt: serverTimestamp() })
    .catch(e => console.warn('[OBX] profile', e.code || e));
}

function listen() {
  const opts = { includeMetadataChanges: true };
  const onErr = e => { console.warn('[OBX]', e); paintList(e.code === 'permission-denied' ? 'THIS ACCOUNT IS NOT ON THE TEAM LIST' : 'CONNECTION PROBLEM, RETRYING'); };
  const apply = map => snap => {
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
  st.unsubs.push(onSnapshot(collection(db, 'profiles'), s => { s.forEach(d => { st.profiles[d.id] = d.data(); }); scheduleRender(); paintMe(); }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'objectives'), s => { st.objectives = (s.data() || {}).list || []; paintParents(); }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'people'), s => {
    st.people = (s.data() || {}).list || [];
    const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
    st.myEmails = me ? [me.email, ...(me.alt || [])] : [st.me];
    scheduleRender();
  }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'sync'), s => { st.sync = s.data() || null; paintFoot(); }, () => {}));
}

// ---- derive + render ----------------------------------------------------------------------------
function allTasks() {
  const m = new Map(st.open);
  st.closedToday.forEach((v, k) => m.set(k, v));
  return [...m.values()].filter(t => !t.archived && (t.level === undefined || Number(t.level) >= 2));
}
const isMine = t => (t.assigneeEmails || []).some(e => st.myEmails.includes(e));
const find = id => st.open.get(id) || st.closedToday.get(id);

let _raf = 0;
function scheduleRender() { if (_raf) return; _raf = requestAnimationFrame(() => { _raf = 0; render(); }); }

function render() {
  paintFoot();
  if (!st.user) return;
  const all = allTasks();
  syncWhatGotDone(all);
  const scope = document.getElementById('obx-scope'); if (scope) scope.textContent = st.team ? 'TEAM' : 'MINE';
  const tb = document.getElementById('obx-team'); if (tb) tb.classList.toggle('on', st.team);
  if (st.editing) return;
  const list = document.getElementById('obx-list'); if (!list) return;
  const tasks = st.team ? all : all.filter(isMine);
  if (!tasks.length) return paintList(st.fromCache && !all.length ? 'LOADING' : 'ALL CLEAR');
  const key = t => (t.deadline || '9999') + (t.name || '');
  list.innerHTML = SECTIONS.map(sec => {
    const rows = tasks.filter(t => sec.has(t.status)).sort((a, b) => key(a) < key(b) ? -1 : 1);
    return rows.length ? `<div class="obx-sec" style="--sec:${sec.color}">${sec.title} &middot; ${rows.length}</div>${rows.map(rowHTML).join('')}` : '';
  }).join('') || '<div class="obx-empty">ALL CLEAR</div>';
  bindRows(list);
}

function avatarHTML(email, name) {
  const p = st.profiles[email] || {};
  const person = st.people.find(x => x.email === email) || {};
  const nm = p.name || person.name || name || email || '?';
  if (p.photo) return `<img class="obx-avatar" src="${esc(p.photo)}" alt="${esc(nm)}" title="${esc(nm)}" referrerpolicy="no-referrer">`;
  const ini = nm.split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
  return `<span class="obx-avatar" title="${esc(nm)}">${esc(ini)}</span>`;
}

function rowHTML(t) {
  const c = S[t.status] || '#8A8F98';
  const today = todayStr(), closed = CLOSED.includes(t.status);
  let due = '';
  if (!closed && t.deadline && t.deadline <= today) due = `<span class="obx-due ${t.deadline < today ? 'late' : ''}">${t.deadline < today ? 'LATE' : 'TODAY'}</span>`;
  let mark = '';
  if (t._pending) mark = '<i class="obx-mark pending" title="Saving"></i>';
  else if (t.syncError) mark = `<i class="obx-mark err" title="${esc('Notion: ' + t.syncError + ' (retrying)')}"></i>`;
  else if (t.dirty) mark = '<i class="obx-mark live" title="Saved. Notion updates within a minute"></i>';
  const owner = (t.assigneeEmails || [])[0] || '';
  return `<div class="obx-row ${closed ? 'closed' : ''}" data-id="${esc(t.id)}" style="--s:${c}">
    <button type="button" class="obx-chip" title="${esc(t.status === 'ㅤ' ? 'No status' : t.status)} (tap to move on)"><i class="ti ${ICON[t.status] || 'ti-circle'}"></i></button>
    <div class="obx-text" title="${esc(t.parentName || '')}"><span class="obx-name">${esc(t.name)}</span>${due}${mark}</div>
    <div class="obx-who" title="More">${avatarHTML(owner, (t.assigneeNames || [])[0])}</div>
  </div>`;
}

function bindRows(list) {
  list.querySelectorAll('.obx-row').forEach(row => {
    const id = row.dataset.id;
    row.querySelector('.obx-chip').onclick = () => { const t = find(id); if (t) setStatus(t, nextStatus(t.status), row); };
    row.querySelector('.obx-text').onclick = () => startRename(id, row);
    row.querySelector('.obx-who').onclick = e => openMenu(id, e.currentTarget);
  });
}
function nextStatus(s) {
  if (['ACTIVE', 'Review', 'Testing', 'Changes Requested'].includes(s)) return 'DONE';
  if (CLOSED.includes(s)) return 'TODO';
  return 'ACTIVE';
}

// ---- writes (instant on screen, confirmed by the server, then by Notion) -------------------------
async function write(id, fields, dirtyFields) {
  try { await updateDoc(doc(db, 'tasks', id), { ...fields, updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: arrayUnion(...dirtyFields) }); }
  catch (e) { toast('Not saved: ' + (e.code === 'permission-denied' ? 'not allowed' : (e.code || e.message)) + '. Try again.'); console.warn(e); }
}
function setStatus(t, status, row) {
  const closed = CLOSED.includes(status);
  if (row && closed) row.classList.add('just-done');
  if (typeof haptic === 'function') haptic(closed ? 24 : 10);
  write(t.id, { status, open: !closed, closedDay: closed ? todayStr() : '' }, ['status']);
}
function startRename(id, row) {
  const t = find(id); if (!t || st.editing) return;
  st.editing = id;
  const cell = row.querySelector('.obx-text');
  cell.innerHTML = `<input type="text" class="obx-name-input" maxlength="200" value="${esc(t.name)}">`;
  const inp = cell.querySelector('input'); inp.focus(); inp.select();
  let done = false;
  const finish = save => {
    if (done) return; done = true; st.editing = null;
    const v = inp.value.trim();
    if (save && v && v !== t.name) write(id, { name: v }, ['name']);
    render();
  };
  inp.onclick = e => e.stopPropagation();
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}
function openMenu(id, anchor) {
  closeMenu();
  const t = find(id); if (!t) return;
  const m = document.createElement('div'); m.className = 'obx-menu'; m.id = 'obx-menu';
  m.innerHTML = MENU.map(s => `<button type="button" data-s="${esc(s)}"><i class="sw" style="--s:${S[s]}"></i>${esc(s === 'Decision Needed' ? 'Decide' : s)}</button>`).join('')
    + (t.notionUrl ? '<button type="button" data-a="notion"><i class="ti ti-external-link"></i>Open in Notion</button>' : '');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8) + 'px';
  m.style.left = Math.min(Math.max(8, r.right - m.offsetWidth), window.innerWidth - m.offsetWidth - 8) + 'px';
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const row = document.querySelector(`.obx-row[data-id="${CSS.escape(id)}"]`);
    if (b.dataset.s) setStatus(t, b.dataset.s, row);
    if (b.dataset.a === 'notion') window.open(t.notionUrl, '_blank', 'noopener');
    closeMenu();
  };
  setTimeout(() => document.addEventListener('click', outside, true), 0);
}
function outside(e) { if (!e.target.closest('#obx-menu')) closeMenu(); }
function closeMenu() { const m = document.getElementById('obx-menu'); if (m) m.remove(); document.removeEventListener('click', outside, true); }

async function addTask() {
  const inp = document.getElementById('obx-new');
  const name = inp.value.trim(); if (!name || !st.user) return;
  const sel = document.getElementById('obx-parent');
  const parent = st.objectives.find(o => o.id === sel.value);
  if (!parent) { toast('Pick where the task goes first.'); sel.focus(); return; }
  const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  inp.value = '';
  try {
    await setDoc(doc(db, 'tasks', 'local_' + rnd), {
      name, status: 'TODO', open: true, parentId: parent.id, parentName: parent.name, pillarName: parent.pillar || '',
      objectiveId: parent.id, level: 2, assigneeEmails: [me ? me.email : st.me], assigneeNames: [me ? me.name : (st.user.displayName || '')],
      deadline: todayStr(), priority: '', source: 'panel', createdBy: st.me, createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: ['name', 'status', 'deadline'], notionId: null, closedDay: ''
    });
  } catch (e) { inp.value = name; toast('Not added: ' + (e.code || e.message)); console.warn(e); }
}

function paintParents() {
  const sel = document.getElementById('obx-parent'); if (!sel) return;
  const cur = sel.value || st.lastParent;
  let last = null, html = '<option value="">Goes under...</option>';
  st.objectives.forEach(o => {
    if (o.pillar !== last) { if (last !== null) html += '</optgroup>'; html += `<optgroup label="${esc(o.pillar || 'Other')}">`; last = o.pillar; }
    html += `<option value="${esc(o.id)}">${esc(o.name)}</option>`;
  });
  if (last !== null) html += '</optgroup>';
  sel.innerHTML = html;
  if (cur && st.objectives.some(o => o.id === cur)) sel.value = cur;
}

// ---- What got done: done tasks drop in by themselves; reopening takes them out ------------------
// Tracks which lines this card added (per day) so it never touches lines the person typed or removed.
function syncWhatGotDone(all) {
  if (typeof state === 'undefined' || !Array.isArray(state.completed)) return;
  const day = todayStr();
  const key = 'obx_wgd_' + day;
  const added = LS.get(key, {});          // taskId -> text it added
  let changed = false;
  all.filter(isMine).forEach(t => {
    const isDone = (t.status === 'DONE' || t.status === 'APPROVED') && t.closedDay === day;
    const has = Object.prototype.hasOwnProperty.call(added, t.id);
    if (isDone && !has) {
      const text = t.name.trim();
      if (!state.completed.some(c => (c.text || '').trim().toLowerCase() === text.toLowerCase())) {
        state.completed.push({ text, projectCostCenter: null, hoursSpentMinutes: null });
        changed = true;
      }
      added[t.id] = text;
    } else if (!isDone && has) {
      const text = added[t.id];
      const i = state.completed.findIndex(c => (c.text || '').trim() === text);
      if (i >= 0 && !state.completed[i].hoursSpentMinutes && !state.completed[i].projectCostCenter) { state.completed.splice(i, 1); changed = true; }
      delete added[t.id];
    }
  });
  LS.set(key, added);
  if (changed) {
    try { renderCompletedList(); refreshCombo(); updateCard('completed', allTasksComplete()); updateTotalHoursDisplay(); updateSubmitState(); } catch (e) {}
  }
}

// ---- small helpers ----------------------------------------------------------------------------
function paintList(msg) { const l = document.getElementById('obx-list'); if (l) l.innerHTML = `<div class="obx-empty">${esc(msg)}</div>`; }
function paintMe() {
  const el = document.getElementById('obx-me'); if (!el) return;
  if (!st.user) { el.innerHTML = '<i class="ti ti-user"></i>'; return; }
  const p = st.profiles[st.me] || {};
  const photo = p.photo || st.user.photoURL;
  el.innerHTML = photo ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">` : esc((st.user.displayName || st.me)[0].toUpperCase());
}
function paintFoot() {
  const f = document.getElementById('obx-foot'), txt = document.getElementById('obx-foot-txt'); if (!f || !txt) return;
  let cls = '', msg = 'Connecting';
  if (!st.user) msg = 'Signed out';
  else if (!navigator.onLine) { cls = 'off'; msg = 'Offline. Changes are kept and sent when you are back'; }
  else if (!st.fromCache) {
    cls = 'live'; msg = 'Live';
    const s = st.sync;
    if (s && s.lastTick) {
      const secs = Math.max(0, Math.round((Date.now() - new Date(s.lastTick).getTime()) / 1000));
      msg += s.lastError ? ' · Notion sync retrying' : ' · Notion synced ' + (secs < 90 ? secs + 's' : Math.round(secs / 60) + 'm') + ' ago';
    }
  }
  f.className = 'obx-foot ' + cls; txt.textContent = msg;
}
function toast(msg) { if (typeof showFormToast === 'function') showFormToast(msg); else console.log('[OBX]', msg); }

// ---- hooks for the log page's Google sign-in -------------------------------------------------
window.OBXTasks = {
  onCredential: signInWithToken,
  signOut: () => fbSignOut(auth).catch(() => {}),
  show: () => setOpen(true)
};
mount();
try {
  const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null');
  if (a && a.token && a.exp * 1000 > Date.now() + 30000) signInWithToken(a.token);
} catch (e) {}
