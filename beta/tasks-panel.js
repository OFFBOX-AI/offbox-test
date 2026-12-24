// OFF BOX founders' tasks column (BETA)
// Tasks: Firestore live layer (founders-only rules) <-> Notion via the studio sync script (every minute).
// Presence: Realtime Database (who is online, which task they are looking at), removed on disconnect.
// Today: founders' log-in goals / log-outs / time off, published by the sync script from the log sheet.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithCredential, onAuthStateChanged, signOut as fbSignOut }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, query, where,
  onSnapshot, doc, setDoc, getDoc, updateDoc, deleteDoc, deleteField, addDoc, serverTimestamp, arrayUnion, getDocs, getCountFromServer, getDocsFromCache, Timestamp, orderBy, limit }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getDatabase, ref, onValue, set, update, onDisconnect, serverTimestamp as rtNow }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const app = initializeApp({
  apiKey: 'AIzaSyB9pLFlNY9mu2VdnOoxX1al9IMjm5pqq_s',
  authDomain: 'booming-cascade-516318-b4.firebaseapp.com',
  projectId: 'booming-cascade-516318-b4',
  databaseURL: 'https://booming-cascade-516318-b4-default-rtdb.europe-west1.firebasedatabase.app',
  appId: '1:44965388843:web:8a13f7b04389322f12c06e'
});
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const rtdb = getDatabase(app);

// ---- the four states the founders see; the rest map onto them -----------------------------
const BLOCK_TYPES = { 'Review': 'NEEDS REVIEW', 'Testing': 'NEEDS REVIEW', 'Changes': 'NEEDS CHANGES', 'Changes Requested': 'NEEDS CHANGES', 'Decision': 'NEEDS DECISION', 'Decision Needed': 'NEEDS DECISION', 'Dependency': 'NEEDS DEPENDENCY', 'Waiting': 'WAITING', 'BLOCKED': 'WAITING' };
// Five kinds of blocker cover everything; each is its own status in Notion. Older names (Testing, Changes Requested,
// Decision Needed, BLOCKED) are still read and shown under the new five.
const BLOCK_KINDS = [
  { k: 'review', label: 'Review', status: 'Review', hint: 'Someone is checking or testing it' },
  { k: 'changes', label: 'Changes', status: 'Changes', hint: 'Sent back to fix something' },
  { k: 'decision', label: 'Decision', status: 'Decision', hint: 'Waiting on someone to decide' },
  { k: 'dependency', label: 'Dependency', status: 'Dependency', hint: 'Another task has to finish first' },
  { k: 'waiting', label: 'Waiting', status: 'Waiting', hint: 'Someone outside the team, money, or a missing tool or file' }
];
const blockKind = t => { if (!t) return 'waiting'; const s = t.status; if (s === 'Review' || s === 'Testing') return 'review'; if (s === 'Changes' || s === 'Changes Requested') return 'changes'; if (s === 'Decision' || s === 'Decision Needed') return 'decision'; if (s === 'Dependency') return 'dependency'; return t.block && t.block.kind === 'dependency' ? 'dependency' : 'waiting'; };
const blockLabel = t => { if (t && !t.block && typeof isParent === 'function' && isParent(t)) return 'BLOCKED'; const k = blockKind(t), l = (BLOCK_KINDS.find(x => x.k === k) || {}).label.toUpperCase(); return k === 'waiting' ? l : 'NEEDS ' + l; };   // NEEDS REVIEW, NEEDS DECISION... (WAITING stays as is)
const bk0 = t => (t && t.parked && bucket(t.status) === 'todo') ? 'parked' : bucket(t && t.status);
/* section of a task. A routine sits in This week only on a day it comes up: To do, then Done once ticked; skipped = gone for today */
const bk = t => { if (t && t.review && bucket(t.status) === 'todo') return 'blocked';   /* Ready for review lives in Blocked, middle split */ if (t && taskType(t) === 'routine' && bucket(t.status) === 'todo') { const d = todayStr(); if (!routineOn(t, d)) return 'none'; const o = occOf(t, d); return o === 'done' ? 'done' : o === 'skip' ? 'none' : 'todo'; } return bk0(t); };
const bucket = s => {
  if (s === 'ACTIVE') return 'active';
  if (BLOCK_TYPES[s]) return 'blocked';
  if (s === 'DONE' || s === 'APPROVED') return 'done';
  if (s === 'Backlog') return 'backlog';
  if (s === 'Cancelled' || s === 'Archived') return 'hidden';
  return 'todo';                                    // TODO, no status
};
const COLOR = { review: '#FFB800', active: '#43D9FF', parked: '#7D93A8', blocked: '#FFB800', todo: '#E6E6E6', done: '#39D98A', backlog: '#8A8F98', milestone: '#A78BFA' };
// Priority, exactly as Notion has it (colours too): P4 red, P3 orange, P2 yellow, P1 green, P0 grey, Milestone red
function prioOf(t) {
  const v = String((t && t.priority) || '').trim(); if (!v) return null;
  if (/milestone/i.test(v)) return null;   // milestone is a task type now, not a priority
  const m = v.match(/P\s*(\d)/i); if (!m) return { c: '#8A8F98', l: v };
  return { c: ({ 4: '#FF5C5C', 3: '#FF9A3C', 2: '#FFD43B', 1: '#39D98A', 0: '#8A8F98' })[m[1]] || '#8A8F98', l: ({ 4: 'Critical', 3: 'High', 2: 'Medium', 1: 'Low', 0: 'Optional' })[m[1]] || v, n: Number(m[1]) };
}
function prioHTML(t) {
  const p = prioOf(t);
  if (!p) return canEdit(t) ? `<i class="obx-prio none" style="--p:#8A8F98" data-l="Set priority" data-pid="${esc(t.id)}"></i>` : '';
  if (p.n === 4) return `<i class="obx-prio p4 crit" style="--p:${p.c}" data-l="Critical · needs everyone" data-pid="${esc(t.id)}"><b class="ti ti-flag-filled"></b></i>`;   // Critical: a red flag
  return `<i class="obx-prio${p.n != null ? ' p' + p.n : ''}" style="--p:${p.c}" data-l="${esc(p.l)}" data-pid="${esc(t.id)}"></i>`;
}
// click a priority square to change it, like status: Critical, High, Medium, Low, Lowest, Milestone, or none
const PRIOS = [['P4', 'Critical', '#FF5C5C'], ['P3', 'High', '#FF9A3C'], ['P2', 'Medium', '#FFD43B'], ['P1', 'Low', '#39D98A'], ['P0', 'Optional', '#8A8F98'], ['', 'No priority', 'transparent']];   // Critical = a red flag for everyone; new tasks start with no priority
function closePrioMenu() { const m = byId('obx-prio-menu'); if (m) m.remove(); document.removeEventListener('pointerdown', prioAway, true); }
function prioAway(e) { if (!e.target.closest('#obx-prio-menu')) closePrioMenu(); }
function openPrioMenu(sq) {
  closePrioMenu();
  const t = find(sq.dataset.pid); if (!t || !canEdit(t)) return;
  const m = document.createElement('div'); m.id = 'obx-prio-menu';
  m.innerHTML = PRIOS.map(([v, l, c]) => `<button type="button" data-v="${esc(v)}" class="${String(t.priority || '') === v ? 'on' : ''}"><i style="--p:${c}"${v === '⬜ Milestone' ? ' class="ms"' : ''}${!v ? ' class="nil"' : ''}></i>${l}</button>`).join('');
  document.body.appendChild(m);
  const r = sq.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px';
  m.style.top = (r.bottom + 6 + h > innerHeight - 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
  m.addEventListener('click', ev => {
    const b = ev.target.closest('button[data-v]'); if (!b) return;
    closePrioMenu();
    if (String(t.priority || '') !== b.dataset.v) write(t.id, { priority: b.dataset.v }, ['priority']);
  });
  setTimeout(() => document.addEventListener('pointerdown', prioAway, true), 0);
}
document.addEventListener('click', e => {
  const sq = e.target.closest && e.target.closest('.obx-prio[data-pid]'); if (!sq) return;
  e.preventDefault(); e.stopPropagation(); openPrioMenu(sq);
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePrioMenu(); });
const LABEL = { review: 'READY FOR REVIEW', active: 'ACTIVE', parked: 'PAUSED', blocked: 'BLOCKED', todo: 'TO DO', done: 'DONE', backlog: 'BACKLOG' };
const ICON = { active: 'ti-player-play-filled', parked: 'ti-player-pause-filled', blocked: 'ti-lock', todo: 'ti-circle', done: 'ti-check' };
const SECTIONS = [
  { key: 'active', title: 'Active' }, { key: 'parked', title: 'Paused' }, { key: 'blocked', title: 'Blocked' },
  { key: 'todo', title: 'To do' }, { key: 'done', title: 'Done today' }, { key: 'backlog', title: 'Backlog' }
];
const WORK = { days: [0, 1, 2, 3, 4], start: 9 * 60, end: 17 * 60 };   // Sun-Thu, 9:00-17:00 Riyadh

const tz = { timeZone: 'Asia/Riyadh' };
const FMT_DAY = new Intl.DateTimeFormat('en-CA', Object.assign({ year: 'numeric', month: '2-digit', day: '2-digit' }, tz));
const FMT_NOW = new Intl.DateTimeFormat('en-GB', Object.assign({ weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, tz));
let _tdS = 0, _tdV = '', _rnS = 0, _rnV = null;
const todayStr = () => { const s = Math.floor(Date.now() / 1000); if (s !== _tdS) { _tdS = s; _tdV = FMT_DAY.format(new Date(Date.now() - 9 * 3600e3)); } return _tdV; };   // the work day resets at 9:00 Riyadh
/* Deadlines run on the calendar day (midnight to midnight, Riyadh), not the 9:00 work day.
   Due with no time = due by the midnight that ends that day; with a time = due at that exact minute. */
const dueEndMs = t => { const d = t && t.deadline; if (!d) return 0; return t.dueTime ? Date.parse(`${d}T${t.dueTime}:00+03:00`) : Date.parse(`${dstr(dnum(d) + 1)}T00:00:00+03:00`); };
const isLate = t => !!(t && t.deadline && Date.now() >= dueEndMs(t));
const isDueToday = t => !!(t && t.deadline && !isLate(t) && t.deadline === calToday());
function riyadhNow() {
  const sec = Math.floor(Date.now() / 1000); if (sec === _rnS && _rnV) return _rnV;
  _rnS = sec; _rnV = riyadhNow0(); return _rnV;
}
function riyadhNow0() {
  const p = FMT_NOW.formatToParts(new Date());
  const g = t => (p.find(x => x.type === t) || {}).value;
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), min: Number(g('hour')) * 60 + Number(g('minute')) };
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

// ---- state ------------------------------------------------------------------------------------
const st = {
  user: null, me: '', myEmails: [], people: [], profiles: {}, objectives: [], today: null,
  open: new Map(), closedToday: new Map(), fromCache: true, sync: null, unsubs: [], editing: null,
  presence: {}, myConn: null, focus: null, treeOrder: {}, meetings: [],
  team: LS.get('obx_team', false), side: LS.get('obx_side', 'left'), lastParent: LS.get('obx_last_parent', ''),
  sound: LS.get('obx_sound', true), todayCollapsed: LS.get('obx_today_collapsed', false),
  order: LS.get('obx_order', []), dragging: false, activity: {}, expanded: new Set(LS.get('obx_expanded', [])), expK: new Set(LS.get('obx_expk', [])), expN: LS.get('obx_expn', {}) || {}, secClosed: Object.assign({ backlog: true }, LS.get('obx_sec_closed', {})), filter: '', plan: { day: '', ids: [], check: {} },
  seen: new Map(), ready: false, loaded: { open: false, closed: false }, rows: new Map(), sections: {}
};

// ---- markup ---------------------------------------------------------------------------------------
function mount() {
  if (document.getElementById('obx-col')) return;
  const btns = document.querySelector('.name-export-btns');
  if (btns) {
    const t = document.createElement('button');
    t.type = 'button'; t.id = 'obx-toggle'; t.className = 'icon-sq-btn name-act-btn obx-toggle';
    t.title = 'Show or hide the tasks column'; t.setAttribute('aria-label', 'Show or hide the tasks column');
    t.innerHTML = '<i class="ti ti-layout-columns"></i>';
    t.onclick = () => setOpen(!document.body.classList.contains('obx-open'));
    btns.insertBefore(t, btns.firstChild);
  }
  const col = document.createElement('div'); col.id = 'obx-col';
  col.innerHTML = `
  <div id="obx-card" class="question-card" style="--q-color:#43D9FF">
    <div class="q-header-block obx-hdr"><span class="obx-isl-bg"><i></i><i></i><i></i><i></i></span><span class="obx-isl-shine"></span><span class="obx-isl-glow"></span>
      <i class="ti ti-checklist q-icon" aria-hidden="true"></i>
      <div class="title">Tasks<span class="obx-scope" id="obx-scope">MINE</span></div>
      <div class="obx-undo-btns"><button type="button" class="obx-ur" id="obx-undo" title="Undo (Ctrl+Z)" disabled><i class="ti ti-arrow-back-up"></i></button><button type="button" class="obx-ur" id="obx-redo" title="Redo (Ctrl+Y)" disabled><i class="ti ti-arrow-forward-up"></i></button><button type="button" class="obx-ur obx-findb" id="obx-findb" title="Search (tap Shift twice)"><i class="ti ti-search"></i></button></div>
      <div class="obx-isl" id="obx-isl"><div class="obx-isl-cap" id="obx-isl-cap"><div class="obx-stack" id="obx-online"></div><div class="obx-isl-feed" id="obx-isl-feed"></div></div></div>
      <div class="q-actions">
        <button type="button" class="q-act obx-bell" id="obx-bell" title="Messages"><i class="ti ti-bell"></i><b class="obx-bell-n" hidden></b></button>
        <button type="button" class="q-act q-copy-btn" id="obx-team" title="Mine / all founders"><i class="ti ti-users"></i></button>
        <button type="button" class="q-act q-paste-btn" id="obx-side" title="Move to the other side"><i class="ti ti-arrows-left-right"></i></button>
      </div>
    </div>
    <div class="q-content active">
      <div class="obx-cols">
        <div class="obx-c-tree" id="obx-tree"><button type="button" class="obx-tree-rail" id="obx-tree-rail" title="Open all tasks"><span class="obx-rail-btn"><i class="ti ti-chevrons-right"></i></span><span class="obx-rail-lbl">ALL TASKS</span><span class="obx-rail-dots"><i style="--c:#FFDD43"></i><i style="--c:#FF4483"></i><i style="--c:#48FFA2"></i><i style="--c:#47D7FF"></i></span></button><div class="obx-tree-h"><button type="button" class="obx-tree-min" id="obx-tree-min" title="Minimize all tasks"><i class="ti ti-chevrons-left"></i></button><span class="obx-label">All tasks</span><span class="obx-tree-hint">drag into This week</span><button type="button" class="obx-tree-done" id="obx-tree-done" title="Show tasks finished in the last 30 days"><i class="ti ti-circle-check"></i>DONE</button><button type="button" class="obx-foldall" id="obx-tree-fold" title="Fold everything"><i class="ti ti-chevrons-up"></i></button></div><div class="obx-tree-body" id="obx-tree-body"></div><div class="obx-tree-grip" id="obx-tree-grip" title="Drag to resize. Double-click to reset."></div></div>
        <div class="obx-c-tasks">
      <form class="obx-add" id="obx-add" autocomplete="off">
        <input type="text" id="obx-new" maxlength="200" placeholder="New task, press Enter" enterkeyhint="done">
        <button type="button" class="obx-pick-btn" id="obx-parent"><span class="lbl ph">Goes under...</span><small></small><i class="ti ti-chevron-down"></i></button>
      </form>
      <div class="obx-list" id="obx-list"><div class="obx-group-h obx-week-h"><span class="obx-label">This week</span><span class="obx-hgap"></span><button type="button" class="obx-allbtn obx-hbtn" id="obx-allbtn" title="Show everyone's tasks">ALL TASKS</button><button type="button" class="obx-foldall" id="obx-week-fold" title="Fold every section"><i class="ti ti-chevrons-up"></i></button><span class="obx-count-pill" id="obx-week-count" title="Done this week / all tasks this week">-</span></div>${SECTIONS.map(s => `${s.key === 'backlog' ? '<div class="obx-group-h back">BACKLOG <small>drag a task up to plan it for this week</small></div>' : ''}<div class="obx-sec${st.secClosed[s.key] ? ' collapsed' : ''}" id="obx-sec-${s.key}" hidden style="--sec:${COLOR[s.key]}"><button type="button" class="obx-sec-btn" data-sec="${s.key}"><i class="ti ti-chevron-down"></i><span class="obx-sec-h obx-label" id="obx-sec-h-${s.key}"></span>${s.key === 'active' ? '<span class="obx-capw" id="obx-cap-active"></span>' : ''}${s.key === 'blocked' ? '<span class="obx-ringall" title="Ring everyone your blocked tasks wait on"><i class="ti ti-bell-ringing"></i></span>' : ''}<span class="obx-sec-add" data-add="${s.key}" title="Add a task here"><i class="ti ti-plus"></i></span><span class="obx-sec-n" id="obx-sec-n-${s.key}"></span></button><div class="obx-secadd-slot" id="obx-secadd-${s.key}"></div><div class="obx-sec-wrap"><div class="obx-sec-rows" id="obx-rows-${s.key}" data-sec="${s.key}"></div></div></div>`).join('')}<div class="obx-empty" id="obx-empty">SIGN IN TO SEE TASKS</div></div>
        </div>
        <div class="obx-c-team">
      <div class="obx-today ${st.todayCollapsed ? 'collapsed' : ''}" id="obx-today">
        <div class="obx-today-h" id="obx-today-h"><span class="obx-label">Today</span><span class="obx-hgap"></span><button type="button" class="obx-foldall" id="obx-goals-fold" title="Fold everyone"><i class="ti ti-chevrons-up"></i></button><span class="obx-count-pill" id="obx-goal-count">-</span></div>
        <div class="obx-people-wrap"><div id="obx-people"></div></div>
    </div>
      <div class="obx-info" id="obx-info"><div class="obx-info-h"><span class="obx-label">Task details</span><a class="obx-info-open" id="obx-info-open" target="_blank" rel="noopener" hidden title="Open in Notion" aria-label="Open in Notion"><img src="notion-logo.png" alt="" width="18" height="18"></a></div><div class="obx-info-body" id="obx-info-body"><div class="obx-info-empty"><i class="ti ti-hand-click"></i>Click a task to see what it is about.</div></div></div>
        </div>
      </div>
      <div class="obx-foot" id="obx-foot"><i class="dot"></i><span id="obx-foot-txt">Connecting</span><span class="obx-ver" id="obx-ver"></span><div class="obx-trash" id="obx-trash" title="Trash: drop a task here to throw it away. Click to see and restore."><span class="obx-trash-ic"><i class="ti ti-trash"></i></span><span class="obx-trash-lb">Trash</span><span class="obx-trash-tx"><b>Drop in the trash</b><small>It leaves your lists. You can restore it.</small></span><span class="obx-trash-n" id="obx-trash-n"></span></div><button type="button" class="snd obx-export" id="obx-backup" title="Back up everything to a file"><i class="ti ti-download"></i><span></span></button><button type="button" class="snd" id="obx-sound" title="Blocker sound on/off"><i class="ti ti-volume"></i></button></div>
    </div>
  </div>`;
  const container = document.querySelector('.container') || document.body;
  const grid = document.getElementById('questions-grid');
  if (window.matchMedia('(max-width: 1219px)').matches && grid && grid.parentNode) grid.parentNode.insertBefore(col, grid);
  else container.appendChild(col);
  window.matchMedia('(max-width: 1219px)').addEventListener('change', e => {
    if (e.matches && grid && grid.parentNode) grid.parentNode.insertBefore(col, grid); else container.appendChild(col);
  });
  SECTIONS.forEach(s => { st.sections[s.key] = { sec: byId('obx-sec-' + s.key), head: byId('obx-sec-h-' + s.key), num: byId('obx-sec-n-' + s.key), rows: byId('obx-rows-' + s.key) }; });
  { const tag = byId('name-saved-tag'), me = document.createElement('div'); me.id = 'obx-me'; me.className = 'obx-me-pfp'; me.innerHTML = '<i class="ti ti-user"></i>';
    if (tag && tag.parentNode) tag.parentNode.insertBefore(me, tag); else { const ns = byId('name-strip'); if (ns) ns.appendChild(me); } }
  initDrag(); initTree(); initUndo(); initInfo(); initPresence(); initAvatarEdit(); initSelfUpdate(); initIsland(); initTrash(); initMeetings();
  // click the photos on a This week card: change who owns it and who helps
  byId('obx-list').addEventListener('click', e => {
    const w = e.target.closest('.obx-who'); if (!w) return;
    const row = w.closest('.obx-row'), t = row && find(row.dataset.id); if (!t) return;
    e.preventDefault(); e.stopPropagation();
    if (!canEdit(t)) { toast('View only: you can only change people on tasks that are yours.'); return; }
    openAssign(t, w);
  }, true);
  byId('obx-list').addEventListener('click', e => {
    { const ra = e.target.closest('.obx-ringall'); if (ra) { e.stopPropagation(); ringAll(ra); return; } }
    const ad = e.target.closest('.obx-sec-add'); if (ad) { e.stopPropagation(); openSecAdd(ad.dataset.add); return; }
    const cr = e.target.closest('.obx-crumb');
    if (cr) {
      e.stopPropagation();
      const piece = e.target.closest('[data-node]'), r = cr.closest('.obx-row'), t = r && find(r.dataset.id);
      const nid = piece && piece.dataset.node ? piece.dataset.node : (t && (t.objectiveId || t.parentId)) || '';
      if (nid) crumbGo(nid, t);
      return;
    }
    if (e.target.closest('#obx-week-fold')) {   // one button folds every section, or opens them all again
      const keys = SECTIONS.map(x => x.key), wk = keys.filter(k => k !== 'backlog'), anyOpen = wk.some(k => !st.secClosed[k]);
      (anyOpen ? keys : wk).forEach(k => { st.secClosed[k] = anyOpen; st.sections[k].sec.classList.toggle('collapsed', anyOpen); });   // opening all leaves the Backlog as it was
      LS.set('obx_sec_closed', st.secClosed); paintFoldAll(); if (typeof haptic === 'function') haptic(8); return;
    }
    const b = e.target.closest('.obx-sec-btn'); if (!b) return;
    const k = b.dataset.sec; st.secClosed[k] = !st.secClosed[k]; LS.set('obx_sec_closed', st.secClosed);
    st.sections[k].sec.classList.toggle('collapsed', st.secClosed[k]);
    paintFoldAll();
    if (typeof haptic === 'function') haptic(6);
  });
  byId('obx-goals-fold').onclick = e => { e.stopPropagation();
    const ems = (st.people || []).map(p => p.email), f = new Set(LS.get('obx_pfold', [])), anyOpen = ems.some(e => !f.has(e));
    LS.set('obx_pfold', anyOpen ? ems : []); byId('obx-people').dataset.html = ''; renderToday(); paintFoldAll(); if (typeof haptic === 'function') haptic(8);
  };
  setTimeout(paintFoldAll, 0);

  byId('obx-side').onclick = () => {
    const col = byId('obx-col'); col.classList.add('obx-swap');
    setTimeout(() => { st.side = st.side === 'left' ? 'right' : 'left'; LS.set('obx_side', st.side); applySide(); col.classList.remove('obx-swap'); col.classList.add('obx-swapin'); setTimeout(() => col.classList.remove('obx-swapin'), 420); }, 200);
  };
  byId('obx-team').onclick = () => { st.filter = st.filter === 'all' ? canonical(st.me) : 'all'; render(); };

  byId('obx-allbtn').onclick = e => { e.stopPropagation(); if (st.filter === 'all') st.filter = st._preAll || canonical(st.me); else { st._preAll = st.filter; st.filter = 'all'; } if (typeof haptic === 'function') haptic(6); render(); };   // a toggle: everyone's tasks, or back to whose you were looking at
  byId('obx-today-h').onclick = () => { st.todayCollapsed = !st.todayCollapsed; LS.set('obx_today_collapsed', st.todayCollapsed); byId('obx-today').classList.toggle('collapsed', st.todayCollapsed); };
  byId('obx-add').onsubmit = e => { e.preventDefault(); addTask(); };
  byId('obx-parent').onclick = openPicker;
  byId('obx-sound').onclick = () => { st.sound = !st.sound; LS.set('obx_sound', st.sound); paintSound(); if (st.sound) chime(); };
  window.addEventListener('online', paintFoot); window.addEventListener('offline', paintFoot);
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  setInterval(() => { paintFoot(); renderTodaySoon(); scheduleRender(); }, 20000);
  setInterval(publishActivity, 2000);
  const qgrid = byId('questions-grid');
  if (qgrid) new MutationObserver(() => enhanceCards()).observe(qgrid, { childList: true, subtree: true });
  enhanceCards();
  if (typeof window.resetQuestion === 'function') {
    const orig = window.resetQuestion;
    window.resetQuestion = function (btn, qid) {
      const r = orig.apply(this, arguments);
      if (qid === 'goal') { st.plan.ids = []; savePlan(); }
      if (qid === 'completion') { st.plan.check = {}; savePlan(); }
      return r;
    };
  }
  byId('obx-people').addEventListener('click', e => {
    { const rb = e.target.closest('.obx-ring'); if (rb) { e.stopPropagation(); ringBlocker(find(rb.dataset.id), rb); return; } }
    const row = e.target.closest('.obx-person'); if (!row) return;
    const em = row.dataset.email; if (typeof haptic === 'function') haptic(6);
    if ((e.target.closest('.obx-pfold') || (e.target.closest('.who') && !e.target.closest('a, button, .obx-tag, .obx-st, .obx-av'))) && e.target.closest('.obx-person') && e.target.closest('.obx-person').querySelector('.obx-pfold')) { const f = new Set(LS.get('obx_pfold', [])); f.has(em) ? f.delete(em) : f.add(em); LS.set('obx_pfold', [...f]); byId('obx-people').dataset.html = ''; renderToday(); paintFoldAll(); return; }
    { const mk = e.target.closest('[data-more-k]'); if (mk) { e.stopPropagation(); if (moreDrag.justDragged) { moreDrag.justDragged = false; return; } const k2 = mk.dataset.moreK, tot = +mk.dataset.total || 0, to = moreShown(k2, tot) >= tot ? MORE_MIN : tot; moreRoll(mk, to); moreSave(k2, to); return; } }
    if (e.target.closest('[data-more]')) { st.expanded.has(em) ? st.expanded.delete(em) : st.expanded.add(em); LS.set('obx_expanded', [...st.expanded]); byId('obx-people').dataset.html = ''; renderToday(); return; }
    { const kl = e.target.closest('li.k-unblock .kl, li.k-blocked .kl'), li0 = kl && kl.closest('li'), tk = li0 && find(li0.dataset.ub || li0.dataset.id);
      if (tk && hasBlock(tk) && bucket(tk.status) === 'blocked') { e.stopPropagation(); openSolveForm(tk, tk.block.prev && bucket(tk.block.prev) !== 'blocked' ? tk.block.prev : 'ACTIVE', kl, (li0.dataset.ubs || '').split(' ').filter(x => x && x !== tk.id)); return; } }   // press the label to solve it: it goes back to how it was
    const li = e.target.closest('li[data-id]'); if (li) { openFromToday(li.dataset.id); return; }
    const ubl = e.target.closest('li[data-ub]'); if (ubl) { openFromToday(ubl.dataset.ub, { comments: true }); return; }   // a task in someone's day: show its details
    // pick people: tap to add or remove (several at once); tapping empty space goes back to just you
    const cur = st.filter === 'all' ? [] : String(st.filter).split(',').filter(Boolean), me = canonical(st.me), e1 = canonical(em);
    let next = cur.includes(e1) ? cur.filter(x => x !== e1) : [...cur, e1];
    if (cur.length === 1 && cur[0] === me && e1 !== me) next = [e1];   // first pick replaces the default "just me"
    st.filter = next.length ? next.join(',') : me; render();
  });
  // a tap on empty space in Today or This week goes back to your own tasks
  ['.obx-c-team', '.obx-c-tasks'].forEach(q => { const box = document.querySelector(q); if (box) box.addEventListener('click', e => {
    if (e.target.closest('.obx-person, .obx-row, button, a, input, textarea, [contenteditable], .obx-sec-btn, .obx-week-h, .obx-today-h, .obx-sec-rows, li')) return;
    const me = canonical(st.me); if (st.filter !== me) { st.filter = me; render(); }
  }); });
;
  applySide(); paintSound();
  setOpen(LS.get('obx_open', true), true);
}
const byId = id => document.getElementById(id);
// When the column is hidden, a TASKS tab stays on the screen edge so it can always come back.
function ensureTab() {
  let tab = byId('obx-tab'); if (tab) return tab;
  tab = document.createElement('button'); tab.type = 'button'; tab.id = 'obx-tab';
  tab.innerHTML = '<i class="ti ti-chevron-right obx-tab-chev"></i><span>TASKS</span><b id="obx-tab-n"></b>';
  tab.title = 'Show or hide tasks';
  tab.onclick = () => setOpen(!document.body.classList.contains('obx-open') || document.body.classList.contains('obx-closing'));
  document.body.appendChild(tab); return tab;
}
function paintTab(n) { const b = byId('obx-tab-n'); if (b) { b.textContent = n ? String(n) : ''; b.hidden = !n; } }
function applySide() { document.body.classList.toggle('obx-left', st.side === 'left'); document.body.classList.toggle('obx-right', st.side !== 'left'); }
let _closeT = 0;
function setOpen(on, silent) {
  LS.set('obx_open', !!on);
  const t = byId('obx-toggle');
  if (t) { t.classList.toggle('on', !!on); if (!silent) { t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 450); } }
  clearTimeout(_closeT); ensureTab();
  if (on) {
    document.body.classList.remove('obx-closing'); document.body.classList.add('obx-open');
    if (!silent) { if (typeof haptic === 'function') haptic(10); setTimeout(() => { if (typeof runScanEffect === 'function') runScanEffect(byId('obx-card'), '#43D9FF'); }, 260); }
  } else if (silent) { document.body.classList.remove('obx-open'); }
  else {
    if (typeof haptic === 'function') haptic(8);
    document.body.classList.add('obx-closing');
    _closeT = setTimeout(() => { document.body.classList.remove('obx-open', 'obx-closing'); }, 420);
  }
}

// ---- sound (blockers only). Browsers allow sound after the first click on the page. ---------------
let actx = null;
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {} }
function chime() {
  if (!st.sound) return; unlockAudio(); if (!actx) return;
  const t0 = actx.currentTime;
  [[880, 0], [622, 0.16]].forEach(([f, d]) => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
    g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.18, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.32);
    o.start(t0 + d); o.stop(t0 + d + 0.35);
  });
}
// three different sounds: a message pops, a blocker buzzes, a solved blocker rings up
function tone(kind) {
  if (!st.sound) return; unlockAudio(); if (!actx) return;
  const t0 = actx.currentTime + 0.01;
  const note = (f, d, len, type, vol, f2) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t0 + d); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d + len);
    let out = g; if (type === 'sawtooth' || type === 'square') { const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400; g.connect(lp); out = lp; }
    o.connect(g); out.connect(actx.destination);
    g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(vol, t0 + d + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + len); o.start(t0 + d); o.stop(t0 + d + len + 0.02); };
  if (kind === 'block') { [0, 0.17, 0.34].forEach((d, i) => note(i === 2 ? 392 : 523, d, 0.13, 'square', 0.12)); }                       // blocker: three short urgent buzzes
  else if (kind === 'unblock') { [[659, 0], [880, 0.09], [1319, 0.18]].forEach(([f, d]) => note(f, d, 0.28, 'sine', 0.16)); }          // solved: bright rising ring
  else if (kind === 'ring') { [0, 0.15, 0.3, 0.45].forEach((d, i) => note(i % 2 ? 440 : 587, d, 0.12, 'square', 0.13)); }                          // rung: a quick blocker-style buzz
  else if (kind === 'ring-out') { [0, 0.42].forEach(d => { note(440, d, 0.34, 'sine', 0.09); note(480, d, 0.34, 'sine', 0.09); }); }      // ringing someone: a phone ring-back
  else { note(988, 0, 0.09, 'triangle', 0.2, 1175); note(1319, 0.1, 0.16, 'triangle', 0.18); }                                           // message: quick double pop
}
document.addEventListener('pointerdown', () => unlockAudio(), { once: true, capture: true });   // browsers allow sound only after the first touch
function paintSound() { const b = byId('obx-sound'); if (b) b.innerHTML = `<i class="ti ${st.sound ? 'ti-volume' : 'ti-volume-off'}"></i>`; }

// ---- auth ----------------------------------------------------------------------------------------
async function signInWithToken(idToken) {
  if (!idToken || auth.currentUser) return;
  try { await signInWithCredential(auth, GoogleAuthProvider.credential(idToken)); }
  catch (e) {
    console.warn('[OBX] sign-in', e.code || e);
    // weak or no connection: wait and try again by itself, never ask to sign out for that
    if (e.code === 'auth/network-request-failed' || navigator.onLine === false) {
      showEmpty('OFFLINE. RECONNECTING…');
      const again = () => { window.removeEventListener('online', again); let a = null; try { a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null'); } catch (x) {} if (a && a.token) signInWithToken(a.token); };
      window.addEventListener('online', again); setTimeout(again, 20000);
    } else showEmpty('COULD NOT CONNECT. SIGN OUT AND IN AGAIN.');
  }
}
onAuthStateChanged(auth, user => {
  st.unsubs.forEach(u => u()); st.unsubs = []; st.open.clear(); st.closedToday.clear(); st.ready = false; st.seen.clear(); st.loaded = { open: false, closed: false };
  if (user) { // the log page's sign-in lasts until the 1st of next month; the tasks follow it
    let a = null; try { a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null'); } catch (e) {}
    const month = new Date().toLocaleDateString('en-CA', tz).slice(0, 7);
    if (!a || a.month !== month || String(a.email || '').toLowerCase() !== String(user.email || '').toLowerCase()) { fbSignOut(auth).catch(() => {}); return; }
  }
  st.user = user; st.me = user ? String(user.email || '').toLowerCase() : '';
  if (!user) { clearRows(); showEmpty('SIGN IN TO SEE TASKS'); paintMe(); paintFoot(); renderOnline();
    // the log page still knows who you are (signed in this month) but the tasks' own sign-in was lost: get a fresh one by itself
    try { const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null'), month = new Date().toLocaleDateString('en-CA', tz).slice(0, 7);
      if (a && a.email && a.month === month && !window.__obxReauth) { window.__obxReauth = 1; showEmpty('SIGNING YOU BACK IN…');
        setTimeout(() => { if (auth.currentUser) return; if (a.token && a.exp * 1000 > Date.now() + 30000) signInWithToken(a.token); else if (window.OBXFreshToken) window.OBXFreshToken().then(() => { setTimeout(() => { if (auth.currentUser) return; showEmpty('SIGN IN TO SEE TASKS'); if (window.OBXSignInGate) window.OBXSignInGate('Your sign-in ran out. Sign in with Google once to bring everything back.'); }, 2500); }); }, 1200);
        setTimeout(() => { window.__obxReauth = 0; }, 180000); } } catch (e) {}
    return; }
  st.myEmails = [st.me];
  st.lastParent = LS.get('obx_last_parent_' + st.me, '') || LS.get('obx_last_parent', ''); paintParents();
  loadPlan();
  saveProfile(user); listen(); joinPresence(); paintMe();
});
function saveProfile(user) {
  let picture = user.photoURL || '';
  try { const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null'); if (a && a.picture) picture = a.picture; } catch (e) {}
  st.myPhoto = picture;
  setDoc(doc(db, 'profiles', st.me), { name: user.displayName || '', photo: picture, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
}

// ---- presence -------------------------------------------------------------------------------------
function joinPresence() {
  const uid = auth.currentUser.uid, connId = Math.random().toString(36).slice(2, 10);
  st.myConn = ref(rtdb, `presence/${uid}/${connId}`);
  st.unsubs.push(onValue(ref(rtdb, '.info/connected'), s => {
    if (s.val() !== true) return;
    const last = ref(rtdb, `presence/${uid}/_last`);
    try { onDisconnect(last).set({ email: st.me, at: rtNow() }).catch(() => {}); } catch (e) {}
    onDisconnect(st.myConn).remove().then(() => set(st.myConn, {
      email: st.me, name: (auth.currentUser.displayName || ''), photo: st.myPhoto || '', focus: st.focus || '', at: rtNow(),
      state: PRES.state || 'active', act: PRES.sentAct || '', idle: PRES.lastInput, ping: PRES.ping, voice: (typeof VO !== 'undefined' && VO.pub) || null, edit: (typeof EDIT_PUB !== 'undefined' && EDIT_PUB) || null
    })).catch(e => console.warn('[OBX] presence', e.code || e));
  }));
  st.unsubs.push(onValue(ref(rtdb, 'presence'), s => {
    const byEmail = {};
    const all = s.val() || {};
    try { ringCheck(all); } catch (e) {}
    st.lastSeen = st.lastSeen || {};
    Object.values(all).forEach(conns => Object.entries(conns || {}).forEach(([k, c]) => {
      if (!c || !c.email) return;
      if (k === '_last') { const e = canonical(c.email); st.lastSeen[e] = Math.max(st.lastSeen[e] || 0, Number(c.at) || 0); return; }
      const cur = byEmail[c.email] || { email: c.email, name: c.name, photo: c.photo, focus: '', state: '', act: '', since: 0, idle: 0, ping: 0 };
      if (c.focus) cur.focus = c.focus;
      const stt = PRES_OLD[c.state] || c.state || 'active';
      // one person, several tabs or devices: the liveliest one wins, and their last input is the latest from any of them
      const r1 = PRES_RANK[stt] || 0, r0 = PRES_RANK[cur.state] || 0;
      if (!cur.state || r1 > r0 || (r1 === r0 && (Number(c.idle) || 0) > (cur.idleOf || 0))) { cur.state = stt; cur.act = c.act || ''; cur.tid = c.tid || ''; cur.since = c.at || 0; cur.idleOf = Number(c.idle) || 0; }
      cur.idle = Math.max(cur.idle || 0, Number(c.idle) || 0);
      cur.ping = (cur.ping || 0) + (Number(c.ping) || 0);
      if (c.ev && c.ev.id && (!cur.ev || (Number(c.ev.at) || 0) > (Number(cur.ev.at) || 0))) cur.ev = c.ev;
      if (c.voice && c.voice.m && (!cur.voice || (Number(c.voice.u) || 0) > (Number(cur.voice.u) || 0))) cur.voice = c.voice;
      if (c.edit && c.edit.t && (!cur.edit || (Number(c.edit.u) || 0) > (Number(cur.edit.u) || 0))) cur.edit = c.edit;
      byEmail[c.email] = cur;
    }));
    st.presence = byEmail; presenceSoon(); islIngest();
    if (typeof VO !== 'undefined' && ROOM.id) paintVoice();
    if (typeof DOC !== 'undefined' && DOC.id) paintDocPeople();
  }, e => console.warn('[OBX] presence read', e.code || e)));
}
let _focusT = 0;
function setFocus(id) {
  if (st.focus === id) return; st.focus = id;
  clearTimeout(_focusT);
  _focusT = setTimeout(() => { if (st.myConn) update(st.myConn, { focus: st.focus || '', at: rtNow() }).catch(() => {}); }, 150);
}

// ---- data -----------------------------------------------------------------------------------------
// Open tasks: one full read per device per day. After that the page opens from this device's copy and the
// database only sends the tasks that changed since the last visit (live, same as before).
const tsMs = v => !v ? 0 : v.toMillis ? v.toMillis() : v.seconds ? v.seconds * 1000 : (Date.parse(v) || 0);
function listenTasks(opts, apply, onErr) {
  const SK = 'obx_tsk_since', FK = 'obx_tsk_full', qOpen = query(collection(db, 'tasks'), where('open', '==', true));
  let since = Number(LS.get(SK, 0)) || 0, unsub = null, rot = 0;
  const seen = x => { const m = tsMs(x.updatedAt); if (m > since) since = m; };
  const seed = s => s.docs.forEach(d => { const x = d.data(); seen(x); st.open.set(d.id, { id: d.id, ...x, _pending: false }); });
  const fallback = () => { clearInterval(rot); if (unsub) unsub(); unsub = onSnapshot(qOpen, opts, apply(st.open, 'open'), onErr); };
  const delta = () => {
    const old = unsub, from = Timestamp.fromMillis(Math.max(0, since - 120000));
    unsub = onSnapshot(query(collection(db, 'tasks'), where('updatedAt', '>', from)), opts, snap => {
      st.fromCache = snap.metadata.fromCache;
      if (!snap.metadata.fromCache) st.loaded.open = true;
      snap.docChanges().forEach(ch => {
        if (ch.type === 'removed') return;                    // only happens when the window moves on
        const x = ch.doc.data(); seen(x);
        if (x.open === true) st.open.set(ch.doc.id, { id: ch.doc.id, ...x, _pending: ch.doc.metadata.hasPendingWrites });
        else st.open.delete(ch.doc.id);
      });
      if (!snap.metadata.fromCache) LS.set(SK, since);
      scheduleRender();
    }, e => { console.warn('[OBX] tasks delta', e.code || e); fallback(); });
    if (old) old();
  };
  st.unsubs.push(() => { clearInterval(rot); if (unsub) unsub(); });
  const start = () => { delta(); rot = setInterval(delta, 30 * 60000); };   // moving the window keeps reconnects cheap
  const full = () => getDocs(qOpen).then(s => { st.open.clear(); seed(s); st.loaded.open = true; st.fromCache = false;
    LS.set(FK, todayStr()); LS.set(SK, since); scheduleRender(); start(); }).catch(e => { console.warn('[OBX] tasks full', e.code || e); fallback(); });
  /* read saver: the full list of open tasks (~330 reads) is re-read at most every 3 days per device; in between the local copy
     plus "changed since" catches everything, because every write bumps updatedAt */
  const fk = LS.get(FK, ''), stale = !fk || (Date.parse(todayStr()) - Date.parse(fk)) > 3 * 86400000 || isNaN(Date.parse(fk));
  if (!since || stale) { full(); return; }
  getDocsFromCache(qOpen).then(s => { if (!s.size) return full(); seed(s); scheduleRender(); start(); }).catch(full);
}
function listen() {
  const opts = { includeMetadataChanges: true };
  const onErr = e => { console.warn('[OBX]', e); showEmpty(e.code === 'permission-denied' ? 'FOUNDERS ONLY' : 'CONNECTION PROBLEM, RETRYING'); };
  const apply = (map, which) => snap => {
    st.fromCache = snap.metadata.fromCache;
    if (!snap.metadata.fromCache) st.loaded[which] = true;
    snap.docChanges().forEach(ch => {
      if (ch.type === 'removed') map.delete(ch.doc.id);
      else map.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data(), _pending: ch.doc.metadata.hasPendingWrites });
    });
    snap.docs.forEach(d => { const t = map.get(d.id); if (t) t._pending = d.metadata.hasPendingWrites; });
    scheduleRender();
  };
  listenTasks(opts, apply, onErr);
  st.unsubs.push(onSnapshot(query(collection(db, 'tasks'), where('closedDay', '==', todayStr())), opts, apply(st.closedToday, 'closed'), onErr));
  st.unsubs.push(onSnapshot(collection(db, 'activity'), s => { s.forEach(d => { st.activity[d.id] = d.data(); }); renderTodaySoon(); }, () => {}));
  st.unsubs.push(onSnapshot(collection(db, 'days'), s => { st.days = st.days || {}; s.docChanges().forEach(c => { if (c.type === 'removed') delete st.days[c.doc.id]; else st.days[c.doc.id] = c.doc.data(); }); syncMyDay(); renderTodaySoon(); aiFocus(); }, e => console.warn('[OBX] days', e.code || e)));
  st.unsubs.push(onSnapshot(collection(db, 'profiles'), s => { s.forEach(d => { st.profiles[d.id] = d.data(); }); scheduleRender(); paintMe(); renderOnline(); }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'objectives'), s => { st.objectives = (s.data() || {}).list || []; paintParents(); }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'people'), s => {
    st.people = (s.data() || {}).list || [];
    setTimeout(startInbox, 0);
    const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
    st.myEmails = me ? [me.email, ...(me.alt || [])] : [st.me];
    scheduleRender();
  }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'today'), s => {
    const prev = st.today, next = s.data() || null;
    if (prev && next && prev.people && next.people) Object.keys(next.people).forEach(e => {
      /* blocker sounds come with the blocker message, to its two people only */
    });
    st.today = next; renderToday(); scheduleRender(); try { paintDay(); } catch (e) {}
  }, () => {}));
  st.unsubs.push(onSnapshot(query(collection(db, 'meetings'), where('lastDay', '>=', (() => { const d = new Date(Date.now() - 7 * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })())), s => {
    st.meetings = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.firstDay + a.from).localeCompare(String(b.firstDay + b.from)));
    try { if (typeof window.OBXMeetingsChanged === 'function') window.OBXMeetingsChanged(); } catch (e) {}
    scheduleRender(); { const bx = byId('obx-people'); if (bx) bx.dataset.html = ''; } renderToday(); _treeSig = ''; renderTree();
    if (ROOM.id) paintRoom(true);
  }, e => console.warn('[OBX] meetings', e.code || e)));
  st.unsubs.push(onSnapshot(doc(db, 'tree', 'order'), s => {
    st.treeOrder = (s.data() || {}).parents || {};
    // pillar order is personal: a shared one left behind by an older version is cleared
    if (st.treeOrder.__root) { delete st.treeOrder.__root; updateDoc(doc(db, 'tree', 'order'), { 'parents.__root': deleteField(), by: st.me, updatedAt: serverTimestamp() }).catch(() => {}); }
    _treeSig = ''; renderTree();
  }, () => {}));
  st.unsubs.push(onSnapshot(doc(db, 'meta', 'sync'), s => { st.sync = s.data() || null; paintFoot(); }, () => {}));
}
const isMeEmail = e => st.myEmails.includes(e);
const canonical = e => { const p = st.people.find(x => x.email === e || (x.alt || []).includes(e)); return p ? p.email : e; };
function allTasks() {
  const m = new Map(st.open); st.closedToday.forEach((v, k) => m.set(k, v));
  return [...m.values()].filter(t => !t.archived && (t.level === undefined || Number(t.level) >= 2) && bucket(t.status) !== 'hidden');
}
// Editable only when the task is yours alone. Shared (team) tasks are view-only here; change them in Notion.
// In Notion the first person assigned is the owner (responsible); everyone after is a helper.
// A task's start: the date set on it, else the day it was created (a new task starts the day it's made), else its end date.
const startOf = t => (t && t.start) || (t && t.createdAt ? (c => isNaN(c) ? '' : FMT_DAY.format(new Date(c)))(t.createdAt.seconds ? t.createdAt.seconds * 1000 : Date.parse(t.createdAt)) : '') || (t && t.notionCreatedAt ? FMT_DAY.format(new Date(t.notionCreatedAt)) : '') || (t && t.deadline) || '';
const ownerOf = t => (t.assigneeEmails || [])[0] || '';
const isOwner = t => !!ownerOf(t) && st.myEmails.includes(ownerOf(t));
const canEdit = t => !!st.user;   // for now every founder can change every task (Abdullah's call while testing)
const isMine = t => (t.assigneeEmails || []).some(e => st.myEmails.includes(e));
const find = id => st.open.get(id) || st.closedToday.get(id) || (st.doneOld && st.doneOld.get(id));

// ---- render (keyed: rows are updated in place, so only real changes animate) ------------------------
let _raf = 0;
// a new task starts the moment it is made (createdAt); it is due at the end of its 3rd work day, the start day counting as day 1 when it is a work day, Fri/Sat skipped (same rule in the AI connector)
function defaultDue(day) { let d = dnum(day); const wd = x => new Date(x * 864e5).getUTCDay(); let n = 0; for (;;) { if (![5, 6].includes(wd(d))) n++; if (n >= 3) break; d++; } return new Date(d * 864e5).toISOString().slice(0, 10); }
function scheduleRender() { if (_raf) return; _raf = requestAnimationFrame(() => { _raf = 0; render(); chipX(); }); }
// where the status chip ends in a card: the selected card's outline starts there, so the chip keeps its own shape
function chipX() { const c = document.querySelector('#obx-list .obx-row > .obx-chip'), l = byId('obx-list'); if (!c || !l) return;
  const x = Math.round(c.getBoundingClientRect().right - c.parentElement.getBoundingClientRect().left); if (x > 0 && x !== chipX._x) { chipX._x = x; l.style.setProperty('--chipx', x + 'px'); } }

// ---- parents follow their subtasks --------------------------------------------------------------------
// A parent's status is never set by hand: one subtask blocked = blocked; else one active = active; else one to do
// = to do; all in backlog = backlog; all done = done. Only the last tasks in a branch (leaves) are worked on.
let _kidsAt = 0, _kids = new Map();
function kidsMap() {
  if (Date.now() - _kidsAt < 300) return _kids;
  const byNid = new Map(), all = [...st.open.values(), ...st.closedToday.values()];
  all.forEach(t => { if (t.notionId && t.notionId !== t.id) byNid.set(t.notionId, t.id); });
  const m = new Map();
  all.forEach(t => {
    if (!t.parentId || t.archived || bucket(t.status) === 'hidden' || Number(t.level) < 1) return;
    const pid = byNid.get(t.parentId) || t.parentId; if (pid === t.id) return;
    if (!m.has(pid)) m.set(pid, []); m.get(pid).push(t);
  });
  _kids = m; _kidsAt = Date.now(); return m;
}
const kidsOf = id => kidsMap().get(id) || [];
const isParent = t => !!t && Number(t.level) >= 1 && kidsOf(t.id).some(k => bucket(k.status) !== 'done' || (st.closedToday.has(k.id) && bucket(t.status) === 'done'));   // a parent reopened after its subtasks finished works like a normal task
function rolledStatus(t) {
  const ks = kidsOf(t.id); if (!ks.length) return null;
  const open = ks.filter(k => st.open.has(k.id) && bucket(k.status) !== 'done'), b = open.map(k => bucket(k.status));
  if (!open.length) return ks.some(k => st.closedToday.has(k.id)) ? 'DONE' : null;
  if (b.includes('blocked')) return 'BLOCKED';   // a blocked subtask makes every parent above it Blocked (the blocker itself stays only on the subtask: no second copy)
  if (b.includes('active')) return 'ACTIVE';
  if (b.every(x => x === 'backlog')) return 'Backlog';
  return 'TODO';
}
const _roll = new Map();
function rollupParents() {
  if (!st.ready) return;
  _kidsAt = 0; const m = kidsMap();
  m.forEach((ks, pid) => {
    const p = find(pid); if (!p || p.archived || Number(p.level) < 1 || !isOwner(p)) return;   // only the owner's page rolls a parent up (so changes are never booked to someone else)
    const want = rolledStatus(p); if (!want || bucket(want) === bucket(p.status)) return;
    // a parent changed by hand after its subtasks last moved (e.g. reopened from the AI or the site) keeps that status
    const ms = x => { const v = x && x.updatedAt; return v ? (v.toMillis ? v.toMillis() : v.seconds ? v.seconds * 1000 : Date.parse(v) || 0) : 0; };
    if (ms(p) > Math.max(0, ...ks.map(ms))) return;
    if (Date.now() - (_roll.get(pid) || 0) < 15000) return; _roll.set(pid, Date.now());
    const closed = want === 'DONE', f = { status: want, open: !closed, closedDay: closed ? todayStr() : '' };
    if (p.block) f.block = null;
    write(pid, f, ['status']);
  });
}
const PARENT_MSG = 'This one has subtasks: its status follows them. Pick the subtask you\'re working on.';
// The live layer is the truth: a task you put in today's goals stays Active. If anything else (a late copy
// coming back from Notion) puts it back to To do, it is set Active again, unless To do was your own choice.
const _heal = new Map();
function healGoals() {
  const mine = LS.get('obx_mystat', {});
  planTasks().forEach(t => {
    if (!['backlog', 'todo'].includes(bucket(t.status)) || !canEdit(t) || (st.plan.blk || {})[t.id] || isParent(t) || t.parked || t.source === 'mcp') return;   // Paused, or set by the AI on purpose: leave it
    const my = mine[t.id]; if (my && ['backlog', 'todo'].includes(bucket(my.s))) return;
    if (Date.now() - (_heal.get(t.id) || 0) < 20000) return; _heal.set(t.id, Date.now());
    setStatus(t, 'ACTIVE');
  });
}
function render() {
  paintFoot();
  if (!st.user) return;
  try { actTrack(); } catch (e) { console.warn('actTrack', e && e.message); }   // book Active time on my own tasks
  setTimeout(leafPlan, 0); setTimeout(healGoals, 0); setTimeout(rollupParents, 0);
  purgeBacklogFromToday();
  const all = allTasks();
  if (st.sel === undefined) st.sel = LS.get('obx_sel', '');
  if (st.sel && find(st.sel)) paintInfo(); else if (st.sel === '' || !find(st.sel)) { const ib = byId('obx-info-body'); if (ib && ib.dataset.sig) { ib.dataset.sig = ''; paintInfo(); } }
  detectChanges(all);
  if (!st.filter) st.filter = canonical(st.me);
  paintFilter();
  autoPlan(); cleanOldWgd(); applyPlanToLog(); paintZones();
  renderToday();
  if (!st.lastParent && st.objectives.length) paintParents();
  renderTree();
  if (st.editing || st.dragging) return;
  const fset = new Set(String(st.filter).split(',').filter(Boolean));
  // the people picked (one or several); plus anything they are the blocker for, so "I'm blocking someone" shows at the top
  const tasks = st.filter === 'all' ? all : all.filter(t => fset.has(canonical(ownerOf(t))) || (bucket(t.status) === 'blocked' && hasBlock(t) && fset.has(canonical((t.block || {}).by))));
  const idx = new Map(st.order.map((id, i) => [id, i]));
  const key = t => [idx.has(t.id) ? String(idx.get(t.id)).padStart(6, '0') : '999999', t.deadline || '9999', t.name || ''].join('|');
  const first = flipFirst();
  let shown = 0;
  { const wk = tasks.filter(t => !isParent(t) && ['todo', 'active', 'blocked', 'done'].includes(bk(t))), dn = wk.filter(t => bk(t) === 'done').length, pill = byId('obx-week-count');
    if (pill) { const v = `${dn}/${wk.length}`; if (pill.textContent !== v) pill.textContent = v; } }   // like Today's goals: a small done / total pill
  SECTIONS.forEach(s => {
    // Backlog is a pool: highest priority first, then the closest deadline.
    const pr = t => { const m = String(t.priority || '').match(/P(\d)/); return m ? 4 - Number(m[1]) : /milestone/i.test(t.priority || '') ? -1 : 9; };   // Notion: P4 (red) is the highest, P0 the lowest
    const bkey = t => [String(pr(t) + 1).padStart(2, '0'), t.deadline || '9999-99-99', t.name || ''].join('|');
    const rows = tasks.filter(t => bk(t) === s.key && !isParent(t)).sort((a, b) => { const ka = s.key === 'backlog' ? bkey(a) : s.key === 'blocked' ? blkG(a) + '|' + key(a) : key(a), kb = s.key === 'backlog' ? bkey(b) : s.key === 'blocked' ? blkG(b) + '|' + key(b) : key(b); return ka < kb ? -1 : 1; });
    if (s.key === 'blocked') { const gs = new Set(rows.map(blkG)); let prev = ''; rows.forEach(t => { const g = blkG(t), el = st.rows.get(t.id); t._gsep = gs.size > 1 && g !== prev ? g : ''; prev = g; }); } else rows.forEach(t => { t._gsep = ''; });
    const box = st.sections[s.key];
    box.sec.hidden = false; box.sec.classList.toggle('empty', !rows.length);
    const nMine = s.key === 'active' ? rows.filter(t => isOwner(t)).length : 0;
    const nMineC = s.key === 'active' ? rows.filter(t => isOwner(t)).length : 0;
    const head = s.title, cnt = s.key === 'active' ? `${Math.min(nMineC, ACT_MAX)}/${ACT_MAX} TASKS` : `${rows.length} ${rows.length === 1 ? 'TASK' : 'TASKS'}`;   /* Active counts your slots: 1 / 3 */
    if (s.key === 'active') { box.num.title = `${Math.min(nMineC, ACT_MAX)} of ${ACT_MAX} Active slots in use`; }
    if (box.head.textContent !== head) box.head.textContent = head;
    if (s.key === 'active') { const cw = byId('obx-cap-active'), sig = nMine + '/' + ACT_MAX;   /* your Active slots, centred in the Active header */
      if (cw && cw.dataset.cap !== sig) { cw.dataset.cap = sig; cw.classList.toggle('full', nMine >= ACT_MAX); cw.title = `Active slots: ${Math.min(nMine, ACT_MAX)} of ${ACT_MAX} in use. A ${ACT_MAX + 1}th Active task pauses your oldest one.`;
        cw.innerHTML = `<span class="obx-capbar">${Array.from({ length: ACT_MAX }, (_, i) => `<i class="${i < nMine ? 'on' : ''}"></i>`).join('')}</span>`;
        if (st.ready) { cw.classList.remove('pop'); void cw.offsetWidth; cw.classList.add('pop'); } } }
    if (box.num.textContent !== cnt) { const had = box.num.textContent; box.num.textContent = cnt; if (had && st.ready) { box.num.classList.remove('pop'); void box.num.offsetWidth; box.num.classList.add('pop'); } }
    const kids = () => [...box.rows.children].filter(c => !c.classList.contains('obx-leaving'));
    rows.forEach((t, i) => {
      let el = st.rows.get(t.id);
      const sig = rowSig(t);
      if (!el) { el = document.createElement('div'); el.className = 'obx-row'; el.dataset.id = t.id; st.rows.set(t.id, el); bindRow(el); el.addEventListener('animationend', () => el.classList.add('settled'), { once: true }); }
      if (el.dataset.sig !== sig) { el.dataset.sig = sig; paintRow(el, t); }
      el.classList.toggle('sel', t.id === st.sel);
      { const g = t._gsep || ''; if ((el.dataset.gsep || '') !== g) { if (g) { el.dataset.gsep = g; el.dataset.gl = BLK_G[g]; } else { delete el.dataset.gsep; delete el.dataset.gl; } } }
      const k = kids();
      if (k[i] !== el) box.rows.insertBefore(el, k[i] || null);
    });
    shown += rows.length;
  });
  const keep = new Set(tasks.filter(t => !isParent(t)).map(t => t.id));   // a task that just got subtasks leaves its row too
  st.rows.forEach((el, id) => {
    if (keep.has(id)) return;
    st.rows.delete(id);
    el.classList.add('obx-leaving');
    setTimeout(() => el.remove(), 280);
  });
  // Active is always on top (3 at most); Blocked sits right under it while something is blocked; with nothing blocked it steps down under Done today
  { const S = st.sections, bl = S.blocked && S.blocked.sec, ac = S.active && S.active.sec, dn = S.done && S.done.sec;
    if (bl && ac && dn) { const has = !bl.classList.contains('empty');
      if (has && ac.nextElementSibling !== bl) ac.after(bl);
      else if (!has && dn.nextElementSibling !== bl) dn.after(bl); } }
  flipPlay(first);
  paintTab(all.filter(t => isMine(t) && ['todo', 'active', 'blocked'].includes(bucket(t.status))).length);
  showEmpty(shown ? '' : (st.fromCache && !all.length ? 'LOADING' : 'ALL CLEAR'));
  renderViewers();
}
// FLIP: rows glide to their new place (same section or another) instead of jumping.
function flipFirst() { const m = new Map(); st.rows.forEach((el, id) => { if (el.isConnected && el.offsetParent) m.set(id, el.getBoundingClientRect()); }); return m; }
function flipPlay(first) {
  st.rows.forEach((el, id) => {
    const a = first.get(id); if (!a || !el.isConnected) return;
    const b = el.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el.style.transition = 'none'; el.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = 'transform 0.46s cubic-bezier(0.22, 0.61, 0.36, 1)'; el.style.transform = '';
      el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
    }));
  });
}

// ---- drag and drop (SortableJS, the same library the log uses for What got done) -------------------
/* Blocked has three splits: 1 you are blocking someone (your move), 2 you need to review (your move), 3 you are waiting on someone */
const BLK_G = { 1: 'YOU ARE BLOCKING', 2: 'TO REVIEW', 3: 'WAITING ON OTHERS' };
const blkG = t => { if (t.review && bucket(t.status) === 'todo') return isOwner(t) ? '2' : '3'; return t.block && (t.block || {}).by && isMeEmail(canonical((t.block || {}).by)) ? '1' : '3'; };
const SEC_STATUS = { todo: 'TODO', active: 'ACTIVE', parked: 'PARKED', done: 'DONE', backlog: 'Backlog' };
function initDrag() {
  Object.values(st.sections).forEach(box => ddSortable(box.rows, 'row', { draggable: '.obx-row', filter: '.obx-name-input, .obx-leaving' }));
}

// ---- Notion tree (far left): pillars > objectives > tasks, nested. Drag a task into This week. ---------
const PILLARS = [['experience', 'Experiences', '#FFDD43'], ['brand', 'Brand', '#FF4483'], ['funding', 'Funding', '#48FFA2'], ['infrastructure', 'Infrastructure', '#47D7FF']];
st.treeOpen = new Set(LS.get('obx_tree_open', []));
let _treeSig = '';
const stripObj = n => String(n || '').replace(/^\s*OBJ\s*[:\-]\s*/i, '');
// Done switch: loads the last 30 days of finished tasks once, only when someone turns it on (about one read per task)
st.doneOld = new Map(); st.showDone = false; st.doneLoaded = false;
async function toggleDone() {
  st.showDone = !st.showDone;
  const b = byId('obx-tree-done'); if (b) b.classList.toggle('on', st.showDone);
  if (st.showDone && !st.doneLoaded) {
    if (b) b.classList.add('busy');
    try {
      const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const snap = await getDocs(query(collection(db, 'tasks'), where('closedDay', '>=', since)));
      snap.docs.forEach(d => { const t = { id: d.id, ...d.data() }; if (!st.open.has(d.id)) st.doneOld.set(d.id, t); });
      st.doneLoaded = true;
    } catch (e) { toast('Could not load done tasks: ' + (e.code || e.message)); st.showDone = false; if (b) b.classList.remove('on'); }
    if (b) b.classList.remove('busy');
  }
  _treeSig = ''; renderTree();
}
function treeData() {
  const m = new Map(st.open); st.closedToday.forEach((v, k) => m.set(k, v));
  if (st.showDone) st.doneOld.forEach((v, k) => { if (!m.has(k)) m.set(k, v); });
  const docs = [...m.values()].filter(t => !t.archived);
  const pillars = PILLARS.map(([key, name, color]) => ({ id: 'p:' + key, key, name, color, kids: [], lvl: 0 }));
  const pBy = k => pillars.find(p => p.key === k);
  const nodes = new Map(), byNid = new Map();
  docs.forEach(t => { if (t.notionId && t.notionId !== t.id) byNid.set(t.notionId, t.id); });
  docs.filter(t => Number(t.level) === 0).forEach(t => { const p = pBy(PILLAR_IMG(t.name)); if (p) { nodes.set(t.id, p); p.doc = t; } });
  // Objectives: from the task docs, plus the objectives list (some objectives are closed or not synced as docs).
  const objs = new Map();
  docs.filter(t => Number(t.level) === 1).forEach(t => objs.set(t.id, { id: t.id, name: stripObj(t.name), pillar: t.pillarName, kids: [], lvl: 1, doc: t }));
  (st.objectives || []).forEach(o => { if (!objs.has(o.id) && !objs.has(byNid.get(o.id))) objs.set(o.id, { id: o.id, name: stripObj(o.name), pillar: o.pillar, kids: [], lvl: 1, doc: { id: o.id, name: o.name, level: 1, pillarName: o.pillar } }); });
  objs.forEach(o => nodes.set(o.id, o));
  const tasks = docs.filter(t => (t.level === undefined || Number(t.level) >= 2) && bucket(t.status) !== 'hidden' && (bucket(t.status) !== 'done' || st.closedToday.has(t.id) || (st.showDone && st.doneOld.has(t.id))));   // tasks finished today stay in the tree (at the bottom of their parent) so clicking them finds them
  tasks.forEach(t => nodes.set(t.id, { id: t.id, t, doc: t, kids: [], lvl: 2 }));
  const other = { id: 'p:other', key: '', name: 'Other', color: '#8A8F98', kids: [], lvl: 0 };
  objs.forEach(o => (pBy(PILLAR_IMG(o.pillar)) || other).kids.push(o));
  tasks.forEach(t => {
    const n = nodes.get(t.id);
    const par = (t.parentId && (nodes.get(t.parentId) || nodes.get(byNid.get(t.parentId)))) || (t.objectiveId && (nodes.get(t.objectiveId) || nodes.get(byNid.get(t.objectiveId)))) || pBy(PILLAR_IMG(t.pillarName)) || other;
    (par === n ? other : par).kids.push(n);
  });
  const count = n => n.kids.reduce((a, k) => a + (k.lvl >= 2 ? 1 : 0) + count(k), 0);
  const idx = new Map(st.order.map((id, i) => [id, i]));
  const sortK = n => n.lvl >= 2 ? [({ active: 0, blocked: 1, todo: 2, backlog: 3 })[bucket(n.t.status)] ?? 4, idx.has(n.id) ? idx.get(n.id) : 1e6, n.t.name || ''] : [0, 0, n.name || ''];
  const sortAll = n => {
    const ord = (st.treeOrder || {})[n.id], ix = ord ? new Map(ord.map((x, i) => [x, i])) : null;   // the order the team set by dragging
    n.kids.sort((a, b) => { if (ix) { const ia = ix.has(a.id) ? ix.get(a.id) : 1e6, ib = ix.has(b.id) ? ix.get(b.id) : 1e6; if (ia !== ib) return ia - ib; } const x = sortK(a), y = sortK(b); return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2])); });
    n.kids.forEach(sortAll);
  };
  { const ord = LS.get('obx_pillar_order', null); if (ord && ord.length) { const ix = new Map(ord.map((x, i) => [x, i])); pillars.sort((a, b) => (ix.has(a.id) ? ix.get(a.id) : 1e6) - (ix.has(b.id) ? ix.get(b.id) : 1e6)); } }
  const out = pillars.concat(other.kids.length ? [other] : []);
  out.forEach(sortAll);
  return { out, count };
}
function renderTree(live) {   // live: during a drag (a parent opened under the pointer): update rows in place
  const body = byId('obx-tree-body'); if (!body || (st.treeDrag && !live)) return;
  const ae = document.activeElement; if (ae && ae.classList && (ae.classList.contains('obx-tn-input') || ae.classList.contains('obx-tn-ren'))) return;   // don't wipe what you're typing
  if (getComputedStyle(byId('obx-tree')).display === 'none' || !st.treeShow) return;
  const { out, count } = treeData();
  const rows = []; st.treeIndex = new Map();
  const add = n => n.doc ? '<span class="obx-tn-add" title="New task under this"><i class="ti ti-plus"></i></span>' : '';
  // Branch lines: every row is joined to its parent's bullet; the pillar's left bar is the root of them all.
  // Geometry (px): bullet of depth d starts at XB(d) and is 7 wide, so its centre line is XB(d)+3.
  // Children hang off that centre line; objectives hang off the pillar's left bar (x = 1).
  const XB = d => 8 + d * 14, CX = d => XB(d) + 3, TX = j => j === 1 ? 1 : CX(j - 1);
  const lines = () => '%%L%%';   // v72: layered boxes instead of branch lines (filled in below)
  const boxes = [];
  const _oldLines = (d, guides, last, stem) => {
    if (!d) return '';
    let h = '';
    for (let j = 1; j < d; j++) if (guides[j]) h += `<i class="v" style="left:${TX(j)}px"></i>`;
    const x = TX(d);
    h += `<i class="up" style="left:${x}px"></i>${last ? '' : `<i class="dn" style="left:${x}px"></i>`}<i class="h" style="left:${x}px;width:${XB(d) - x}px"></i>`;
    if (stem) h += `<i class="st" style="left:${CX(d)}px"></i>`;
    return `<span class="obx-tn-g">${h}</span>`;
  };
  const walk = (n, depth, color, guides = [], last = true) => {
    const open = st.treeOpen.has(n.id) || st.treeAdd === n.id, has = n.kids.length > 0 || st.treeAdd === n.id;
    st.treeIndex.set(n.id, n);
    const g = lines(depth, guides, last, open && has);
    const togR = '';   // v75: the bullet itself opens and closes a parent
    const tgB = cls => has ? `<i class="obx-tn-b ${cls} tg${open ? ' open' : ''}" title="${open ? 'Close' : 'Open'}"><i class="ti ti-chevron-right"></i></i>` : `<i class="obx-tn-b ${cls}"></i>`;
    const tog = has ? `<i class="ti ti-chevron-right obx-tn-tog${open ? ' open' : ''}"></i>` : '<i class="obx-tn-tog sp"></i>';
    if (n.lvl === 0) {
      const objN = n.kids.filter(k => k.lvl === 1).length;
      rows.push(`<div class="obx-tn pil${open ? ' open' : ''}${n.id !== 'p:other' ? ' mv' : ''}" data-node="${esc(n.id)}"${n.id !== 'p:other' ? ` data-id="${esc(n.id)}"` : ''}${n.doc && n.doc.id ? ` data-doc="${esc(n.doc.id)}"` : ''} style="--pc:${n.color}">${n.key ? `<img class="obx-tn-logo" src="pillars/${n.key}.png" alt="">` : '<i class="ti ti-folder obx-tn-logo"></i>'}<span class="obx-tn-name">${esc(n.name)}</span><span class="obx-tn-n" title="${count(n)} open tasks">${objN} OBJ</span>${add(n)}${tog}</div>`);
    } else if (n.lvl === 1) {
      const mvo = n.doc && find(n.id);
      rows.push(`<div class="obx-tn obj v2${mvo ? ' mv' : ''}" data-node="${esc(n.id)}"${mvo ? ` data-id="${esc(n.id)}"` : ''} style="--d:${depth};--pc:${color}">${g}${tgB('sq')}<span class="obx-tn-name" title="${esc(n.name)}">${esc(n.name)}</span><span class="obx-tn-n">${count(n) || ''}</span>${add(n)}${togR}</div>`);
    } else {
      const t = n.t, b = bucket(t.status);
      rows.push(`<div class="obx-tn task v2${canEdit(t) ? '' : ' ro'}${t.id === st.sel ? ' sel' : ''}" data-node="${esc(n.id)}" data-id="${esc(t.id)}" style="--d:${depth};--pc:${color};--sc:${COLOR[b] || '#8A8F98'}" title="${esc(t.name + '\n' + (SECTIONS.find(s => s.key === b) || { title: '' }).title + ' · ' + nameOf(ownerOf(t)))}">${g}${tgB('')}<span class="obx-tn-name">${esc(t.name)}</span>${meetBadgeFor(t.id) ? '<i class="ti ti-calendar-event obx-tn-mtg" title="On a meeting agenda"></i>' : ''}${add(n)}${togR}</div>`);
    }
    const kg = guides.slice(); kg[depth] = !last;
    const box = has && (depth > 0 || open) ? { k: depth, color, start: depth === 0 ? rows.length : rows.length - 1 } : null;   // a parent wears its box even when closed
    if (st.treeAdd === n.id) rows.push(`<div class="obx-tn adding v2" style="--d:${depth + 1};--pc:${color}">${lines(depth + 1, kg, !(open && n.kids.length), false)}<i class="obx-tn-b ghost"></i><input class="obx-tn-input" maxlength="200" placeholder="${n.lvl === 0 ? 'New objective' : 'New task'}, Enter" data-parent="${esc(n.id)}"></div>`);
    if (open) n.kids.forEach((k, i) => walk(k, depth + 1, color, kg, i === n.kids.length - 1));
    if (box) { box.end = rows.length - 1; if (box.end >= box.start) boxes.push(box); }
  };
  out.forEach(p => walk(p, 0, p.color));
  // Each open branch is a see-through box in its pillar's colour; boxes inside boxes stack, so deeper reads darker.
  const BX = k => k === 0 ? 0 : 12 * k - 8, BR = k => k === 0 ? 0 : 2 + 2 * k;
  const html = rows.map((r, i) => r.replace('%%L%%', boxes.filter(b => b.start <= i && i <= b.end).sort((a, b) => a.k - b.k).map(b => {
    const top = i === b.start && b.k > 0, bot = i === b.end, rad = 4;
    return `<i class="obx-tl" style="left:${BX(b.k)}px;right:${BR(b.k)}px;top:${top ? 2 : 0}px;bottom:${bot ? 2 : 0}px;border-radius:${top ? rad : 0}px ${top ? rad : 0}px ${bot ? rad : 0}px ${bot ? rad : 0}px;--pc:${b.color}"></i>`;
  }).join(''))).join('');
  if (html === _treeSig) return;
  _treeSig = html;
  clearTimeout(_treeCloseT);
  const animate = Date.now() < (st._treeAnim || 0) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before = new Set([...body.querySelectorAll('.obx-tn[data-node]')].map(x => x.dataset.node));
  const nodesIn = new Set([...html.matchAll(/data-node="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')));
  const put = () => {
    if (live) treeReconcile(body, html); else body.innerHTML = html;
    if (animate && before.size) {   // opening: new rows grow in from nothing, so the box stretches down smoothly
      body.querySelectorAll('.obx-tn[data-node]').forEach(el => { if (before.has(el.dataset.node)) return; el.style.overflow = 'hidden'; el.animate([{ height: '0px', minHeight: '0px', opacity: 0 }, { height: '27px', minHeight: '27px', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }).onfinish = () => { el.style.overflow = ''; }; });
    }
    const inp = body.querySelector('.obx-tn-input'); if (inp) inp.focus();
  };
  const leaving = animate ? [...body.querySelectorAll('.obx-tn[data-node]')].filter(el => !nodesIn.has(el.dataset.node)) : [];
  if (leaving.length && leaving.length < 300) {   // closing: rows fold up into the parent first, then the list is redrawn
    leaving.forEach(el => { el.style.overflow = 'hidden'; el.animate([{ height: '27px', minHeight: '27px', opacity: 1 }, { height: '0px', minHeight: '0px', opacity: 0 }], { duration: 200, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }); });
    _treeCloseT = setTimeout(put, 200);
    return;
  }
  put(); return;
}
let _treeCloseT = 0;
function closeTreeAdd() { st.treeAdd = null; _treeSig = ''; renderTree(); }
async function submitTreeAdd(inp) {
  const name = inp.value.trim(), n = st.treeIndex && st.treeIndex.get(inp.dataset.parent);
  if (!name || !n || !n.doc) { closeTreeAdd(); return; }
  inp.value = ''; inp.blur();
  const lv = n.lvl === 0 ? 0 : n.lvl === 1 ? 1 : (n.doc.level === undefined ? 2 : Number(n.doc.level));
  st.treeOpen.add(n.id); LS.set('obx_tree_open', [...st.treeOpen]);
  closeTreeAdd();
  const pending = createTask({ name, parent: { ...n.doc, id: n.doc.id || n.id, level: lv }, status: 'TODO' });   // shows at once; saving runs behind
  const ok = await pending;
  if (!ok) { st.treeAdd = n.id; _treeSig = ''; renderTree(); const i2 = byId('obx-tree-body').querySelector('.obx-tn-input'); if (i2) i2.value = name; }
}
// Click a breadcrumb: open the tree down to that task and put a box around it.
function revealNode(nid, from) {
  if (/^p:/.test(nid)) {   // a pillar
    const tree = byId('obx-tree');
    if (!tree || getComputedStyle(tree).display === 'none') { toast('Make the window wider to see All tasks.'); return; }
    if (!st.treeShow) setTreeOpen(true);
    st.treeOpen.add(nid); LS.set('obx_tree_open', [...st.treeOpen]); _treeSig = ''; renderTree(); treeHighlight(nid); return;
  }
  if (find(nid)) { revealInTree(nid); return; }
  const o = (st.objectives || []).find(x => x.id === nid);   // an objective that only lives in the objectives list
  if (o) {
    const tree = byId('obx-tree');
    if (!tree || getComputedStyle(tree).display === 'none') { toast('Make the window wider to see All tasks.'); return; }
    if (!st.treeShow) setTreeOpen(true);
    const key = PILLAR_IMG(o.pillar); if (key) st.treeOpen.add('p:' + key);
    LS.set('obx_tree_open', [...st.treeOpen]); _treeSig = ''; renderTree(); treeHighlight(nid);
  }
}
function treeHighlight(nid) {
  const body = byId('obx-tree-body'), el = body && body.querySelector(`.obx-tn[data-node="${CSS.escape(nid)}"]`); if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'auto' });
  body.querySelectorAll('.obx-tn.hl').forEach(x => x.classList.remove('hl'));
  void el.offsetWidth; el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 2600);
  if (typeof haptic === 'function') haptic(8);
}
function revealInTree(id, quiet) {
  const t = find(id); if (!t) return;
  const tree = byId('obx-tree');
  if (!tree || getComputedStyle(tree).display === 'none') { if (!quiet) toast('Make the window wider to see All tasks.'); return; }
  if (!st.treeShow) setTreeOpen(true);
  const key = PILLAR_IMG(t.pillarName || (t.crumbs || [])[0]); if (key) st.treeOpen.add('p:' + key);
  if (t.objectiveId) st.treeOpen.add(t.objectiveId);
  let p = t.parentId, g = 0; while (p && g++ < 10) { st.treeOpen.add(p); const x = find(p); p = x && x.parentId; }
  LS.set('obx_tree_open', [...st.treeOpen]); _treeSig = ''; renderTree();
  const body = byId('obx-tree-body');
  const el = body.querySelector(`.obx-tn[data-node="${CSS.escape(id)}"]`) || (t.parentId && body.querySelector(`.obx-tn[data-node="${CSS.escape(t.parentId)}"]`));
  if (el) treeHighlight(el.dataset.node);
}
function initTreeResize() {
  const tree = byId('obx-tree'), grip = byId('obx-tree-grip'); if (!tree || !grip) return;
  const MIN = 160, MAX = 520, DEF = 196;
  const setW = w => { w = Math.max(MIN, Math.min(MAX, Math.round(w))); tree.style.flexBasis = w + 'px'; return w; };
  setW(LS.get('obx_tree_w', DEF));
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = tree.getBoundingClientRect().width; let w = w0;
    document.body.classList.add('obx-resizing'); grip.classList.add('on');
    let raf = 0, want = w0;
    const mv = ev => { want = w0 + ev.clientX - x0; if (!raf) raf = requestAnimationFrame(() => { raf = 0; w = setW(want); }); };
    const up = () => { cancelAnimationFrame(raf); w = setW(want); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); document.body.classList.remove('obx-resizing'); grip.classList.remove('on'); LS.set('obx_tree_w', w); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => { setW(DEF); LS.set('obx_tree_w', DEF); });
}
function setTreeOpen(on) {
  st.treeShow = !!on; LS.set('obx_tree_show', st.treeShow);
  const tree = byId('obx-tree'); if (!tree) return;
  tree.classList.toggle('min', !st.treeShow);
  if (st.treeShow) { _treeSig = ''; renderTree(); }
  if (typeof haptic === 'function') haptic(8);
}
function initTree() {
  initTreeResize(); initSplitters(); setTimeout(initMobile, 0); setTimeout(initSide, 0);
  st.treeShow = LS.get('obx_tree_show', false);
  byId('obx-tree').classList.toggle('min', !st.treeShow);
  byId('obx-tree-rail').onclick = () => setTreeOpen(true);
  byId('obx-tree-min').onclick = () => setTreeOpen(false);
  { const dn = byId('obx-tree-done'); if (dn) dn.onclick = e => { e.stopPropagation(); toggleDone(); }; }
  // one button folds everything in All tasks, or opens it all again (same button as This week and Today)
  { const fb = byId('obx-tree-fold'); if (fb) fb.onclick = e => { e.stopPropagation();
      if (st.treeOpen.size) st.treeOpen.clear();
      else { document.querySelectorAll('#obx-tree-body .obx-tn.pil').forEach(x => x.dataset.node && st.treeOpen.add(x.dataset.node));
        allTasks().forEach(t => { if (t.parentId) st.treeOpen.add(t.parentId); if (t.objectiveId) st.treeOpen.add(t.objectiveId); });
        (st.objectives || []).forEach(o => st.treeOpen.add(o.id)); }
      LS.set('obx_tree_open', [...st.treeOpen]); _treeSig = ''; renderTree(); paintTreeFold(); }; paintTreeFold(); }
  const body = byId('obx-tree-body'); if (!body) return;
  // double click a task or objective name: rename it right there (pillars keep their names)
  // (a click opens or closes a row and redraws it, so a double click is spotted by hand: two clicks on the same row)
  const treeRename = row => {
    if (!row || row.querySelector('.obx-tn-ren')) return;
    const id = row.dataset.id || row.dataset.node, t = find(id), nameEl = row.querySelector('.obx-tn-name'); if (!t || !nameEl) return;
    if (!canEdit(t)) { toast('View only: you can only rename tasks that are yours.'); return; }
    try { window.getSelection().removeAllRanges(); } catch (x) {}
    const isObj = /^\s*OBJ\s*[:\-]/i.test(t.name || ''), shown = isObj ? t.name.replace(/^\s*OBJ\s*[:\-]\s*/i, '') : (t.name || '');
    nameEl.innerHTML = `<input type="text" class="obx-tn-ren" maxlength="200" value="${esc(shown)}">`;
    const inp = nameEl.querySelector('input'); inp.focus(); inp.select();
    markAction('Renaming ' + t.name);
    let done = false;
    const fin = save => {
      if (done) return; done = true;
      let v = inp.value.trim();
      if (save && v && v !== shown) { if (isObj) v = 'OBJ: ' + v; write(id, { name: v }, ['name']); }
      _treeSig = ''; renderTree();
    };
    inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); fin(true); } else if (ev.key === 'Escape') { ev.preventDefault(); fin(false); } });
    inp.addEventListener('blur', () => fin(true));
    ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach(k => inp.addEventListener(k, ev => ev.stopPropagation()));
  };
  body.addEventListener('click', e => {
    if (e.target.closest('.obx-tn-ren')) return;
    const r = e.target.closest('.obx-tn'); if (!r || r.classList.contains('adding')) return;
    { const nid = r.dataset.node, now = Date.now(), last = body._lastClick;
      body._lastClick = { id: nid, at: now };
      if (last && last.id === nid && now - last.at < 400 && !r.classList.contains('pil') && !e.target.closest('.obx-tn-add, .obx-tn-tog'))
        setTimeout(() => treeRename(body.querySelector(`.obx-tn[data-node="${CSS.escape(nid)}"]`)), 0); }
    const id = r.dataset.node, isTask = r.classList.contains('task');
    if (e.target.closest('.obx-tn-add')) { st.treeAdd = id; _treeSig = ''; renderTree(); if (typeof haptic === 'function') haptic(8); return; }
    const onSq = !!e.target.closest('.obx-tn-tog, .obx-tn-b.tg');
    // a pillar: its name opens its page; anywhere else on the row (logo, count, space, arrow) folds or unfolds it
    if (r.classList.contains('pil') && e.target.closest('.obx-tn-name') && r.dataset.doc && find(r.dataset.doc)) { selectTask(r.dataset.doc); return; }
    if (r.classList.contains('pil')) { /* fall through to fold */ } else
    if (!onSq && !r.classList.contains('pil')) {   // the name: show its details (objectives too); only the square opens and closes
      if (!isTask) { if (r.dataset.id && find(r.dataset.id)) selectTask(r.dataset.id); return; }
      selectTask(r.dataset.id);
      const row = st.rows.get(r.dataset.id);
      if (row && row.isConnected) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.remove('obx-flash'); void row.offsetWidth; row.classList.add('obx-flash'); }
      return;
    }
    if (st.treeOpen.has(id)) st.treeOpen.delete(id); else st.treeOpen.add(id);
    st._treeAnim = Date.now() + 500;   // this render opens or closes a branch: animate it
    LS.set('obx_tree_open', [...st.treeOpen]);
    if (typeof haptic === 'function') haptic(6);
    _treeSig = ''; renderTree();
  });
  body.addEventListener('keydown', e => {
    if (!e.target.classList.contains('obx-tn-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); submitTreeAdd(e.target); }
    if (e.key === 'Escape') { e.target.blur(); closeTreeAdd(); }
  });
  body.addEventListener('focusout', e => { if (e.target.classList && e.target.classList.contains('obx-tn-input') && e.target.value.trim()) { submitTreeAdd(e.target); return; }   // clicking away saves it, same as Enter
    if (e.target.classList && e.target.classList.contains('obx-tn-input') && !e.target.value.trim()) setTimeout(() => { if (st.treeAdd && !(document.activeElement && document.activeElement.classList.contains('obx-tn-input'))) closeTreeAdd(); }, 150); });
  if (typeof Sortable === 'undefined') return;
  ddSortable(body, 'tree', { draggable: '.obx-tn.task, .obx-tn.obj.mv, .obx-tn.pil.mv', filter: '.obx-tn-add, input', preventOnFilter: false });
}

// ---- Drag and drop: one controller for every list ----------------------------------------------------
// Sortable only lifts the card and follows the pointer. Where it lands is decided here: a slot opens at the
// exact spot it will drop (between two tasks), and on release the real card takes the slot's place. No
// bounce, no fly-in. Sources: row (This week), plan (Today's Goal chips, Goal check), mini (founders'
// day lists), tree (Notion tree).
function ddSortable(el, src, opts) {
  if (typeof Sortable === 'undefined') return;
  Sortable.create(el, Object.assign({
    group: { name: 'obx-dd-' + src, pull: true, put: false }, sort: false, animation: 0,
    forceFallback: true, fallbackOnBody: true, fallbackTolerance: 4, delay: 140, delayOnTouchOnly: true, touchStartThreshold: 4,
    scroll: false,
    ghostClass: 'obx-dd-src', chosenClass: 'obx-chosen', dragClass: 'obx-drag', fallbackClass: 'obx-drag', preventOnFilter: false,
    onStart: evt => ddStart(src, evt.item), onEnd: ddEnd
  }, opts));
}
const DD_H = { sec: 48, goal: 38, check: 44, mini: 24 };
function ddStart(src, item) {
  try { window.getSelection().removeAllRanges(); } catch (e) {}
  closeMenu();
  const t = find(item.dataset.id);
  markAction('Moving ' + (t ? t.name : 'a task'));
  emit({ tk: 1, live: 'dd:' + item.dataset.id, i: 'ti-hand-grab', c: '#43D9FF', v: 'picked up', o: t ? t.name : 'a task' });
  st.dd = { id: item.dataset.id, src, item, name: t ? t.name : '', tgt: null, slot: null, x: 0, y: 0, raf: 0, styles: snapStyles(item), styled: false };
  requestAnimationFrame(() => ddStyleGhost(st.dd));
  st.dragging = true; if (src === 'tree') { st.treeDrag = true; st.dd.tm = treeMeta(); }
  if (src === 'tree' && document.body.classList.contains('obx-tree-open')) setTimeout(() => { if (st.dd) toggleTree(false); }, 120);   // the drawer slides away so you can drop
  document.body.classList.add('obx-dd', 'obx-dd-' + src);
  // Moving cards leave their place; copies (tree, founders' lists) stay put.
  // Lift the card out of its list only once Sortable has measured it and made the floating copy;
  // hiding it earlier made the copy start in the wrong place.
  const d = st.dd;
  d.lift = () => {
    if (d.lifted) return; d.lifted = true;
    const myMini = src === 'mini' && !!item.closest('.obx-person') && isMeEmail(item.closest('.obx-person').dataset.email);
    if (src === 'plan' || myMini) {   // it is one of my today tasks: hide its other copies so only the slot shows where it goes
      const sel = `.obx-zone .obx-zchip[data-id="${CSS.escape(d.id)}"], #obx-check .obx-chk[data-id="${CSS.escape(d.id)}"], #obx-people .obx-dlist li[data-id="${CSS.escape(d.id)}"]`;
      document.querySelectorAll(sel).forEach(x => { const per = x.closest('.obx-person'); if (!per || isMeEmail(per.dataset.email)) x.classList.add('obx-dd-hide'); });
    }
    if (src === 'tree' && d.tm) {   // nothing moves while you drag: the task and its children just dim; a line shows where it will land
      const d0 = d.tm.depth.get(d.id);
      item.classList.add('obx-tn-dragging');
      for (let x = item.nextElementSibling; x && (!x.dataset.node || d.tm.depth.get(x.dataset.node) > d0); x = x.nextElementSibling) x.classList.add('obx-tn-dragging');
      d.tgt = null;
    }
    if (src === 'row' || src === 'plan' || myMini) {
      const slot = ddSlot(src === 'row' ? 'sec' : myMini ? 'mini' : item.classList.contains('obx-chk') ? 'check' : 'goal', item.offsetHeight);
      item.parentNode.insertBefore(slot, item); item.classList.add('obx-dd-hide');
      d.slot = slot; d.home = { list: item.parentNode, before: item.nextElementSibling };
      d.tgt = ddHomeTarget(item);
    }
  };
  document.addEventListener('pointermove', ddMove, true); document.addEventListener('touchmove', ddMove, { capture: true, passive: true });
  d.sy0 = null; d.scrollRaf = requestAnimationFrame(() => ddAutoScroll(d));
  const fromToday = src === 'plan' || (src === 'mini' && item.closest('.obx-person') && isMeEmail(item.closest('.obx-person').dataset.email));
  if (fromToday) document.querySelectorAll('.obx-zone[data-zone="goal"], .obx-zone[data-zone="more"]').forEach(z => {
    if (!z.offsetParent) return;
    // Hold the box at a fixed height (with room for one slot) so the take-out zone below never jumps away from the pointer.
    z.style.height = (z.offsetHeight + (z.dataset.zone === 'more' ? DD_H.check : DD_H.goal) + 8) + 'px'; z.classList.add('obx-zfix');
    const rm = document.createElement('div'); rm.className = 'obx-rmzone'; rm.innerHTML = '<i class="ti ti-circle-minus"></i><span>Drop here to take it out of today</span>';
    z.parentNode.insertBefore(rm, z.nextSibling);
  });
  ddTip(d, d.tgt);
  if (typeof haptic === 'function') haptic(8);
}
// Edge scrolling, our own: it only starts once you deliberately move toward an edge (Sortable's version
// scrolled the moment you picked up a card that sat near the top or bottom, so the list ran away from you).
function ddScroller(el) {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
  }
  return null;
}
function ddAutoScroll(d) {
  if (st.dd !== d) return;
  d.scrollRaf = requestAnimationFrame(() => ddAutoScroll(d));
  if (!d.x && !d.y) return;
  const z = document.elementFromPoint(d.x, d.y), sc = z && ddScroller(z);
  const top = sc ? sc.getBoundingClientRect().top : 0, bot = sc ? sc.getBoundingClientRect().bottom : window.innerHeight;
  const EDGE = 48, dTop = d.y - top, dBot = bot - d.y;
  if (d.sy0 === null) d.sy0 = { top: dTop > EDGE * 1.5, bot: dBot > EDGE * 1.5 };   // where you started
  if (dTop > EDGE * 1.5) d.sy0.top = true;    // armed once you have been away from that edge
  if (dBot > EDGE * 1.5) d.sy0.bot = true;
  let v = 0;
  if (dTop < EDGE && d.sy0.top) v = -Math.ceil((1 - Math.max(dTop, 0) / EDGE) * 14);
  else if (dBot < EDGE && d.sy0.bot) v = Math.ceil((1 - Math.max(dBot, 0) / EDGE) * 14);
  if (!v) return;
  const before = sc ? sc.scrollTop : window.scrollY;
  if (sc) sc.scrollTop += v; else window.scrollBy(0, v);
  if ((sc ? sc.scrollTop : window.scrollY) !== before) ddUpdate(d);
}
// The card under the pointer is a copy that lives on <body>, outside the panel, so the panel's styles
// don't reach it (icons blew up, the card went see-through). Copy the real card's look onto it, node by node.
const DD_SKIP_ROOT = /^(position|top|left|right|bottom|inset|transform|translate|rotate|scale|width|height|min-|max-|margin|opacity|transition|animation|z-index|pointer-events|will-change|box-shadow|cursor)/;
const DD_SKIP = /^(transition|animation|will-change|cursor|pointer-events)/;
function snapStyles(el) {
  try {
    return [el, ...el.querySelectorAll('*')].map((n, i) => {
      const cs = getComputedStyle(n); let txt = '';
      for (let j = 0; j < cs.length; j++) { const pr = cs[j]; if ((i === 0 ? DD_SKIP_ROOT : DD_SKIP).test(pr)) continue; txt += pr + ':' + cs.getPropertyValue(pr) + ';'; }
      return txt;
    });
  } catch (e) { return null; }
}
function ddStyleGhost(d) {
  if (!d || d.styled) return;
  const g = document.querySelector('body > .obx-drag'); if (!g) return;
  d.styled = true; d.ghost = g; if (d.lift) d.lift(); if (!d.styles) return;
  const nodes = [g, ...g.querySelectorAll('*')];
  if (nodes.length !== d.styles.length) return;
  nodes.forEach((n, i) => { if (i === 0) n.style.cssText += ';' + d.styles[0]; else n.style.cssText = d.styles[i]; });
  g.classList.add('obx-ghost-ok');
}
function ddHomeTarget(item) {
  const rows = item.closest('.obx-sec-rows');
  if (rows) return { kind: 'sec', key: rows.dataset.sec, list: rows };
  if (item.closest('.obx-dlist')) return { kind: 'today', list: item.parentNode, sel: 'li[data-id]', h: 'mini', el: item.closest('.obx-person') };
  if (item.closest('#obx-check')) return { kind: 'today', list: byId('obx-check'), sel: '.obx-chk', h: 'check' };
  if (item.closest('#obx-blk')) return { kind: 'blk', list: byId('obx-blk'), sel: '.obx-blkrow', h: 'goal' };
  return { kind: 'today', list: item.parentNode, sel: '.obx-zchip', h: 'goal' };
}
function ddSlot(kind, h) {
  const d = document.createElement('div');
  d.className = 'obx-slot k-' + kind; d.style.height = (h || DD_H[kind]) + 'px';
  d.innerHTML = `<span>${esc((st.dd && st.dd.name) || '')}</span>`;
  return d;
}
function ddMove(e) {
  const d = st.dd; if (!d) return;
  const p = e.touches ? e.touches[0] : e; if (!p) return;
  d.x = p.clientX; d.y = p.clientY;
  const tip = byId('obx-dd-tip'); if (tip) tip.style.transform = `translate(${Math.round(d.x + 18)}px, ${Math.round(d.y + 22)}px)`;
  if (!d.styled) ddStyleGhost(d);
  if (!d.lifted && d.lift && d.ghost) d.lift();
  if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; if (st.dd === d) { ddUpdate(d); ddTrack(d); } });
}
function docDropTarget(d) {
  const sc = byId('obx-docscroll'), box = docBox(); if (!sc || !box) return null;
  if (d.id === DOC.id) return { kind: 'no', el: sc, why: 'A page can\'t hold itself.' };
  const els = [...box.querySelectorAll(':scope > .obx-pb:not(.tg-hidden)')]; let after = '', y = box.getBoundingClientRect().top;
  for (const el of els) { const r = el.getBoundingClientRect(); if (d.y > r.top + r.height / 2) { after = el.dataset.b; y = r.bottom; } }
  let ln = sc.querySelector(':scope > .obx-tldrop'); if (!ln) { ln = document.createElement('div'); ln.className = 'obx-tldrop'; sc.appendChild(ln); }
  const pr = sc.getBoundingClientRect(); ln.style.transform = `translateY(${Math.round(y - pr.top + sc.scrollTop - 1)}px)`;
  return { kind: 'doc', el: sc, after };
}
function ddUpdate(d) {
  const z = document.elementFromPoint(d.x, d.y);
  const inTree = d.src === 'tree' && d.tm && z && z.closest && !!z.closest('#obx-tree-body');
  document.body.classList.toggle('obx-dd-intree', !!inTree);
  if (inTree) {
    const tg = treeTarget(d);
    ddTip(d, tg);
    if ((d.tgt && d.tgt.el) !== (tg && tg.el)) {
      if (d.tgt && d.tgt.el) d.tgt.el.classList.remove('obx-dd-over', 'obx-dd-no');
      if (tg && tg.el) tg.el.classList.add(tg.kind === 'no' ? 'obx-dd-no' : 'obx-dd-over');
    }
    d.tgt = tg; treeSlot(d, tg);
    if (d.slot && d.slot.parentNode) d.slot.remove();
    treeHoverOpen(d, tg);
    return;
  }
  if (d.tslot) treeSlot(d, null);
  let tgt = null;
  if (z && z.closest) {
    const per = z.closest('#obx-people .obx-person');
    if (z.closest('#obx-trash')) tgt = trashTarget(d, z.closest('#obx-trash'));
    else if (z.closest('#obx-docscroll') && DOC.data) tgt = docDropTarget(d);
    else if (z.closest('#obx-room') && ROOM.id) { const mm = curMeeting(); tgt = mm && mHost(mm) && !mm.ended ? { kind: 'roomadd', el: z.closest('.question-card') || z.closest('#obx-room') } : { kind: 'no', el: z.closest('.question-card'), why: 'Only the host can add to the agenda.' }; }
    else if (z.closest('#card-meetinfo') && window.OBXMeeting && window.OBXMeeting.active()) tgt = { kind: 'meetlink', el: z.closest('#card-meetinfo') };
    else if (z.closest('.obx-rmzone')) tgt = { kind: 'remove', el: z.closest('.obx-rmzone') };
    else if (per) {
      // Every founder's day list shows the slot where the task will go (an empty day gets a list just for the drop).
      let ul = per.querySelector('.obx-dlist');
      if (!ul) { ul = document.createElement('ul'); ul.className = 'obx-dlist obx-dd-temp'; (per.querySelector('.obx-pbody') || per).appendChild(ul); }
      const me = isMeEmail(per.dataset.email) || canonical(per.dataset.email) === canonical(st.me);
      tgt = me ? { kind: 'today', list: ul, sel: 'li[data-id]', h: 'mini', el: per } : { kind: 'give', email: per.dataset.email, list: ul, sel: 'li[data-id]', h: 'mini', el: per };
    } else if (z.closest('#obx-check') || z.closest('.obx-zone[data-zone="more"]')) {
      const box = byId('obx-check'); tgt = box ? { kind: 'today', list: box, sel: '.obx-chk', h: 'check', el: z.closest('.obx-zone') || box } : null;
    } else if (z.closest('.obx-zone[data-zone="blocker"]')) {
      const zn = z.closest('.obx-zone'), t0 = find(d.id);
      tgt = t0 && ['done', 'hidden'].includes(bucket(t0.status)) ? { kind: 'no', el: zn, why: 'Done tasks can\'t be blocked.' } : { kind: 'blk', list: byId('obx-blk'), sel: '.obx-blkrow', h: 'goal', el: zn };
    } else if (z.closest('.obx-zone[data-zone="goal"]')) {
      const zn = z.closest('.obx-zone'); tgt = { kind: 'today', list: zn, sel: '.obx-zchip', h: 'goal', el: zn };
    } else if (z.closest('.obx-sec')) {
      const sec = z.closest('.obx-sec'), rows = sec.querySelector('.obx-sec-rows');
      tgt = sec.classList.contains('collapsed')   // a closed section stays closed: drop on its header, the task goes in
        ? { kind: 'sec', key: rows.dataset.sec, list: null, el: sec }
        : { kind: 'sec', key: rows.dataset.sec, list: rows, sel: '.obx-row', h: 'sec', el: sec };
    } else if (d.src === 'tree' && z.closest('#obx-list')) {
      const rows = st.sections.todo.rows; tgt = { kind: 'sec', key: 'todo', list: rows, sel: '.obx-row', h: 'sec', el: st.sections.todo.sec, end: true };
    } else if (z.closest('.obx-slot')) return;   // over the slot itself: keep it where it is
    else if (z.closest('#obx-list')) {
      // Between sections (a heading, a gap): the section nearest the pointer takes it, so there is no dead zone.
      let best = null, bd = 1e9;
      document.querySelectorAll('#obx-list .obx-sec:not([hidden])').forEach(sec => { const r = sec.getBoundingClientRect(); if (!r.height) return; const dd = d.y < r.top ? r.top - d.y : d.y > r.bottom ? d.y - r.bottom : 0; if (dd < bd) { bd = dd; best = sec; } });
      if (best && bd < 60) { const rows = best.querySelector('.obx-sec-rows'); tgt = best.classList.contains('collapsed') ? { kind: 'sec', key: rows.dataset.sec, list: null, el: best } : { kind: 'sec', key: rows.dataset.sec, list: rows, sel: '.obx-row', h: 'sec', el: best }; }
    }
  }
  document.body.classList.toggle('obx-dd-intrash', !!(tgt && tgt.kind === 'trash'));
  // Only today's tasks (To do / Active / Blocked / Backlog-by-owner) can go into today.
  if (tgt && tgt.kind === 'today') { const t = find(d.id); if (!t || (!st.plan.ids.includes(d.id) && !['todo', 'active', 'blocked', 'backlog'].includes(bucket(t.status)))) tgt = { kind: 'no', el: tgt.el, why: 'Done tasks can\'t go into today.' }; }
  if (tgt && tgt.kind === 'give') { const t = find(d.id); if (!t || ['done', 'hidden'].includes(bucket(t.status))) tgt = { kind: 'no', el: tgt.el, why: 'Done tasks can\'t go into a day.' }; }
  if (/^p:/.test(d.id) && tgt) tgt = { kind: 'no', el: tgt.el, why: 'Pillars only move up or down between pillars.' };
  else if (tgt && !['trash', 'doc', 'no', 'remove'].includes(tgt.kind) && !(tgt.key === 'done') && !/^p:/.test(d.id) && isParent(find(d.id))) tgt = { kind: 'no', el: tgt.el, why: PARENT_MSG };
  if (!tgt || tgt.kind !== 'doc') document.querySelectorAll('.obx-tldrop').forEach(x => x.remove());
  ddTip(d, tgt);
  // Highlight the target.
  if ((d.tgt && d.tgt.el) !== (tgt && tgt.el)) {
    if (d.tgt && d.tgt.el) d.tgt.el.classList.remove('obx-dd-over', 'obx-dd-no');
    if (tgt && tgt.el) tgt.el.classList.add(tgt.kind === 'no' ? 'obx-dd-no' : 'obx-dd-over');
  }
  const changed = (d.tgt && d.tgt.el) !== (tgt && tgt.el) || (d.tgt && d.tgt.kind) !== (tgt && tgt.kind);
  d.tgt = tgt;
  if (changed && (d.settle || 0) < 3) { d.settle = (d.settle || 0) + 1; requestAnimationFrame(() => { if (st.dd === d && !d.raf) { ddUpdate(d); } }); setTimeout(() => { d.settle = 0; }, 200); }
  // Place the slot.
  if (!tgt || !tgt.list) {
    if (d.slot && d.slot.parentNode) {
      const l = d.slot.parentNode, sibs = [...l.children].filter(x => x !== d.slot && x.offsetParent), b0 = new Map(sibs.map(x => [x, x.getBoundingClientRect().top]));
      d.slot.remove();
      sibs.forEach(x => { const dy = b0.get(x) - x.getBoundingClientRect().top; if (Math.abs(dy) > 1 && Math.abs(dy) < 400) { try { x.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }); } catch (e) {} } });
    }
    return;
  }
  let before = null;
  if (!tgt.end) {
    const items = [...tgt.list.querySelectorAll(':scope > ' + tgt.sel)].filter(x => x !== d.item && !x.classList.contains('obx-dd-hide') && !x.classList.contains('obx-leaving') && x.offsetParent);
    for (const it of items) { const r = it.getBoundingClientRect(); if (d.y < r.top + r.height / 2) { before = it; break; } }
    if (!before && tgt.h === 'mini') before = tgt.list.querySelector(':scope > li.more');
  }
  if (!d.slot || !d.slot.classList.contains('k-' + tgt.h)) { if (d.slot) d.slot.remove(); d.slot = ddSlot(tgt.h); }
  if (d.slot.parentNode !== tgt.list || d.slot.nextElementSibling !== before) {
    const empty = tgt.list.querySelector(':scope > .obx-zone-empty'); if (empty) empty.style.display = 'none';
    // Slide the neighbours out of the way instead of letting them jump.
    const lists = [tgt.list, d.slot.parentNode].filter((x, i, a) => x && a.indexOf(x) === i);
    const sibs = lists.flatMap(l => [...l.children].filter(x => x !== d.slot && x.offsetParent));
    const before0 = new Map(sibs.map(x => [x, x.getBoundingClientRect().top]));
    tgt.list.insertBefore(d.slot, before);
    sibs.forEach(x => { const dy = before0.get(x) - x.getBoundingClientRect().top; if (Math.abs(dy) > 1 && Math.abs(dy) < 400) { try { x.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }); } catch (e) {} } });
  }
  tgt.before = before && before.dataset ? before.dataset.id || '' : '';
}
function ddEnd(evt) {
  const d = st.dd; if (!d) return;
  if (d.raf) cancelAnimationFrame(d.raf);
  if (d.scrollRaf) cancelAnimationFrame(d.scrollRaf);
  document.removeEventListener('pointermove', ddMove, true); document.removeEventListener('touchmove', ddMove, true);
  // Sortable swallows the next click after a drop outside its list; spend it so the next real tap works.
  setTimeout(() => { try { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch (e) {} }, 0);
  { // the last move may not have been processed yet
    const oe = evt.originalEvent, pt = oe && (oe.changedTouches ? oe.changedTouches[0] : oe);
    if (pt && pt.clientX != null) { d.x = pt.clientX; d.y = pt.clientY; ddUpdate(d); }
  }
  ddTrack(d);
  st.dd = null; st.dragging = false; st.treeDrag = false;
  document.body.classList.remove('obx-dd', 'obx-dd-' + d.src, 'obx-dd-intree', 'obx-dd-intrash');
  document.querySelectorAll('.obx-dd-over, .obx-dd-no').forEach(x => x.classList.remove('obx-dd-over', 'obx-dd-no'));
  document.querySelectorAll('.obx-zone-empty').forEach(x => { x.style.display = ''; });
  const tip = byId('obx-dd-tip'); if (tip) tip.classList.remove('on');
  document.querySelectorAll('.obx-tldrop').forEach(x => x.remove());
  const id = d.id, t = find(id), tg = d.tgt, slot = d.slot, item = d.item;
  const rmz = tg && tg.kind === 'remove' ? tg.el.getBoundingClientRect() : null;
  document.querySelectorAll('.obx-rmzone').forEach(x => x.remove());
  document.querySelectorAll('.obx-zfix').forEach(z => { z.style.height = ''; z.classList.remove('obx-zfix'); });
  window.__obxLastDrop = { id, src: d.src, kind: tg && tg.kind, key: tg && tg.key, at: [d.x, d.y] };
  const finish = () => { if (d.tslot && d.tslot.parentNode) d.tslot.remove(); document.querySelectorAll('#obx-tree-body .obx-dd-hide, #obx-tree-body .obx-tn-dragging').forEach(x => x.classList.remove('obx-dd-hide', 'obx-tn-dragging')); if (slot && slot.parentNode) slot.remove(); document.querySelectorAll('.obx-dd-temp').forEach(x => x.remove()); item.classList.remove('obx-dd-hide', 'obx-dd-src', 'obx-chosen'); document.querySelectorAll('.obx-dd-hide').forEach(x => x.classList.remove('obx-dd-hide')); scheduleRender(); renderToday(); if (d.src === 'tree') { _treeSig = ''; renderTree(); } };
  // Where did it land? Fly the card there so you can see it.
  const landToday = () => [...document.querySelectorAll(`.obx-zone[data-zone="goal"] .obx-zchip[data-id="${CSS.escape(id)}"], #obx-check .obx-chk[data-id="${CSS.escape(id)}"], #obx-people .obx-dlist li[data-id="${CSS.escape(id)}"]`)]
    .filter(x => x.offsetParent && (!x.closest('.obx-person') || isMeEmail(x.closest('.obx-person').dataset.email)))
    .sort((a, b) => (tg && tg.list && b.parentNode === tg.list ? 1 : 0) - (tg && tg.list && a.parentNode === tg.list ? 1 : 0))[0];
  const nm = t ? t.name : 'a task', fin = (v, to, i, c, te) => { st._ddEndAt = Date.now(); emit({ tk: 1, live: 'dd:' + id, fin: 1, v, o: nm, to: to || '', te: te || '', i: i || 'ti-check', c: c || '#43D9FF' }); };
  const back = () => { fin('put back', '', 'ti-arrow-back-up', '#8a8f98'); finish(); ddFly(d, item.offsetParent ? item : null, 'back'); };
  if (!t && /^p:/.test(id) && tg && tg.kind === 'tree') { st._ddEndAt = Date.now(); treeApply(d, tg); fin('reordered', 'pillar to place ' + (tg.index + 1), 'ti-arrows-sort', '#43D9FF'); finish(); return; }
  if (!t) { finish(); ddFly(d, null, 'vanish'); return; }
  if (tg && tg.kind === 'sec') {
    const from = bucket(t.status), row = st.rows.get(id);
    if (tg.key !== from && !canEdit(t)) { toast('Only the owner can move this task.'); back(); return; }
    if (row && slot && slot.parentNode === tg.list) { slot.replaceWith(row); row.classList.remove('obx-dd-hide', 'obx-dd-src', 'obx-chosen'); }
    saveOrderFromDom();
    if (tg.key !== from) fin('moved', (SECTIONS.find(x => x.key === tg.key) || {}).title || tg.key, 'ti-arrow-right', COLOR[tg.key]); else fin('reordered', '', 'ti-arrows-sort');
    if (tg.key !== from) setStatus(t, tg.key === 'blocked' ? 'BLOCKED' : SEC_STATUS[tg.key]);
    // Dragged out of a day onto This week or the Backlog: it leaves that day (Done stays: it was done today).
    if (tg.key !== 'done' && (d.src === 'plan' || d.src === 'mini')) {
      const owner = d.src === 'mini' && item.closest('.obx-person') ? canonical(item.closest('.obx-person').dataset.email) : canonical(st.me);
      if (isMeEmail(owner) || owner === canonical(st.me)) { if (st.plan.ids.includes(id)) removeToday(id); }
      else writeDay(owner, dayIdsOf(owner).filter(x => x !== id));
    }
    finish();
    const land = row && row.offsetParent ? row : tg.el && tg.el.querySelector('.obx-sec-btn');
    ddFly(d, land, row && row.offsetParent ? 'row' : 'into');
    if (typeof haptic === 'function') haptic(14);
    return;
  }
  if (tg && tg.kind === 'doc') {
    if (!DOC.data) { back(); return; }
    const nb = newBlock('task', '', { task: id, name: t.name }); insertAfter(tg.after || (DOC.data.order[0] ? null : null), nb);
    if (!tg.after) { DOC.data.order.splice(DOC.data.order.indexOf(nb.id), 1); DOC.data.order.unshift(nb.id); }
    renderDoc(); fin('added to the page', '', 'ti-file-text');
    finish(); ddFly(d, document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(nb.id)}"]`), 'into');
    return;
  }
  if (tg && tg.kind === 'blk') {
    if (!canEdit(t)) { toast('Only the owner can block this task.'); back(); return; }
    fin('marked blocked', '', 'ti-hand-stop', COLOR.blocked);
    addBlocker(id);
    finish();
    ddFly(d, document.querySelector(`#obx-blk .obx-blkrow[data-id="${CSS.escape(id)}"]`) || tg.el, 'today', () => { const r = document.querySelector(`#obx-blk .obx-blkrow[data-id="${CSS.escape(id)}"] .obx-blkwhy`); if (r && !r.value) r.focus(); });
    if (typeof haptic === 'function') haptic(16);
    return;
  }
  if (tg && tg.kind === 'today') {
    if (['backlog', 'todo'].includes(bucket(t.status))) { if (!canEdit(t)) { toast('Only the owner can plan this task.'); back(); return; } setStatus(t, 'ACTIVE'); }
    daysWith(id, st.me).forEach(em => { if (!isMeEmail(em)) writeDay(em, dayIdsOf(em).filter(x => x !== id)); });
    fin(st.plan.ids.includes(id) ? 'reordered' : 'planned', st.plan.ids.includes(id) ? 'in today' : 'for today', 'ti-target', '#48FFA2');
    planInsert(id, tg.before || '');
    finish(); ddFly(d, landToday() || (tg.el || null), 'today');
    if (typeof haptic === 'function') haptic(14);
    return;
  }
  if (tg && tg.kind === 'give') {   // into another founder's day: they own it now, it sits where you dropped it
    const email = canonical(tg.email), before = tg.before || '', moved = canonical(ownerOf(t)) !== email;
    fin(moved ? 'handed' : 'reordered', moved ? '' : 'day', moved ? 'ti-arrow-big-right-lines' : 'ti-arrows-sort', '#FFDD43', email);
    if (['backlog', 'todo'].includes(bucket(t.status))) setStatus(t, 'ACTIVE');   // anything put in someone's day is being worked on
    if (moved) handoff(t, email);
    // One task, one day: take it out of every other founder's day (yours included) before it lands here.
    placeInDay(email, id, before);
    finish();
    renderToday();
    const per = byId('obx-people').querySelector(`.obx-person[data-email="${CSS.escape(tg.email)}"]`);
    const li = per && per.querySelector(`li[data-id="${CSS.escape(id)}"]`);
    ddFly(d, li || per, li ? 'today' : 'into');
    if (moved) toast(`${nameOf(email)} owns it now, it is in their day. Ctrl+Z to undo.`);
    if (typeof haptic === 'function') haptic(16);
    return;
  }
  if (tg && tg.kind === 'roomadd') {
    st._ddEndAt = Date.now(); fin('added to the agenda', '', 'ti-list-details', '#43D9FF');
    finish();
    const mm = curMeeting();
    if (mm && t && !mItems(mm).some(x => x.taskId === id)) meetUpdate({ items: [...mItems(mm), { id: 'i' + Math.random().toString(36).slice(2, 8), title: t.name || '', taskId: id, min: 5 }] });
    ddFly(d, byId('rm-tl') || tg.el, 'into');
    return;
  }
  if (tg && tg.kind === 'meetlink') {
    st._ddEndAt = Date.now(); fin('linked', 'the meeting', 'ti-link', '#FFB800');
    finish(); window.OBXMeeting.link({ id, name: t.name || '' });
    const row = document.getElementById('meet-linked');
    ddFly(d, row && !row.hidden ? row : tg.el, 'person');
    if (typeof haptic === 'function') haptic(12);
    return;
  }
  if (tg && tg.kind === 'trash') {
    st._ddEndAt = Date.now(); fin('trashed', '', 'ti-trash', '#E6E6E6');
    finish(); archiveTask(id);
    ddFly(d, tg.el.querySelector('.obx-trash-ic') || tg.el, 'person', () => trashBounce());
    if (typeof haptic === 'function') haptic(18);
    return;
  }
  if (tg && tg.kind === 'tree') {
    st._ddEndAt = Date.now(); const moved = treeApply(d, tg);
    fin(moved ? 'moved' : 'reordered', moved ? (tg.into ? 'inside ' : '') + tg.pname : 'place ' + (tg.index + 1), moved ? 'ti-subtask' : 'ti-arrows-sort', '#43D9FF');
    finish();
    const row = byId('obx-tree-body').querySelector(`.obx-tn[data-node="${CSS.escape(id)}"]`);
    if (row) { const r = row.getBoundingClientRect(), b = byId('obx-tree-body').getBoundingClientRect(); if (r.top < b.top || r.bottom > b.bottom) row.scrollIntoView({ block: 'center' }); }
    ddFly(d, row, 'row');
    if (typeof haptic === 'function') haptic(14);
    return;
  }
  if (tg && tg.kind === 'remove') {
    fin('took out of today', '', 'ti-circle-minus', '#FF4483');
    finish(); removeToday(id);
    ddFly(d, null, 'vanish');
    toast('Taken out of today. Ctrl+Z to bring it back.'); if (typeof haptic === 'function') haptic(14);
    return;
  }
  if (tg && tg.kind === 'no') { toast(tg.why || 'That task can\'t go there.'); back(); return; }
  // Dropped nowhere: nothing changes, the card flies back to where it was.
  back();
}
// ---- landing animation: the dragged card flies from where you let go to where it ended up, then glows -----
function ddTrack(d) { const g = d && d.ghost; if (g && g.isConnected) { const r = g.getBoundingClientRect(); if (r.width) d.gRect = r; } }
function ddPulse(el) {
  try { el.animate([{ boxShadow: '0 0 0 2px #43D9FF, 0 0 22px rgba(67,217,255,0.55)' }, { boxShadow: '0 0 0 2px rgba(67,217,255,0.6), 0 0 10px rgba(67,217,255,0.25)', offset: 0.45 }, { boxShadow: '0 0 0 0 rgba(67,217,255,0)' }], { duration: 900, easing: 'ease-out' }); } catch (e) {}
}
function ddFly(d, el, mode, done) {
  const from = d.gRect, g = d.ghost, end = () => { if (done) try { done(); } catch (e) {} };
  if (!from || !g) { if (el) ddPulse(el); end(); return; }
  const fl = g.cloneNode(true);
  fl.classList.remove('obx-drag', 'sortable-fallback', 'obx-chosen'); fl.classList.add('obx-flyer');
  fl.style.cssText += `;position:fixed;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;margin:0;transform:none;translate:none;rotate:none;scale:none;transform-origin:0 0;z-index:100000;pointer-events:none;opacity:1;transition:none;`;
  document.body.appendChild(fl);
  if (!el) {
    fl.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.9) translateY(6px)' }], { duration: 240, easing: 'ease-out' }).onfinish = () => { fl.remove(); end(); };
    return;
  }
  let r = el.getBoundingClientRect();
  if (r.bottom < 0 || r.top > window.innerHeight) { el.scrollIntoView({ block: 'center' }); r = el.getBoundingClientRect(); }
  const hide = mode !== 'person' && mode !== 'into';
  if (hide) el.style.visibility = 'hidden';
  const safety = setTimeout(() => { el.style.visibility = ''; }, 900);
  const dx = r.left - from.left, dy = r.top - from.top;
  const sx = mode === 'person' ? 0.2 : r.width / from.width, sy = mode === 'person' ? 0.2 : r.height / from.height;
  const dur = Math.round(Math.min(420, 200 + Math.hypot(dx, dy) * 0.22));
  const last = mode === 'person' || mode === 'into' ? { transform: `translate(${dx + (mode === 'person' ? r.width / 2 - from.width * 0.1 : 0)}px, ${dy + (mode === 'person' ? r.height / 2 - from.height * 0.1 : 0)}px) scale(${mode === 'into' ? Math.min(1, sx) : sx}, ${mode === 'into' ? 0.5 : sy})`, opacity: 0 }
    : { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 1 };
  const a = fl.animate([{ transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 }, last], { duration: dur, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  a.onfinish = () => { clearTimeout(safety); fl.remove(); el.style.visibility = ''; if (mode !== 'person') ddPulse(mode === 'into' ? (el.closest('.obx-sec') || el) : el); end(); };
}
function saveOrderFromDom() {
  const prevOrder = st.order.slice();
  const seen = new Set(), order = [];
  SECTIONS.forEach(s => [...st.sections[s.key].rows.children].forEach(c => { if (c.dataset.id && !seen.has(c.dataset.id)) { seen.add(c.dataset.id); order.push(c.dataset.id); } }));
  st.order.forEach(x => { if (!seen.has(x)) order.push(x); });
  st.order = order.slice(0, 600); LS.set('obx_order', st.order);
  if (prevOrder.join() !== st.order.join()) { const next = st.order.slice(); record({ label: 'Move', undo: () => setOrder(prevOrder), redo: () => setOrder(next) }); }
}
function planInsert(id, beforeId) {
  { const t0 = find(id); markAction('Planning today: ' + (t0 ? t0.name : '')); }
  if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {}, removed: [] };
  st.plan.removed = (st.plan.removed || []).filter(x => x !== id);
  const ids = st.plan.ids.filter(x => x !== id), i = beforeId ? ids.indexOf(beforeId) : -1;
  if (i >= 0) ids.splice(i, 0, id); else ids.push(id);
  st.plan.ids = ids; savePlan();
}

// ---- Undo / redo: every change made in the panel can be taken back (Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, or the
// arrows in the header). Changes made in the same moment (a drop that moves a card, changes its status and
// adds it to today) undo as one step.
const UNDO = { stack: [], redo: [], busy: 0, quiet: 0, planSnap: null };
function record(e) {
  if (UNDO.busy || UNDO.quiet || !st.user) return;
  const now = Date.now(), last = UNDO.stack[UNDO.stack.length - 1];
  if (last && now - last.t < 400) { last.parts.push(e); last.t = now; if (!last.label || last.label === 'Move' || last.label === "Today's plan") last.label = e.label; }
  else if (last && e.key && last.key === e.key && last.parts.length === 1 && now - last.t < 2000) { last.parts[0].redo = e.redo; last.t = now; }
  else UNDO.stack.push({ t: now, key: e.key || '', label: e.label, parts: [e] });
  if (UNDO.stack.length > 100) UNDO.stack.shift();
  UNDO.redo = []; paintUndo();
}
const FIELD_LBL = { parentId: 'Move', status: 'Status', name: 'Rename', deadline: 'Deadline', priority: 'Priority', assigneeEmails: 'Hand over' };
function recordWrite(id, fields, dirtyFields) {
  const t = find(id); if (!t) return;
  const prev = {}; Object.keys(fields).forEach(k => { const v = t[k]; prev[k] = v === undefined || v === null ? (Array.isArray(fields[k]) ? [] : k === 'open' ? true : '') : (Array.isArray(v) ? v.slice() : v); });
  if (Object.keys(fields).every(k => JSON.stringify(prev[k]) === JSON.stringify(fields[k]))) return;
  const next = JSON.parse(JSON.stringify(fields));
  const k = Object.keys(fields).find(x => FIELD_LBL[x]) || 'status';
  record({ label: `${FIELD_LBL[k] || 'Change'}: "${t.name || ''}"`, undo: () => write(id, prev, dirtyFields, true), redo: () => write(id, next, dirtyFields, true) });
}
const planCopy = p => JSON.parse(JSON.stringify({ day: p.day, ids: p.ids || [], check: p.check || {}, removed: p.removed || [], blk: p.blk || {}, clear: !!p.clear }));
function recordPlan() {
  const now = planCopy(st.plan), prev = UNDO.planSnap; UNDO.planSnap = now;
  if (!prev || JSON.stringify(prev) === JSON.stringify(now)) return;
  record({ key: 'plan', label: "Today's plan", undo: () => restorePlan(prev), redo: () => restorePlan(now) });
}
function restorePlan(p) { st.plan = planCopy(p); st.plan.day = todayStr(); UNDO.planSnap = planCopy(st.plan); LS.set('obx_plan_' + st.me, st.plan); paintZones(); applyPlanToLog(); renderToday(); scheduleRender(); }
function setOrder(o) { st.order = o.slice(); LS.set('obx_order', st.order); scheduleRender(); }
function undoRedo(dir) {
  const from = dir < 0 ? UNDO.stack : UNDO.redo, to = dir < 0 ? UNDO.redo : UNDO.stack;
  const e = from.pop(); if (!e) { toast(dir < 0 ? 'Nothing to undo' : 'Nothing to redo'); return; }
  UNDO.busy++;
  try { (dir < 0 ? e.parts.slice().reverse() : e.parts).forEach(p => { try { (dir < 0 ? p.undo : p.redo)(); } catch (x) { console.warn(x); } }); }
  finally { UNDO.busy--; }
  e.t = 0; to.push(e); paintUndo();
  emit({ i: dir < 0 ? 'ti-arrow-back-up' : 'ti-arrow-forward-up', c: '#8a8f98', v: dir < 0 ? 'undid' : 'redid', o: String(e.label || 'a change').toLowerCase() });
  closeMenu(); scheduleRender();
  if (typeof haptic === 'function') haptic(10);
  toast((dir < 0 ? 'Undone: ' : 'Redone: ') + e.label);
}
function paintUndo() {
  const u = byId('obx-undo'), r = byId('obx-redo'); if (!u || !r) return;
  const a = UNDO.stack[UNDO.stack.length - 1], b = UNDO.redo[UNDO.redo.length - 1];
  u.disabled = !a; r.disabled = !b;
  u.title = a ? `Undo: ${a.label} (Ctrl+Z)` : 'Nothing to undo';
  r.title = b ? `Redo: ${b.label} (Ctrl+Y)` : 'Nothing to redo';
}
function initInfo() {
  const b = byId('obx-info-body'); if (!b) return;
  b.addEventListener('click', e => {
    const node = e.target.closest('.obx-ix-path .obx-tn, .obx-tr, .obx-crumb [data-node]'); if (node && node.dataset.node) { revealNode(node.dataset.node, find(st.sel)); return; }
    if (e.target.closest('.obx-crumb')) { const t0 = find(st.sel); if (t0 && (t0.objectiveId || t0.parentId)) revealNode(t0.objectiveId || t0.parentId, t0); return; }
    if (e.target.closest('#obx-doc')) return;   // the page editor handles its own clicks
    const t = find(st.sel); if (!t) return;
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'status') openMenu(t.id, el);
    else if (act === 'datepick') openDatePick(t, el);
    else if (act === 'nodate') write(t.id, { deadline: '' }, ['deadline']);
    else if (act === 'owner') openPeoplePick(el, [ownerOf(t)], em => setPeople(t, [em, ...(t.assigneeEmails || []).slice(1).filter(x => canonical(x) !== canonical(em))]));
    else if (act === 'addhelper') openPeoplePick(el, t.assigneeEmails || [], em => setPeople(t, [...(t.assigneeEmails || []), em]));
    else if (act === 'rmhelper') setPeople(t, (t.assigneeEmails || []).filter(x => canonical(x) !== canonical(el.dataset.email)));
  });
  b.addEventListener('change', e => { const t = find(st.sel); if (t && e.target.dataset.act === 'date') { const v = e.target.value || ''; if (v !== (t.deadline || '')) write(t.id, { deadline: v }, ['deadline']); e.target.blur(); } });
  // Click the date label anywhere: open the browser's date picker.

  // The title: type to rename, Enter or click away saves, Esc cancels.
  b.addEventListener('keydown', e => {
    const n = e.target.closest('.obx-ix-name'); if (!n) return;
    if (e.key === 'Enter') { e.preventDefault(); n.blur(); }
    if (e.key === 'Escape') { const t = find(st.sel); n.textContent = t ? t.name : ''; n.blur(); }
  });
  b.addEventListener('focusin', e => { if (e.target.closest('.obx-ix-name')) { const t = find(st.sel); if (t) markAction('Renaming ' + t.name); } });
  b.addEventListener('focusout', e => {
    const n = e.target.closest('.obx-ix-name'); if (!n) return;
    const t = find(st.sel); if (!t) return;
    const v = n.textContent.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!v) { n.textContent = t.name; return; }
    if (v !== t.name) write(t.id, { name: v }, ['name']);
    setTimeout(() => paintInfo(), 0);
  });
}
function initUndo() {
  UNDO.planSnap = planCopy(st.plan || { day: '', ids: [], check: {}, removed: [] });
  byId('obx-undo').onclick = () => undoRedo(-1);
  { const fb = byId('obx-findb'); if (fb) fb.onclick = () => { const p = byId('obx-findp'); if (p && !p.hidden) closeFind(); else openFind(); }; }
  byId('obx-redo').onclick = () => undoRedo(1);
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !st.user) return;
    const k = e.key.toLowerCase(); if (k !== 'z' && k !== 'y') return;
    const a = document.activeElement;   // typing in a box keeps the box's own undo
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    e.preventDefault();
    undoRedo(k === 'y' || (k === 'z' && e.shiftKey) ? 1 : -1);
  });
  paintUndo();
}

// ---- Task details (bottom half of the right column): name + the Notion page content ----------------------
const AGENT_URL = 'https://script.google.com/macros/s/AKfycbx06v7atXw648aBkWbdZ35RTHWHpmLsCVyIP9zUHSVlcYz2X7eSjCQ5qjZQa7IhcvdtdQ/exec';
const _content = new Map();   // notion id -> { at, blocks, error }
// from Today: open that task's page, unfolding Task details if it was folded, and show it with a quick flash
function openFromToday(id, opt) {
  selectTask(id);
  if (sheetMode()) openSheet();   // on a phone the details always open, even for the task already selected
  const info = byId('obx-info'); if (!info) return;
  if (info.classList.contains('min')) setInfoFold(false, true);
  if (opt && opt.comments) setTimeout(() => cmOpenBox(true), 60);
  else if (!sheetMode()) try { info.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
  if (!sheetMode()) { info.classList.remove('obx-flash'); void info.offsetWidth; info.classList.add('obx-flash'); setTimeout(() => info.classList.remove('obx-flash'), 700); }
}
// The AI (OFF BOX Ops connector) can point at a task: it writes days/<me>.focus = {id, at}; the open page selects it.
let _aiFocusAt = Number(LS.get('obx_ai_focus_at', 0)) || 0;
function aiFocus() {
  const d = (st.days || {})[canonical(st.me)], f = d && d.focus; if (!f || !f.at || (!f.id && f.search == null && !f.closeSearch)) return;
  const at = Number(f.at); if (at <= _aiFocusAt || Date.now() - at > 120000) return;
  _aiFocusAt = at; LS.set('obx_ai_focus_at', at);
  if (f.closeSearch) { try { closeFind(); } catch (e) {} return; }   /* the AI closes search */
  if (f.search != null) {   /* the AI opens search, with its words typed in */
    try { openFind(); } catch (e) {}
    setTimeout(() => { const q = byId('obx-findq'); if (!q) return; q.value = String(f.search || ''); q.dispatchEvent(new Event('input', { bubbles: true })); try { q.focus(); } catch (e) {} }, 80);
    toast(f.search ? `AI is searching "${String(f.search).slice(0, 40)}"` : 'AI opened search'); return; }
  const go = (n) => { const t = find(f.id); if (!t) { if (n < 10) return setTimeout(() => go(n + 1), 500); toast('AI pointed at a task that is not on this page.'); return; }
    if (f.cm) { aiShowOpen('cm'); cmGo(f.id, f.cm); toast(`AI opened a message on "${String(t.name || '').slice(0, 40)}"`); return; }
    if (f.hl && (f.hl.bids || f.hl.page)) { selectTask(f.id); try { revealInTree(f.id, true); } catch (e) {} aiShowOpen('page'); aiHighlight(f.id, f.hl); toast(`AI is showing you something on "${String(t.name || '').slice(0, 40)}"`); return; }
    selectTask(f.id); try { revealInTree(f.id, true); } catch (e) {} try { aiShowOpen('page'); } catch (e) {}   /* any show folds the comments down unless a comment was asked for */
    const row = st.rows.get(f.id); if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.remove('obx-bump'); void row.offsetWidth; row.classList.add('obx-bump'); }
    toast(`AI opened "${String(t.name || '').slice(0, 40)}"`); };
  go(0);
}
// show: open whatever holds the target. cm = the comments open full; page = comments fold away so the page is in view
function aiShowOpen(where) {
  const info = byId('obx-info'); if (info && info.classList.contains('min')) setInfoFold(false, true);
  if (!document.body.classList.contains('obx-open')) { const tab = byId('obx-tab'); if (tab) tab.click(); }
  const cbox = byId('obx-cmts'), setFull = on => { document.body.classList.toggle('obx-cm-full', on); try { LS.set('obx_cm_full', on); if (typeof cmFullBtn === 'function') cmFullBtn(cbox); } catch (e) {} };
  if (where === 'cm') { if (cbox && cbox.classList.contains('min')) { cbox.classList.remove('min'); LS.set('obx_cmts_min', false); } setFull(true); }
  else { setFull(false); if (cbox && !cbox.classList.contains('min')) { const fb = cbox.querySelector('.cmfold'); if (fb) fb.click(); } }
}
// highlight blocks on a task's page (ids worked out by the connector), opening any closed toggle above them first
function aiHighlight(tid, hl, n = 0) {
  const tok = (window.__aiHlTok = (window.__aiHlTok || 0) + 1);
  const run = k => { if (tok !== window.__aiHlTok) return;
    const doc = byId('obx-doc'), ready = DOC.id === tid && DOC.data && doc;
    if (!ready || (hl.bids && hl.bids.length && !(DOC.data.b || {})[hl.bids[0]])) { if (k < 80) return setTimeout(() => run(k + 1), k < 30 ? 50 : 200); toast('That part of the page is not there any more.'); return; }
    // open every closed toggle that hides a target (and a target toggle itself when a whole section is shown)
    const list = docList(), want = new Set(hl.bids || []); let opened = false;
    list.forEach((b, i) => { if (!want.has(b.id)) return; let d = b.d || 0;
      if (b.k === 'toggle' && DOC.closed.has(b.id) && hl.section) { DOC.closed.delete(b.id); opened = true; }
      for (let j = i - 1; j >= 0 && d > 0; j--) { const p = list[j], pd = p.d || 0; if (pd < d) { if (p.k === 'toggle' && DOC.closed.has(p.id)) { DOC.closed.delete(p.id); opened = true; } d = pd; } } });
    if (opened) renderDoc();
    const els = hl.page ? [doc] : (hl.bids || []).map(id => doc.querySelector(`.obx-pb[data-b="${CSS.escape(id)}"]`)).filter(Boolean);
    if (!els.length) { if (k < 80) return setTimeout(() => run(k + 1), 100); return; }
    const sc = byId('obx-docscroll');
    setTimeout(() => { if (sc && !hl.page) { const d = els[0].getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 4; sc.scrollTo({ top: sc.scrollTop + d, behavior: 'smooth' }); } else if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' }); }, 120);
    els.forEach(el => { el.classList.remove('obx-cknext'); void el.offsetWidth; el.classList.add('obx-cknext'); setTimeout(() => el.classList.remove('obx-cknext'), 2600); });
    // an exact phrase: also mark just those words (CSS highlight, no change to the page text)
    if (hl.phrase && window.CSS && CSS.highlights && typeof Highlight === 'function') { try {
      const q = String(hl.phrase).toLowerCase(), ranges = [];
      els.forEach(el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let nd; while ((nd = w.nextNode())) { const i = nd.nodeValue.toLowerCase().indexOf(q); if (i >= 0) { const r = new Range(); r.setStart(nd, i); r.setEnd(nd, i + q.length); ranges.push(r); break; } } });
      if (ranges.length) { CSS.highlights.set('obx-ai', new Highlight(...ranges)); setTimeout(() => { try { CSS.highlights.delete('obx-ai'); } catch (e) {} }, 4000); } } catch (e) {} }
  };
  run(0);
}
// ---- smart search: lives in the dynamic bar. Tasks, page text and comments together; typo-tolerant; words like
// "blocked" / "active" / "done" or a teammate's name narrow it. Open with the search button or by tapping Shift twice.
const FIND = { cm: [], cmAt: 0, dc: [], dcAt: 0, busy: false };
const fNorm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const fPlain = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/https?:\/\/\S+/g, ' ').replace(/\{[a-z_]+\}|\{\/\}|\*\*|__|~~|`|\[\[task:[^|\]]*\|([^\]]*)\]\]/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
function fLev1(a, b) { if (Math.abs(a.length - b.length) > 1) return false; let i = 0, j = 0, e = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } return e + (a.length - i) + (b.length - j) <= 1; }
function fWord(w, hay, words) { if (hay.includes(w)) return 2; if (w.length >= 4 && words.some(x => fLev1(w, x.slice(0, w.length + 1)) || fLev1(w, x))) return 1; return 0; }
function findLoad() {   // comments and pages are read once, then kept for 10 minutes (search only; the rest of the site never reads them this way)
  if (FIND.busy) return; const now = Date.now(), jobs = [];
  if (now - FIND.cmAt > 600000) jobs.push(getDocs(query(collection(db, 'comments'), orderBy('at', 'desc'), limit(500))).then(sn => { FIND.cm = sn.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.deleted && c.text && c.taskId); FIND.cmAt = Date.now(); }));
  if (now - FIND.dcAt > 600000) jobs.push(getDocs(collection(db, 'docs')).then(sn => { FIND.dc = []; sn.docs.forEach(d => { const x = d.data() || {}, bb = x.b || {}; (x.order || Object.keys(bb)).forEach(bid => { const blk = bb[bid]; const t = blk && fPlain(blk.t); if (t) FIND.dc.push({ tid: d.id, bid, t, k: blk.k || '' }); }); }); FIND.dcAt = Date.now(); }));
  if (!jobs.length) return; FIND.busy = true; const p = byId('obx-findp'); if (p) p.classList.add('ld');
  Promise.allSettled(jobs).then(() => { FIND.busy = false; const pp = byId('obx-findp'); if (pp) { pp.classList.remove('ld'); if (!pp.hidden && pp._paint) pp._paint(); } });
}
function fMark(txt, ws, max) {
  let t = String(txt || ''); const low = fNorm(t); let at = -1; for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (max && t.length > max) { const st0 = Math.max(0, Math.min(at < 0 ? 0 : at - 30, t.length - max)); t = (st0 > 0 ? '…' : '') + t.slice(st0, st0 + max) + (st0 + max < t.length ? '…' : ''); }
  let h = esc(t); ws.filter(w => w.length > 1).forEach(w => { h = h.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>'); }); return h;
}
function fMarkEl(root, ws) {   // mark the typed words inside a rendered card (name, path), same yellow as comments and details
  const words = (ws || []).filter(w => w.length > 1); if (!words.length) return;
  const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement && !n.parentElement.closest('.obx-chip, .obx-act, .obx-av, mark') && re.test(n.nodeValue) ? (re.lastIndex = 0, NodeFilter.FILTER_ACCEPT) : (re.lastIndex = 0, NodeFilter.FILTER_REJECT) });
  const nodes = []; while (tw.nextNode()) nodes.push(tw.currentNode);
  nodes.forEach(n => { const sp = document.createElement('span'); sp.innerHTML = esc(n.nodeValue).replace(re, '<mark>$1</mark>'); n.replaceWith(...sp.childNodes); });
}
function openFind() {
  let p = byId('obx-findp');
  if (!p) {
    p = document.createElement('div'); p.id = 'obx-findp';
    p.innerHTML = '<span class="fbg"><i></i><i></i><i></i><i></i></span><span class="fglow"></span><div class="fi"><button type="button" class="fx" id="obx-findx" title="Close search"><i class="ti ti-search"></i></button><input id="obx-findq" placeholder="Search anything…   (tap ⇧ Shift to close)" autocomplete="off" spellcheck="false"><span class="ld"><i></i><i></i><i></i></span><div class="ftabs" id="obx-ftabs"><button data-t="tk" class="on" title="Tasks only"><i class="ti ti-checklist"></i></button><button data-t="cm" class="on" title="Comments only"><i class="ti ti-message-circle"></i></button><button data-t="pg" class="on" title="Task details only"><i class="ti ti-file-text"></i></button></div></div><div class="fr" id="obx-findr"></div><div class="fgrip" id="obx-fgrip" title="Drag to resize (flick it!)"><i></i></div>';
    document.body.appendChild(p);
    const q = byId('obx-findq'), r = byId('obx-findr'); let sel = 0, flat = [];
    const STAT = { blocked: 'blocked', waiting: 'blocked', active: 'active', doing: 'active', done: 'done', finished: 'done', todo: 'todo', paused: 'parked', backlog: 'backlog' };
    const go = h => { closeFind(); if (!h) return; selectTask(h.tid); try { revealInTree(h.tid, true); } catch (e) {}
      if (h.kind === 'pg') { try { aiShowOpen('page'); aiHighlight(h.tid, { bids: [h.bid], phrase: h.ph || '' }); } catch (e) {} }
      else if (h.kind === 'cm') { try { aiShowOpen('cm'); cmGo(h.tid, h.cid); } catch (e) {} }
      else if (h.kind === 'cmo') { try { aiShowOpen('cm'); } catch (e) {} } };
    const paint = () => {
      const raw = fNorm(q.value).split(/\s+/).filter(Boolean), pool = new Map(st.open); st.closedToday.forEach((v, k) => pool.set(k, v));
      const tOk = id => { const t = pool.get(id); return t && !t.archived; };
      // filters: a status word, or a teammate's first name, narrows instead of matching text
      let fStat = '', fWho = '', fLate = false; const ws = [];
      const FILL = new Set(['on', 'by', 'for', 'of', 'the', 'is', 'in', 'with', 'tasks', 'task', 'show', 'me', 'all']);
      raw.forEach(w => { if (!fStat && STAT[w]) { fStat = STAT[w]; return; } if (/^(late|overdue)$/.test(w)) { fLate = true; return; } if (!fWho && /^(mine|my|me)$/.test(w)) { fWho = canonical(st.me); return; } if (FILL.has(w) && raw.length > 1) return; const pp = !fWho && w.length >= 3 && (st.people || []).find(x => fNorm(String(x.name || '').split(' ')[0]).startsWith(w)); if (pp) { fWho = canonical(pp.email); return; } ws.push(w); });
      const stOf = t => (t.parked && bucket(t.status) === 'todo') ? 'parked' : bucket(t.status);
      const lateOk = t => !fLate || (isLate(t) && stOf(t) !== 'done');
      const whoOk = t => lateOk(t) && (!fWho || (t.assigneeEmails || []).some(e => canonical(e) === fWho) || (t.block && canonical((t.block || {}).by) === fWho));
      const score = (hay, prim) => { if (!ws.length) return 1; const H = fNorm(hay), P = fNorm(prim || ''), words = H.split(/[^a-z0-9؀-ۿ]+/).filter(Boolean); let sc = 0; for (const w of ws) { const m = fWord(w, H, words); if (!m) return 0; sc += m * 3 + (P.includes(w) ? 6 : 0) + (P.startsWith(w) ? 4 : 0); } return sc; };
      const T = [], PG = [], CMs = [];
      // heat = how recent + how much attention: last change, time on the clock and how many messages it has
      const cmN = new Map(); FIND.cm.forEach(c => cmN.set(c.taskId, (cmN.get(c.taskId) || 0) + 1));
      const heat = t => { const age = (Date.now() - (tsMs2(t.updatedAt) || Date.parse(t.updatedAt || '') || 0)) / 864e5, b = stOf(t);
        let act = 0; try { act = actTotal(t) / 3.6e6; } catch (e) {}
        return 10 * Math.exp(-Math.max(0, age) / 3) + Math.min(6, 2 * Math.log2(1 + act + (cmN.get(t.id) || 0))) + (b === 'active' ? 4 : b === 'blocked' ? 3 : 0); };
      const cmHeat = ms => 8 * Math.exp(-Math.max(0, (Date.now() - ms) / 864e5) / 2);
      if (!raw.length) {   // nothing typed yet: what is hot right now
        pool.forEach(t => { if (t.archived || Number(t.level) < 2 || (typeof isParent === 'function' && isParent(t))) return; const b = stOf(t); if (b === 'backlog') return;
          T.push({ kind: 'tk', tid: t.id, sc: heat(t), t, path: '', b }); });
        FIND.cm.forEach(c => { if (!tOk(c.taskId)) return; const ms = c.at && c.at.toMillis ? c.at.toMillis() : 0; CMs.push({ kind: 'cm', tid: c.taskId, cid: c.id, sc: ms, t: pool.get(c.taskId), c, ms }); });
      }
      if (raw.length) {
        pool.forEach(t => { if (t.archived || Number(t.level) < 1) return; const b = stOf(t); if (fStat && b !== fStat) return; if (!whoOk(t)) return;
          const path = [t.pillarName, t.parentName].filter(Boolean).join(' › '), own = (t.assigneeEmails || []).map(e => nameOf(e)).join(' ');
          let sc = score(t.name + ' ' + path + ' ' + own + ' ' + ((t.block && (t.block || {}).why) || ''), t.name); if (!sc) return;
          sc += heat(t); if (b === 'done') sc -= 2; if (t.id === st.sel) sc += 1;
          T.push({ kind: 'tk', tid: t.id, sc, t, path, b }); });
        if (ws.length) {
          const seenTask = new Map();
          FIND.dc.forEach(d => { if (!tOk(d.tid)) return; const t = pool.get(d.tid); if ((fStat && stOf(t) !== fStat) || !whoOk(t)) return; let sc = score(d.t, d.k.startsWith('heading') ? d.t : ''); if (!sc) return; sc += heat(t);
            const n = seenTask.get(d.tid) || 0; if (n >= 2) return; seenTask.set(d.tid, n + 1); PG.push({ kind: 'pg', tid: d.tid, bid: d.bid, sc, t, txt: d.t, ph: ws.find(w => fNorm(d.t).includes(w)) || '' }); });
          FIND.cm.forEach(c => { if (!tOk(c.taskId)) return; const t = pool.get(c.taskId); if (fStat && stOf(t) !== fStat) return; if (fWho && canonical(c.by) !== fWho && !whoOk(t)) return;
            const sc = score(fPlain(c.text) + ' ' + (c.byName || nameOf(c.by) || ''), ''); if (!sc) return; const ms = c.at && c.at.toMillis ? c.at.toMillis() : 0;
            CMs.push({ kind: 'cm', tid: c.taskId, cid: c.id, sc: sc + cmHeat(ms), t, c, ms }); });
        }
      }
      T.sort((x, y) => y.sc - x.sc); PG.sort((x, y) => y.sc - x.sc); CMs.sort((x, y) => y.sc - x.sc || y.ms - x.ms);
      const on3 = FIND.on || new Set(['tk', 'cm', 'pg']), one = on3.size === 1;
      FIND.counts = { tk: T.length, cm: CMs.length, pg: PG.length };
      const groups = [['tk', 'Tasks', 'ti-checklist', T.slice(0, one ? 40 : 6), T.length], ['cm', 'Comments', 'ti-message-circle', CMs.slice(0, one ? 40 : 5), CMs.length], ['pg', 'Task details', 'ti-file-text', PG.slice(0, one ? 40 : 5), PG.length]].filter(g => g[3].length && on3.has(g[0]));
      flat = groups.flatMap(g => g[3]); sel = Math.min(sel, Math.max(0, flat.length - 1));
      const chips = (fLate ? '<span class="fc">LATE</span>' : '') + (fStat ? `<span class="fc">${esc(LABEL[fStat] || fStat)}</span>` : '') + (fWho ? `<span class="fc">${esc(String(nameOf(fWho) || '').split(' ')[0])}</span>` : '');
      let i = -1; const row = h => { i++; const on = i === sel ? ' on' : '', b = stOf(h.t), col = COLOR[b] || '#888', tn = esc(h.t.name);
        if (h.kind === 'tk') return `<div class="it card${on}" data-i="${i}" data-id="${esc(h.tid)}"><div class="obx-row fr-row" data-id="${esc(h.tid)}"></div></div>`;
        if (h.kind === 'pg') return `<div class="it${on}" data-i="${i}"><i class="ti ti-file-text ic"></i><div class="tx"><b class="sn">${fMark(h.txt, ws, 90)}</b><span>${tn}</span></div></div>`;
        const kd = h.c.kind === 'block' ? '<i class="k bl">BLOCKER</i>' : h.c.kind === 'unblock' ? '<i class="k ok">SOLVED</i>' : '';
        return `<div class="it cmi${on}" data-i="${i}">${typeof avatarHTML === 'function' ? avatarHTML(h.c.by, 'sm') : '<i class="ti ti-message-circle ic"></i>'}<div class="tx"><span class="who">${esc(String(h.c.byName || nameOf(h.c.by) || '').split(' ')[0])}<span class="ftask" title="Open this task" style="--k:${col}"><i class="bar"></i>${tn}</span>${kd}<small>${h.ms ? esc(agoShort(h.ms)) + ' ago' : ''}</small></span><b class="sn">${fMark(fPlain(h.c.text), ws, 140)}</b></div></div>`; };
      r.innerHTML = (chips ? `<div class="fcs">Only ${chips}</div>` : '') + (!raw.length && !flat.length ? '<div class="em">Type anything: a task, words from a page or a comment.<br>Plain words work too: <b>blocked rakan</b> · <b>mine active</b> · <b>late</b> · <b>done mishal</b></div>'
        : !flat.length ? `<div class="em">${FIND.busy ? 'Searching pages and comments…' : 'Nothing found'}</div>`
        : groups.map(g => `<div class="gh"><i class="ti ${g[2]}"></i>${!raw.length ? (g[0] === 'tk' ? 'Hot right now' : 'Latest comments') : g[1]}<s>${raw.length ? g[4] : ''}</s></div>` + g[3].map(row).join('')).join(''));
      r.querySelectorAll('.fr-row').forEach(el => { const t = pool.get(el.dataset.id); if (t) { try { paintRow(el, t); bindRow(el); fMarkEl(el, ws); } catch (e) { el.textContent = t.name; } el.classList.add('settled'); } });
      const tb = byId('obx-ftabs'); if (tb) tb.querySelectorAll('button').forEach(x => { const n = x.dataset.t === 'all' ? '' : (FIND.counts || {})[x.dataset.t]; x.dataset.n = raw.length && n ? n : ''; });
      const on = r.querySelector('.it.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const agoShort = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
    q.addEventListener('input', () => { sel = 0; paint(); });
    q.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); closeFind(); }
      else if (ev.key === 'ArrowDown') { ev.preventDefault(); sel = Math.min(sel + 1, flat.length - 1); paint(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
      else if (ev.key === 'Enter' && flat[sel]) { ev.preventDefault(); go(flat[sel]); }
    });
    r.addEventListener('mousedown', ev => { const it = ev.target.closest('.it'); if (!it) return; const h = flat[Number(it.dataset.i)];
      if (ev.target.closest('.ftask') && h) { ev.preventDefault(); go({ kind: 'tk', tid: h.tid }); return; }   // the small task chip on a comment opens the task itself
      if (it.classList.contains('card')) return;   // cards: a click opens (below); pressing and moving drags it like This week
      ev.preventDefault(); go(h); });
    r.addEventListener('click', ev => { const cr = ev.target.closest('.obx-crumb'); if (cr) {   // a breadcrumb in a result: go to that place, like in This week
        ev.stopPropagation(); const piece = ev.target.closest('[data-node]'), row = cr.closest('.obx-row'), t = row && find(row.dataset.id);
        const nid = piece && piece.dataset.node ? piece.dataset.node : (t && (t.objectiveId || t.parentId)) || ''; closeFind(); if (nid) setTimeout(() => crumbGo(nid, t), 60); return; }
      const it = ev.target.closest('.it.card'); if (!it || document.body.classList.contains('obx-dd')) return; if (ev.target.closest('.obx-chip, .obx-more, button, input, a, .obx-crumb, .obx-av, .obx-act')) return; go(flat[Number(it.dataset.i)]); });
    document.addEventListener('mousedown', ev => { const pp = byId('obx-findp'); if (pp && !pp.hidden && !pp.contains(ev.target) && !ev.target.closest('#obx-findb, #obx-menu, .obx-menu, .obx-pick, .obx-toast, [role="dialog"]')) closeFind(); }, true);
    addEventListener('resize', () => { const pp = byId('obx-findp'); if (pp && !pp.hidden) findPlace(); });
    document.addEventListener('click', ev => { const pp = byId('obx-findp'); if (pp && !pp.hidden && ev.target.closest('#obx-menu, .obx-menu')) setTimeout(() => { if (!pp.hidden) paint(); }, 450); }, true);   // a status picked from a card's menu shows at once
    byId('obx-ftabs').addEventListener('mousedown', ev => { const bt = ev.target.closest('button'); if (!bt) return; ev.preventDefault(); const on = FIND.on || (FIND.on = new Set(['tk', 'cm', 'pg'])), k = bt.dataset.t; if (on.has(k)) { if (on.size > 1) on.delete(k); } else on.add(k); LS.set('obx_find_on', [...on]); byId('obx-ftabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', on.has(x.dataset.t)));   /* saved; all three on by default; tap one to hide or show it */ sel = 0; paint(); q.focus(); });
    { const sv = LS.get('obx_find_on', null); if (Array.isArray(sv) && sv.length) FIND.on = new Set(sv.filter(x => ['tk', 'cm', 'pg'].includes(x))); if (!FIND.on || !FIND.on.size) FIND.on = new Set(['tk', 'cm', 'pg']);
      byId('obx-ftabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', FIND.on.has(x.dataset.t))); }   // your filter choice is remembered
    byId('obx-findx').addEventListener('mousedown', ev => { ev.preventDefault(); closeFind(); });   // the search button sits right here while open: press it again to close
    findCloneRowCss();
    { // resize bar: drag to set the height; let go while moving and it keeps going with momentum (friction slows it, the ends stop it)
      const g = byId('obx-fgrip'); let drag = null, raf = 0;
      const lim = () => { const top = r.getBoundingClientRect().top; return [90, Math.max(140, innerHeight - top - 26)]; };
      const setH = h => { const [lo, hi] = lim(); const v = Math.max(lo, Math.min(hi, h)); r.style.height = v + 'px'; r.style.maxHeight = 'none'; return v; };
      g.addEventListener('pointerdown', ev => { ev.preventDefault(); cancelAnimationFrame(raf); g.setPointerCapture(ev.pointerId); g.classList.add('on');
        drag = { y: ev.clientY, h: r.getBoundingClientRect().height, pts: [[performance.now(), ev.clientY]] }; });
      g.addEventListener('pointermove', ev => { if (!drag) return; setH(drag.h + ev.clientY - drag.y); const now = performance.now(); drag.pts.push([now, ev.clientY]); while (drag.pts.length > 2 && now - drag.pts[0][0] > 90) drag.pts.shift(); });
      const end = () => { if (!drag) return; g.classList.remove('on');
        const p0 = drag.pts[0], p1 = drag.pts[drag.pts.length - 1], dt = Math.max(1, p1[0] - p0[0]); let v = (performance.now() - p1[0] > 60) ? 0 : (p1[1] - p0[1]) / dt;   // px per ms at release
        const throwUp = v < -1.1, keep = Number(LS.get('obx_find_h', 0)) || drag.h;   // a hard flick upward closes the search when it hits the top
        drag = null; let last = performance.now(), h = r.getBoundingClientRect().height;
        if (h <= lim()[0] + 2 && v <= 0.05) { closeFind(); setTimeout(() => setH(keep), 260); return; }   // pushed all the way up and let go: it folds away
        const step = now => { const d = Math.min(32, now - last); last = now; h += v * d; v *= Math.pow(0.9945, d);   // friction
          const [lo, hi] = lim(); if (h <= lo && (throwUp || v < 0)) { setH(lo); closeFind(); setTimeout(() => setH(keep), 260); return; }
          if (h <= lo || h >= hi) { setH(h); g.classList.add('hit'); setTimeout(() => g.classList.remove('hit'), 220); LS.set('obx_find_h', Math.round(Math.max(lo, Math.min(hi, h)))); return; }
          setH(h); if (Math.abs(v) > 0.02) raf = requestAnimationFrame(step); else LS.set('obx_find_h', Math.round(h)); };
        if (Math.abs(v) > 0.05) raf = requestAnimationFrame(step); else LS.set('obx_find_h', Math.round(h)); };
      g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
      p._setH = setH;
    }
    try { ddSortable(r, 'row', { draggable: '.it.card', filter: '.obx-chip, .obx-more, input, button', onEnd: e => { try { ddEnd(e); } finally { closeFind(); } } }); } catch (e) {}   // drag a result card anywhere, like from This week
    p._paint = paint;
  }
  clearTimeout(FIND.cT); p.classList.remove('shrink'); findPlace(); p.hidden = false; (document.querySelector('#obx-card .obx-hdr') || document.body).classList.add('finding'); byId('obx-findb') && byId('obx-findb').classList.add('on');
  const q = byId('obx-findq'); q.select(); q.focus(); p._paint(); findLoad();
  { const h0 = Number(LS.get('obx_find_h', 0)); if (h0 && p._setH) requestAnimationFrame(() => p._setH(h0)); }
}
function findCloneRowCss() {   // the This week card styles live under #obx-list: copy them once for the search results so cards look identical
  if (FIND.css) return; FIND.css = true; const out = [];
  const walk = (rules, wrap) => { for (const r of rules) { if (r.cssRules && r.media) walk(r.cssRules, '@media ' + r.media.mediaText); else if (r.selectorText && r.selectorText.includes('#obx-list')) { const sel = r.selectorText.split(',').filter(x => x.includes('#obx-list')).map(x => x.replace(/#obx-list/g, '#obx-findr')).join(','); const txt = sel + '{' + r.style.cssText + '}'; out.push(wrap ? wrap + '{' + txt + '}' : txt); } } };
  for (const sh of document.styleSheets) { try { walk(sh.cssRules, ''); } catch (e) {} }
  const el = document.createElement('style'); el.id = 'obx-find-rowcss'; el.textContent = out.join('\n'); document.head.appendChild(el);
}
function findPlace() {   // starts as the search button and stretches right across the dynamic bar; results unfold below
  const p = byId('obx-findp'), btn = byId('obx-findb'), cap = byId('obx-isl-cap') || byId('obx-isl'); if (!p || !btn || !cap) return;
  const rb = btn.getBoundingClientRect(), rc = cap.getBoundingClientRect(), right = Math.max(rc.right, rb.left + 460), w = Math.min(right, innerWidth - 8) - rb.left;
  p.style.left = rb.left + 'px'; p.style.top = Math.min(rb.top, rc.top) + 'px'; p.style.width = w + 'px';
  p.style.setProperty('--fh', Math.max(rb.height, rc.height) + 'px'); p.style.setProperty('--bw', rb.width + 'px');
  p.classList.remove('grow'); void p.offsetWidth; p.classList.add('grow');
}
function closeFind(fast) {   // folds back into the button; only the header is touched (a page-wide class change made the close stutter)
  const p = byId('obx-findp'), h = (document.querySelector('#obx-card .obx-hdr') || document.body), b = byId('obx-findb'); if (!p || p.hidden) { h.classList.remove('finding'); return; }
  p.classList.remove('grow'); p.classList.add('shrink'); if (b) b.classList.remove('on'); clearTimeout(FIND.cT);
  FIND.cT = setTimeout(() => { p.hidden = true; p.classList.remove('shrink'); h.classList.remove('finding'); }, fast ? 0 : 140); }
{ let lastShift = 0, other = false, opening = false, held = false;   // tap Shift twice to open search; one tap of Shift (alone) closes it
  document.addEventListener('keydown', ev => { if (ev.key !== 'Shift') { other = true;
      if (ev.key === 'Escape') { const p = byId('obx-findp'); if (p && !p.hidden && !p.classList.contains('shrink') && !document.getElementById('obx-menu')) { ev.preventDefault(); closeFind(); return; } }
      if (FIND.shClose && ev.shiftKey && ev.key.length === 1) { FIND.shClose = false; clearTimeout(FIND.cT); const p = byId('obx-findp'); if (p) { p.classList.remove('shrink'); p.hidden = false; (document.querySelector('#obx-card .obx-hdr') || document.body).classList.add('finding'); byId('obx-findq').focus(); } }   // it was Shift + a letter (typing a capital): stay open
      return; } if (ev.repeat) return; held = true;
    const p = byId('obx-findp'), open = p && !p.hidden && !p.classList.contains('shrink');
    if (open && !other) { FIND.shClose = true; closeFind(); return; }   // closes the moment Shift goes down (no waiting for the key to come up)
    if (!open) { const now = Date.now(); if (!other && now - lastShift < 400) { lastShift = 0; opening = true; ev.preventDefault(); openFind(); return; } lastShift = now; }
    other = false; }, true);
  document.addEventListener('keyup', ev => { if (ev.key !== 'Shift') return; const p = byId('obx-findp');
    if (opening) { opening = false; other = false; return; }   // the tap that opened it
    FIND.shClose = false; held = false; }, true); }
function selectTask(id) {
  if (st.sel === id) { paintInfo(); return; }
  st.sel = id; LS.set('obx_sel', id);
  { const t0 = find(id); if (t0) emitOnce('sel:' + id, 8000, { tk: 1, i: 'ti-file-text', c: '#43D9FF', v: 'opened', o: t0.name }); }
  st.rows.forEach((el, rid) => el.classList.toggle('sel', rid === id));
  document.querySelectorAll('#obx-tree-body .obx-tn.task').forEach(x => x.classList.toggle('sel', x.dataset.id === id)); document.querySelectorAll('#obx-tree-body .obx-tn.pil').forEach(x => x.classList.toggle('sel', x.dataset.doc === id));
  paintInfo(true);
  // wherever you click a task (Today, the lists, a card, a link), All tasks follows: if it sits under a folded parent,
  // the parents open and the task is scrolled to and highlighted
  try { const tr = byId('obx-tree'); if (tr && getComputedStyle(tr).display !== 'none' && tr.offsetWidth > 40) { const body = byId('obx-tree-body'), el = body && body.querySelector(`.obx-tn.task[data-id="${CSS.escape(id)}"], .obx-tn[data-node="${CSS.escape(id)}"]`);
    if (!el) revealInTree(id, true); else { const r = el.getBoundingClientRect(), b = body.getBoundingClientRect(); if (r.top < b.top || r.bottom > b.bottom) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } } } catch (e) {}
  if (sheetMode()) openSheet();
}
function richHTML(r) {
  return (r || []).map(x => {
    let h = esc(x.t || '').replace(/\n/g, '<br>');
    if (x.c) h = `<code>${h}</code>`; if (x.b) h = `<b>${h}</b>`; if (x.i) h = `<i>${h}</i>`; if (x.s) h = `<s>${h}</s>`; if (x.u) h = `<u>${h}</u>`;
    if (x.h && /^https?:\/\//.test(x.h)) h = `<a href="${esc(x.h)}" target="_blank" rel="noopener">${h}</a>`;
    return h;
  }).join('');
}
function blocksHTML(blocks) {
  let out = '', list = '';
  const close = () => { if (list) { out += `</${list}>`; list = ''; } };
  (blocks || []).forEach(b => {
    const pad = b.d ? ` style="margin-left:${b.d * 16}px"` : '', txt = richHTML(b.r);
    const lt = b.k === 'bulleted_list_item' ? 'ul' : b.k === 'numbered_list_item' ? 'ol' : '';
    if (lt !== list) { close(); if (lt) { out += `<${lt}${pad}>`; list = lt; } }
    if (lt) { out += `<li>${txt || '&nbsp;'}</li>`; return; }
    switch (b.k) {
      case 'heading_1': out += `<h3${pad}>${txt}</h3>`; break;
      case 'heading_2': out += `<h4${pad}>${txt}</h4>`; break;
      case 'heading_3': out += `<h5${pad}>${txt}</h5>`; break;
      case 'to_do': out += `<div class="todo${b.x ? ' on' : ''}"${pad}><i class="ti ${b.x ? 'ti-square-check' : 'ti-square'}"></i><span>${txt}</span></div>`; break;
      case 'quote': out += `<blockquote${pad}>${txt}</blockquote>`; break;
      case 'callout': out += `<div class="callout"${pad}>${b.em ? `<span class="em">${esc(b.em)}</span>` : ''}<span>${txt}</span></div>`; break;
      case 'code': out += `<pre${pad}>${esc((b.r || []).map(x => x.t).join(''))}</pre>`; break;
      case 'divider': out += '<hr>'; break;
      case 'toggle': out += `<div class="tgl"${pad}><i class="ti ti-caret-right-filled"></i>${txt}</div>`; break;
      case 'image': out += b.src ? `<img class="img" src="${esc(b.src)}" alt=""${pad}>` : ''; break;
      case 'bookmark': case 'embed': case 'link_preview': out += b.href ? `<a class="bm" href="${esc(b.href)}" target="_blank" rel="noopener"${pad}><i class="ti ti-link"></i>${esc(b.href)}</a>` : ''; break;
      case 'child_page': case 'child_database': out += `<div class="sub"${pad}><i class="ti ti-file-text"></i>${txt}</div>`; break;
      case 'paragraph': out += txt ? `<p${pad}>${txt}</p>` : '<p class="gap"></p>'; break;
      default: if (txt) out += `<p${pad}>${txt}</p>`;
    }
  });
  close();
  return out;
}
async function loadContent(t, force) {
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id);
  if (!nid) return { error: 'This task is not in Notion yet. It will be in about a minute.' };
  const c = _content.get(nid);
  if (c && !force && Date.now() - c.at < 60000) return c;
  try {
    const idToken = auth.currentUser && auth.currentUser.getIdToken ? await auth.currentUser.getIdToken() : '';
    const r = await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'content', id: nid, idToken, fresh: force ? 1 : 0 }) });
    const j = await r.json();
    const v = j.ok ? { at: Date.now(), blocks: j.blocks || [] } : { at: Date.now(), error: j.error || 'Could not load' };
    _content.set(nid, v); return v;
  } catch (e) { return { at: Date.now(), error: 'Could not reach Notion. Try again.' }; }
}
let _infoSeq = 0;
// Notion pages carry template noise (the timeline ID line, an empty "Description" heading). Pull those out
// so the box shows what the task is actually about; the ID goes to the footer.
function cleanBlocks(blocks) {
  let id = '';
  const out = (blocks || []).filter(b => {
    const txt = (b.r || []).map(x => x.t).join('').trim();
    const m = txt.match(/^OFF BOX (?:Timeline|Task) ID:\s*(\S+)/i); if (m) { id = m[1]; return false; }
    return true;
  });
  // A leading "Description" heading is redundant under our own DESCRIPTION label.
  while (out.length && /^heading_/.test(out[0].k) && /^description$/i.test((out[0].r || []).map(x => x.t).join('').trim())) out.shift();
  while (out.length && out[0].k === 'paragraph' && !(out[0].r || []).map(x => x.t).join('').trim()) out.shift();
  while (out.length && out[out.length - 1].k === 'paragraph' && !(out[out.length - 1].r || []).map(x => x.t).join('').trim()) out.pop();
  return { blocks: out, id };
}
// The "Task details" property is plain text written like markdown: show it as such.
function notesHTML(txt) {
  return String(txt || '').split(/\n/).map(l => {
    const x = l.trim(); if (!x) return '';
    if (/^#{1,3}\s+/.test(x)) return `<h5>${esc(x.replace(/^#+\s+/, ''))}</h5>`;
    if (/^[-*]\s*\[( |x)\]\s+/i.test(x)) { const on = /^[-*]\s*\[x\]/i.test(x); return `<div class="todo${on ? ' on' : ''}"><i class="ti ${on ? 'ti-square-check' : 'ti-square'}"></i><span>${esc(x.replace(/^[-*]\s*\[( |x)\]\s+/i, ''))}</span></div>`; }
    if (/^[-*•]\s+/.test(x)) return `<div class="bul">${esc(x.replace(/^[-*•]\s+/, ''))}</div>`;
    return `<p>${esc(x)}</p>`;
  }).join('');
}
// Full path of a task: pillar > objective > every parent. Each step opens that spot in All tasks.
function trailHTML(t) {
  // Walk the real parents first (ids + names); fall back to the synced crumb names.
  const chain = []; { let p = t.parentId, g = 0; while (p && g++ < 10) { const x = find(p) || (st.objectives || []).find(o => o.id === p); if (!x) { chain.unshift({ id: p, name: '', level: '' }); break; } chain.unshift({ id: p, name: x.name, level: x.level === undefined ? (x.pillar ? 1 : '') : Number(x.level) }); p = x.parentId; } }
  const { pillar, list } = crumbsOf(t), img = PILLAR_IMG(pillar);
  let steps = chain.filter(c => c.level !== 0 && c.name);
  if (!steps.length) steps = list.map((nm, i) => ({ id: i === 0 ? (t.objectiveId || '') : '', name: nm }));
  const out = [];
  if (pillar) out.push(`<button type="button" class="obx-tr p" data-node="p:${esc(img || '')}">${img ? `<img src="pillars/${img}.png" alt="">` : ''}<span>${esc(pillar)}</span></button>`);
  steps.forEach((c, i) => out.push(`<button type="button" class="obx-tr${i === 0 ? ' o' : ''}" data-node="${esc(c.id || '')}" title="${esc(c.name)}"><span>${esc(i === 0 ? stripObj(c.name) : c.name)}</span></button>`));
  if (!out.length) return '';
  return `<div class="obx-ix-trail">${out.join('<i class="ti ti-chevron-right sep"></i>')}</div>`;
}
/* ---- Date picker (task details): start and due on one calendar, optional times.
   A day runs midnight to midnight; with no time set, start = the midnight it begins and due = the midnight it ends. ---- */
const DP = { el: null, id: '', tab: 'deadline', ym: '' };
const DP_MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dpClose() { if (DP.el) DP.el.remove(); DP.el = null; document.removeEventListener('pointerdown', dpOut, true); document.removeEventListener('keydown', dpKey, true); }
function dpOut(e) { if (DP.el && !DP.el.contains(e.target) && !(e.target.closest && e.target.closest('.obx-ix-date'))) dpClose(); }
function dpKey(e) { if (e.key === 'Escape') { e.stopPropagation(); dpClose(); } }
const dpAdd = (d, n) => dstr(dnum(d) + n);
function openDatePick(t, anchor) {
  if (DP.el && DP.id === t.id) { dpClose(); return; }
  dpClose();
  DP.id = t.id; DP.tab = t.deadline || !t.start ? 'deadline' : 'start'; DP.ym = (t.deadline || t.start || todayStr()).slice(0, 7);
  const m = document.createElement('div'); m.id = 'obx-dpick'; document.body.appendChild(m); DP.el = m;
  let placed = false;
  const place = () => {   /* placed once under the date button; later repaints keep it where it is (the bar behind it can re-render) */
    const w = m.offsetWidth, h = m.offsetHeight;
    if (!placed) { const a = anchor && anchor.isConnected ? anchor : document.querySelector('.obx-ix-date'); if (!a) return; const r = a.getBoundingClientRect(); if (!r.width) return;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      m.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6) + 'px'; placed = true; return; }
    const top = parseFloat(m.style.top) || 8; if (top + h > innerHeight - 8) m.style.top = Math.max(8, innerHeight - 8 - h) + 'px'; };
  const save = patch => { const tt = find(DP.id); if (!tt) return; write(tt.id, patch, 'deadline' in patch ? ['deadline'] : []); setTimeout(paint, 0); };
  let drag = null;   // press on a day and drag to another: start to due in one move
  function paint() {
    const tt = find(DP.id); if (!tt) { dpClose(); return; }
    let S = tt.start || '', D = tt.deadline || '';
    if (drag && drag.b) { S = drag.a < drag.b ? drag.a : drag.b; D = drag.a < drag.b ? drag.b : drag.a; }
    const today = todayStr(), [y, mo] = DP.ym.split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 1, 1)), lead = first.getUTCDay(), n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<i></i>';
    for (let d = 1; d <= n; d++) { const k = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const one = S && D && S === D && k === S;
      const c = [k === today ? 'td' : '', one ? 'one' : (k === S ? 's' : '') + (k === D ? ' e' : ''), S && D && k > S && k < D ? 'in' : '', k < today ? 'past' : ''].join(' ').replace(/\s+/g, ' ').trim();
      cells += `<button type="button" data-day="${k}" class="${c}"${k === today ? ' title="Today"' : ''}><span>${d}</span>${k === today ? '<em>TODAY</em>' : ''}</button>`; }
    const tm = DP.tab === 'start' ? tt.startTime || '' : tt.dueTime || '';
    const val = (d, t) => d ? `${esc(fmtDay(d))}${t ? `<em>${esc(t12(t))}</em>` : ''}` : '<u>Set</u>';
    m.innerHTML = `<div class="dp-tabs"><button type="button" data-dt="start" class="${DP.tab === 'start' ? 'on' : ''}"><small>START</small><b>${val(tt.start, tt.startTime)}</b></button><button type="button" data-dt="deadline" class="${DP.tab === 'deadline' ? 'on' : ''}"><small>DUE</small><b>${val(tt.deadline, tt.dueTime)}</b></button></div>
      <div class="dp-nav"><button type="button" data-mv="-1" title="Previous month"><i class="ti ti-chevron-left"></i></button><span>${DP_MON[mo - 1]} ${y}</span><button type="button" data-mv="1" title="Next month"><i class="ti ti-chevron-right"></i></button></div>
      <div class="dp-dow">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<b>${x}</b>`).join('')}</div>
      <div class="dp-grid">${cells}</div>
      <div class="dp-foot">${tm ? `<span class="dp-tm"><button type="button" data-tm="-15" title="15 minutes earlier"><i class="ti ti-minus"></i></button><b>${esc(t12(tm))}</b><button type="button" data-tm="15" title="15 minutes later"><i class="ti ti-plus"></i></button><button type="button" class="x" data-tmclr="1" title="Remove the time"><i class="ti ti-x"></i></button></span>` : `<button type="button" class="dp-btn" data-tmadd="1"><i class="ti ti-clock"></i>TIME</button>`}<span class="sp"></span>${(DP.tab === 'start' ? tt.start : tt.deadline) ? '<button type="button" class="dp-btn clr" data-q="clr">CLEAR</button>' : ''}</div>`;
    place();
  }
  const dayAt = e => { const el = document.elementFromPoint(e.clientX, e.clientY); const b = el && el.closest && el.closest('#obx-dpick [data-day]'); return b ? b.dataset.day : ''; };
  m.addEventListener('pointerdown', e => { const b = e.target.closest('[data-day]'); if (!b || e.button) return; e.preventDefault(); drag = { a: b.dataset.day, b: '' };
    const mv = ev => { const k = dayAt(ev); if (k && k !== drag.a && k !== drag.b) { drag.b = k; paint(); } };
    const up = ev => { document.removeEventListener('pointermove', mv, true); document.removeEventListener('pointerup', up, true); const d0 = drag; drag = null;
      if (d0.b) { const a = d0.a < d0.b ? d0.a : d0.b, z = d0.a < d0.b ? d0.b : d0.a; save({ start: a, deadline: z }); DP.tab = 'deadline'; }
      else setDay(d0.a); };
    document.addEventListener('pointermove', mv, true); document.addEventListener('pointerup', up, true); });
  const setDay = k => { const tt = find(DP.id); if (!tt) return;
    if (DP.tab === 'start') { const p = { start: k }; if (tt.deadline && tt.deadline < k) p.deadline = k; save(p); DP.tab = 'deadline'; }
    else { const p = { deadline: k }; if (tt.start && tt.start > k) p.start = k; save(p); } };
  let hold = 0;
  const stepTm = (tt, delta) => { const key = DP.tab === 'start' ? 'startTime' : 'dueTime', cur = (tt[key] || '00:00').split(':').map(Number); let mm = cur[0] * 60 + cur[1] + delta; mm = (mm + 1440) % 1440; save({ [key]: String(Math.floor(mm / 60)).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0') }); };
  m.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.dataset.day) return; e.stopPropagation(); const tt = find(DP.id); if (!tt) return;
    if (b.dataset.dt) { DP.tab = b.dataset.dt; const v = DP.tab === 'start' ? tt.start : tt.deadline; if (v) DP.ym = v.slice(0, 7); paint(); return; }
    if (b.dataset.mv) { const [y, mo] = DP.ym.split('-').map(Number), d = new Date(Date.UTC(y, mo - 1 + Number(b.dataset.mv), 1)); DP.ym = d.toISOString().slice(0, 7); paint(); return; }
    const key = DP.tab === 'start' ? 'startTime' : 'dueTime';
    if (b.dataset.tmadd) { save({ [key]: DP.tab === 'start' ? '09:00' : '17:00' }); return; }
    if (b.dataset.tmclr) { save({ [key]: '' }); return; }
    if (b.dataset.tm) { stepTm(tt, Number(b.dataset.tm)); return; }
    if (b.dataset.q === 'clr') save(DP.tab === 'start' ? { start: '', startTime: '' } : { deadline: '', dueTime: '' });
  });
  paint();
  setTimeout(() => { document.addEventListener('pointerdown', dpOut, true); document.addEventListener('keydown', dpKey, true); }, 0);
}
function fmtDay(d) { try { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); } catch (e) { return d; } }
async function paintInfo(fresh) {
  const body = byId('obx-info-body'), open = byId('obx-info-open'); if (!body) return;
  const ae = document.activeElement; if (ae && body.contains(ae) && ae.id !== 'obx-doc' && (ae.isContentEditable || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;   // don't repaint under your cursor (the page itself is never repainted from here)
  const t = st.sel && find(st.sel);
  if (!t) { watchComments(null); if (typeof DOC !== 'undefined' && DOC.id) docClose(); if (body.dataset.sig !== 'none') { body.dataset.sig = 'none'; body.innerHTML = '<div class="obx-info-empty"><i class="ti ti-hand-click"></i><b>No task selected</b><span>Click any task to see and edit it here.</span></div>'; } open.hidden = true; return; }
  if (t.notionUrl) { open.href = t.notionUrl; open.hidden = false; } else open.hidden = true;
  const b = bk(t), today = todayStr();
  const owner = ownerOf(t), helpers = (t.assigneeEmails || []).slice(1);
  const sig = [t.id, t.name, t.status, t.details, t.deadline, (t.assigneeEmails || []).join(), t.icon, t.parentId, t.type || '', JSON.stringify(t.rep || ''), t.start || '', t.startTime || '', t.dueTime || '', isLate(t) ? 'L' : '', calToday()].join('|');
  if (body.dataset.sig !== sig || fresh) {
    const lbl = typeLbl(t, b) || (b === 'blocked' ? blockLabel(t) : LABEL[b] || t.status), tyc = taskType(t) === 'milestone' ? COLOR.milestone : taskType(t) === 'routine' ? COLOR.done : '';
    const late = b !== 'done' && isLate(t), due = b !== 'done' && isDueToday(t);
    const keep = body.querySelector('.obx-info-content'), keepHTML = keep && body.dataset.sig && body.dataset.sig.split('|')[0] === t.id ? keep.innerHTML : '';
    body.dataset.sig = sig;
    const person = (em, cls) => `<span class="obx-ix-person ${cls || ''}" data-email="${esc(em)}">${avatarHTML(em, 'sm')}<span>${esc(nameOf(em))}</span>${cls === 'h' ? `<button type="button" class="x" data-act="rmhelper" data-email="${esc(em)}" title="Remove helper"><i class="ti ti-x"></i></button>` : ''}</span>`;
    const due0 = t.deadline ? (late ? 'Late · ' : due ? 'Today · ' : '') + (t.start && t.start < t.deadline ? fmtDay(t.start) + ' → ' : '') + fmtDay(t.deadline) + (t.dueTime ? ' · ' + t12(t.dueTime) : '') : (t.start ? 'From ' + fmtDay(t.start) : 'No date');
    const sameTask = body.dataset.task === t.id && body.querySelector('#obx-docscroll');
    body.dataset.task = t.id;
    const html = `
      <div class="obx-ix-title">${iconHTML(t.icon)}<div class="obx-ix-tx"><div class="obx-ix-name" contenteditable="plaintext-only" spellcheck="false" data-ph="Untitled">${esc(t.name)}</div>${crumbHTML(t)}</div></div>
      <div class="obx-ix-bar">
        <button type="button" class="obx-ix-pill${b === 'blocked' && !tyc ? bkCls(t) : ''}${tyc ? ' ty-' + taskType(t) : ''}${taskType(t) === 'routine' ? (b === 'done' || occOf(t, todayStr()) === 'done' ? ' rt-done' : bucket(t.status) === 'active' ? ' rt-act' : ' rt-todo') : ''}" data-act="status" style="--s:${tyc || COLOR[b]}" title="Status and type">${b === 'blocked' && !typeLbl(t, b) && hasBlock(t) ? blkIcon(t) : ''}${esc(lbl)}<i class="ti ti-chevron-down"></i></button>${taskType(t) === 'routine' ? `<span class="obx-ix-rep" title="Repeats">${esc(repText(t))}</span>` : ''}
        <button type="button" class="obx-ix-date${late ? ' late' : due ? ' today' : ''}${t.deadline ? '' : ' empty'}" data-act="datepick" title="Start and due date"><i class="ti ti-calendar"></i><span>${esc(due0)}</span></button>
        <button type="button" class="obx-ix-pick" data-act="owner" title="Owner">${owner ? `${avatarHTML(canonical(owner), 'sm')}<span>${esc(String(nameOf(canonical(owner)) || '').split(/\s+-\s+|\s+/)[0] || 'Owner')}</span>` : '<span class="ph">Owner</span>'}</button>
        <span class="obx-ix-helpers" title="Helpers">${helpers.map(h => `<button type="button" class="obx-ix-h" data-act="rmhelper" data-email="${esc(h)}" title="${esc(nameOf(h))} (click to remove)">${avatarHTML(h, 'sm')}</button>`).join('')}<button type="button" class="obx-ix-add" data-act="addhelper" title="Add a helper"><i class="ti ti-user-plus"></i></button></span>
      </div>
      <div class="obx-ix-sec"><span class="obx-ix-lbl">Page</span><span class="obx-doc-who" id="obx-doc-who"></span><span class="obx-ix-save" id="obx-ix-save"></span></div>
      <div class="obx-docscroll" id="obx-docscroll"><div class="obx-doc" id="obx-doc"></div>
      ${t.details ? `<details class="obx-ix-notes"><summary><span class="obx-ix-lbl">Notes</span><i class="ti ti-chevron-down"></i></summary><div class="obx-ix-notes-b">${notesHTML(t.details)}</div></details>` : ''}
      <div class="obx-ix-foot" id="obx-ix-foot"></div></div>`;
    if (sameTask) {   // same task: refresh the header only, the page and your place in it stay put
      const tmp = document.createElement('div'); tmp.innerHTML = html; const sc = body.querySelector('#obx-docscroll');
      [...body.children].forEach(c => { if (c !== sc && c.id !== 'obx-cmts') c.remove(); });
      [...tmp.children].forEach(c => { if (c.id !== 'obx-docscroll') body.insertBefore(c, sc); });
    } else body.innerHTML = html;
    if (!keepHTML && !sameTask) { body.classList.remove('in'); void body.offsetWidth; body.classList.add('in'); const sc = byId('obx-docscroll'); if (sc) sc.scrollTop = 0; }
  }
  initDocEditor();
  if (!byId('obx-doc').children.length || DOC.id !== t.id) docOpen(t);
  watchComments(t); paintComments();
}
// Where the task lives, drawn exactly like the All tasks sidebar (same rows, colours and indents).
function pathHTML(t) {
  const chain = []; { let p = t.parentId, g = 0; while (p && g++ < 10) { const x = find(p) || (st.objectives || []).find(o => o.id === p); if (!x) break; chain.unshift({ id: p, name: x.name, level: x.level === undefined ? (x.pillar ? 1 : 2) : Number(x.level) }); p = x.parentId; } }
  const { pillar } = crumbsOf(t), key = PILLAR_IMG(pillar), P = PILLARS.find(x => x[0] === key), color = P ? P[2] : '#8A8F98';
  const rows = [];
  if (pillar) rows.push(`<div class="obx-tn pil" data-node="p:${esc(key || '')}" style="--pc:${color}">${key ? `<img class="obx-tn-logo" src="pillars/${key}.png" alt="">` : '<i class="ti ti-folder obx-tn-logo"></i>'}<span class="obx-tn-name">${esc(P ? P[1] : pillar)}</span></div>`);
  let d = 0;
  chain.filter(c => c.level !== 0).forEach(c => {
    d++;
    if (c.level === 1) rows.push(`<div class="obx-tn obj" data-node="${esc(c.id)}" style="--d:${d};--pc:${color}"><i class="obx-tn-tog sp"></i><span class="obx-tn-name">${esc(stripObj(c.name))}</span></div>`);
    else { const x = find(c.id); rows.push(`<div class="obx-tn task" data-node="${esc(c.id)}" style="--d:${d};--pc:${color};--sc:${x ? COLOR[bucket(x.status)] || '#8A8F98' : '#8A8F98'}"><i class="obx-tn-tog sp"></i><i class="obx-tn-dot"></i><span class="obx-tn-name">${esc(c.name)}</span></div>`); }
  });
  d++;
  rows.push(`<div class="obx-tn task cur" data-node="${esc(t.id)}" style="--d:${d};--pc:${color};--sc:${COLOR[bucket(t.status)]}"><i class="obx-tn-tog sp"></i><i class="obx-tn-dot"></i><span class="obx-tn-name">${esc(t.name)}</span></div>`);
  return `<div class="obx-ix-sec"><span class="obx-ix-lbl">Lives in</span></div><div class="obx-ix-path">${rows.join('')}</div>`;
}
// Pick a founder (owner / helper) from a small list under the button.
function openPeoplePick(anchor, exclude, onPick) {
  closePeoplePick();
  const ex = new Set((exclude || []).map(canonical));
  const list = st.people.filter(p => !ex.has(canonical(p.email)));
  if (!list.length) { toast('Everyone is already on it.'); return; }
  const m = document.createElement('div'); m.id = 'obx-ppick';
  m.innerHTML = list.map(p => `<button type="button" data-email="${esc(p.email)}">${avatarHTML(p.email, 'sm')}<span>${esc(p.name)}</span></button>`).join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.min(r.left, window.innerWidth - 230) + 'px';
  m.style.top = (r.bottom + 4 + 260 > window.innerHeight ? Math.max(8, r.top - 4 - m.offsetHeight) : r.bottom + 4) + 'px';
  m.addEventListener('click', e => { const bt = e.target.closest('button[data-email]'); if (!bt) return; closePeoplePick(); onPick(bt.dataset.email); });
  setTimeout(() => document.addEventListener('pointerdown', _ppOutside, true), 0);
}
function _ppOutside(e) { if (!e.target.closest('#obx-ppick')) closePeoplePick(); }
function closePeoplePick() { const m = byId('obx-ppick'); if (m) m.remove(); document.removeEventListener('pointerdown', _ppOutside, true); }
// Who's on it: just photos and names. Tap people in order: the first one owns it, the rest help. Tap again to take them off.
function openAssign(t0, anchor) {
  closePeoplePick();
  const m = document.createElement('div'); m.id = 'obx-ppick'; m.className = 'obx-assign';
  const paint = () => {
    const t = find(t0.id) || t0, em = (t.assigneeEmails || []).map(canonical);
    m.innerHTML = st.people.map(p => { const i = em.indexOf(canonical(p.email)); return `<button type="button" class="obx-as-p${i === 0 ? ' own' : i > 0 ? ' on' : ''}" data-email="${esc(p.email)}">${avatarHTML(p.email, 'sm')}<span>${esc(p.name)}</span>${i === 0 ? '<em>OWNER</em>' : i > 0 ? '<em>HELPER</em>' : ''}</button>`; }).join('');
  };
  paint(); document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.right - 200, window.innerWidth - 210)) + 'px';
  m.style.top = (r.bottom + 6 + m.offsetHeight > window.innerHeight ? Math.max(8, r.top - 6 - m.offsetHeight) : r.bottom + 6) + 'px';
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-email]'); if (!b) return;
    const t = find(t0.id); if (!t) return;
    const e1 = canonical(b.dataset.email); let em = (t.assigneeEmails || []).map(canonical);
    em = em.includes(e1) ? em.filter(x => x !== e1) : [...em, e1];
    if (!em.length) { toast('A task needs at least one person.'); return; }
    if (em.length > 6) { toast('Up to 6 people on one task.'); return; }
    setPeople(t, em); if (typeof haptic === 'function') haptic(8);
    setTimeout(paint, 0); scheduleRender();
  });
  setTimeout(() => document.addEventListener('pointerdown', _ppOutside, true), 0);
}
// Today: a thin line ties each waiting task to the matching UNBLOCK under the person it waits on.
// It runs down the right edge, one lane per pair, with a dot at the unblocker's end. Hover either end to light the pair.
// Order Today so people tied by blockers sit side by side: start with you, then keep picking whoever shares the most
// blocker links with the person just placed (ties keep the usual order).
// who is actually held up by a blocker: whoever raised it, else whoever has it in their day, else its owner (never the blocker)
function blockedWho(t) {
  const by = canonical((t.block && (t.block || {}).by) || ''), isF = e => e && (st.people || []).some(p => canonical(p.email) === canonical(e));
  const from = t.block && t.block.from; if (isF(from) && canonical(from) !== by) return from;
  const td = todayStr(), holder = (st.people || []).find(p => canonical(p.email) !== by && dayIdsOf(p.email, td).includes(t.id)); if (holder) return holder.email;
  const own = ownerOf(t); return canonical(own) !== by ? own : (t.block && t.block.owner) || own;
}
function blockOrder(list) {
  if (list.length < 3) return list;
  const key = e => canonical(e), w = new Map(), add = (a, b) => { if (!a || !b || a === b) return; const k = [a, b].sort().join('|'); w.set(k, (w.get(k) || 0) + 1); };
  const td = todayStr();
  allTasks().forEach(t => { if (!t.archived && bucket(t.status) === 'blocked' && hasBlock(t)) { add(key(blockedWho(t)), key((t.block || {}).by)); list.forEach(p => { if (dayIdsOf(p.email, td).includes(t.id)) add(key(p.email), key((t.block || {}).by)); }); } });   // the owner, and whoever has it in their day
  if (!w.size) return list;
  const link = (a, b) => w.get([key(a), key(b)].sort().join('|')) || 0;
  const out = [list[0]], rest = list.slice(1);
  while (rest.length) {
    const last = out[out.length - 1];
    let bi = 0, bs = -1;
    rest.forEach((p, i) => { const sc = link(last.email, p.email) * 10 + out.reduce((n, q) => n + link(q.email, p.email), 0); if (sc > bs) { bs = sc; bi = i; } });
    out.push(rest.splice(bi, 1)[0]);
  }
  return out;
}

// Today: rows are grouped by state, three per state, the rest behind a "+ N more" row (per person, per state, remembered)
const STATE_OF = k => ['done', 'rdone', 'rapp'].includes(k) ? 'done' : k === 'routine' ? 'todo' : k;
const STATE_WORD = { blocked: 'waiting', review: 'to review', active: 'active', parked: 'paused', todo: 'to do', done: 'done', unblock: 'blockers', ub: 'blockers', tomorrow: 'tomorrow', rsent: 'in review' };
function stateGroups(items) { const out = []; items.forEach(it => { const s = STATE_OF(it.k), g = out.find(x => x.s === s); g ? g.items.push(it) : out.push({ s, items: [it] }); }); return out; }
// put the "+N" block inside the last shown row (it sits in the gutter beside it, so it takes no row of its own)
// always inside the THIRD row, open or closed: the button never moves
const MORE_MIN = 1, MORE_FOLD = 2;   // folded = 2 rows; the tab can roll a list up to a single row
function tuck(rows, more, at) { if (!more) return rows; let a = -1; for (let i = 0; i < (at || MORE_FOLD); i++) { const j = rows.indexOf('<li data-mg="', a + 1); if (j < 0) break; a = j; } const b = a < 0 ? -1 : rows.indexOf('</li>', a); return b < 0 ? rows + more : rows.slice(0, b) + more + rows.slice(b); }
// how many rows a state shows: what was last dragged or clicked (kept per person and state), else 2
function moreShown(key, total) { const v = (st.expN || {})[key]; if (v == null) return st.expK.has(key) ? total : Math.min(MORE_FOLD, total); return Math.max(MORE_MIN, Math.min(total, v)); }
function moreRow(key, s, hidden, open, n, total) {
  const ids = k => esc(hidden.filter(t => k(t)).map(t => t.id).join(' '));
  const attrs = '' && ` data-wm="${ids(t => bucket(t.status) === 'blocked')}" data-rvm="${ids(t => !!t.review)}" data-ubm="${s === 'ub' ? esc(hidden.map(t => t.id).join(' ')) : ''}"`;
  return `<span draggable="false" class="more obx-morek${open ? ' open' : ''}" data-more-k="${esc(key)}"${attrs} style="--mc:${({ blocked: '#FFB800', ub: '#FFB800', review: '#FFB800', active: '#43D9FF', done: '#39D98A', parked: '#9A9A9A' })[s] || '#BDBDBD'}" data-total="${total || 0}" title="${esc((open ? 'Click: show only 2' : 'Click: show all · drag down: show more') + (hidden.length ? '\n' + n + ' more ' + (STATE_WORD[s] || s) + ':\n' + hidden.map(t => t.name).join('\n') : ''))}"><span class="tx">${n + 1}</span></span>`;
}
// roll a state's list to n rows on screen right away (rows ease open/closed, the tab rides to the last shown row)
function moreRoll(mk, n, follow) {
  if (moreDrag) moreDrag.quietUntil = Date.now() + 320;
  const key = mk.dataset.moreK, ul = mk.closest('ul'); if (!ul) return;
  const all = [...ul.querySelectorAll('li[data-mg]')].filter(li => li.dataset.mg === key), tot = all.length;
  all.forEach((li, i) => { if (!li.dataset.mk) return; const hide = i >= n; if (li.classList.contains('obx-xh') !== hide) li.classList.toggle('obx-xh', hide); });
  const host = all[n - 1];
  if (host && mk.parentElement !== host) {   // glide to the new row instead of jumping (measure, move, then animate the difference away)
    const from = mk.parentElement ? all.indexOf(mk.parentElement) : -1; host.appendChild(mk);
    if (from >= 0 && !follow) { mk.style.transition = 'none'; mk.style.transform = `translateY(${(from - (n - 1)) * morePitch(host) + ((from === 0) !== (n - 1 === 0) && all[0] && all[0].classList.contains('obx-lead') ? (from === 0 ? -1 : 1) * morePitch(host) * 0.5 : 0)}px)`; requestAnimationFrame(() => { mk.style.transition = ''; mk.style.transform = ''; }); }
  }
  mk.classList.toggle('open', n >= tot);
  if (mk._n !== n) { mk._n = n; moreBand(mk, all, n);
    const tx = mk.querySelector('.tx'); if (tx) tx.textContent = String(tot - n + 1); }   // the number counts what is left, the held row included
  if (follow || mk.classList.contains('drag')) mk.style.transform = follow ? `translateY(${follow.toFixed(1)}px)` : '';
}
function moreSave(key, n) { st.expN = st.expN || {}; st.expN[key] = n; st.expK.delete(key); LS.set('obx_expk', [...st.expK]); LS.set('obx_expn', st.expN); }   // keep it, no redraw: what is on screen already matches
// the unrolled list gets a soft band in the gutter, in the row's own line colour, from its first row down to the tab
// row pitch (row height + gap) in page pixels: read once, then reused (no layout reads while unrolling)
function morePitch(li) { if (li && li.classList.contains('obx-lead')) li = li.nextElementSibling; if (!morePitch.v && li && li.offsetHeight) morePitch.v = li.offsetHeight + 3; return morePitch.v || 29; }
// the unrolled list gets a soft band in the gutter, in the row's own line colour, from its first row down to the tab (sized by arithmetic)
function moreBand(mk, all, n) {
  const lead = all[0] && all[0].classList.contains('obx-lead'), first = lead ? all[1] : all[0]; if (!first) return;
  let b = first.querySelector(':scope > .obx-mband'); if (!b) { b = document.createElement('i'); b.className = 'obx-mband'; first.appendChild(b); }
  const rows = lead ? n - 1 : n, on = n > MORE_FOLD && rows > 0, h = on ? rows * morePitch(first) - 3 : 0;
  if (b.style.height !== h + 'px') b.style.height = h + 'px'; b.classList.toggle('on', on);
  const c = mk.style.getPropertyValue('--mc'); if (c && b.style.getPropertyValue('--mc') !== c) b.style.setProperty('--mc', c);
}
function moreSet(key, n) { st.expN = st.expN || {}; st.expN[key] = n; st.expK.delete(key); LS.set('obx_expk', [...st.expK]); LS.set('obx_expn', st.expN); byId('obx-people').dataset.html = ''; renderToday(); }
// drag the +N tab down: one more row shows for every row height you pull; let go to keep that many
var moreDrag = { justDragged: false };
// the tab is only a show-more handle: it never starts moving the card it sits on
document.addEventListener('dragstart', e => { if (e.target.closest && (e.target.closest('[data-more-k]') || moreDrag.on)) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('pointerdown', e => {
  const mk = e.target.closest && e.target.closest('#obx-people [data-more-k]'); if (!mk || e.button !== 0) return;
  const key = mk.dataset.moreK, tot = +mk.dataset.total || 0, ul = mk.closest('ul'); if (!ul || tot <= MORE_MIN) return;
  const rows = [...ul.querySelectorAll('li[data-mk]')].filter(li => li.dataset.mk === key), all = [...ul.querySelectorAll('li[data-mg]')].filter(li => li.dataset.mg === key), y0 = e.clientY, n0 = moreShown(key, tot);
  const rh = morePitch(mk.closest('li')); let on = false, n = n0;
  e.stopPropagation(); moreDrag.on = true; const ppl = byId('obx-people'); if (ppl) { ppl.classList.add('obx-mdrag'); ppl.classList.remove('obx-bl-focus'); } document.body.classList.add('obx-nosel');
  let lastY = y0, fr = 0;
  const mv = ev => { lastY = ev.clientY; if (!on && Math.abs(lastY - y0) < 5) return; ev.preventDefault(); if (!fr) fr = requestAnimationFrame(step); };
  const step = () => { fr = 0; const dy = lastY - y0; on = true;
    n = Math.max(MORE_MIN, Math.min(tot, n0 + Math.round(dy / rh)));
    // the tab rides on the last shown row, like the end of a scroll, and leans toward the pointer
    // physical feel: inside the list the tab follows the hand; past the last (or first) row it stretches against a spring and can't go further
    const raw = dy - (n - n0) * rh, spring = x => 16 * (1 - Math.exp(-x / 45));
    const edge = (n >= tot && raw > 0) ? 1 : (n <= MORE_MIN && raw < 0) ? -1 : 0;
    const off = edge > 0 ? spring(raw) : edge < 0 ? -spring(-raw) : Math.max(-rh / 2, Math.min(rh / 2, raw));
    moreRoll(mk, n, off); if (!mk.classList.contains('drag')) mk.classList.add('drag'); mk.classList.toggle('edge', !!edge); if (edge) mk.style.setProperty('--sq', String(1 + Math.min(0.12, Math.abs(off) / 140))); };
  const up = () => { if (fr) { cancelAnimationFrame(fr); fr = 0; step(); } document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
    mk.classList.remove('drag', 'edge'); mk.style.removeProperty('--sq'); mk.style.transform = ''; moreDrag.on = false; { const ppl = byId('obx-people'); if (ppl) ppl.classList.remove('obx-mdrag'); } document.body.classList.remove('obx-nosel'); if (on) { moreDrag.justDragged = true; setTimeout(() => { moreDrag.justDragged = false; }, 400); moreRoll(mk, n); moreSave(key, n); }
    if (moreDrag.pending) { moreDrag.pending = false; setTimeout(() => { byId('obx-people').dataset.html = ''; renderToday(); }, 260); } };
  document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
}, true);
function drawBlockLinks() {
  const box = byId('obx-people'); if (!box) return;
  if (!(moreDrag && moreDrag.on)) box.querySelectorAll('.obx-morek').forEach(mk => { const ulx = mk.closest('ul'), li = ulx && [...ulx.querySelectorAll('li[data-mg]')].find(x => x.dataset.mg === mk.dataset.moreK && !x.querySelector('.obx-prio.crit')), bar = li && li.querySelector('.bar'); if (bar) { const c = getComputedStyle(bar).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)') mk.style.setProperty('--mc', c); }
    const ul = mk.closest('ul'); if (ul) { const all = [...ul.querySelectorAll('li[data-mg]')].filter(x => x.dataset.mg === mk.dataset.moreK); moreBand(mk, all, all.filter(x => !x.classList.contains('obx-xh')).length); } });
  // while a list is being unrolled (and while its rows ease), the blocker lines wait: redrawing them every frame made the drag stutter
  if (moreDrag && (moreDrag.on || Date.now() < (moreDrag.quietUntil || 0))) { clearTimeout(moreDrag.lt); moreDrag.lt = setTimeout(drawBlockLinks, Math.max(60, (moreDrag.quietUntil || 0) - Date.now() + 30)); return; }
  if (!box._blRO) { let r = 0; box._blRO = new ResizeObserver(() => { if (!r) r = requestAnimationFrame(() => { r = 0; drawBlockLinks(); }); }); box._blRO.observe(box);
    box.addEventListener('pointerover', e => { if (moreDrag.on || (e.target.closest && e.target.closest('.obx-morek'))) { if (box._blHot) { box._blHot = ''; paintBlHot(box); } return; }   // the show-more tab never lights up the blocker lines
      const li = e.target.closest && e.target.closest('li[data-ub], li.k-blocked[data-id], li.k-review[data-id], li.k-unblock[data-id]'); const id = li ? (li.dataset.ubs || li.dataset.ub || li.dataset.id) : ''; if (box._blHot !== id) { box._blHot = id; paintBlHot(box); } });
    box.addEventListener('pointerleave', () => { box._blHot = ''; box.classList.remove('obx-bl-focus'); box.querySelectorAll('.obx-bl-hot').forEach(x => x.classList.remove('obx-bl-hot')); }); }
  let svg = box.querySelector(':scope > svg.obx-bl'); 
  const br = box.getBoundingClientRect(), pairs = [];
  // each end is the task's row, or, when that person is folded, their folded card (the coloured lines under the first task)
  const vis = x => x && x.offsetParent && !x.classList.contains('obx-xh'), q = sel => [...box.querySelectorAll(sel)].find(vis);
  const ends = new Set(); box.querySelectorAll('li[data-ub], li.k-unblock[data-id]').forEach(u => (u.dataset.ubs || u.dataset.ub || u.dataset.id).split(' ').forEach(i => i && ends.add(i))); box.querySelectorAll('.obx-flines[data-ub]').forEach(f => f.dataset.ub.split(' ').filter(Boolean).forEach(i => ends.add(i))); box.querySelectorAll('.obx-morek[data-ubm]').forEach(f => f.dataset.ubm.split(' ').filter(Boolean).forEach(i => ends.add(i)));
  const card = em => em && [...box.querySelectorAll(':scope > .obx-person')].find(c => canonical(c.dataset.email) === canonical(em));
  ends.forEach(id => {
    const E = CSS.escape(id);
    let u = q(`li[data-ub="${E}"], li[data-ubs~="${E}"], li.k-unblock[data-id="${E}"]`) || q(`.obx-flines[data-ub~="${E}"]`) || q(`.obx-morek[data-ubm~="${E}"]`);
    // the waiting end: their row for it, else their folded lines, else (not in their day, or past "+ more") their name line, so no blocker ever loses its line
    let w = q(`li.k-blocked[data-id="${E}"]`) || q(`li.k-review[data-id="${E}"]`) || q(`.obx-flines[data-w~="${E}"]`) || q(`.obx-flines[data-rv~="${E}"]`) || q(`.obx-morek[data-wm~="${E}"]`) || q(`.obx-morek[data-rvm~="${E}"]`), soft = false;   // in review: the line stays, owner's REVIEW row to the blocker's IN REVIEW row
    if (!u || !w || u === w) return;
    if (w.matches('li.k-review, .obx-flines[data-rv~="' + E + '"], .obx-morek[data-rvm~="' + E + '"]') && !w.matches('.obx-flines[data-w~="' + E + '"]')) { const x = u; u = w; w = x; }   // in review the line turns round: it now runs to the owner, whose move it is
    const a = w.getBoundingClientRect(), b = u.getBoundingClientRect(); if (!a.height || !b.height) return;
    const rx = el => (el.classList.contains('obx-flines') || el.classList.contains('who') ? el.parentElement.getBoundingClientRect().right : el.getBoundingClientRect().right) - br.left;
    const pu = u.closest('.obx-person'), pw = w.closest('.obx-person');
    pairs.push({ id, soft, g: (pu ? pu.dataset.email : '') + '>' + (pw ? pw.dataset.email : ''), y1: a.top + a.height / 2 - br.top, y2: b.top + b.height / 2 - br.top, x1: rx(w), x2: rx(u) });
  });
  if (!pairs.length) { if (svg) svg.remove(); box.style.removeProperty('--obx-blg'); return; }
  if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'obx-bl'); box.appendChild(svg); }
  // Bundle: every link between the same two people shares ONE vertical trunk, with short stubs to each row.
  // Lanes are packed: trunks whose spans don't overlap reuse the same lane, so many blockers stay a few tidy lines.
  const G = new Map(); pairs.forEach(p => { if (!G.has(p.g)) G.set(p.g, []); G.get(p.g).push(p); });
  const groups = [...G.values()].map(ps => { const ys = ps.flatMap(p => [p.y1, p.y2]); return { ps, lo: Math.min(...ys), hi: Math.max(...ys) }; });
  groups.sort((x, y) => (x.hi - x.lo) - (y.hi - y.lo));   // short bundles on the inside lane, long ones outside
  const edge = Math.max(...pairs.map(p => Math.max(p.x1, p.x2))), lanes = [];
  groups.forEach(gr => { let li = lanes.findIndex(L => L.every(([lo, hi]) => gr.hi + 7 < lo || gr.lo - 7 > hi)); if (li < 0) { lanes.push([]); li = lanes.length - 1; } lanes[li].push([gr.lo, gr.hi]); gr.li = li; });
  // make room: the cards give up just enough space on the right for the lanes (a clean gutter, never off the edge)
  const want = Math.min(44, Math.max(14, 10 + lanes.length * 5)), cur = parseFloat(box.style.getPropertyValue('--obx-blg')) || 14;
  if (Math.abs(want - cur) > 0.5) { box.style.setProperty('--obx-blg', want + 'px'); requestAnimationFrame(drawBlockLinks); return; }
  const room = Math.max(8, box.clientWidth - edge - 3), gap = Math.max(3, Math.min(5, (room - 5) / Math.max(1, lanes.length)));
  groups.forEach(gr => { gr.lx = Math.round((edge + 5 + gr.li * gap) * 2) / 2; });
  const r0 = 4, stub = (x, y, lx, ymid) => { const dir = ymid > y ? 1 : ymid < y ? -1 : 0, r = dir ? Math.min(r0, Math.abs(ymid - y)) : 0; return `M${x} ${y} H${lx - r}` + (dir ? ` Q${lx} ${y} ${lx} ${y + dir * r}` : ''); };
  /* the same stub drawn the other way (trunk to row), so its dashes march INTO the row whose turn it is */
  const stubIn = (x, y, lx, ymid) => { const dir = ymid > y ? 1 : ymid < y ? -1 : 0, r = dir ? Math.min(r0, Math.abs(ymid - y)) : 0; return (dir ? `M${lx} ${y + dir * r} Q${lx} ${y} ${lx - r} ${y} ` : `M${lx - r} ${y} `) + `H${x}`; };
  const d = groups.map(gr => {
    const ids = gr.ps.map(p => p.id).join(' '), lx = gr.lx;
    // trunk from the topmost to the bottommost end (corners are drawn by the stubs)
    const top = gr.lo + (gr.hi - gr.lo > 2 * r0 ? r0 : 0), bot = gr.hi - (gr.hi - gr.lo > 2 * r0 ? r0 : 0);
    /* the slow dashes run the same way as the fast pulse: from the waiting row toward the one whose turn it is */
    const wy = gr.ps.reduce((n, p) => n + p.y1, 0) / gr.ps.length, uy = gr.ps.reduce((n, p) => n + p.y2, 0) / gr.ps.length, down = wy <= uy;
    let out = gr.hi - gr.lo > 1 ? `<path class="trunk" data-blt="${esc(ids)}" d="M${lx} ${down ? top : bot} V${down ? bot : top}"/>` : '';
    const ends = new Map(); gr.ps.forEach(p => { [[p.x1, p.y1, 'w'], [p.x2, p.y2, 'u']].forEach(([x, y, k]) => { const key = k + Math.round(y); if (!ends.has(key)) ends.set(key, { x, y, k, ids: [] }); ends.get(key).ids.push(p.id); }); });
    ends.forEach(e => {
      const toward = e.y <= gr.lo + 0.5 ? gr.hi : e.y >= gr.hi - 0.5 ? gr.lo : e.y;   // the outer ends curve into the trunk; middle ones meet it straight
      const ids2 = esc(e.ids.join(' '));
      if (e.k === 'u') out += `<path class="stub" data-blg="${ids2}" d="${stubIn(e.x + 3, e.y, lx, toward)}"/><circle data-blg="${ids2}" cx="${e.x + 2}" cy="${e.y}" r="2"/>`;
      else out += `<path class="stub${gr.ps.some(p => p.soft && Math.abs(p.y1 - e.y) < 0.5) ? ' soft' : ''}" data-blg="${ids2}" d="${stub(e.x, e.y, lx, toward)}"/><circle data-blg="${ids2}" class="o" cx="${e.x}" cy="${e.y}" r="1.6"/>`;
    });
    // one bright pulse runs along each bundle; hovering a row runs its own pulse along its exact route
    gr.ps.forEach((p, i) => {
      const r = Math.min(r0, Math.abs(p.y2 - p.y1) / 2), dir = p.y2 > p.y1 ? 1 : -1;
      const path = Math.abs(p.y2 - p.y1) < 1 ? `M${p.x1} ${p.y1} H${p.x2 + 3}` : `M${p.x1} ${p.y1} H${lx - r} Q${lx} ${p.y1} ${lx} ${p.y1 + dir * r} V${p.y2 - dir * r} Q${lx} ${p.y2} ${lx - r} ${p.y2} H${p.x2 + 3}`;
      out += `<path class="route" data-bl="${esc(p.id)}" d="${path}"/><path class="flow${i ? ' xtra' : ''}" pathLength="100" data-bl="${esc(p.id)}" d="${path}"/>`;   // route: this link's own path, shown only while hovered
    });
    return out;
  }).join('');
  if (svg._d !== d) { svg._d = d; svg.innerHTML = d; }
  paintBlHot(box);
}
// light the hovered pair; called again after every redraw so a live update never drops the highlight under your mouse
function paintBlHot(box) {
  const id = box._blHot || '';
  box.querySelectorAll('.obx-bl-hot').forEach(x => x.classList.remove('obx-bl-hot'));
  if (id) id.split(' ').filter(Boolean).forEach(i => { const E = CSS.escape(i); box.querySelectorAll(`[data-bl="${E}"], [data-blg~="${E}"], li[data-ubs~="${E}"], li[data-ub="${E}"], li.k-blocked[data-id="${E}"], li.k-review[data-id="${E}"], li.k-unblock[data-id="${E}"]`).forEach(x => x.classList.add('obx-bl-hot')); });
  box.classList.toggle('obx-bl-focus', !!id && !!box.querySelector('li.obx-bl-hot'));
}
// the fold-all buttons point up while anything is open (fold it all), down when everything is folded (open it all)
function paintTreeFold() {
  const b = byId('obx-tree-fold'); if (!b) return; const open = st.treeOpen && st.treeOpen.size > 0;
  b.innerHTML = `<i class="ti ti-chevrons-${open ? 'up' : 'down'}"></i>`; b.title = open ? 'Fold everything' : 'Open everything'; b.classList.toggle('on', !open);
}
function paintFoldAll() {
  const w = byId('obx-week-fold'), g = byId('obx-goals-fold');
  if (w) { const open = SECTIONS.some(x => x.key !== 'backlog' && !st.secClosed[x.key]); w.innerHTML = `<i class="ti ti-chevrons-${open ? 'up' : 'down'}"></i>`; w.title = open ? 'Fold every section' : 'Open every section'; w.classList.toggle('on', !open); }
  if (g) { const f = new Set(LS.get('obx_pfold', [])), open = (st.people || []).some(p => !f.has(p.email)); g.innerHTML = `<i class="ti ti-chevrons-${open ? 'up' : 'down'}"></i>`; g.title = open ? 'Fold everyone' : 'Open everyone'; g.classList.toggle('on', !open); }
}
function setPeople(t, emails) {
  emails = [...new Set(emails.map(canonical))].filter(Boolean).slice(0, 6);
  if (!emails.length) { toast('A task needs an owner.'); return; }
  write(t.id, { assigneeEmails: emails, assigneeNames: emails.map(nameOf) }, ['assignee']);
}

// A small label next to the dragged card says what will happen if you let go right here.
function ddTip(d, tgt) {
  let tip = byId('obx-dd-tip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'obx-dd-tip'; document.body.appendChild(tip); }
  const t = find(d.id); let txt = '', cls = '';
  const secName = k => ((SECTIONS.find(x => x.key === k) || {}).title || k).toUpperCase();
  if (tgt && tgt.kind === 'doc') txt = 'Add to this page';
  else if (!tgt) txt = 'Let go to put it back';
  else if (tgt.kind === 'sec') txt = t && bucket(t.status) === tgt.key ? 'Reorder' : 'Move to ' + secName(tgt.key);
  else if (tgt.kind === 'today') txt = st.plan.ids.includes(d.id) ? 'Reorder today' : 'Add to my today';
  else if (tgt.kind === 'give') txt = daysWith(d.id).length === 1 && canonical(daysWith(d.id)[0]) === canonical(tgt.email) ? `Reorder ${nameOf(canonical(tgt.email))}'s day` : `Move to ${nameOf(canonical(tgt.email))}'s day`;
  else if (tgt.kind === 'remove') { txt = 'Take out of today'; cls = 'rm'; }
  else if (tgt.kind === 'blk') { txt = st.plan.blk && st.plan.blk[d.id] ? 'Reorder' : 'It\'s blocked'; cls = 'rm'; }
  else if (tgt.kind === 'trash') { txt = 'Move to trash'; cls = 'arch'; }
  else if (tgt.kind === 'meetlink') txt = 'Put on the agenda';
  else if (tgt.kind === 'roomadd') txt = 'Add to this meeting\'s agenda';
  else if (tgt.kind === 'tree') txt = tgt.into ? 'Put inside ' + tgt.pname : (tgt.same ? 'Move to place ' : 'Move into ' + tgt.pname + ', place ') + (tgt.index + 1);
  else if (tgt.kind === 'no') { txt = tgt.why || 'Can\'t drop here'; cls = 'no'; }
  if (tip.textContent !== txt) tip.textContent = txt;
  if (d.isl !== txt) { d.isl = txt; const to = !tgt ? 'back where it was' : tgt.kind === 'sec' ? secName(tgt.key).charAt(0) + secName(tgt.key).slice(1).toLowerCase() : tgt.kind === 'today' ? 'my today' : tgt.kind === 'give' ? 'day' : tgt.kind === 'remove' ? 'out of today' : tgt.kind === 'trash' ? 'the trash' : tgt.kind === 'meetlink' ? 'the meeting' : tgt.kind === 'tree' ? (tgt.into ? 'inside ' : '') + tgt.pname : 'nowhere (not allowed)';
    emit({ tk: 1, live: 'dd:' + d.id, i: 'ti-arrows-move', c: tgt && tgt.kind === 'remove' ? '#FF4483' : tgt && tgt.kind === 'give' ? '#FFDD43' : '#43D9FF', v: 'is moving', o: t ? t.name : 'a task', to, te: tgt && tgt.kind === 'give' ? canonical(tgt.email) : '' }); }
  tip.className = 'on ' + cls;
  tip.style.transform = `translate(${Math.round(d.x + 18)}px, ${Math.round(d.y + 22)}px)`;
}

// ---- Presence bar: every founder, live. What they are doing right now, down to a click. -----------------
// drag  > type > active (touching the page) > watch (page in front, hands off) > side (page on screen, another
// app in front) > tab (page open in a background tab) > idle (5 min+) > away (30 min+) > afk (4 h+, a whole shift).
const PRES_RANK = { drag: 10, type: 9, active: 8, watch: 7, side: 6, tab: 5, idle: 4, away: 3, afk: 2 };
const PRES_OLD = { work: 'active', look: 'watch' };   // states sent by older pages
const PRES_TXT = { drag: 'Moving things', type: 'Typing', active: 'Active', watch: 'Watching the page', side: 'Page on screen, using another app', tab: 'Page open in a background tab', idle: 'Idle', away: 'Away', afk: 'AFK', off: 'Offline' };
const PRES_ICON = { drag: 'ti-hand-grab', type: 'ti-pencil', active: 'ti-pointer', watch: 'ti-eye', side: 'ti-app-window', tab: 'ti-browser', idle: 'ti-clock', away: 'ti-moon', afk: 'ti-zzz', off: '' };
const PRES = { state: 'active', act: '', sentAct: '', lastInput: Date.now(), lastKey: 0, lastDrag: 0, lastDo: 0, ping: 0, sent: '', sentAt: 0 };
function presState() {
  const now = Date.now(), idle = now - PRES.lastInput;
  if (idle >= 4 * 3600e3) return 'afk';
  if (document.hidden) return idle >= 30 * 60e3 ? 'away' : 'tab';
  if (now - PRES.lastDrag < 8000 || st.dd) return 'drag';
  if (now - PRES.lastKey < 6000) return 'type';
  if (!document.hasFocus()) return idle >= 30 * 60e3 ? 'away' : 'side';
  if (idle < 45000) return 'active';
  if (idle < 5 * 60e3) return 'watch';
  if (idle < 30 * 60e3) return 'idle';
  return 'away';
}
function presTick(force) {
  const s = presState(), doing = Date.now() - PRES.lastDo < 15000;
  // Only real work is shown next to the photo (moving, changing, writing); clicks around stay in the hover card.
  const act = ['drag', 'type', 'active'].includes(s) ? (doing || s !== 'active' ? '!' : '') + PRES.act : '';
  PRES.state = s; PRES.sentAct = act;
  if (!st.myConn) return;
  const tid = ['type', 'active'].includes(s) && act ? (PRES.tid || '') : '';
  const key = s + '|' + act + '|' + tid, now = Date.now();
  const pingDue = force === 'ping' && now - PRES.sentAt > 1200;
  if (key === PRES.sent && !pingDue) return;
  PRES.sent = key; PRES.sentAt = now;
  update(st.myConn, { state: s, act, tid, at: rtNow(), idle: PRES.lastInput, ping: PRES.ping }).catch(() => { PRES.sent = ''; });
}
function markAction(label) { PRES.lastInput = PRES.lastDo = Date.now(); PRES.act = String(label || '').slice(0, 80); if (/^Moving/.test(PRES.act)) PRES.lastDrag = Date.now(); PRES.ping++; presTick('ping'); }
// What did a click land on? A few words for the hover card.
function presWhat(el) {
  if (!el || !el.closest) return 'Around the page';
  const row = el.closest('.obx-row, .obx-tn.task, .obx-zchip, .obx-chk, li[data-id]');
  if (row) { const t = find(row.dataset.id); if (t) return 'On "' + t.name.slice(0, 50) + '"'; }
  if (el.closest('#obx-info')) return 'Reading task details';
  if (el.closest('#obx-tree')) return 'Browsing All tasks';
  if (el.closest('.obx-sec-btn')) return 'Opening ' + ((el.closest('.obx-sec-btn').textContent || '').trim().split(/\s/)[0] || 'a section');
  const per = el.closest('.obx-person'); if (per) return `Checking ${nameOf(per.dataset.email)}'s day`;
  if (el.closest('#obx-online')) return 'Looking at who is here';
  if (el.closest('#obx-col')) return 'In the task panel';
  if (el.closest('.question-card, form, .card')) return 'On the daily log';
  return 'Around the page';
}
let _inputT = 0;
function initPresence() {
  const touch = (label, key) => {
    const now = Date.now(); PRES.lastInput = now; if (key) PRES.lastKey = now;
    if (label) PRES.act = label;
    if (_inputT) return; _inputT = setTimeout(() => { _inputT = 0; }, 400);
    PRES.ping++; presTick('ping');
  };
  window.addEventListener('pointerdown', e => touch(presWhat(e.target)), { capture: true, passive: true });
  window.addEventListener('pointermove', () => touch(''), { capture: true, passive: true });
  window.addEventListener('wheel', () => touch(''), { capture: true, passive: true });
  window.addEventListener('keydown', e => {
    const a = document.activeElement;
    const row = a && a.closest && a.closest('[data-id]'), inInfo = a && a.closest && a.closest('#obx-info');
    const tid = inInfo ? (st.sel || '') : row && find(row.dataset.id) ? row.dataset.id : '', tn = tid ? (find(tid) || {}).name || '' : '';
    PRES.tid = tid;   // which task they're writing in, so others can jump there
    const where = a && a.closest && (tn ? 'Writing in "' + tn.slice(0, 50) + '"' : inInfo ? 'Editing task details' : a.closest('#obx-col') ? 'Typing in the task panel' : 'Writing the daily log');
    PRES.lastDo = Date.now(); touch(where, true);
  }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => presTick());
  window.addEventListener('blur', () => setTimeout(presTick, 60)); window.addEventListener('focus', () => touch(''));
  setInterval(() => { presTick(); renderOnline(true); }, 3000);
  const ob = byId('obx-online');
  if (ob) {
    ob.addEventListener('mouseover', e => { const el = e.target.closest('.obx-pres'); _presHover = el ? el.dataset.email : ''; paintPresCard(); });
    ob.addEventListener('mouseleave', () => { _presHover = ''; paintPresCard(); });
    ob.addEventListener('click', e => { const el = e.target.closest('.obx-pres[data-tid]'); if (!el) return; const id = el.dataset.tid; if (!find(id)) return; e.preventDefault(); _presHover = ''; paintPresCard(); openFromToday(id); toast(nameOf(el.dataset.email) + ' is writing here'); });
  }
}
function presAgo(at) {   // under an hour: 12m ago; today: at 9:14 AM; yesterday 9:14 PM; older: Mon 9:14 PM
  const t = Number(at) || Date.now(), s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 10) return 'now'; if (s < 60) return s + 's ago'; if (s < 3600) return Math.round(s / 60) + 'm ago';
  const z = { timeZone: 'Asia/Riyadh' }, day = d => new Date(d).toLocaleDateString('en-CA', z);
  const tm = new Date(t).toLocaleTimeString('en-US', { ...z, hour: 'numeric', minute: '2-digit' });
  if (day(t) === day(Date.now())) return 'at ' + tm;
  if (day(t) === day(Date.now() - 86400000)) return 'yesterday ' + tm;
  return new Date(t).toLocaleDateString('en-US', { ...z, weekday: 'short' }) + ' ' + tm;
}

// ---- Description editor: write here, it saves to the Notion page by itself -----------------------------
const SIMPLE_K = new Set(['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'quote', 'divider']);
function richToMd(r) {
  return (r || []).map(x => {
    let t = x.t || '';
    if (!t) return '';
    if (x.c) t = '`' + t + '`'; if (x.b) t = '**' + t + '**'; if (x.i) t = '_' + t + '_'; if (x.s) t = '~~' + t + '~~';
    if (x.h && /^https?:/.test(x.h)) t = `[${t}](${x.h})`;
    return t;
  }).join('');
}
function blocksToMd(blocks) {
  return (blocks || []).map(b => {
    const t = richToMd(b.r);
    switch (b.k) {
      case 'heading_1': return '# ' + t; case 'heading_2': return '## ' + t; case 'heading_3': return '### ' + t;
      case 'bulleted_list_item': return '- ' + t; case 'numbered_list_item': return '1. ' + t;
      case 'to_do': return `- [${b.x ? 'x' : ' '}] ` + t; case 'quote': return '> ' + t; case 'divider': return '---';
      default: return t;
    }
  }).join('\n');
}
function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.max(90, ta.scrollHeight + 2) + 'px'; }
function saveState(txt, cls) { const el = byId('obx-ix-save'); if (el) { el.textContent = txt; el.className = 'obx-ix-save ' + (cls || ''); } }
function openDescEditor(box) {
  const t = find(st.sel); if (!t || box.querySelector('textarea')) return;
  const md = box.dataset.md || '';
  box.dataset.html = '';
  box.innerHTML = `<textarea class="obx-ix-ta" spellcheck="true" placeholder="Write what this task is about. Tip: # heading, - list, - [ ] checkbox, **bold**"></textarea>`;
  const ta = box.querySelector('textarea'); ta.value = md; grow(ta); ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  const id = t.id; let timer = 0, last = md, busy = false, again = false;
  const save = async () => {
    clearTimeout(timer);
    const val = ta.value.replace(/\s+$/, '');
    if (val === last) return;
    if (busy) { again = true; return; }
    emitOnce('desc:' + id, 20000, { tk: 1, i: 'ti-writing', c: '#A78BFA', v: 'writing the description of', o: t.name || '' });
    busy = true; saveState('Saving…', 'busy'); markAction('Writing the description of "' + (t.name || '').slice(0, 40) + '"');
    const tt = find(id), nid = tt && (tt.notionId || (/^local_/.test(tt.id) ? '' : tt.id));
    if (!nid) { saveState('Not in Notion yet', 'err'); busy = false; return; }
    try {
      const idToken = auth.currentUser && auth.currentUser.getIdToken ? await auth.currentUser.getIdToken() : '';
      const r = await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'setContent', id: nid, idToken, md: val }) });
      const j = await r.json();
      if (!j.ok) { saveState(j.error === 'complex' ? 'Edit this one in Notion' : 'Not saved: ' + (j.detail || j.error), 'err'); }
      else { last = val; _content.set(nid, { at: Date.now(), blocks: j.blocks || [] }); saveState('Saved to Notion', 'ok'); setTimeout(() => { const el = byId('obx-ix-save'); if (el && el.textContent === 'Saved to Notion') saveState('', ''); }, 2500); }
    } catch (e) { saveState('Not saved, will retry', 'err'); setTimeout(save, 4000); }
    busy = false; if (again) { again = false; save(); }
  };
  ta.addEventListener('input', () => { grow(ta); saveState('Editing…', ''); clearTimeout(timer); timer = setTimeout(save, 1400); });
  ta.addEventListener('keydown', e => { if (e.key === 'Escape') ta.blur(); });
  ta.addEventListener('blur', async () => {
    await save();
    if (st.sel !== id) return;
    box.innerHTML = ''; box.dataset.html = ''; paintInfo();
  });
}

function cleanClones() { document.querySelectorAll('.obx-sec-rows > .obx-row, .obx-zone > .obx-row').forEach(c => { if (st.rows.get(c.dataset.id) !== c) c.remove(); }); }
function clearRows() { st.rows.forEach(el => el.remove()); st.rows.clear(); Object.values(st.sections).forEach(b => { b.sec.hidden = true; }); }
function showEmpty(msg) { const e = byId('obx-empty'); if (e) { e.textContent = msg; e.hidden = !msg; } }
const rowSig = t => [t.parked ? 1 : 0, JSON.stringify(t.review || ''), t.type || '', JSON.stringify(t.occ || ''), todayStr(), t.priority, JSON.stringify(t.block || ''), t.icon, JSON.stringify(t.crumbs || t.parentName || ''), canEdit(t), offText(offState((t.assigneeEmails || [])[0] || '')), t.name, t.status, t.deadline, t._pending, t.dirty, t.syncError, (t.assigneeEmails || [])[0], (t.assigneeEmails || []).map(e => { const pr = st.profiles[canonical(e)] || {}; return (pr.custom || pr.photo || '').slice(-24); }).join(), onlineSet().has(canonical((t.assigneeEmails || [])[0])), (meetBadgeFor(t.id) || {}).when].join('|');

function nameOf(email) {
  const raw = String(email || '').toLowerCase(); email = canonical(raw);
  const p = st.people.find(x => x.email === email || x.email === raw || (x.alt || []).map(a => String(a).toLowerCase()).includes(raw));
  if (p && p.name) return p.name;
  const pr = st.profiles[email] || st.profiles[raw]; if (pr && pr.name) return pr.name;
  if (isMeEmail(raw) && st.user && st.user.displayName) return st.user.displayName;
  const loc = raw.split('@')[0] || raw; return loc.charAt(0).toUpperCase() + loc.slice(1);
}
function avatarHTML(email, cls) {
  email = canonical(email || '');
  const p = st.profiles[email] || Object.values(st.presence).find(x => canonical(x.email) === email) || {};
  const person = st.people.find(x => x.email === email) || {};
  const nm = person.name || p.name || email || '?';
  const on = onlineSet().has(email) ? ' on' : '';
  const ph = (st.profiles[email] || {}).custom || p.photo;
  if (ph) return `<img class="obx-avatar ${cls || ''}${on}" src="${esc(ph)}" alt="${esc(nm)}" title="${esc(nm)}" referrerpolicy="no-referrer">`;
  const ini = nm.split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
  return `<span class="obx-avatar ${cls || ''}${on}" title="${esc(nm)}">${esc(ini)}</span>`;
}
const onlineSet = () => new Set(Object.keys(st.presence).map(canonical));

// Notion page icon (emoji or Notion's own icon image) and the breadcrumb: pillar logo > objective > parent.
const PILLAR_IMG = n => { n = String(n || '').toLowerCase(); return /brand/.test(n) ? 'brand' : /experien/.test(n) ? 'experience' : /fund/.test(n) ? 'funding' : /infra/.test(n) ? 'infrastructure' : ''; };
function iconHTML(ic) {
  if (!ic) return '<i class="obx-ic def ti ti-file-text"></i>';   // Notion's default page icon
  if (ic.startsWith('emoji:')) return `<span class="obx-ic">${esc(ic.slice(6))}</span>`;
  if (/^https:\/\//.test(ic)) return `<img class="obx-ic" src="${esc(ic)}" alt="" loading="lazy">`;
  return '';
}
function crumbsOf(t) {
  let c = Array.isArray(t.crumbs) && t.crumbs.length ? t.crumbs.slice() : null;
  if (!c) { c = []; let p = t.parentId ? find(t.parentId) : null, g = 0; while (p && g < 8) { c.unshift(p.name); p = p.parentId ? find(p.parentId) : null; g++; } if (!c.length && t.parentName) c = [t.parentName]; }
  const pillar = t.pillarName || (c.length && PILLAR_IMG(c[0]) ? c[0] : '');
  if (c.length && pillar && c[0] === pillar) c = c.slice(1);
  return { pillar, list: c };
}
function crumbHTML(t) {
  // Pillar logo, the objective (without its "OBJ:" prefix), then every deeper parent by name. Only when there's no
  // room does a parent shrink to a small box (fitCrumbs), starting with the one nearest the task.
  const { pillar, list } = crumbsOf(t), img = PILLAR_IMG(pillar);
  if (!img && !list.length) return '';
  const obj = list.length ? String(list[0]).replace(/^\s*OBJ\s*[:\-]\s*/i, '') : '';
  const depth = Math.max(0, list.length - 1);
  // Each piece points at its own place in the All tasks sidebar: pillar logo, objective, then each parent box.
  const ids = []; { let p = t.parentId, g = 0; while (p && p !== t.objectiveId && g++ < 8) { ids.unshift(p); const x = find(p); p = x && x.parentId; } }
  const objId = t.objectiveId || (ids.length ? '' : t.parentId || '');
  const boxes = Array.from({ length: Math.min(depth, 6) }, (_, i) => { const nid = ids[ids.length - depth + i] || ids[i] || ''; const nm = list[i + 1] || (nid && find(nid) ? find(nid).name : ''); return `<i data-node="${esc(nid)}" title="${esc(nm)}"><em>${esc(nm)}</em></i>`; }).join('');
  return `<span class="obx-crumb" title="${esc([pillar, ...list].filter(Boolean).join(' > '))}">${img ? `<img src="pillars/${img}.png" alt="${esc(pillar)}" data-node="p:${img}" title="${esc(pillar)}">` : ''}${obj ? `<span data-node="${esc(objId)}" title="${esc(obj)}">${esc(obj)}</span>` : ''}${depth ? `<b class="lv">${boxes}</b>` : ''}</span>`;
}
function paintRow(el, t) {
  // a blocked task flickers in This week only for the one who can unblock it
  { const f = BLOCK_TYPES[t.status] && t.block && (t.block || {}).by && isMeEmail(canonical((t.block || {}).by)); if (el.classList.contains('flk') !== !!f) el.classList.toggle('flk', !!f); }
  /* same rule for review: it moves only for the owner, whose turn it is to check it; the one who sent it sees it still */
  { const r = !!(t.review && bucket(t.status) === 'todo' && isOwner(t)); if (el.classList.contains('flkr') !== r) el.classList.toggle('flkr', r); }
  const b = bk(t), today = todayStr();
  el.classList.toggle('closed', b === 'done');
  el.classList.toggle('ro', !canEdit(t));
  el.classList.toggle('helper', !canEdit(t) && isMine(t));
  el.style.setProperty('--s', COLOR[b]);
  let due = '';
  /* no TODAY / LATE labels on rows (asked to drop them: clutter) */
  if (b === 'blocked' && t.review && bucket(t.status) === 'todo') { const ms = rvMs(t); due = `<span class="obx-act rv" title="In review since it was sent back"><i class="ti ti-eye"></i><span class="v">${actFmt(ms)}</span><small class="s">${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s</small></span>`; }
  else if (b === 'blocked') { const ms = blkTotal(t); due = `<span class="obx-act bk" title="${esc((hasBlock(t) ? 'Waiting on ' + nameOf((t.block || {}).by) + ': ' + (t.block || {}).why + '\n' : '') + 'Time blocked (working hours only)')}">${hasBlock(t) ? avatarHTML((t.block || {}).by, 'sm') : '<i class="ti ti-hourglass-high"></i>'}<span class="v">${actFmt(ms)}</span><small class="s">${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s</small></span>`; }
  else { const ms = actTotal(t); if (ms >= 60e3 || b === 'active') due = `<span class="obx-act${b === 'active' ? ' on' : b === 'parked' ? ' pz' : b === 'done' ? ' dn' : ''}" data-am="${Number(t.actMs) || 0}" data-aa="${b === 'active' ? (Number(t.actAt) || 0) : 0}" title="${b === 'done' ? 'Finished: total time on this task' : 'Time on this task'}">${b === 'active' ? '<i class="sp"></i>' : b === 'parked' ? '<i class="pzb"></i>' : b === 'done' ? '<i class="ti ti-circle-check-filled"></i>' : '<i class="ti ti-clock"></i>'}<span class="v">${actFmt(ms)}</span>${b === 'active' ? `<small class="s">${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s</small>` : ''}</span>` + due; }
  let mark = '';
  if (t._pending) mark = '<i class="obx-mark pending" title="Saving"></i>';
  else if (t.syncError) mark = `<i class="obx-mark err" title="${esc('Notion: ' + t.syncError + ' (retrying)')}"></i>`;
  else if (t.dirty) mark = '<i class="obx-mark live" title="Saved. Notion updates within a minute"></i>';
  const lbl = typeLbl(t, b) || (b === 'blocked' ? blockLabel(t) : LABEL[b]);
  el.classList.toggle('ty-milestone', taskType(t) === 'milestone'); el.classList.toggle('ty-routine', taskType(t) === 'routine'); { const rt = taskType(t) === 'routine', rd = rt && (b === 'done' || occOf(t, todayStr()) === 'done'), ra = rt && !rd && bucket(t.status) === 'active'; el.classList.toggle('rt-done', rd); el.classList.toggle('rt-act', ra); el.classList.toggle('rt-todo', rt && !rd && !ra); } el.classList.toggle('ms-now', taskType(t) === 'milestone' && b !== 'done' && msIsNow(t)); el.classList.toggle('ms-done', taskType(t) === 'milestone' && b === 'done');
  /* blocked: the blocker's photo sits inside the blocked timer (one element, no name) */
  const off = b !== 'done' ? offState((t.assigneeEmails || [])[0] || '') : null;
  // time off shows once, on the person in Today's goals; the cards stay clean

  const ed = canEdit(t), n = (t.assigneeEmails || []).length;
  el.title = ed ? '' : (isMine(t) ? 'Shared team task: view only here, change it in Notion' : 'Not your task: view only');
  el.innerHTML = `<span class="obx-grip"></span>
    <button type="button" class="obx-chip${b === 'blocked' && !typeLbl(t, b) ? bkCls(t) : ''}"${ed ? ' title="Change status"' : ' tabindex="-1"'}>${b === 'blocked' && !typeLbl(t, b) && hasBlock(t) ? blkIcon(t) : ''}${lbl}${ed ? '<i class="ti ti-chevron-down"></i>' : ''}</button>
    <div class="obx-text">${iconHTML(t.icon)}<div class="obx-tx"><span class="obx-name">${esc(t.name)}</span>${crumbHTML(t)}</div></div>
    <div class="obx-meta">${meetBadgeHTML(t.id)}${due}${mark}<span class="obx-viewers"></span></div>${prioHTML(t)}
    <div class="obx-who" title="${esc(['Owner: ' + nameOf(ownerOf(t)), ...(t.assigneeEmails || []).slice(1).map(e => 'Helper: ' + nameOf(e))].join('\n'))}">${avatarHTML(ownerOf(t), 'owner')}${(t.assigneeEmails || []).slice(1, 4).map(e => avatarHTML(e, 'help')).join('')}</div>`;
}
function bindRow(el) {
  el.addEventListener('click', e => {
    const id = el.dataset.id, t = find(id); if (!t) return;
    if (e.target.closest('.obx-more')) { openMore(id, e.target.closest('.obx-more')); return; }
    if (e.target.closest('.obx-crumb')) return;   // handled by the list: shows that piece in the tree
    if (e.target.closest('input')) return;
    if (e.target.closest('.obx-chip')) { if (canEdit(t)) openMenu(id, e.target.closest('.obx-chip')); return; }
    selectTask(id);                                     // one click: show its details + where it lives
    if (e.target.closest('.obx-text')) revealInTree(id, true);
  });
  el.addEventListener('dblclick', e => {                // double click the name: rename
    const id = el.dataset.id, t = find(id); if (!t || !canEdit(t)) return;
    if (e.target.closest('.obx-text') && !e.target.closest('.obx-crumb') && !e.target.closest('input')) { try { window.getSelection().removeAllRanges(); } catch (x) {} startRename(id, el); }
  });
  el.addEventListener('mouseenter', () => setFocus(el.dataset.id));
  el.addEventListener('mouseleave', () => { if (st.editing !== el.dataset.id) setFocus(''); });
}
function renderViewers() {
  const byTask = {};
  Object.values(st.presence).forEach(p => { if (p.focus && !isMeEmail(p.email)) (byTask[p.focus] = byTask[p.focus] || []).push(p.email); });
  st.rows.forEach((el, id) => {
    const v = el.querySelector('.obx-viewers'); if (!v) return;
    const list = byTask[id] || [], sig = list.join(',');
    if (v.dataset.sig === sig) return; v.dataset.sig = sig;
    v.innerHTML = list.map(e => avatarHTML(e, 'sm')).join('');
  });
}
function presOf(email) { const k = Object.keys(st.presence || {}).find(x => canonical(x) === canonical(email)); return k ? st.presence[k] : null; }
function presInfo(email) {
  let p = presOf(email); const now = Date.now();
  if (!p) { const ls = (st.lastSeen || {})[canonical(email)]; return { state: 'off', line: ls ? 'Last here ' + presAgo(ls) : 'Not here today', act: '' }; }
  let stt = p.state || 'active';
  if (isMeEmail(email)) { stt = PRES.state || presState(); p = Object.assign({}, p, { idle: Math.max(Number(p.idle) || 0, PRES.lastInput || 0), act: PRES.sentAct || p.act }); }
  // Ageing happens on our side too, so a frozen page still drifts to idle / away / AFK.
  const idle = p.idle ? now - p.idle : 0;
  if (['active', 'watch'].includes(stt) && idle >= 5 * 60e3) stt = idle >= 4 * 3600e3 ? 'afk' : idle >= 30 * 60e3 ? 'away' : 'idle';
  const quiet = idle >= 60e3 ? `no input for ${presDur(idle)}` : '';
  const live = ['drag', 'type', 'active'].includes(stt), raw = live ? String(p.act || '') : '';
  const doing = raw.startsWith('!'), act = raw.replace(/^!/, '');
  return { state: stt, line: PRES_TXT[stt] + (quiet && !live ? ' · ' + quiet : ''), act, doing: doing && !!act, ping: p.ping || 0, tid: (() => { const id = p.tid || (p.edit && p.edit.t) || ''; return live && id && find(id) ? id : ''; })() };
}
// "Moving TP1", "Set active: CRM", "Renaming Batch 3": a few words, never a sentence.
function shortAct(a) { a = String(a || '').replace(/^Set (\w+): /, '→ $1 · ').replace(/^Planning today: /, 'Planning · ').replace(/^Writing the description of /, 'Writing · ').replace(/^Writing in /, 'Writing · ').replace(/"/g, ''); return a.length > 22 ? a.slice(0, 21) + '…' : a; }
function offDur(mins) { const m = Math.max(1, Math.round(mins || 0)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); }
function presDur(ms) { const m = Math.round(ms / 60e3); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60 ? (m % 60) + 'm' : ''); }
const _pings = {};
function renderOnline(tick) {
  const box = byId('obx-online'); if (!box) return;
  applyPresRings();
  const l = byId('obx-online-l'); if (l && !l.hidden) l.hidden = true;
  const emails = st.people.map(p => p.email);
  Object.values(st.presence || {}).forEach(p => { if (!emails.some(e => canonical(e) === canonical(p.email))) emails.push(p.email); });
  const list = emails.map(e => ({ email: e, ...presInfo(e) })).sort((a, b) => (PRES_RANK[b.state] || 0) - (PRES_RANK[a.state] || 0));
  // Update each photo in place: rebuilding the row made every avatar replay its pop-in animation.
  const seen = new Set();
  list.forEach((p, i) => {
    const key = canonical(p.email); seen.add(key);
    let el = [...box.children].find(c => c.dataset.key === key);
    if (!el) { el = document.createElement('span'); el.dataset.key = key; el.dataset.email = p.email; el.innerHTML = '<span class="obx-pres-av"></span><i class="obx-pres-b ti"></i><span class="obx-pres-act"></span>'; box.appendChild(el); }
    // time off: a calm badge on the photo and how long until they're back (45m, 1h 20m, or "day")
    const off = offState(p.email), isOff = !!(off && off.kind === 'off');
    const cls = `obx-pres s-${isOff ? 'timeoff' : p.state}${p.doing && !isOff ? ' doing' : ''}${el.classList.contains('ping') ? ' ping' : ''}`;
    { let tm = el.querySelector('.obx-pres-tm'); if (!tm) { tm = document.createElement('span'); tm.className = 'obx-pres-tm'; el.appendChild(tm); }
      const t = isOff ? (off.full ? 'day' : offDur(off.mins)) : ''; if (tm.textContent !== t) tm.textContent = t;
      el.title = ''; }
    const jump = !isOff && p.tid && !isMeEmail(p.email) ? p.tid : '';
    if ((el.dataset.tid || '') !== jump) { if (jump) el.dataset.tid = jump; else delete el.dataset.tid; }
    if (el.className !== cls + (jump ? ' jump' : '')) el.className = cls + (jump ? ' jump' : '');
    const pr = st.profiles[key] || {}, phSig = (pr.custom || pr.photo || '').slice(-32) + '|' + nameOf(p.email);
    if (el.dataset.ph !== phSig) { el.dataset.ph = phSig; el.querySelector('.obx-pres-av').innerHTML = avatarHTML(p.email); }
    const bi = el.querySelector('.obx-pres-b'), bc = 'obx-pres-b ti ' + (isOff ? 'ti-beach' : (PRES_ICON[p.state] || ''));
    if (bi.className !== bc) bi.className = bc;
    bi.style.display = isOff || PRES_ICON[p.state] ? '' : 'none';
    const txt = p.doing && !isOff ? shortAct(p.act) : '';
    if ((bi.dataset.act || '') !== txt) bi.dataset.act = txt;
    { const mr = p.doing && txt ? Math.max(0, bi.offsetWidth - 12) + 'px' : '0px'; if (el.style.marginRight !== mr) el.style.marginRight = mr; }   // room for the tag, only while it shows
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
  });
  [...box.children].forEach(c => { if (!seen.has(c.dataset.key)) c.remove(); });
  // A ripple every time someone touches the page.
  list.forEach(p => {
    const k = canonical(p.email), prev = _pings[k]; _pings[k] = p.ping;
    if (prev !== undefined && p.ping > prev && !isMeEmail(k)) { const el = box.querySelector(`.obx-pres[data-email="${CSS.escape(p.email)}"]`); if (el) { el.classList.remove('ping'); void el.offsetWidth; el.classList.add('ping'); } }
  });
  paintPresCard();
}
// Hover card: who, what, for how long.
let _presHover = '';
function paintPresCard() {
  let c = byId('obx-pres-card');
  if (!_presHover) { if (c) c.classList.remove('on'); return; }
  const el = byId('obx-online') && byId('obx-online').querySelector(`.obx-pres[data-email="${CSS.escape(_presHover)}"]`); if (!el) return;
  if (!c) { c = document.createElement('div'); c.id = 'obx-pres-card'; document.body.appendChild(c); }
  const i = presInfo(_presHover);
  const off = offState(_presHover);
  const html = off && off.kind === 'off'
    ? `<b>${esc(nameOf(_presHover))}</b><span class="st s-timeoff"><i class="ti ti-beach"></i>Time off</span><span class="why">${esc(off.reason || off.legacy || 'No reason given')}</span>${off.full ? '<em>Off for the rest of today</em>' : `<em>Back at ${esc(t12(off.to))} · in ${esc(cdText(off.to))}</em>`}`
    : `<b>${esc(nameOf(_presHover))}</b><span class="st s-${i.state}"><i class="ti ${PRES_ICON[i.state] || 'ti-circle-off'}"></i>${esc(i.line)}</span>${off && off.kind === 'later' ? `<em>Time off later: ${esc(t12(off.from))} to ${esc(t12(off.to))}${off.reason ? ' · ' + esc(off.reason) : ''}</em>` : ''}${i.act ? `<em>${esc(i.act)}</em>` : ''}${i.tid && !isMeEmail(_presHover) ? `<span class="go"><i class="ti ti-arrow-right"></i>Click their photo to jump there</span>` : ''}`;
  if (c.innerHTML !== html) c.innerHTML = html;
  const r = el.getBoundingClientRect(); c.style.left = Math.min(r.left, window.innerWidth - 260) + 'px'; c.style.top = (r.bottom + 8) + 'px'; c.classList.add('on');
}
// Same live ring on the founders in Today's goals.
function applyPresRings() {
  document.querySelectorAll('#obx-people .obx-person').forEach(r => {
    const i = presInfo(r.dataset.email), v = i.state;
    if (r.dataset.pres !== v) r.dataset.pres = v;
    const t = nameOf(r.dataset.email) + ': ' + i.line + (i.act ? ' · ' + i.act : '');
    const av = r.querySelector('.obx-avatar, img, .av'); if (av && av.title !== t) av.title = t;
  });
}

// Time off, live: off now (with a "back in" countdown), off later today, or just back.
const toMin = x => { const m = String(x || '').match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
function offState(email) {
  const d = (st.today && st.today.day === todayStr() && st.today.people && st.today.people[canonical(email)]) || null;
  if (!d) return null;
  const wins = (d.off || []).filter(w => w.full || !w.from || !w.to || toMin(w.to) > toMin(w.from)), now = riyadhNow().min;   // a cancelled time off is an empty window
  for (const w of wins) {
    if (w.full) return { kind: 'off', full: true, reason: w.reason };
    const f = toMin(w.from) ?? 0, t = toMin(w.to) ?? 1440;
    if (now >= f && now < t) return { kind: 'off', mins: t - now, from: w.from, to: w.to, reason: w.reason };
  }
  let back = null, later = null;
  for (const w of wins) {
    const f = toMin(w.from) ?? 0, t = toMin(w.to) ?? 1440;
    if (now >= t && now - t < 5 && (!back || t > toMin(back.to))) back = w;   // "back" shows for 5 minutes only
    if (now < f && (!later || f < toMin(later.from))) later = w;
  }
  if (back) return { kind: 'back', to: back.to };
  if (later) return { kind: 'later', from: later.from, to: later.to, reason: later.reason };
  if (d.offNow) return { kind: 'off', full: /today/i.test(d.offNow), reason: '', legacy: d.offNow };
  return null;
}
// "I'm back": ends my running time off now. The log server cuts the sheet row and tells the team; the page shows it at once.
function markBackLocal() {
  const n = riyadhNow().min, hm = String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const ppl = (st.today && st.today.people) || {};
  Object.keys(ppl).filter(isMeEmail).forEach(e => { const d = ppl[e]; d.offNow = '';
    (d.off || []).forEach(w => { const f = toMin(w.from) ?? 0, t = toMin(w.to) ?? 1440; if (w.full || (n >= f && n < t)) { if (w.full) { w.full = false; w.from = '09:00'; } w.to = hm; } }); });
  const pb = byId('obx-people'); if (pb) pb.dataset.html = ''; renderToday(); scheduleRender();
}
document.addEventListener('click', async e => {
  const b = e.target && e.target.closest && e.target.closest('.obx-backbtn'); if (!b) return;
  e.preventDefault(); e.stopPropagation(); if (b.disabled) return;
  b.disabled = true; const was = b.innerHTML; b.textContent = 'Sending...';
  const r = typeof window.OBXImBack === 'function' ? await window.OBXImBack() : { status: 'error', message: 'Reload the page and try again.' };
  if (r && r.status === 'ok') { markBackLocal(); toast('Welcome back. Your time off ended at ' + t12(r.back_at || '') + '.'); }
  else { b.disabled = false; b.innerHTML = was; toast((r && r.message) || 'Could not end your time off.'); }
}, true);
// seconds left until a Riyadh clock time like '17:20', and the live countdown text: 44m 12s, 1h 05m 12s, 12s
// how long ago a Riyadh clock time was: just now, 1m ago, 4m ago
function agoText(hhmm) { const t = toMin(hhmm); if (t == null) return ''; const n = new Date(), now = ((n.getUTCHours() + 3) % 24) * 3600 + n.getUTCMinutes() * 60 + n.getUTCSeconds(), m = Math.floor(Math.max(0, now - t * 60) / 60); return m < 1 ? 'just now' : `${m}m ago`; }
// the same countdown, with the numbers bold and the h/m/s small, for the OFF pill
function cdHTML(hhmm) { return cdText(hhmm).replace(/(\d+)([hms])/g, '<b>$1</b><i>$2</i>'); }
function offPct(from, to) { const f = toMin(from), t = toMin(to); if (f == null || t == null || t <= f) return '100%'; const left = secsUntil(to), tot = (t - f) * 60; return Math.min(100, Math.max(0, (left / tot) * 100)).toFixed(2) + '%'; }   // how much time off is left: full when it starts, drains to empty as they come back
function secsUntil(hhmm) { const t = toMin(hhmm); if (t == null) return 0; const n = new Date(), now = ((n.getUTCHours() + 3) % 24) * 3600 + n.getUTCMinutes() * 60 + n.getUTCSeconds(); return Math.max(0, t * 60 - now); }
function cdText(hhmm) { const s = secsUntil(hhmm), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}h ${m}m ${x}s` : m ? `${m}m ${x}s` : `${x}s`; }   // no leading zeros, lower case
setInterval(() => {
  document.querySelectorAll('.obx-cd[data-to]').forEach(e => { if (e.classList.contains('obx-cdh')) { const h = cdHTML(e.dataset.to); if (e._h !== h) { e._h = h; e.innerHTML = h; } } else { const v = cdText(e.dataset.to); if (e.textContent !== v) e.textContent = v; } const bar = e.closest('.obx-offbar'); if (bar) bar.style.setProperty('--p', offPct(bar.dataset.from, e.dataset.to)); });
  document.querySelectorAll('.obx-ago[data-at]').forEach(e => { const v = agoText(e.dataset.at); if (e.textContent !== v) e.textContent = v; });
  if (document.querySelector('.obx-ago[data-at]') && [...document.querySelectorAll('.obx-ago[data-at]')].some(e => { const t = toMin(e.dataset.at), n = new Date(); return t != null && (((n.getUTCHours() + 3) % 24) * 60 + n.getUTCMinutes()) - t >= 5; })) { const pb = byId('obx-people'); if (pb) pb.dataset.html = ''; renderToday(); }   // after 5 minutes the label goes away
  if (_presHover) paintPresCard();
}, 1000);
const dur = m => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
// Times shown as 12-hour clock: '17:20' -> '5:20 PM'.
function t12(x) { const m = String(x || '').match(/(\d{1,2}):(\d{2})/); if (!m) return String(x || ''); let h = Number(m[1]); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${m[2]} ${ap}`; }
function offText(o) {
  if (!o) return '';
  if (o.kind === 'off') return o.full ? 'Off today' : `${dur(o.mins)} · ${t12(o.to)}`;
  if (o.kind === 'back') return `Back since ${t12(o.to)}`;
  return `Off ${t12(o.from)}-${t12(o.to)}`;
}

// Founders' log-in goals for today, synced to work hours (Sun-Thu, 9:00-17:00 Riyadh).
// Founder detail (click a founder in Today's goals): log, tasks and What Got Done as they write it.
function activityOf(p) { const ids = [p.email, ...(p.alt || [])]; let best = null; ids.forEach(e => { const a = st.activity[e]; if (a && (!best || ((a.updatedAt && a.updatedAt.seconds) || 0) > ((best.updatedAt && best.updatedAt.seconds) || 0))) best = a; }); return best; }
function agoTxt(ts) { const sec = ts && (ts.seconds || (Date.parse(ts) / 1000)); if (!sec) return ''; const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.floor(m / 60) + 'h ago'; }
const HEAD_LBL = { blocked: 'BLOCKED', active: 'ACTIVE', parked: 'PAUSED', plan: 'TODAY', tomorrow: 'TOMORROW', done: 'DONE' }; /* Today: a Done task shows how long it took (time on the clock while Active) instead of the word DONE */
function tookTxt(t) { const ms = actTotal(t); if (!(ms > 0)) return ''; const m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60), r = m % 60; return h ? (r ? h + 'h ' + r + 'm' : h + 'h') : m + 'm'; }
function headLbl(t, k) {
  if (k === 'review') return 'REVIEW';
  if (k === 'routine') { const r = repOf(t); return `<button type="button" class="obx-rtb ok" data-rt="done" title="Mark done for today">${r.time ? `<span class="tm">${esc(t12(r.time))}</span>` : ''}<i class="ti ti-check"></i></button>`; }
  if (k === 'rdone') return `<button type="button" class="obx-rtw" data-rt="done" title="Done today (click to undo)"><span class="obx-took"><i class="ti ti-circle-check-filled"></i>DONE</span></button>`;
  if (k === 'rskip') return `<button type="button" class="obx-rtb ok" data-rt="done" title="Mark done for today"><i class="ti ti-check"></i></button>`;
  if (k === 'done') { const x = tookTxt(t); if (x) return `<span class="obx-took" title="Took ${x} on the clock"><i class="ti ti-circle-check-filled"></i>${x}</span>`; } return HEAD_LBL[k] || ''; };
// One person's day, most important first: blocked, active, planned, pushed to tomorrow, done (struck through).
function dayItems(p, tday) {
  const act = activityOf(p), mine = [p.email, ...(p.alt || [])].some(e => isMeEmail(e));
  const chk = mine ? (st.plan.check || {}) : ((act && act.day === tday && act.check) || {});
  const order = { active: -1, review: -0.5, blocked: 0, parked: 1.5, routine: 1.8, plan: 2, tomorrow: 3, rskip: 3.9, done: 4, rdone: 4 };
  const pl = planOf(p, tday), has = new Set(pl.map(t => t.id)), who = [p.email, ...(p.alt || [])].map(canonical);
  // a task you own that is blocked always shows under your name, so its blocker has something to point at
  const gone = isMeEmail(p.email) ? new Set((st.plan && st.plan.removed) || []) : new Set();
  allTasks().forEach(t => { if (!has.has(t.id) && !t.archived && !isParent(t) && (!gone.has(t.id) || bucket(t.status) === 'active') && who.includes(canonical(ownerOf(t))) && (bucket(t.status) === 'active' || bk(t) === 'parked' || (bucket(t.status) === 'blocked' && hasBlock(t)) || (t.review && bucket(t.status) === 'todo') || routineOn(t, tday))) { pl.push(t); has.add(t.id); } });   // Paused shows too   // Active is today for everyone, even before they open the page
  // a task shows only under its owner: never a second copy under a helper, or under whoever blocked or solved it (the unblocker's row is drawn separately while it is blocked)
  return pl.filter(t => who.includes(canonical(ownerOf(t) || ''))).map(t => {
    const b = bucket(t.status), c = chk[t.id];
    if (taskType(t) === 'routine' && routineOn(t, tday)) { const o = occOf(t, tday); if (o === 'done') return { t, k: 'rdone' }; if (b !== 'active') return { t, k: 'routine' }; }   // a routine is To do, Active or Done today
    if (t.review && b === 'todo') return { t, k: 'review' };   // sent back for review: the owner's move
    const k = b === 'done' ? 'done' : b === 'blocked' ? 'blocked' : b === 'active' ? 'active' : bk(t) === 'parked' ? 'parked' : (c && c.level && c.level !== 'fully' ? 'tomorrow' : 'plan');
    return { t, k };
  }).sort((a, b) => order[a.k] - order[b.k]);
}
function planOf(p, tday) {
  if ([p.email, ...(p.alt || [])].some(e => isMeEmail(e)) && st.plan.day === tday) return planTasks();
  return [...new Set(dayIdsOf(p.email, tday))].map(find).filter(t => t && !isParent(t) && bucket(t.status) !== 'todo');   // To do is this week, not today
}
// ---- Shared days: every founder's today list lives in days/{email}, and anyone can change it -------------
// (moving a task from Rakan's day to yours writes both lists, so it can never sit in two days at once)
function dayIdsOf(email, tday) {
  tday = tday || todayStr();
  const k = canonical(email), d = (st.days || {})[k];
  if (isMeEmail(k) && st.plan.day === tday) return st.plan.ids.slice();
  if (d && d.day === tday) return (d.ids || []).slice();
  const p = st.people.find(x => x.email === k) || { email: k }, a = activityOf(p);
  return a && a.day === tday ? (a.today || []).slice() : [];
}
function writeDay(email, ids, quiet) {
  email = canonical(email);
  if (isMeEmail(email)) { // my own day is my plan
    const prev = st.plan.ids.slice();
    if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {}, removed: [] };
    const gone = prev.filter(x => !ids.includes(x));
    st.plan.ids = [...new Set(ids)];
    st.plan.removed = [...new Set([...(st.plan.removed || []).filter(x => !ids.includes(x)), ...gone])];
    savePlan(); return;
  }
  const prev = dayIdsOf(email);
  const data = { day: todayStr(), ids: [...new Set(ids)].slice(0, 40), by: st.me, updatedAt: serverTimestamp() };
  st.days = st.days || {}; st.days[email] = { ...data, updatedAt: null };
  if (!quiet && prev.join() !== data.ids.join()) record({ key: 'day:' + email, label: `${nameOf(email)}'s day`, undo: () => writeDay(email, prev, true), redo: () => writeDay(email, data.ids, true) });
  setDoc(doc(db, 'days', email), data).catch(e => { console.warn('[OBX] day', e.code || e); toast('Could not change their day: ' + (e.code || e.message)); });
  renderToday();
}
function daysWith(id, except) {
  const tday = todayStr();
  return st.people.filter(p => canonical(p.email) !== canonical(except || '') && dayIdsOf(p.email, tday).includes(id)).map(p => p.email);
}
// Put a task into one founder's day at a spot, and take it out of everyone else's.
function placeInDay(email, id, before) {
  email = canonical(email);
  daysWith(id, email).forEach(em => writeDay(em, dayIdsOf(em).filter(x => x !== id)));
  const ids = dayIdsOf(email).filter(x => x !== id), i = before ? ids.indexOf(before) : -1;
  if (i >= 0) ids.splice(i, 0, id); else ids.push(id);
  writeDay(email, ids);
}
// My own day changed by someone else (they moved a task in or out): take their version.
function syncMyDay() {
  if (!st.user || !st.plan) return;
  const d = (st.days || {})[canonical(st.me)];
  if (!d || d.day !== todayStr() || !d.by || isMeEmail(d.by)) return;
  if ((d.ids || []).join() === st.plan.ids.join()) return;
  const added = (d.ids || []).filter(x => !st.plan.ids.includes(x)).length;
  if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {}, removed: [] };
  const gone = st.plan.ids.filter(x => !(d.ids || []).includes(x));
  st.plan.ids = (d.ids || []).slice();
  st.plan.removed = [...new Set([...(st.plan.removed || []).filter(x => !st.plan.ids.includes(x)), ...gone])];
  UNDO.quiet++; try { savePlan(); } finally { UNDO.quiet--; }
  toast(`${nameOf(d.by)} ${added ? 'added a task to' : 'changed'} your day.`);
}
let _actSig = '';
function publishActivity() {
  if (!st.user || typeof state === 'undefined' || !Array.isArray(state.completed)) return;
  let name = ''; try { name = (JSON.parse(localStorage.getItem('offbox_auth_v1') || '{}').official) || ''; } catch (e) {}
  const planOk = st.plan.day === todayStr();
  const data = { today: planOk ? st.plan.ids.slice(0, 30) : [], check: planOk ? Object.fromEntries(Object.entries(st.plan.check).filter(([k]) => st.plan.ids.includes(k)).slice(0, 30).map(([k, v]) => [k, { level: String(v.level || ''), reason: String(v.reason || '').slice(0, 300) }])) : {},
    name: name || st.user.displayName || '', day: todayStr(), mode: (typeof mode !== 'undefined' ? String(mode) : ''), goal: String(state.goal || '').slice(0, 300),
    completed: state.completed.slice(0, 60).map(c => ({ text: String(c.text || '').slice(0, 200), project: String(c.projectCostCenter || ''), minutes: Number(c.hoursSpentMinutes) || 0 })) };
  const sig = JSON.stringify(data); if (sig === _actSig) return; _actSig = sig;
  setDoc(doc(db, 'activity', st.me), { ...data, updatedAt: serverTimestamp() }).catch(e => { _actSig = ''; console.warn('activity', e.code || e); });
}
/* the frequent triggers (the 2s clock, presence, activity, days) ask for one redraw per frame instead of one each:
   opening a task used to rebuild Today 4 to 5 times in a row */
let _rtRaf = 0, _prRaf = 0;
function renderTodaySoon() { if (!_rtRaf) _rtRaf = requestAnimationFrame(() => { _rtRaf = 0; renderToday(); }); }
function presenceSoon() { if (!_prRaf) _prRaf = requestAnimationFrame(() => { _prRaf = 0; renderOnline(); renderViewers(); renderToday(); }); }
function renderToday() {
  if (typeof moreDrag !== 'undefined' && moreDrag.on) { moreDrag.pending = true; return; }   // never redraw under a hand that is unrolling a list
  const box = byId('obx-people'); if (!box || !st.user || st.dd) return;
  const now = riyadhNow(), workday = WORK.days.includes(now.day);
  const data = (st.today && st.today.day === todayStr() && st.today.people) || {};
  const founders0 = blockOrder((st.people.length ? st.people : Object.keys(data).map(e => ({ email: e, name: data[e].name }))).slice().sort((a, b) => (isMeEmail(b.email) ? 1 : 0) - (isMeEmail(a.email) ? 1 : 0)));
  // order: you first, then whoever has work today, then people with nothing on today, then people off (time off / holiday) at the bottom; the blocker order holds inside each group
  const tier = p => { if (isMeEmail(p.email)) return 0; const o = offState(p.email); if (o) return 2; let n = 0; try { n = dayItems(p, todayStr()).length; } catch (e) {} return n ? 1 : 3; };
  const founders = founders0.map((p, i) => ({ p, i, k: tier(p) })).sort((a, b) => a.k - b.k || a.i - b.i).map(x => x.p);   // you first, then whoever is tied to the last person by a blocker
  // "Working on" = a task the founder set to Active themselves, today, after logging in today. Never inferred from Notion.
  const dayOf = dayOfTs; const _unused = ts => { try { const d = ts && (ts.toDate ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : typeof ts === 'string' ? new Date(ts) : null); return d ? FMT_DAY.format(d) : ''; } catch (e) { return ''; } };
  const tday = todayStr(), active = {}, activeAt = {};
  allTasks().forEach(t => {
    if (bucket(t.status) !== 'active' || !t.updatedBy || (dayOf(t.updatedAt) !== tday && !(t._pending && !t.updatedAt))) return;
    const by = canonical(String(t.updatedBy).toLowerCase());
    if (!(t.assigneeEmails || []).some(e => canonical(e) === by)) return;
    const at = t.updatedAt ? (t.updatedAt.seconds || Date.parse(t.updatedAt) / 1000 || 0) : Date.now() / 1000;
    if (!active[by] || at > activeAt[by]) { active[by] = t.name; activeAt[by] = at; }
  });
  let missing = 0, withGoal = 0;
  const shownIds = new Set(); founders.forEach(p => dayItems(p, tday).forEach(i => { if (i.k === 'blocked') shownIds.add(i.t.id); }));   // waiting tasks someone shows in Today
  const html = founders.map(p => {
    const rsent = allTasks().filter(t => t.review && bucket(t.status) === 'todo' && !t.archived && canonical(t.review.by) === canonical(p.email) && canonical(ownerOf(t)) !== canonical(p.email));
    let rappIn = false; const rapp = allTasks().filter(t => t.solved && t.solved.approved && t.solved.day === tday && bucket(t.status) === 'done' && canonical(t.solved.by) === canonical(p.email) && canonical(ownerOf(t)) !== canonical(p.email));   // approved today: theirs to celebrate
    const d = data[p.email] || {}, ub = unblockFor(p.email).filter(t => !(canonical(ownerOf(t)) === canonical(p.email) && !founders.some(q => canonical(q.email) !== canonical(p.email) && dayIdsOf(q.email, tday).includes(t.id))));   // blocked by yourself with nobody else on it: it shows as your waiting task instead
    const off = workday ? offState(p.email) : null;
    let goal;
    // Time off shows once, in the status pill at the top right; their tasks for the day stay where they are.
    if (!workday && !dayItems(p, tday).length) goal = '';   // weekend: no label, just their blockers or any task they planned
    else if (dayItems(p, tday).length) {
      // Every task of the day, stacked: blocked, active, planned, pushed to tomorrow, done (struck through).
      const items = dayItems(p, tday).filter(i => !ub.some(u => u.id === i.t.id)), chk = isMeEmail(p.email) ? st.plan.check : ((activityOf(p) || {}).check || {});
      const RAPP = t => `<li class="k-done k-rapp" data-id="${esc(t.id)}" title="${esc(t.name)}: approved"><i class="bar"></i><span class="tx">${esc(t.name)}</span><span class="obx-solved" title="${esc(t.solved.text || 'Approved')}">${avatarHTML(t.solved.by, 'obx-solav')}SOLVED</span><span class="kl">DONE</span></li>`;
      const ROW = ({ t, k }) => k === 'rapp' ? RAPP(t) : `<li class="k-${k}${taskType(t) === 'routine' ? ' ty-routine' : ''}${k === 'blocked' ? bkCls(t) : ''}" data-id="${esc(t.id)}" title="${esc((chk[t.id] && chk[t.id].reason) || '')}">${prioHTML(t)}<i class="bar"></i><span class="tx">${esc(t.name)}</span>${blkNote(t, k)}<span class="kl">${k === 'blocked' ? ringHTML(t) : ''}${k === 'blocked' ? (hasBlock(t) ? blkIcon(t) + esc(blkShort(t)) : '<span class="nob" title="Blocked, but nobody is set as its blocker">NO BLOCKER</span>') : headLbl(t, k)}</span></li>${solNote(t, k)}`;
      // three per state: each state shows its first 3 rows and a "+ N more" row that opens the rest (and closes them again)
      // each state shows 2 rows; the +N tab beside the 2nd row opens all (click) or a few at a time (drag it down)
      const SG = stateGroups(items); if (rapp.length) { const dg = SG.find(g => g.s === 'done'); const ex = rapp.map(t => ({ t, k: 'rapp' })); dg ? dg.items.push(...ex) : SG.push({ s: 'done', items: ex }); rappIn = true; }   // tasks approved today belong to the done group (one list, one tab)
      goal = `<ul class="obx-dlist">${SG.map(g => { const key = p.email + '|' + g.s, n = moreShown(key, g.items.length), hid = g.items.slice(n);
        return tuck(g.items.map((it, i) => ROW(it).replace('<li class="', i >= MORE_MIN ? `<li data-mg="${esc(key)}" data-mk="${esc(key)}" class="obx-xtra${i >= n ? ' obx-xh' : ''} ` : `<li data-mg="${esc(key)}" class="`)).join(''), g.items.length > MORE_MIN ? moreRow(key, g.s, hid.map(i => i.t), n >= g.items.length, g.items.length - n, g.items.length) : '', n); }).join('')}</ul>`;
      withGoal++;
    }
    else if (now.min < WORK.start) goal = '<div class="goal muted">Not started</div>';
    else if (off && off.kind === 'off') goal = '';
    else { goal = '<div class="goal missing">No tasks</div>'; missing++; }
    // One clear status pill: time off, logged out, logged in, or not in yet.
    const pillS = off && off.kind === 'off' ? `<span class="obx-st off" title="${esc((off.reason || 'Time off') + (off.full ? '' : ', back at ' + t12(off.to)))}">${off.full ? 'OFF TODAY' : `<span class="obx-offbar" data-from="${esc(off.from || '')}" style="--p:${offPct(off.from, off.to)}"><span class="obx-offtx"><b>OFF</b> <span class="obx-cd obx-cdh" data-to="${esc(off.to)}">${cdHTML(off.to)}</span></span></span>`}</span>`
      : d.loggedOut ? `<span class="obx-st out">OUT ${esc(t12(d.logoutAt))}</span>`
      : d.loginAt ? `<span class="obx-st in" title="Logged in at ${esc(t12(d.loginAt))}">${esc(t12(d.loginAt))}</span>`   // just the time, small: being in is the normal case
      : workday && now.min >= WORK.start ? '<span class="obx-st none">NOT IN</span>' : '';
    const tags = [d.blocker ? `<span class="obx-tag blk" title="${esc(d.blocker)}">BLOCKED</span>` : '',
      off && off.kind === 'back' ? `<span class="obx-tag backw" title="Back from time off"><i class="ti ti-arrow-back-up"></i><span class="obx-ago" data-at="${esc(off.to)}">${esc(agoText(off.to))}</span></span>` : off && off.kind === 'later' ? `<span class="obx-tag offg" title="${esc('Off ' + t12(off.from) + ' to ' + t12(off.to) + (off.reason ? ' · ' + off.reason : ''))}"><b>OFF</b> ${esc(t12(off.from))}</span>` : ''].join('');
    if (!d.loginAt || d.loggedOut) delete active[p.email];
    const doing = '';
    if (ub.length) {
      // one row per ask: the same reason on several tasks is ONE row with a count, naming everyone it holds up; solving it solves them all.
      // A waiting task nobody has in Today is named on the row itself, so the blocker always says what it is for.
      const grp = []; ub.forEach(t => { const k = String((t.block || {}).why || t.name).trim().toLowerCase(); const g = grp.find(x => x.k === k); g ? g.ts.push(t) : grp.push({ k, ts: [t] }); });
      const first = x => String(nameOf(x) || '').split(/\s+/)[0];
      const ukey = p.email + '|ub', un = moreShown(ukey, grp.length), grpS = grp, grpH = grp.slice(un);
      const rows = grpS.map(({ ts }, gi) => { const t = ts[0];
        const who = [...new Set(ts.map(x => first(blockedWho(x))).filter(Boolean))], lost = ts.filter(x => !shownIds.has(x.id)).map(x => x.name);
        const em = [who.length ? 'blocking ' + who.join(', ') : '', lost.length ? (lost.length > 1 ? lost.length + ' tasks' : lost[0]) : ''].filter(Boolean).join(' · ');
        return `<li data-mg="${esc(ukey)}"${gi >= MORE_MIN ? ` data-mk="${esc(ukey)}"` : ''} class="k-unblock${bkCls(t)}${gi >= MORE_MIN ? ' obx-xtra' + (gi >= un ? ' obx-xh' : '') : ''}" data-ub="${esc(t.id)}"${ts.length > 1 ? ` data-ubs="${esc(ts.map(x => x.id).join(' '))}"` : ''} title="${esc(ts.map(x => x.name + (first(blockedWho(x)) ? ' (' + first(blockedWho(x)) + ')' : '')).join('\n'))}"><i class="bar"></i><span class="tx">${esc((t.block || {}).why || t.name)}${ts.length > 1 ? `<b class="obx-x">×${ts.length}</b>` : ''}${em ? `<em> · ${esc(em)}</em>` : ''}</span><span class="kl">BLOCKER</span></li>`; }).join('');
      { const ubHTML = `<ul class="obx-dlist obx-ublist">${tuck(rows, grp.length > MORE_MIN ? moreRow(ukey, 'ub', grpH.flatMap(g => g.ts), un >= grp.length, grp.length - un, grp.length) : '', un)}</ul>`;
        if (/obx-dlist/.test(goal)) {   // active work stays on top: the "waiting on you" list goes right under the active rows
          const m = goal.match(/^<ul class="obx-dlist">([\s\S]*)<\/ul>$/), body = m ? m[1] : null, ak = esc(p.email + '|active');
          const cut = body == null ? -1 : (() => { const re = /<li data-mg="([^"]*)"/g; let x; while ((x = re.exec(body))) if (x[1] !== ak) return x.index; return -1; })();
          goal = body != null && body.indexOf(`data-mg="${ak}"`) >= 0 ? (cut < 0 ? goal + ubHTML : `<ul class="obx-dlist">${body.slice(0, cut)}</ul>` + ubHTML + `<ul class="obx-dlist">${body.slice(cut)}</ul>`) : ubHTML + goal;
        } else goal = ubHTML + (/missing|muted/.test(goal) && !/Weekend/.test(goal) ? '' : goal); }
    }
    if (rapp.length && !rappIn) {
      const rows = rapp.map(t => `<li class="k-done k-rapp" data-id="${esc(t.id)}" title="${esc(t.name)}: approved"><i class="bar"></i><span class="tx">${esc(t.name)}</span><span class="obx-solved" title="${esc(t.solved.text || 'Approved')}">${avatarHTML(t.solved.by, 'obx-solav')}SOLVED</span><span class="kl">DONE</span></li>`).join('');
      if (/<ul class="obx-dlist">/.test(goal || '')) goal = goal.replace(/(<ul class="obx-dlist">[\s\S]*?)(<\/ul>)/, (m0, a, b2) => a + rows + b2);
      else goal = (goal && /obx-dlist/.test(goal) ? goal : '') + `<ul class="obx-dlist">${rows}</ul>`;
    }
    if (rsent.length) {   // they did their part and sent it back: it stays in their day, still, until the owner approves
      const rows = rsent.map(t => `<li class="k-unblock k-rsent" data-ub="${esc(t.id)}" title="${esc(t.name)}: with ${esc(String(nameOf(ownerOf(t))).split(/\s+/)[0])} for review"><i class="bar"></i><span class="tx">${esc((t.block && (t.block || {}).why) || t.name)}<em> · ${esc(String(nameOf(ownerOf(t))).split(/\s+/)[0])} reviewing</em></span><span class="kl">IN REVIEW</span></li>`).join('');
      if (/obx-ublist/.test(goal || '')) goal = goal.replace('<ul class="obx-dlist obx-ublist">', '<ul class="obx-dlist obx-ublist">' + rows);
      else goal = `<ul class="obx-dlist obx-ublist">${rows}</ul>` + (/obx-dlist/.test(goal || '') ? goal : (/missing|muted/.test(goal || '') && !/Weekend/.test(goal || '') ? '' : (goal || '')));
    }
    if (goal) goal = goal.replace(/<li((?: data-m[gk]="[^"]*")*) class="/, (m0, a) => `<li${a} class="obx-lead `);   // the first task is the lead: two rows tall beside the photo, always on show
    const allP = [...ub.map(t => ({ t, k: 'unblock' })), ...rsent.map(t => ({ t, k: 'unblock' })), ...dayItems(p, tday).filter(i => !ub.some(u => u.id === i.t.id))];
    const canFold = allP.length > 1;   // one task (or none): nothing to fold, so no fold arrow
    const folded = canFold && new Set(LS.get('obx_pfold', [])).has(p.email);
    if (folded) {   // folded: their first task, plus one small line for each OTHER task (the first one is already shown)
      const all = allP;
      const first = all[0];
      goal = all.length ? `<ul class="obx-dlist obx-fold1"><li class="k-${first.k}${['blocked', 'unblock'].includes(first.k) ? bkCls(first.t) : ''}" data-id="${esc(first.t.id)}"><i class="bar"></i><span class="tx">${esc(first.k === 'unblock' ? ((first.t.block || {}).why || first.t.name) : first.t.name)}</span>${first.k === 'unblock' ? '' : blkNote(first.t, first.k)}<span class="kl">${first.k === 'unblock' ? 'BLOCKER' : first.k === 'blocked' ? (hasBlock(first.t) ? blkIcon(first.t) + esc(blkShort(first.t)) : '<span class="nob">NO BLOCKER</span>') : headLbl(first.t, first.k)}</span></li></ul><div class="obx-flines" data-ub="${esc(all.filter(i => i.k === 'unblock').map(i => i.t.id).join(' '))}" data-w="${esc(all.filter(i => i.k === 'blocked').map(i => i.t.id).join(' '))}" data-rv="${esc(all.filter(i => i.k === 'review').map(i => i.t.id).join(' '))}" title="${all.length - 1} more task${all.length === 2 ? '' : 's'} today">${all.slice(1).map(i => `<i class="k-${i.k}" title="${esc(i.t.name)}"></i>`).join('')}${all.length > 2 ? `<b>+${all.length - 1}</b>` : ''}</div>` : goal;
    }
    const act = activityOf(p), open = st.expanded.has(p.email) && st.justOpened !== p.email;
    const wgdN = act && act.day === tday ? (act.completed || []).length : 0;
    const nolog = workday && !d.loginAt && !(off && off.kind === 'off') && riyadhNow().min >= WORK.start;   // a workday, past 9 AM, and no Log In yet
    return `<div class="obx-person${open ? ' open' : ''}${off && off.kind === 'off' ? ' isoff' : ''}${nolog ? ' nolog' : ''}" data-email="${esc(p.email)}" data-sig="${esc([folded, st.expanded.has(p.email), [...st.expK].filter(k => k.startsWith(p.email + '|')).join(), d.loginAt, d.loggedOut, d.blocker, active[p.email], off && off.kind, wgdN, nolog, JSON.stringify(dayItems(p, tday).map(i => i.k + i.t.id)), ub.map(t => t.id).join(), blkSig([...ub, ...dayItems(p, tday).map(i => i.t)])].join('|'))}"${off && off.kind === 'off' ? ' data-off="1"' : ''}>
      ${avatarHTML(p.email)}<div class="obx-pbody"><div class="who">${canFold ? `<button type="button" class="obx-pfold${folded ? ' on' : ''}" title="${folded ? 'Show all their tasks' : 'Fold'}"><i class="ti ti-chevron-down"></i></button>` : '<span class="obx-pfold-sp"></span>'}<span class="nm">${esc(p.name)}</span>${tags}${pillS}</div>${off && off.kind === 'off' ? `<div class="obx-offwhy"><i class="ti ti-beach"></i><span title="${esc(off.reason || off.legacy || 'Time off')}">${esc(off.reason || off.legacy || 'Time off')}</span>${off.full ? '' : `<em>back ${esc(t12(off.to))}</em>`}${isMeEmail(p.email) ? '<button type="button" class="obx-backbtn" title="End your time off now"><i class="ti ti-arrow-back-up"></i>I\'m back</button>' : ''}</div>` : ''}${meetChipsHTML(p.email)}${goal}${doing}</div></div>`;
  }).join('');
  const prev = {}; [...box.children].forEach(c => { prev[c.dataset.email] = c.dataset.sig; });
  if (box.dataset.html !== html) {
    const hs = {}, fs = {}; [...box.children].forEach(c => { hs[c.dataset.email] = c.getBoundingClientRect().height; fs[c.dataset.email] = !!c.querySelector('.obx-pfold.on'); });
    box.innerHTML = html; box.dataset.html = html;
    // folding or opening a person glides their card to its new height instead of snapping
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) [...box.children].forEach(c => {
      const e = c.dataset.email, h0 = hs[e]; if (h0 == null || fs[e] === !!c.querySelector('.obx-pfold.on')) return;
      const h1 = c.getBoundingClientRect().height; if (Math.abs(h1 - h0) < 2) return;
      c.animate([{ height: h0 + 'px', overflow: 'hidden' }, { height: h1 + 'px', overflow: 'hidden' }], { duration: 260, easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)' });
      const g = c.querySelector('.obx-dlist, .obx-flines'); if (g) g.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' });
    }); paintFilter(); applyPresRings();
    box.querySelectorAll('.obx-dlist:not(.obx-ublist):not(.obx-fold1)').forEach(peopleListSortable);
    [...box.children].forEach(c => { if (prev[c.dataset.email] !== undefined && prev[c.dataset.email] !== c.dataset.sig && fs[c.dataset.email] === !!c.querySelector('.obx-pfold.on')) c.classList.add('changed'); });   // folding or opening someone is not news: no flash
    drawBlockLinks(); setTimeout(drawBlockLinks, 300);   /* only when Today changed: a resize watcher redraws the lines on size changes */
  }
  const pill = byId('obx-goal-count');
  pill.textContent = workday ? `${withGoal}/${founders.length}` : 'OFF';
  pill.classList.toggle('warn', missing > 0);
  pill.title = missing ? `${missing} without a goal yet` : 'Everyone has a goal';
}

// Live feedback: when someone else changes a task, flash it and show who did it.
function detectChanges(all) {
  all.forEach(t => {
    const sig = t.status + '|' + t.name, prev = st.seen.get(t.id);
    st.seen.set(t.id, sig);
    if (!st.ready || t._pending || prev === sig) return;
    const by = String(t.updatedBy || '').replace(/^agent:/, '');
    if (!by || isMeEmail(by)) return;
    const becameBlocked = bucket(t.status) === 'blocked' && (!prev || bucket(prev.split('|')[0]) !== 'blocked');
    if (becameBlocked) chime();
    requestAnimationFrame(() => {
      const el = st.rows.get(t.id); if (!el) return;
      el.classList.remove('flash', 'flash-red'); void el.offsetWidth;
      el.classList.add(becameBlocked ? 'flash-red' : 'flash');
      const person = st.people.find(p => p.email === canonical(by));
      const what = !prev ? 'ADDED' : prev.split('|')[0] !== t.status ? (bucket(t.status) === 'blocked' ? blockLabel(t) : bucket(t.status).toUpperCase()) : 'RENAMED';
      const tag = document.createElement('div'); tag.className = 'obx-by';
      tag.innerHTML = `${avatarHTML(by, 'sm')}${esc((person && person.name) || by.split('@')[0])} · ${esc(what)}`;
      el.appendChild(tag); setTimeout(() => tag.remove(), 2700);
    });
  });
  if (st.loaded.open && st.loaded.closed) st.ready = true;
}

// ---- writes ---------------------------------------------------------------------------------------
async function write(id, fields, dirtyFields, quiet) {
  if (!quiet) recordWrite(id, fields, dirtyFields);
  { const t = find(id), nm = t ? (fields.name || t.name) : 'a task';
    if (!UNDO.busy && !(Date.now() - (st._ddEndAt || 0) < 900)) {
      if (fields.status) emit({ tk: 1, i: 'ti-circle-check', c: COLOR[bucket(fields.status)] || '#43D9FF', v: 'marked', o: nm, to: LABEL[bucket(fields.status)] || fields.status });
      else if (fields.name) emit({ tk: 1, i: 'ti-cursor-text', c: '#A78BFA', v: 'renamed a task to', o: nm });
      else if (fields.assigneeEmails) { const ow = fields.assigneeEmails[0], was = t && ownerOf(t); emit(ow && was && canonical(ow) !== canonical(was) ? { tk: 1, i: 'ti-arrow-big-right-lines', c: '#FFDD43', v: 'handed', o: nm, to: '', te: canonical(ow) } : { tk: 1, i: 'ti-users', c: '#FFDD43', v: 'changed helpers on', o: nm }); }
      else if ('deadline' in fields) emit({ tk: 1, i: 'ti-calendar', c: '#43D9FF', v: 'moved the date of', o: nm, to: fields.deadline ? fields.deadline.slice(5).replace('-', '/') : 'no date' });
      else emit({ tk: 1, i: 'ti-pencil', c: '#43D9FF', v: 'edited', o: nm });
    } }
  { const t = find(id); if (t && !String(id).startsWith('tree')) Object.assign(t, fields); }   // show it right away; the saved copy follows
  { const t = find(id); markAction((fields.status ? 'Set ' + (LABEL[bucket(fields.status)] || fields.status).toLowerCase() + ': ' : fields.name ? 'Renamed: ' : fields.assigneeEmails ? 'Handed over: ' : 'Edited: ') + (t ? (fields.name || t.name) : '')); }
  try { await updateDoc(doc(db, 'tasks', id), dirtyFields.length ? { ...fields, updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: arrayUnion(...dirtyFields) } : { ...fields, updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true }); }
  catch (e) { toast('Not saved: ' + (e.code === 'permission-denied' ? 'not allowed' : (e.code || e.message)) + '. Try again.'); console.warn(e); }
}
function nextStatus(s) { const b = bucket(s); return b === 'todo' ? 'ACTIVE' : b === 'active' ? 'DONE' : b === 'done' ? 'TODO' : 'ACTIVE'; }
const rvMs = t => Math.max(0, Date.now() - ((t && t.review && Number(t.review.at)) || tsMs(t && t.updatedAt) || Date.now()));   // time in review, from when it was sent back
function hasBlock(t) { return !!(t && t.block && (t.block || {}).by && String((t.block || {}).why || '').trim()); }
function setStatus(t, status, el, force) {
  if (!status) { scheduleRender(); return; }   // e.g. a drop on "On review": that section only fills itself
  /* rule: the person named as the blocker cannot mark the task Done; they solve the blocker and the owner finishes it */
  if (t && status === 'DONE' && t.block && (t.block || {}).by && isMeEmail(canonical((t.block || {}).by)) && !isOwner(t)) {
    if (bucket(t.status) === 'blocked') { openSolveForm(t, 'TODO', el, null, { review: true }); return; }   // the blocker hands it back: Ready for review, the owner checks it
    toast('Only the owner can mark this Done. It is with them for review.'); scheduleRender(); return; }
  if (t && status === 'TODO' && bucket(t.status) === 'done' && t.solved && t.solved.approved && t.solved.by) write(t.id, { review: { by: t.solved.by, day: todayStr(), at: Date.now() }, solved: null }, [], true);   // undo an approval: back to Ready for review
  if (t && t.review && status !== 'TODO') {   // the owner moved it on: the review is over. Done = approved: the blocker gets the SOLVED reward
    const rb = t.review.by;
    write(t.id, status === 'DONE' && rb ? { review: null, solved: { text: 'Approved by ' + String(nameOf(ownerOf(t))).split(/\s+/)[0], by: canonical(rb), day: todayStr(), kind: 'Review', on: nameOf(ownerOf(t)), approved: true } } : { review: null }, [], true);
    if (status === 'DONE' && rb) toast('Approved. ' + String(nameOf(rb)).split(/\s+/)[0] + ' gets it as solved.'); }
  /* a routine in This week: Done ticks today's time, To do undoes today's tick (the routine keeps repeating) */
  if (t && taskType(t) === 'routine' && !force && ['DONE', 'TODO'].includes(status) && routineOn(t, todayStr())) {
    const o = occOf(t, todayStr());
    if (status === 'DONE') { if (bucket(t.status) === 'active') setStatus0(t, 'TODO', el, true);   /* stop its timer; the routine stays open for next time */
      if (o !== 'done') setOcc(t, todayStr(), 'done'); else scheduleRender(); return; }
    if (status === 'TODO' && o) { setOcc(t, todayStr(), null); return; }
  }
  if (t && (taskType(t) === 'milestone' ? ['ACTIVE', 'PARKED'] : taskType(t) === 'routine' ? ['PARKED'] : []).includes(status)) { toast(taskType(t) === 'milestone' ? 'A milestone has no timer: it is Upcoming, Now or Done.' : 'A routine is To do, Active or Done.'); scheduleRender(); return; }
  if (t && taskType(t) === 'routine' && status === 'ACTIVE' && occOf(t, todayStr())) setOcc(t, todayStr(), null);   /* started again: today is no longer done */
  return setStatus0(t, status, el, force);
}
function setStatus0(t, status, el, force) {
  // Parked is To do in Notion, with a flag here: the task keeps its time and sits under Parked
  if (status === 'PARKED') { if (!t) return; if (bucket(t.status) === 'active' && typeof tmCloseAct === 'function') { tmSave(t, { ...tmCloseAct(t, Date.now()), parked: true }); } else if (typeof tmSave === 'function') tmSave(t, { parked: true }); status = 'TODO'; force = true; if (bucket(t.status) === 'todo') { scheduleRender(); return; } }
  else if (t && t.parked && status !== 'TODO' || (t && t.parked && status === 'TODO' && !force)) { if (typeof tmSave === 'function') tmSave(t, { parked: false }); }
  if (!force && t && t.block && (t.block || {}).by && bucket(t.status) === 'blocked' && bucket(status) !== 'blocked' && !isMeEmail(canonical((t.block || {}).by))) { st._keepBlk = true; try { setStatus(t, status, el, true); } finally { st._keepBlk = false; } return; }   // the owner switches freely: no solving step, the blocker stays on record
  if (!force && t && t.block && (t.block || {}).by && bucket(t.status) === 'blocked' && bucket(status) !== 'blocked' && canEdit(t)) { openSolveForm(t, status, el); return; }   // solving a blocker: say how, it's logged as a comment
  if (!force && isParent(t) && status === 'DONE') {   // Done on a parent closes everything under it
    const all = [], walk = id => kidsOf(id).forEach(k => { walk(k.id); if (bucket(k.status) !== 'done' && !k.archived) all.push(k); }); walk(t.id);
    all.forEach(k => setStatus(k, 'DONE', null, true)); setStatus(t, 'DONE', el, true);
    toast(`Done: "${t.name}"` + (all.length ? ` and ${all.length} subtask${all.length > 1 ? 's' : ''} under it` : '')); return;
  }
  if (!force && isParent(t)) { toast(PARENT_MSG); scheduleRender(); return; }
  if (!force && bucket(status) === 'blocked' && canEdit(t) && !hasBlock(t)) { openBlockForm(t, status, el); return; }
  if (status === 'DONE' && canEdit(t) && st.plan && !st.plan.ids.includes(t.id)) { if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {} }; st.plan.ids.push(t.id); setTimeout(savePlan, 0); }
  if (!canEdit(t)) { toast('View only: you can only change tasks that are yours alone.'); scheduleRender(); return; }
  { const m = LS.get('obx_mystat', {}); m[t.id] = { s: status, at: Date.now() }; const ks = Object.keys(m); if (ks.length > 300) ks.sort((a, b) => m[a].at - m[b].at).slice(0, ks.length - 300).forEach(k => delete m[k]); LS.set('obx_mystat', m); }
  const closed = ['DONE', 'APPROVED', 'Cancelled'].includes(status);
  if (el) {
    const cls = status === 'DONE' ? 'just-done' : 'obx-bump';
    el.classList.remove('just-done', 'obx-bump'); void el.offsetWidth; el.classList.add(cls);
    if (typeof runScanEffect === 'function' && status === 'DONE') runScanEffect(el, '#39D98A');
  }
  if (typeof haptic === 'function') haptic(closed ? 24 : 10);
  const f = { status, open: !closed, closedDay: closed ? todayStr() : '' }, dirty = ['status'];
  if (st._solvedNote) f.solved = st._solvedNote;
  if (t.block && (t.block || {}).by && bucket(status) !== 'blocked' && !st._keepBlk) {   // unblocked: the person who was unblocking it steps off
    f.block = null;
    if (t.block.added) { const left = (t.assigneeEmails || []).filter(e => canonical(e) !== canonical((t.block || {}).by)); if (left.length) { f.assigneeEmails = left; f.assigneeNames = left.map(nameOf); dirty.push('assignee'); } }
  }
  if (bucket(status) !== 'blocked' && st.plan && st.plan.blk && st.plan.blk[t.id]) { delete st.plan.blk[t.id]; setTimeout(savePlan, 0); }
  write(t.id, f, dirty);
}
// Clicking anywhere else always ends typing a name: some lists catch the press for dragging, which kept the box open.
document.addEventListener('pointerdown', e => {
  const a = document.activeElement; if (!a || !a.matches || !a.matches('input.obx-tn-ren, input.obx-name-input, input.obx-tn-input, .obx-secadd input')) return;
  const t = e.target; if (t === a || (t.closest && (t.closest('#obx-pick') || (a.form && a.form.contains(t))))) return;
  a.blur();
}, true);
function startRename(id, el) {
  { const t0 = find(id); if (t0) { markAction('Renaming ' + t0.name); emit({ tk: 1, i: 'ti-cursor-text', c: '#A78BFA', v: 'renaming', o: t0.name }); } }
  { const t = find(id); if (!t || !canEdit(t)) return; }
  const t = find(id); if (!t || st.editing) return;
  st.editing = id; setFocus(id);
  const cell = el.querySelector('.obx-text');
  cell.innerHTML = `<input type="text" class="obx-name-input" maxlength="200" value="${esc(t.name)}">`;
  const inp = cell.querySelector('input'); inp.focus(); inp.select();
  let done = false;
  const finish = save => {
    if (done) return; done = true; st.editing = null; el.dataset.sig = '';
    const v = inp.value.trim();
    if (save && v && v !== t.name) write(id, { name: v }, ['name']);
    setFocus(''); render();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}
// task types (agreed Types board): work = a span (default), milestone = a moment (one day or a range, no timer), routine = repeats
const TASK_TYPES = ['work', 'milestone', 'routine'];
function taskType(t) { const v = String((t && t.type) || '').toLowerCase(); return TASK_TYPES.includes(v) ? v : 'work'; }
function msIsNow(t) { const d = todayStr(), a = String(t.start || t.deadline || '').slice(0, 10), b = String(t.deadline || t.start || '').slice(0, 10); return !!a && a <= d && d <= b; }
const DOW1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'], DOW3 = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const dnum = d => Math.floor(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 864e5), dstr = n => new Date(n * 864e5).toISOString().slice(0, 10);
function repOf(t) { const r = (t && t.rep) || {}; return { md: Math.min(31, Math.max(1, Number(r.md) || new Date(dnum(repStart(t)) * 864e5).getUTCDate() || 1)), n: Math.min(52, Math.max(1, Number(r.n) || 1)), u: ['d', 'm'].includes(r.u) ? r.u : 'w', days: Array.isArray(r.days) && r.days.length ? r.days.map(Number) : [new Date(dnum(repStart(t)) * 864e5).getUTCDay()], end: ['date', 'count'].includes(r.end) ? r.end : 'never', until: String(r.until || ''), count: Math.min(999, Math.max(1, Number(r.count) || 10)), time: /^\d{2}:\d{2}$/.test(r.time || '') ? r.time : '' }; }
function repStart(t) { return String((t && t.start) || startOf(t) || todayStr()).slice(0, 10); }
// the days (day numbers) in [from, to] a routine comes up on
function routineHits(t, from, to) {
  const r = repOf(t), s0 = dnum(repStart(t)), out = []; if (isNaN(s0)) return out;
  const last = r.end === 'date' && r.until ? Math.min(to, dnum(r.until)) : to, wk0 = s0 - new Date(s0 * 864e5).getUTCDay(); let cnt = 0;
  for (let d = s0; d <= last; d++) {
    const dt = new Date(d * 864e5), mdays = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate(), s0d = new Date(s0 * 864e5);
    const hit = r.u === 'm' ? (dt.getUTCDate() === Math.min(r.md, mdays) && ((dt.getUTCFullYear() - s0d.getUTCFullYear()) * 12 + dt.getUTCMonth() - s0d.getUTCMonth()) % r.n === 0) : r.u === 'd' ? (d - s0) % r.n === 0 : (r.days.includes(new Date(d * 864e5).getUTCDay()) && Math.floor((d - wk0) / 7) % r.n === 0);
    if (!hit) continue; cnt++; if (r.end === 'count' && cnt > r.count) break; if (d >= from) out.push(d);
  }
  return out;
}
const routineOn = (t, day) => taskType(t) === 'routine' && !['done', 'cancelled'].includes(bucket(t.status)) && routineHits(t, dnum(day), dnum(day)).length > 0;
const occOf = (t, day) => ((t && t.occ) || {})[day] || '';
function repText(t, short) { const r = repOf(t); let x;
  const ord = n => n + (n % 10 === 1 && n !== 11 ? 'ST' : n % 10 === 2 && n !== 12 ? 'ND' : n % 10 === 3 && n !== 13 ? 'RD' : 'TH');
  if (r.u === 'm') x = (r.n === 1 ? 'MONTHLY' : 'EVERY ' + r.n + ' MONTHS') + ' · ' + ord(r.md);
  else if (r.u === 'd') x = r.n === 1 ? 'EVERY DAY' : 'EVERY ' + r.n + ' DAYS';
  else { const ds = r.days.slice().sort((a, b) => a - b), wd = ds.join() === '0,1,2,3,4' ? 'SUN-THU' : ds.map(d => DOW3[d]).join(' '); x = (r.n === 1 ? 'EVERY ' : 'EVERY ' + r.n + ' WKS · ') + wd; }
  return short ? x : x + (r.time ? ' · ' + t12(r.time) : ''); }
function setOcc(t, day, v) { const o = { ...((t && t.occ) || {}) }; if (!v || o[day] === v) delete o[day]; else o[day] = v; write(t.id, { occ: o }, ['occ']); scheduleRender(); try { renderTodaySoon(); } catch (e) {} try { dayStripPaint(true); } catch (e) {} }
// what a task's status chip says, by its type
function typeLbl(t, b) { if (t && t.review && bucket(t.status) === 'todo') return isOwner(t) ? 'REVIEW' : 'IN REVIEW'; const ty = taskType(t); if (ty === 'milestone') return b === 'done' ? 'DONE' : b === 'backlog' ? 'BACKLOG' : msIsNow(t) ? 'NOW' : 'UPCOMING'; if (ty === 'routine' && !['done', 'backlog', 'cancelled'].includes(b)) return occOf(t, todayStr()) === 'done' ? 'DONE' : bucket(t.status) === 'active' ? 'ACTIVE' : 'TO DO'; return null; }
// the site's own date stepper (no browser date box): −W  −  Thu 17 Dec  +  +W
const dStep = (key, v) => { const lbl = v ? new Date(dnum(v) * 864e5).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).toUpperCase() : 'PICK A DAY';
  return `<span class="stp dt"><button type="button" data-ds="${key}" data-dd="-7" title="A week earlier">−W</button><button type="button" data-ds="${key}" data-dd="-1" title="A day earlier">−</button><b>${esc(lbl)}</b><button type="button" data-ds="${key}" data-dd="1" title="A day later">+</button><button type="button" data-ds="${key}" data-dd="7" title="A week later">+W</button></span>`; };
function setTaskType(t, nt, extra) {
  if (!TASK_TYPES.includes(nt)) return;
  const patch = { type: nt, ...(extra || {}) };
  if (nt !== 'work' && (nt === 'milestone' ? ['active', 'blocked'] : ['blocked']).includes(bucket(t.status))) patch.status = 'TODO';   // milestones have no timer; a routine can be Active
  if (nt === 'routine' && (!t.start || t.start > todayStr())) patch.start = todayStr();   // a routine counts from the day it became one (never a leftover future date)
  if (nt === 'routine' && !t.rep && !patch.rep) patch.rep = { n: 1, u: 'w', days: [new Date(dnum(todayStr()) * 864e5).getUTCDay()], end: 'never' };
  write(t.id, patch, Object.keys(patch));
  toast(nt === 'work' ? 'Now a work task' : nt === 'milestone' ? 'Now a milestone' : 'Now a routine');
}
// one icon per blocker type, used everywhere a blocker shows (Today, This week, the details pill, the block form, the menu)
const bkCls = t => (t && t.block && t.block.by) ? ' bk-' + blockKind(t) : '';
const blkIcon = t => `<i class="ti ${MENU_IC[blockKind(t)] || 'ti-hourglass-high'} obx-bki" aria-hidden="true"></i>`;
const blkShort = t => String(blockLabel(t)).replace(/^NEEDS /, '');   // the icon already says it; Today keeps the row for the task name
const MENU_IC = { TODO: 'ti-circle-dashed', ACTIVE: 'ti-player-play-filled', PARKED: 'ti-player-pause-filled', DONE: 'ti-circle-check-filled', Backlog: 'ti-archive', review: 'ti-eye', changes: 'ti-arrow-back-up', decision: 'ti-scale', dependency: 'ti-link', waiting: 'ti-hourglass-high' };   // one icon per status in the menu
function openMenu(id, anchor, blockOnly) {
  { const t = find(id); if (!t || !canEdit(t)) { scheduleRender(); return; } }
  closeMenu(true);
  let t = find(id); if (!t) return;
  // the person a task waits on gets only their part: hand it back for review. No statuses, types or trash on someone else's blocked task
  if (bucket(t.status) === 'blocked' && t.block && t.block.by && isMeEmail(canonical(t.block.by)) && !isOwner(t)) {
    const now = Date.now(), last = st._rvOpen || {};
    if (last.id === id && now - last.at < 500) { st._rvOpen = null; openSolveForm(t, 'TODO', anchor, null, { review: true }); return; }   // double click the status: straight to the review form
    st._rvOpen = { id, at: now };
    const m = document.createElement('div'); m.className = 'obx-menu obx-status-menu obx-rvmenu'; m.id = 'obx-menu';
    m.innerHTML = `<div class="obx-rvm-h"><i class="ti ${MENU_IC[blockKind(t)] || 'ti-lock'}"></i>${esc(nameOf(ownerOf(t)).split(/\s+/)[0])} is waiting on you</div>
      <button type="button" data-a="rv" class="obx-chip obx-mchip obx-rvm-b" style="--s:#43D9FF"><i class="ti ti-eye-check"></i>READY FOR REVIEW</button>
      <div class="obx-rvm-n">Tip: double click the status to skip this</div>`;
    document.body.appendChild(m);
    const r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 100, bottom: innerHeight / 3, top: innerHeight / 3 };
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
    m.style.top = (r.bottom + 4 + m.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - 4 - m.offsetHeight) : r.bottom + 4) + 'px';
    setFocus(id);
    m.onclick = e => { if (!e.target.closest('[data-a="rv"]')) return; const tt = find(id); closeMenu(true); if (tt) openSolveForm(tt, 'TODO', anchor, null, { review: true }); };
    setTimeout(() => { document.addEventListener('click', outside, true); document.addEventListener('keydown', menuKey, true); }, 0);
    return; }
  let pv = null, dr = null;   // the type being looked at (a preview: nothing is saved until a status is picked or SET AS ROUTINE is pressed) and its draft settings
  const m = document.createElement('div'); m.className = 'obx-menu'; m.id = 'obx-menu';
  m.classList.add('obx-status-menu');
  const cur = t.status;
  // one list of real status chips (same colours, textures and outlines as the cards); small actions at the bottom
  const it = (s, label, color, cls) => `<button type="button" data-s="${esc(s)}" class="obx-chip obx-mchip${cls ? ' ' + cls : ''}${s === cur ? ' cur' : ''}" style="--s:${color}">${MENU_IC[String(s).split('|').pop()] ? `<i class="ti ${MENU_IC[String(s).split('|').pop()]}"></i>` : ''}${esc(label)}</button>`;
  const blockers = BLOCK_KINDS.map(x => it(x.status + '|' + x.k, x.k === 'waiting' ? x.label.toUpperCase() : 'NEEDS ' + x.label.toUpperCase(), COLOR.blocked, (bucket(cur) === 'blocked' && blockKind(t) === x.k ? 'cur' : ''))).join('');
  const inToday = st.plan.ids.includes(id), canPlan = ['todo', 'active', 'blocked'].includes(bucket(t.status));
  const small = (t.notionUrl ? '<button type="button" data-a="notion" title="Open in Notion"><img src="notion-logo.png" alt="" width="12" height="12">Notion</button>' : '')
    + '<button type="button" data-a="trash" class="danger" title="Move to the trash (restorable)"><i class="ti ti-trash"></i>Trash</button>';
  // task menu: status on the left, the task's type on the side (Work by default, Milestone, Routine)
  const tcard = (k, l, ty) => `<button type="button" data-ty="${k}" class="obx-tycard ty-${k}${ty === k ? ' cur' : ''}" title="${l}"><i class="tyi"></i><span>${l}</span></button>`;
  const paint = () => {
    t = find(id) || t;
    const real = taskType(t); if (!pv) pv = real; const ty = pv, pr = ty !== real;
    const MS = pr ? dr.ms : { start: t.start || '', deadline: t.deadline || '' }, RP = pr ? dr.rep : repOf(t);
    const types = `<div class="obx-mtypes"><span class="obx-mth">TYPE</span>${[['work', 'WORK'], ['milestone', 'MILESTONE'], ['routine', 'ROUTINE']].map(([k, l]) => tcard(k, l, real).replace('class="obx-tycard', `class="obx-tycard${ty === k ? ' pv' : ''}`)).join('')}</div>`;
    const pvNote = pr ? `<div class="obx-pvnote"><i class="ti ti-eye"></i>PREVIEW · ${ty === 'routine' ? 'set it up, then press SET AS ROUTINE' : 'pick a status to switch'}</div>` : '';
    const cur2 = t.status, it2 = (s2, label, color, cls) => `<button type="button" data-s="${esc(s2)}" class="obx-chip obx-mchip${cls ? ' ' + cls : ''}${s2 === cur2 ? ' cur' : ''}" style="--s:${color}">${MENU_IC[String(s2).split('|').pop()] ? `<i class="ti ${MENU_IC[String(s2).split('|').pop()]}"></i>` : ''}${esc(label)}</button>`;
    let left;
    if (ty === 'milestone') {
      const now = msIsNow(MS), range = !!MS.start, b0 = pr ? '' : bucket(cur2);
      left = `<div class="obx-mlist">${(pr ? it2('DONE', 'DONE', COLOR.milestone).replace(' cur"', '"') : it2('DONE', 'DONE', COLOR.milestone)) + `<button type="button" data-s="TODO" class="obx-chip obx-mchip ms-open${now ? ' ms-now' : ''}${b0 !== 'done' && b0 !== 'backlog' ? ' cur' : ''}" style="--s:${COLOR.milestone}"><i class="ti ${now ? 'ti-flag-filled' : 'ti-flag'}"></i>${now ? 'NOW' : 'UPCOMING'}</button>` + (pr ? it2('Backlog', 'BACKLOG', COLOR.backlog).replace(' cur"', '"') : it2('Backlog', 'BACKLOG', COLOR.backlog))}</div>
        <div class="obx-mset"><div class="rh">WHEN</div><div class="seg"><button type="button" data-ms="day" class="${range ? '' : 'on'}">ONE DAY</button><button type="button" data-ms="range" class="${range ? 'on' : ''}">RANGE</button></div>
        <div class="rdates">${range ? `<label><span>FROM</span>${dStep('start', MS.start)}</label>` : ''}<label><span>${range ? 'TO' : 'ON'}</span>${dStep('deadline', MS.deadline)}</label></div>
        <div class="rnote">No timer, no hours: it marks a moment.</div></div>`;
    } else if (ty === 'routine') {
      const r = RP, tday = todayStr(), tt = pr ? { ...t, rep: RP, start: todayStr() } : t, due = !pr && routineHits(tt, dnum(tday), dnum(tday)).length > 0, oc = occOf(t, tday);
      left = `<div class="obx-mset obx-rtset">
        <div class="rh">EVERY</div><div class="rrow"><span class="stp"><button type="button" data-rn="-1">−</button><b>${r.n}</b><button type="button" data-rn="1">+</button></span><span class="seg"><button type="button" data-ru="d" class="${r.u === 'd' ? 'on' : ''}" title="${r.n > 1 ? 'Days' : 'Day'}">D</button><button type="button" data-ru="w" class="${r.u === 'w' ? 'on' : ''}" title="${r.n > 1 ? 'Weeks' : 'Week'}">W</button><button type="button" data-ru="m" class="${r.u === 'm' ? 'on' : ''}" title="${r.n > 1 ? 'Months' : 'Month'}">M</button></span></div>
        ${r.u === 'm' ? `<div class="rh">ON DAY</div><div class="rrow"><span class="stp"><button type="button" data-rmd="-1">−</button><b>${r.md}</b><button type="button" data-rmd="1">+</button></span><span class="rnote">${r.md > 28 ? 'short months: their last day' : 'of the month'}</span></div>` : ''}
        ${r.u === 'w' ? `<div class="rh">ON</div><div class="rdays">${DOW1.map((d, k) => `<button type="button" data-rd="${k}" class="${r.days.includes(k) ? 'on' : ''}${k >= 5 ? ' we' : ''}" title="${DOW3[k]}">${d}</button>`).join('')}</div>` : ''}
        <div class="rh">ENDS</div><div class="seg three"><button type="button" data-re="never" class="${r.end === 'never' ? 'on' : ''}">NEVER</button><button type="button" data-re="date" class="${r.end === 'date' ? 'on' : ''}">ON A DATE</button><button type="button" data-re="count" class="${r.end === 'count' ? 'on' : ''}">AFTER</button></div>
        ${r.end === 'date' ? `<div class="rdates"><label><span>LAST DAY</span>${dStep('until', r.until)}</label></div>` : r.end === 'count' ? `<div class="rrow"><span class="stp"><button type="button" data-rc="-1">−</button><b>${r.count}</b><button type="button" data-rc="1">+</button></span><span class="rnote">TIMES</span></div>` : ''}
        <div class="rh">TIME <em>optional</em>${r.time ? '<button type="button" class="rmtm" data-rtclr="1" title="No time">REMOVE</button>' : ''}</div><div class="rrow">${r.time ? `<span class="stp tm"><button type="button" data-rtm="-60" title="An hour earlier">−1H</button><button type="button" data-rtm="-15" title="15 minutes earlier">−</button><b>${esc(t12(r.time))}</b><button type="button" data-rtm="15" title="15 minutes later">+</button><button type="button" data-rtm="60" title="An hour later">+1H</button></span>` : '<button type="button" class="addtm" data-rtm="0"><i class="ti ti-clock-plus"></i>ADD A TIME</button>'}</div>
        ${pr ? `<div class="rnote">First time: ${(d => d ? fmtDay(dstr(d)) : 'none')(routineHits(tt, dnum(tday), dnum(tday) + 400)[0])}</div>` : `<div class="rh">TODAY</div>`}${pr ? '' : due ? `<div class="seg three"><button type="button" data-ro="TODO" class="td${oc !== 'done' && bucket(tt.status) !== 'active' ? ' on' : ''}">TO DO</button><button type="button" data-ro="ACTIVE" class="ac${oc !== 'done' && bucket(tt.status) === 'active' ? ' on' : ''}"><i class="ti ti-player-play-filled"></i>ACTIVE</button><button type="button" data-ro="DONE" class="ok${oc === 'done' ? ' on' : ''}"><i class="ti ti-check"></i>DONE</button></div>` : `<div class="rnote">Not on today. Next: ${(d => d ? fmtDay(dstr(d)) : 'none')(routineHits(tt, dnum(tday) + 1, dnum(tday) + 400)[0])}</div>`}
        <div class="rfoot">${pr ? '<button type="button" data-apply="routine" class="go"><i class="ti ti-repeat"></i>SET AS ROUTINE</button>' : '<button type="button" data-s="DONE" class="end">END ROUTINE</button>'}</div></div>`;
    } else left = `<div class="obx-mlist${pr ? ' pvlist' : ''}">${it2('DONE', 'DONE', COLOR.done) + it2('ACTIVE', 'ACTIVE', COLOR.active) + it2('PARKED', 'PAUSED', COLOR.parked) + blockers + it2('TODO', 'TO DO', COLOR.todo) + it2('Backlog', 'BACKLOG', COLOR.backlog)}</div>`;
    m.innerHTML = blockOnly ? `<div class="obx-mlist">${blockers}</div>` : `<div class="obx-mrow"><div class="obx-mcol">${pvNote}${left}<div class="obx-msmall">${small}</div></div>${types}</div>`;
    m.classList.toggle('has-types', !!types); m.classList.toggle('previewing', pr); m.dataset.ty = ty;
  };
  paint();
  let side = null, left0 = null;   // which side of the chip it opened on: it stays there while the content changes (no jumping)
  const place = () => {
    const r = anchor.isConnected ? anchor.getBoundingClientRect() : (side && side.r) || m.getBoundingClientRect(), H = window.innerHeight;
    if (!side) { m.style.maxHeight = ''; const below = H - r.bottom - 12, above = r.top - 12; side = { down: m.offsetHeight <= below || below >= above, r }; left0 = Math.min(Math.max(8, r.left), window.innerWidth - m.offsetWidth - 8); }
    m.style.left = Math.min(left0, window.innerWidth - m.offsetWidth - 8) + 'px';
    if (side.down) { m.style.bottom = ''; m.style.top = (side.r.bottom + 4) + 'px'; m.style.maxHeight = (H - side.r.bottom - 12) + 'px'; }
    else { m.style.top = ''; m.style.bottom = (H - side.r.top + 4) + 'px'; m.style.maxHeight = (side.r.top - 12) + 'px'; }
    m.style.overflowY = m.scrollHeight > m.clientHeight + 1 ? 'auto' : '';
  };
  const isPv = () => pv && pv !== taskType(t);
  const setRep = p => { t = find(id) || t; if (isPv()) { dr.rep = { ...dr.rep, ...p }; paint(); place(); return; } const r = repOf(t), n = { ...r, ...p }; delete n.x; write(id, { rep: { n: n.n, u: n.u, md: n.md, days: n.days, end: n.end, until: n.until || '', count: n.count, time: n.time || '' } }, ['rep']); paint(); place(); };
  m.addEventListener('change', e => { const x = e.target; t = find(id) || t;
    if (x.dataset.mf && isPv()) { dr.ms[x.dataset.mf] = x.value || ''; if (dr.ms.start && dr.ms.deadline && dr.ms.start > dr.ms.deadline) dr.ms.deadline = dr.ms.start; paint(); place(); return; }
    if (x.dataset.mf) { const v = x.value || ''; if (x.dataset.mf === 'start' && v && t.deadline && v > t.deadline) write(id, { start: v, deadline: v }, ['start', 'deadline']); else write(id, { [x.dataset.mf]: v }, [x.dataset.mf]); paint(); place(); scheduleRender(); }
    if (x.dataset.rf) setRep({ [x.dataset.rf]: x.value || '' });
  });
  document.body.appendChild(m);
  place();
  setFocus(id); if (typeof haptic === 'function') haptic(6);
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    t = find(id) || t;
    const el = st.rows.get(id);
    if (b.dataset.ty) { pv = b.dataset.ty; if (pv !== taskType(t)) dr = { ms: { start: '', deadline: t.deadline || '' }, rep: { ...repOf(t), days: t.rep ? repOf(t).days : [new Date(dnum(todayStr()) * 864e5).getUTCDay()] } }; paint(); place(); return; }   // looking only: nothing saved yet
    if (b.dataset.apply === 'routine') { setTaskType(t, 'routine', { rep: { ...dr.rep } }); pv = null; dr = null; paint(); place(); scheduleRender(); return; }
    if (b.dataset.ms && isPv()) { if (b.dataset.ms === 'day') dr.ms.start = ''; else if (!dr.ms.start) { dr.ms.start = dr.ms.deadline || todayStr(); dr.ms.deadline = dr.ms.deadline || dr.ms.start; } paint(); place(); return; }
    if (b.dataset.s && isPv()) {   // a status picked while previewing another type: switch to that type now, then set the status
      const nt = pv, ex = nt === 'milestone' ? { start: dr.ms.start || '', deadline: dr.ms.deadline || t.deadline || '' } : {};
      setTaskType(t, nt, ex); pv = null; dr = null; t = find(id) || t;
      if (b.dataset.s.includes('|')) { const [s2, k2] = b.dataset.s.split('|'); openBlockForm(t, s2, el, k2); }
      else if (b.dataset.s !== t.status) setStatus(t, b.dataset.s, el);
      scheduleRender(); closeMenu(); return; }
    if (b.dataset.ms) { if (b.dataset.ms === 'day' && t.start) write(id, { start: '' }, ['start']); if (b.dataset.ms === 'range' && !t.start) write(id, { start: t.deadline || todayStr(), deadline: t.deadline || todayStr() }, ['start', 'deadline']); paint(); place(); scheduleRender(); return; }
    if (b.dataset.rn) { setRep({ n: Math.min(52, Math.max(1, (isPv() ? dr.rep : repOf(t)).n + Number(b.dataset.rn))) }); return; }
    if (b.dataset.rmd) { setRep({ md: Math.min(31, Math.max(1, (isPv() ? dr.rep : (isPv() ? dr.rep : repOf(t))).md + Number(b.dataset.rmd))) }); return; }
    if (b.dataset.rc) { setRep({ count: Math.min(999, Math.max(1, (isPv() ? dr.rep : repOf(t)).count + Number(b.dataset.rc))) }); return; }
    if (b.dataset.ru) { setRep({ u: b.dataset.ru }); return; }
    if (b.dataset.rd) { const k = Number(b.dataset.rd), d0 = (isPv() ? dr.rep : repOf(t)).days, d1 = d0.includes(k) ? d0.filter(x => x !== k) : d0.concat(k).sort((a, c) => a - c); if (d1.length) setRep({ days: d1 }); return; }
    if (b.dataset.re) { setRep({ end: b.dataset.re, until: b.dataset.re === 'date' ? ((isPv() ? dr.rep : repOf(t)).until || dstr(dnum(todayStr()) + 28)) : (isPv() ? dr.rep : repOf(t)).until }); return; }
    if (b.dataset.ds) { const k = b.dataset.ds, base = k === 'until' ? ((isPv() ? dr.rep : repOf(t)).until || todayStr()) : ((isPv() ? dr.ms : t)[k] || (isPv() ? dr.ms : t).deadline || todayStr()), v = dstr(dnum(base) + Number(b.dataset.dd));
      if (k === 'until') { setRep({ until: v }); return; }
      if (isPv()) { dr.ms[k] = v; if (dr.ms.start && dr.ms.deadline && dr.ms.start > dr.ms.deadline) { if (k === 'start') dr.ms.deadline = v; else dr.ms.start = v; } paint(); place(); return; }
      const st0 = k === 'start' ? v : (t.start || ''), dl0 = k === 'deadline' ? v : (t.deadline || '');
      if (st0 && dl0 && st0 > dl0) write(id, { start: k === 'start' ? v : dl0, deadline: k === 'deadline' ? v : st0 }, ['start', 'deadline']); else write(id, { [k]: v }, [k]);
      paint(); place(); scheduleRender(); return; }
    if (b.dataset.rtm != null) { const cur0 = (isPv() ? dr.rep : repOf(t)).time, [h0, m0] = (cur0 || '09:00').split(':').map(Number), mins = ((cur0 ? h0 * 60 + m0 + Number(b.dataset.rtm) : 9 * 60) % 1440 + 1440) % 1440; setRep({ time: String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0') }); return; }
    if (b.dataset.rtclr) { setRep({ time: '' }); return; }
    if (b.dataset.ro) { setStatus(t, b.dataset.ro, null); setTimeout(() => { try { paint(); place(); } catch (e) {} }, 60); return; }
    if (b.dataset.s && b.dataset.s.includes('|')) { const [s2, k2] = b.dataset.s.split('|'); if (!(bucket(cur) === 'blocked' && blockKind(t) === k2)) openBlockForm(t, s2, el, k2); }
    else if (b.dataset.s && b.dataset.s !== cur) setStatus(t, b.dataset.s, el);
    if (b.dataset.a === 'today') { if (bucket(t.status) === 'todo') setStatus(t, 'ACTIVE', el); addToday(id); }
    if (b.dataset.a === 'notion') window.open(t.notionUrl, '_blank', 'noopener');
    if (b.dataset.a === 'trash') { if (isParent(t)) toast('It has subtasks: trash those first.'); else archiveTask(id); }
    if (b.dataset.a === 'untoday') removeToday(id);
    closeMenu();
  };
  setTimeout(() => { document.addEventListener('click', outside, true); document.addEventListener('keydown', menuKey, true); }, 0);
}
function menuKey(e) { if (e.key === 'Escape') { e.preventDefault(); closeMenu(); } }
// ⋯ menu: Open in Notion (everyone) and Cancel task (own tasks only).
function openMore(id, anchor) {
  const t = find(id); if (!t) return;
  closeMenu(true);
  const m = document.createElement('div'); m.className = 'obx-menu obx-more-menu'; m.id = 'obx-menu';
  m.innerHTML = (t.notionUrl ? '<button type="button" data-a="notion"><img src="notion-logo.png" alt="" width="16" height="16"><span>Open in Notion</span></button>' : '')
    + (canEdit(t) ? (t.notionUrl ? '<hr>' : '') + '<button type="button" data-a="cancel" class="danger"><i class="ti ti-circle-x"></i><span>Cancel task</span></button>' : '')
    || '<div class="obx-menu-h">Not in Notion yet</div>';
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = (r.bottom + 4 + m.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - m.offsetHeight - 4) : r.bottom + 4) + 'px';
  m.style.left = Math.min(Math.max(8, r.right - m.offsetWidth), window.innerWidth - m.offsetWidth - 8) + 'px';
  setFocus(id);
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'notion') window.open(t.notionUrl, '_blank', 'noopener');
    if (b.dataset.a === 'cancel') { setStatus(t, 'Cancelled', st.rows.get(id)); toast('Cancelled. It stays in Notion as Cancelled.'); }
    closeMenu();
  };
  setTimeout(() => { document.addEventListener('click', outside, true); document.addEventListener('keydown', menuKey, true); }, 0);
}
function outside(e) { if (!e.target.closest('#obx-menu')) closeMenu(); }
function closeMenu(instant) {
  const m = byId('obx-menu');
  if (m) { m.id = ''; if (instant) m.remove(); else { m.classList.add('closing'); setTimeout(() => m.remove(), 140); } }
  document.removeEventListener('click', outside, true); document.removeEventListener('keydown', menuKey, true); setFocus('');
  scheduleRender();   // a dismissed drop into Blocked glides back
}

// Pillar colours: Brand pink, Experiences yellow, Funding green, Infrastructure blue.
function pillarColor(n) {
  n = String(n || '').toLowerCase();
  if (/brand/.test(n)) return '#FF6B9D';
  if (/experien/.test(n)) return '#FFB800';
  if (/fund/.test(n)) return '#39D98A';
  if (/infra/.test(n)) return '#43D9FF';
  return '#E6E6E6';
}
// "Goes under" sticks: last pick on this device, else the objective of my newest task (works on any device).
function currentParent() {
  let o = st.objectives.find(x => x.id === st.lastParent);
  if (o || !st.objectives.length) return o;
  const ids = new Set(st.objectives.map(x => x.id));
  const mine = allTasks().filter(t => ids.has(t.parentId) && (t.createdBy === st.me || isMine(t)))
    .sort((a, b) => ((b.createdAt && b.createdAt.seconds) || 0) - ((a.createdAt && a.createdAt.seconds) || 0));
  if (mine.length) { setParent(mine[0].parentId, true); o = st.objectives.find(x => x.id === st.lastParent); }
  return o;
}
function setParent(id, quiet) {
  st.lastParent = id; LS.set('obx_last_parent_' + st.me, id); LS.set('obx_last_parent', id);
  if (!quiet) paintParents();
}
async function addTask() {
  const inp = byId('obx-new'); const name = inp.value.trim(); if (!name || !st.user) return;
  const parent = currentParent();
  if (!parent) { toast('Pick where the task goes first.'); openPicker(); return; }
  inp.value = '';
  if (!(await createTask({ name, parent, status: 'TODO' }))) inp.value = name;
}
// Creates a task (or an objective, when the parent is a pillar) under any parent. The sync pushes it to Notion.
// Task names always start with a capital letter (after an "OBJ: " prefix too)
function capName(v) { return String(v == null ? '' : v).replace(/^(\s*(?:OBJ:\s*)?)(\p{Ll})/u, (m, a, c) => a + c.toUpperCase()); }
async function createTask({ name, parent, status }) {
  name = capName(name);
  if (!st.user || !parent) return false;
  emit({ tk: 1, i: 'ti-square-plus', c: '#48FFA2', v: 'added', o: name, to: parent.name ? 'under ' + String(parent.name).replace(/^\s*OBJ\s*[:\-]\s*/i, '') : '' });
  const pid = parent.id || parent.notionId;   // the live layer's id; the sync finds the Notion page itself
  if (!pid) return false;
  const plevel = parent.level === undefined || parent.level === '' ? 1 : Number(parent.level);
  const level = plevel + 1;
  if (level === 1 && !/^\s*OBJ\s*[:\-]/i.test(name)) name = 'OBJ: ' + name;
  const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const closed = ['DONE', 'APPROVED', 'Cancelled'].includes(status);
  st.order = ['local_' + rnd, ...st.order]; LS.set('obx_order', st.order);
  st._lastNewId = 'local_' + rnd;
  { const nid = 'local_' + rnd, nm = name, stt = status || 'TODO', cl = ['DONE', 'APPROVED', 'Cancelled'].includes(stt);
    record({ label: `New task "${nm}"`, undo: () => write(nid, { status: 'Cancelled', open: false, closedDay: todayStr() }, ['status'], true), redo: () => write(nid, { status: stt, open: !cl, closedDay: cl ? todayStr() : '' }, ['status'], true) }); }
  if (typeof haptic === 'function') haptic(12);
  try {
    const w = setDoc(doc(db, 'tasks', 'local_' + rnd), {
      name: name.slice(0, 200), status: status || 'TODO', open: !closed, parentId: pid, parentName: parent.name,
      pillarName: plevel === 0 ? parent.name : (parent.pillarName || parent.pillar || ''),
      objectiveId: plevel === 1 ? pid : (parent.objectiveId || ''), level, assigneeEmails: [me ? me.email : st.me], assigneeNames: [me ? me.name : (st.user.displayName || '')],
      deadline: defaultDue(todayStr()), priority: '', source: 'panel', createdBy: st.me, createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: ['name', 'status', 'deadline'], notionId: null, closedDay: closed ? todayStr() : ''
    });
    w.catch(e => { toast('Not added: ' + (e.code || e.message)); console.warn(e); });
    return true;
  } catch (e) { toast('Not added: ' + (e.code || e.message)); console.warn(e); return false; }
}
// ---- Drop anywhere: one place decides what a drop means -------------------------------------------
function dropTarget(evt, loose) {
  const oe = evt.originalEvent, pt = oe && (oe.changedTouches ? oe.changedTouches[0] : oe);
  const z = pt && pt.clientX != null && document.elementFromPoint(pt.clientX, pt.clientY);
  if (!z || !z.closest) return null;
  const per = z.closest('#obx-people .obx-person'); if (per) return { kind: 'person', email: per.dataset.email };
  if (z.closest('.obx-zone[data-zone="blocker"]')) return { kind: 'blk' };
  if (z.closest('.obx-zone') || z.closest('#obx-check')) return { kind: 'today' };
  const sec = z.closest('.obx-sec'), rows = sec && sec.querySelector('.obx-sec-rows');
  if (rows && rows.dataset.sec) return { kind: 'sec', key: rows.dataset.sec };
  if (loose && z.closest('#obx-list')) return { kind: 'sec', key: 'todo' };
  return null;
}
function applyDrop(id, tg) {
  const t = find(id); if (!t || !tg) return;
  if (tg.kind === 'person') { handoff(t, tg.email); return; }
  if (tg.kind === 'blk') { if (canEdit(t) && !['done', 'hidden'].includes(bucket(t.status))) addBlocker(id); return; }
  if (tg.kind === 'today') {
    if (['backlog', 'todo'].includes(bucket(t.status))) { if (!canEdit(t)) { toast('Only the owner can plan this task.'); return; } setStatus(t, 'ACTIVE'); setTimeout(() => addToday(id), 0); return; }
    addToday(id); return;
  }
  if (tg.kind === 'sec') {
    if (tg.key === bucket(t.status)) return;
    if (!canEdit(t)) { toast('Only the owner can move this task.'); return; }
    const row = st.rows.get(id);
    if (tg.key === 'blocked') { setStatus(t, 'BLOCKED', row); scheduleRender(); return; }
    setStatus(t, SEC_STATUS[tg.key], row); scheduleRender();
    if (typeof haptic === 'function') haptic(16);
  }
}
// Hand a task to another founder: they become the owner (first assignee), the old owner stays on as a helper.
function handoff(t, email) {
  email = canonical(email);
  if (canonical(ownerOf(t)) === email) return;
  const emails = [email, ...(t.assigneeEmails || []).filter(e => canonical(e) !== email)].slice(0, 6);
  if (typeof haptic === 'function') haptic(20);
  write(t.id, { assigneeEmails: emails, assigneeNames: emails.map(nameOf) }, ['assignee']);
}
// ---- "+" in a This week section: name it, pick the objective, Enter -----------------------------
function openSecAdd(key) {
  document.querySelectorAll('.obx-secadd').forEach(f => f.remove());
  const slot = byId('obx-secadd-' + key); if (!slot) return;
  if (st.secClosed[key]) { st.secClosed[key] = false; LS.set('obx_sec_closed', st.secClosed); st.sections[key].sec.classList.remove('collapsed'); }
  const f = document.createElement('form'); f.className = 'obx-secadd'; f.autocomplete = 'off';
  const par = () => currentParent();
  const paintPar = () => { const o = par(), b = f.querySelector('.obx-pick-anchor'); b.querySelector('.lbl').textContent = o ? stripObj(o.name) : 'Pick objective'; b.classList.toggle('ph', !o); b.style.setProperty('--p', o ? pillarColor(o.pillar) : 'rgba(230,230,230,0.2)'); };
  f.innerHTML = `<input type="text" maxlength="200" placeholder="New ${esc((SECTIONS.find(x => x.key === key) || {}).title || '')} task, press Enter"><button type="button" class="obx-pick-anchor"><span class="lbl"></span><i class="ti ti-chevron-down"></i></button>`;
  slot.appendChild(f); paintPar();
  const inp = f.querySelector('input');
  f.querySelector('.obx-pick-anchor').onclick = ev => { ev.preventDefault(); openPicker(null, f.querySelector('.obx-pick-anchor'), () => { paintPar(); inp.focus(); }); };
  f.onsubmit = async ev => {
    ev.preventDefault(); const name = inp.value.trim(); if (!name) return;
    const o = par(); if (!o) { openPicker(null, f.querySelector('.obx-pick-anchor'), () => { paintPar(); inp.focus(); }); return; }
    inp.value = '';
    // a blocker always names who it waits on: a task added under Blocked starts as To do and the Block form opens for it
    const status = key === 'blocked' ? 'TODO' : SEC_STATUS[key] || 'TODO';
    if (!(await createTask({ name, parent: o, status }))) { inp.value = name; return; }
    if (key === 'blocked') { const nid = st._lastNewId; setTimeout(() => { const t = find(nid); if (t) openBlockForm(t, 'BLOCKED', null); }, 350); }
  };
  inp.onkeydown = ev => { if (ev.key === 'Escape') f.remove(); };
  inp.onblur = () => setTimeout(() => {
    if (byId('obx-pick') || document.activeElement === inp || f.contains(document.activeElement)) return;   // still choosing where it goes
    if (!inp.value.trim()) { f.remove(); return; }
    if (par()) { f.requestSubmit ? f.requestSubmit() : f.onsubmit(new Event('submit')); setTimeout(() => { if (!inp.value.trim()) f.remove(); }, 0); }   // clicking away saves it, same as Enter
  }, 200);
  if (!par()) openPicker(null, f.querySelector('.obx-pick-anchor'), () => { paintPar(); inp.focus(); });
  else inp.focus();
}
function paintParents() {
  const btn = byId('obx-parent'); if (!btn) return;
  const o = currentParent();
  btn.querySelector('.lbl').textContent = o ? o.name : 'Goes under...';
  btn.querySelector('.lbl').classList.toggle('ph', !o);
  btn.querySelector('small').textContent = o ? (o.pillar || '') : '';
  btn.style.setProperty('--p', o ? pillarColor(o.pillar) : 'rgba(230,230,230,0.1)');
  btn.classList.toggle('set', !!o);
}
function openPicker(e, anchor, onChoose) {
  if (e && e.preventDefault) e.preventDefault();
  const old = byId('obx-pick'); if (old) { closePicker(); return; }
  if (typeof haptic === 'function') haptic(6);
  const btn = anchor || byId('obx-parent'); btn.classList.add('open');
  const p = document.createElement('div'); p.className = 'obx-pick'; p.id = 'obx-pick';
  p.innerHTML = '<input type="text" placeholder="Search objectives" autocomplete="off"><div class="obx-pick-list"></div>';
  document.body.appendChild(p);
  const r = btn.getBoundingClientRect();
  p.style.left = Math.min(r.left, window.innerWidth - 300) + 'px'; p.style.width = Math.max(r.width, 280) + 'px';
  const below = window.innerHeight - r.bottom;
  if (below > 260) p.style.top = (r.bottom + 4) + 'px'; else p.style.bottom = (window.innerHeight - r.top + 4) + 'px';
  const inp = p.querySelector('input'), list = p.querySelector('.obx-pick-list');
  let hi = 0, items = [];
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    items = st.objectives.filter(o => !q || (o.name + ' ' + (o.pillar || '')).toLowerCase().includes(q));
    if (hi >= items.length) hi = 0;
    let last = null, html = '';
    items.forEach((o, i) => {
      const c = pillarColor(o.pillar);
      if (o.pillar !== last) { html += `<div class="obx-pick-group" style="--p:${c}"><i></i>${esc(o.pillar || 'Other')}</div>`; last = o.pillar; }
      html += `<button type="button" class="obx-pick-item${i === hi ? ' hi' : ''}${o.id === st.lastParent ? ' sel' : ''}" style="--p:${c}" data-i="${i}">${esc(o.name)}${o.id === st.lastParent ? '<i class="ti ti-check"></i>' : ''}</button>`;
    });
    list.innerHTML = html || '<div class="obx-pick-empty">NO MATCH</div>';
    const h = list.querySelector('.hi'); if (h) h.scrollIntoView({ block: 'nearest' });
  };
  const choose = i => { const o = items[i]; if (!o) return; setParent(o.id); closePicker(); if (onChoose) onChoose(o); else byId('obx-new').focus(); };
  list.onclick = ev => { const b = ev.target.closest('.obx-pick-item'); if (b) choose(Number(b.dataset.i)); };
  inp.oninput = () => { hi = 0; draw(); };
  inp.onkeydown = ev => {
    if (ev.key === 'ArrowDown') { hi = Math.min(items.length - 1, hi + 1); draw(); ev.preventDefault(); }
    if (ev.key === 'ArrowUp') { hi = Math.max(0, hi - 1); draw(); ev.preventDefault(); }
    if (ev.key === 'Enter') { choose(hi); ev.preventDefault(); }
    if (ev.key === 'Escape') closePicker();
  };
  draw(); inp.focus();
  setTimeout(() => document.addEventListener('mousedown', pickOutside, true), 0);
}
function pickOutside(e) { if (!e.target.closest('#obx-pick') && !e.target.closest('#obx-parent') && !e.target.closest('.obx-pick-anchor')) closePicker(); }
function closePicker() { const p = byId('obx-pick'); if (p) { p.id = ''; p.classList.add('closing'); setTimeout(() => p.remove(), 140); } document.querySelectorAll('#obx-parent, .obx-pick-anchor').forEach(b => b.classList.remove('open')); document.removeEventListener('mousedown', pickOutside, true); }

// ---- What got done: done tasks drop in by themselves; reopening takes them out ---------------------
function dayOfTs(ts) { try { const d = ts && (ts.toDate ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : typeof ts === 'string' ? new Date(ts) : null); return d ? FMT_DAY.format(d) : ''; } catch (e) { return ''; } }
// Old bug: finished tasks were copied into What Got Done. Take those copies out once; extras are typed by hand only.
function cleanOldWgd() {
  if (typeof state === 'undefined' || !Array.isArray(state.completed)) return;
  const key = 'obx_wgd_' + todayStr(), added = LS.get(key, null); if (!added || added.__cleaned) return;
  const texts = new Set(Object.values(added).map(x => String(x).trim().toLowerCase()));
  const before = state.completed.length;
  state.completed = state.completed.filter(c => !texts.has(String(c.text || '').trim().toLowerCase()));
  LS.set(key, { __cleaned: true });
  if (state.completed.length !== before) { try { renderCompletedList(); refreshCombo(); updateCard('completed', allTasksComplete()); updateTotalHoursDisplay(); updateSubmitState(); saveDraft(); } catch (e) {} }
}
// My Today list follows what I actually do: tasks I finish today or set Active today join it by themselves
// (unless I dragged them out), so Today's goals and my Goal check always show the same list.
function autoPlan() {
  if (!st.user) return;
  const tday = todayStr();
  if (st.plan.day !== tday) st.plan = { day: tday, ids: [], check: {}, removed: [] };
  const removed = new Set(st.plan.removed || []), me = new Set(st.myEmails.map(e => String(e).toLowerCase()));
  let changed = false;
  allTasks().forEach(t => {
    if (!isOwner(t) || st.plan.ids.includes(t.id) || (removed.has(t.id) && bucket(t.status) !== 'active')) return;   /* an Active task is always in today, even if it was taken out before */
    if (removed.has(t.id)) { st.plan.removed = (st.plan.removed || []).filter(x => x !== t.id); changed = true; }
    const b = bucket(t.status), byMe = me.has(String(t.updatedBy || '').toLowerCase());
    // Active means today: anything of yours still Active (or blocked) carries into today, even if it was set yesterday
    if (isParent(t)) return;
    if ((b === 'done' && t.closedDay === tday) || b === 'active' || (b === 'blocked' && byMe && dayOfTs(t.updatedAt) === tday)) { st.plan.ids.push(t.id); changed = true; }
  });
  if (changed) { UNDO.quiet++; try { savePlan(); } finally { UNDO.quiet--; } }
}
function syncWhatGotDone() {
  const all = (() => { const m = new Map(st.open); st.closedToday.forEach((v, k) => m.set(k, v)); return [...m.values()]; })();
  if (typeof state === 'undefined' || !Array.isArray(state.completed)) return;
  const day = todayStr(), key = 'obx_wgd_' + day, added = LS.get(key, {});
  let changed = false;
  all.filter(isMine).forEach(t => {
    const isDone = bucket(t.status) === 'done' && t.closedDay === day;
    const has = Object.prototype.hasOwnProperty.call(added, t.id);
    if (isDone && !has) {
      const text = t.name.trim();
      if (!state.completed.some(c => (c.text || '').trim().toLowerCase() === text.toLowerCase())) { state.completed.push({ text, projectCostCenter: null, hoursSpentMinutes: null }); changed = true; }
      added[t.id] = text;
    } else if (!isDone && has) {
      const text = added[t.id], i = state.completed.findIndex(c => (c.text || '').trim() === text);
      if (i >= 0 && !state.completed[i].hoursSpentMinutes && !state.completed[i].projectCostCenter) { state.completed.splice(i, 1); changed = true; }
      delete added[t.id];
    }
  });
  LS.set(key, added);
  if (changed) { try { renderCompletedList(); refreshCombo(); updateCard('completed', allTasksComplete()); updateTotalHoursDisplay(); updateSubmitState(); } catch (e) {} }
}

// ---- small helpers -------------------------------------------------------------------------------
function paintMe() {
  const el = byId('obx-me'); if (!el) return;
  if (!st.user) { el.innerHTML = '<i class="ti ti-user"></i>'; return; }
  const pr = st.profiles[st.me] || {}, photo = pr.custom || pr.photo || st.myPhoto || st.user.photoURL;
  el.innerHTML = (photo ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">` : esc((st.user.displayName || st.me)[0].toUpperCase())) + '<span class="obx-me-edit"><i class="ti ti-camera"></i></span>';
  el.title = 'Change your picture';
}
// ---- Custom profile picture: pick an image, crop it square, shrink it, save it on your profile -------------
function initAvatarEdit() {
  const el = byId('obx-me'); if (!el || el._pfp) return; el._pfp = true;
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true; document.body.appendChild(inp);
  el.style.cursor = 'pointer';
  el.addEventListener('click', e => {
    if (!st.user) return;
    e.stopPropagation();
    const old = byId('obx-pfp-menu'); if (old) { old.remove(); return; }
    const has = !!(st.profiles[st.me] || {}).custom;
    const m = document.createElement('div'); m.id = 'obx-pfp-menu';
    m.innerHTML = `<button type="button" data-a="up"><i class="ti ti-upload"></i>Upload a picture</button>${has ? '<button type="button" data-a="g"><i class="ti ti-brand-google"></i>Use my Google picture</button>' : ''}`;
    document.body.appendChild(m);
    const r = el.getBoundingClientRect(); m.style.left = r.left + 'px'; m.style.top = (r.bottom + 6) + 'px';
    m.addEventListener('click', ev => {
      const b = ev.target.closest('button'); if (!b) return; m.remove();
      if (b.dataset.a === 'up') inp.click();
      else saveCustomPhoto('');
    });
    setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!ev.target.closest('#obx-pfp-menu')) { m.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
  });
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; inp.value = ''; if (!f) return;
    if (!/^image\//.test(f.type)) { toast('Pick an image file.'); return; }
    try { saveCustomPhoto(await squareThumb(f, 160)); } catch (e) { toast('Could not read that image.'); }
  });
}
function squareThumb(file, size) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.fillStyle = '#000'; g.fillRect(0, 0, size, size);   // transparent PNGs sit on black
      g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      let q = 0.85, out = c.toDataURL('image/jpeg', q); while (out.length > 60000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
      res(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
}
function saveCustomPhoto(dataUrl) {
  emit({ i: 'ti-camera', c: '#FF4483', v: 'changed their picture', o: '' });
  st.profiles[st.me] = { ...(st.profiles[st.me] || {}), custom: dataUrl };
  paintMe(); scheduleRender(); renderToday(); const o = byId('obx-online'); if (o) o.dataset.sig = ''; renderOnline();
  setDoc(doc(db, 'profiles', st.me), { custom: dataUrl, updatedAt: serverTimestamp() }, { merge: true })
    .then(() => toast(dataUrl ? 'Picture updated for everyone.' : 'Back to your Google picture.'))
    .catch(e => toast('Could not save the picture: ' + (e.code || e.message)));
}
function paintFoot() {
  const f = byId('obx-foot'), txt = byId('obx-foot-txt'); if (!f || !txt) return;
  let cls = '', msg = 'Connecting';
  if (!st.user) msg = 'Signed out';
  else if (!navigator.onLine) { cls = 'off'; msg = 'Offline. Changes are kept and sent when you are back'; }
  else if (!st.fromCache || (st.loaded && st.loaded.open)) {   /* live once the open tasks came from the server (a side listener still on its cache no longer shows Connecting) */
    cls = 'live'; msg = 'Live';
    const s = st.sync;
    if (s && s.lastTick) {
      const secs = Math.max(0, Math.round((Date.now() - new Date(s.lastTick).getTime()) / 1000));
      msg += s.lastError ? ' · Notion sync retrying' : ' · Notion ' + (secs < 90 ? secs + 's' : Math.round(secs / 60) + 'm') + ' ago';
    }
  }
  f.className = 'obx-foot ' + cls; txt.textContent = msg;
}
function toast(msg) { obxToast(msg); }
// ---- the message bar at the bottom: coloured by what happened, with an icon, a little animation and a Copy button
// (Copy puts the message + version + time + page + who into the clipboard, ready to send to Abdullah) ----
const TOASTS = { box: null };
function toastKind(m) {
  m = String(m || '').toLowerCase();
  if (/updating|new version|newest version/.test(m)) return 'update';
  if (/not saved|not allowed|could not|couldn't|cannot|can't|failed|error|denied|not found|wrong|missing|not ticked|not sent/.test(m)) return 'err';
  if (/saved|copied|added|done|deleted|sent|moved|created|updated|restored|ticked|voted|decided|back\b|logged/.test(m)) return 'ok';
  if (/wait|careful|make the window|only|first/.test(m)) return 'warn';
  return 'info';
}
function obxToast(msg, o = {}) {
  const kind = o.kind || toastKind(msg), ICONS = { err: 'ti-alert-triangle', ok: 'ti-circle-check', update: 'ti-refresh', warn: 'ti-alert-circle', info: 'ti-info-circle' };
  if (!TOASTS.box) { TOASTS.box = document.createElement('div'); TOASTS.box.id = 'obx-toasts'; document.body.appendChild(TOASTS.box); }
  const box = TOASTS.box, same = [...box.children].find(x => x.dataset.msg === String(msg) && !x.classList.contains('out'));
  if (same) { same.classList.remove('bump'); void same.offsetWidth; same.classList.add('bump'); clearTimeout(same._t); same._t = setTimeout(() => toastOut(same), same._ms); return same; }
  const el = document.createElement('div'), ms = o.ms || (kind === 'err' ? 9000 : kind === 'update' ? 2600 : 4200);
  el.className = 'obx-toast k-' + kind; el.dataset.msg = String(msg); el._ms = ms; el.style.setProperty('--ms', ms + 'ms');
  const ver = kind === 'update' && o.to ? `<span class="ver"><b>v${esc(o.from || PANEL_V)}</b><i class="ti ti-arrow-right"></i><b class="to">v${esc(o.to)}</b></span>` : '';
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const keys = `<kbd>${mac ? '⌘' : 'Ctrl'}</kbd><kbd>⇧</kbd><kbd>R</kbd>`;
  const hint = (o.refresh || kind === 'err') ? `<span class="rf">${kind === 'err' ? `Stuck? ${keys} · again? <i class="ti ti-copy"></i> send to Abdullah` : `Refresh: ${keys}`}</span>` : '';
  const act = o.action ? `<button type="button" class="act">${esc(o.action.label)}</button>` : '';
  el.innerHTML = `<i class="ti ${ICONS[kind]} ic"></i><div class="tx">${esc(msg)}${ver}${hint}</div>${act}`
    + `<button type="button" class="cp" title="Copy this message to send it"><i class="ti ti-copy"></i></button><button type="button" class="x" title="Close"><i class="ti ti-x"></i></button><i class="bar"></i>`;
  el.querySelector('.x').onclick = () => toastOut(el);
  if (o.action) el.querySelector('.act').onclick = () => { try { o.action.fn(); } catch (e) {} };
  if (o.sticky) { el.classList.add('sticky'); }
  el.querySelector('.cp').onclick = () => {
    const t = find(st.sel), info = [`OFF BOX site message: ${msg}`, `Version: v${PANEL_V}${o.to ? ' (updating to v' + o.to + ')' : ''}`, `When: ${new Date().toLocaleString()}`, `Who: ${String(nameOf(st.me) || '-').split(' ')[0]}`, `Page: ${location.href.split('?')[0]}`, t ? `Open task: ${t.name}` : '', `Browser: ${navigator.userAgent.replace(/\s*\(.*?\)\s*/, ' ').slice(0, 120)}`].filter(Boolean).join('\n');
    navigator.clipboard.writeText(info).then(() => { const b = el.querySelector('.cp'); b.innerHTML = '<i class="ti ti-check"></i>'; b.classList.add('ok'); el.classList.add('hold'); clearTimeout(el._t); el._t = setTimeout(() => toastOut(el), 2500); }).catch(() => {});
  };
  el.addEventListener('pointerenter', () => { clearTimeout(el._t); el.classList.add('hold'); });
  el.addEventListener('pointerleave', () => { el.classList.remove('hold'); el._t = setTimeout(() => toastOut(el), 1800); });
  box.appendChild(el); const live = [...box.children].filter(x => !x.classList.contains('out')); live.slice(0, Math.max(0, live.length - 3)).forEach(x => toastOut(x));   // at most 3 on screen
  requestAnimationFrame(() => el.classList.add('in'));
  if (!o.sticky) el._t = setTimeout(() => toastOut(el), ms);
  return el;
}
// a real refresh that skips the browser's saved copy of the page (same as Ctrl+Shift+R); your unsent answers are kept
function hardRefresh() {
  try { if (typeof window.saveDraft === 'function') window.saveDraft(); } catch (e) {}
  window.__obxUpdating = true; const u = new URL(location.href); u.searchParams.set('r', Date.now().toString(36)); location.replace(u.toString());
}
function toastOut(el, now) { if (!el || el.classList.contains('out')) return; el.classList.add('out'); setTimeout(() => el.remove(), now ? 0 : 260); }
try { window.showFormToast = m => obxToast(m); window.obxToast = obxToast; } catch (e) {}
window.addEventListener('error', e => { if (e && e.message && !/ResizeObserver|Script error/.test(e.message)) obxToast('Something went wrong: ' + String(e.message).slice(0, 120), { kind: 'err' }); });


// ---- name filter: opens on my own name every time; chips switch to any founder or All -------------
function paintFilter() {
  const me = canonical(st.me);
  const fs = new Set(String(st.filter).split(','));
  document.querySelectorAll('#obx-people .obx-person').forEach(r => r.classList.toggle('sel', st.filter !== 'all' && fs.has(canonical(r.dataset.email))));
  const ab = byId('obx-allbtn'); if (ab) ab.classList.toggle('on', st.filter === 'all');
  const sc = byId('obx-scope'); if (sc) { const p = st.people.find(x => x.email === st.filter) || (fs.size > 1 ? { name: fs.size + ' PEOPLE' } : null); sc.textContent = st.filter === 'all' ? 'ALL FOUNDERS' : st.filter === me ? 'MINE' : (p ? p.name : '').toUpperCase(); }
}

// ---- Today's plan: log-in goal = tasks dragged in; log-out goal check = one rating + reason per task ---
const LEVELS = [['fully', 'Done'], ['mostly', 'Mostly'], ['partially', 'Partly'], ['not', 'Not yet']];
const LV_NUM = { not: 0, partially: 1, mostly: 2, fully: 3 }, NUM_LV = ['not', 'partially', 'mostly', 'fully'];
function loadPlan() {
  const p = LS.get('obx_plan_' + st.me, null);
  st.plan = p && p.day === todayStr() ? { day: p.day, ids: p.ids || [], check: p.check || {}, removed: p.removed || [], blk: p.blk || {}, clear: !!p.clear } : { day: todayStr(), ids: [], check: {}, removed: [], blk: {}, clear: false };
  UNDO.planSnap = planCopy(st.plan);
  paintZones(); applyPlanToLog();
}
function savePlan() {
  st.plan.day = todayStr(); LS.set('obx_plan_' + st.me, st.plan);
  { const k = canonical(st.me), cur = (st.days || {})[k], ids = st.plan.ids.slice(0, 40);
    if (st.user && (!cur || cur.day !== st.plan.day || (cur.ids || []).join() !== ids.join() || !isMeEmail(cur.by || ''))) {
      st.days = st.days || {}; st.days[k] = { day: st.plan.day, ids, by: st.me };
      setDoc(doc(db, 'days', k), { day: st.plan.day, ids, by: st.me, updatedAt: serverTimestamp() }).catch(e => console.warn('[OBX] my day', e.code || e));
    } }
  recordPlan();
  paintZones(); applyPlanToLog(); renderToday();
}
function addToday(id) {
  const t = find(id); if (!t || !['todo', 'active', 'blocked'].includes(bucket(t.status))) { toast('Only To do, Active or Blocked tasks can go into today.'); return; }
  if (bucket(t.status) === 'todo') { if (!canEdit(t)) { toast('Only the owner can plan this task.'); return; } setStatus(t, 'ACTIVE'); }   // anything in today is Active
  if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {} };
  st.plan.removed = (st.plan.removed || []).filter(x => x !== id);
  if (!st.plan.ids.includes(id)) { st.plan.ids.push(id); if (typeof haptic === 'function') haptic(14); }
  savePlan();
}
function removeToday(id) { st.plan.ids = st.plan.ids.filter(x => x !== id); delete st.plan.check[id]; if (st.plan.blk) delete st.plan.blk[id]; st.plan.removed = [...new Set([...(st.plan.removed || []), id])]; savePlan(); }
function planTasks() { return st.plan.day === todayStr() ? st.plan.ids.map(find).filter(t => t && !isParent(t)) : []; }
// a goal that grew subtasks hands its place in today's goals to its subtasks that are yours
function leafPlan() {
  if (!st.plan || st.plan.day !== todayStr() || !st.ready) return;
  let changed = false; const out = [];
  st.plan.ids.forEach(id => {
    const t = find(id);
    if (t && isParent(t)) {
      changed = true;
      kidsOf(id).filter(k => st.open.has(k.id) && bucket(k.status) !== 'done' && (k.assigneeEmails || []).some(e => isMeEmail(e) || isMeEmail(canonical(e))))
        .forEach(k => { if (!out.includes(k.id) && !st.plan.ids.includes(k.id)) out.push(k.id); });
    } else if (!out.includes(id)) out.push(id);
  });
  if (changed) { st.plan.ids = out; savePlan(); }
}
function applyPlanToLog() {
  if (typeof state === 'undefined' || !st.user) return;
  const tasks = planTasks(), m = typeof mode !== 'undefined' ? mode : '';
  if (m === 'in' && false) {
    const items = blkItems(), done = items.length ? items.every(x => x.who && x.why.trim()) : !!st.plan.clear;
    const nb = items.length
      ? (done ? { has: true, what: items.map(x => `${x.t.name}: ${x.why.trim()}`).join(' | ').slice(0, 480), unblocker: [...new Set(items.map(x => nameOf(x.who)))].join(', ') } : { has: null, what: '', unblocker: '' })
      : (st.plan.clear ? { has: false, what: '', unblocker: '' } : { has: null, what: '', unblocker: '' });
    if (JSON.stringify(state.blocker) !== JSON.stringify(nb)) { state.blocker = nb; try { updateCard('blocker', done); updateSubmitState(); saveDraft && saveDraft(); } catch (e) {} }
    const g = tasks.map(t => t.name).join(' | ').slice(0, 480);
    if (state.goal !== g) { state.goal = g; try { updateCard('goal', !!g); updateSubmitState(); saveDraft && saveDraft(); } catch (e) {} }
  }
  if (m === 'out') {
    let ok = tasks.length > 0, nDone = 0; const lines = [];
    const minOf = id => (typeof SH !== 'undefined' && SH.min && SH.min[id]) || 0, fmtMin = m => m < 60 ? Math.round(m) + 'm' : (m / 60).toFixed(1) + 'h';
    tasks.slice().sort((x, y) => minOf(y.id) - minOf(x.id)).forEach(t => {   // highest hours first, like the old form
      const b = bucket(t.status), done = b === 'done', why = done ? '' : String((st.plan.check[t.id] || {}).reason || '').trim(), m = minOf(t.id);
      if (done) nDone++; else if (!why) ok = false;   // done rows need nothing; anything else needs a reason
      lines.push(`${t.name}: ${done ? 'Done' : (b === 'blocked' ? 'Blocked (' + (t.status === 'BLOCKED' ? 'other' : t.status) + ')' : ({ todo: 'Still to do', active: 'Still active' })[b] || LABEL[b]) + (why ? ' - ' + why : '')}${m ? ' [' + fmtMin(m) + ']' : ''}`);
    });
    // today's time off goes in the log too
    { const me = Object.entries((st.today && st.today.day === todayStr() && st.today.people) || {}).find(([e]) => isMeEmail(e) || canonical(e) === canonical(st.me));
      const c12 = m => { let h = Math.floor(m / 60) % 24; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + String(m % 60).padStart(2, '0') + ' ' + ap; };
      ((me && me[1].off) || []).forEach(w => { const f = w.full ? null : toMin(w.from), to = w.full ? null : toMin(w.to);
        lines.push(`Time off: ${w.full ? 'whole day' : c12(f) + ' - ' + c12(to)}${w.reason ? ' (' + w.reason + ')' : ''}${f != null && to != null ? ' [' + fmtMin(to - f) + ']' : ''}`); }); }
    window.__obxTotalHours = typeof SH !== 'undefined' && SH.total ? Math.round(SH.total / 60 * 100) / 100 : 0;
    const ratio = tasks.length ? nDone / tasks.length : 0;
    const comp = ok ? (ratio === 1 ? 'fully' : ratio >= 0.5 ? 'mostly' : ratio > 0 ? 'partially' : 'not') : '', reason = ok ? lines.join('\n').slice(0, 1500) : '';
    if (state.completion !== comp || state.completionReason !== reason) {
      state.completion = comp; state.completionReason = reason;
      try { updateCard('completion', ok); updateSubmitState(); saveDraft && saveDraft(); } catch (e) {}
    }
  }
}
function hookLoginSubmit() {
  if (typeof window.submit !== 'function' || window.submit._obx) return;
  const orig = window.submit;
  window.submit = function (...a) {
    const wasIn = typeof mode !== 'undefined' && mode === 'in', before = typeof isSubmitting !== 'undefined' && isSubmitting;
    const r = orig.apply(this, a);
    try { if (wasIn && !before && typeof isSubmitting !== 'undefined' && isSubmitting) { planTasks().filter(t => bucket(t.status) === 'todo' && canEdit(t) && !(st.plan.blk || {})[t.id]).forEach(t => setStatus(t, 'ACTIVE')); sendBlockers(); } } catch (e) { console.warn('[OBX] login activate', e); }
    return r;
  };
  window.submit._obx = true;
}
function zoneSortable(el) {
  if (el._obx) return; el._obx = true; ddSortable(el, 'plan', { draggable: '.obx-zchip', filter: '.obx-chip' });
  el.addEventListener('click', e => { const c = e.target.closest('.obx-zchip .obx-chip'); if (!c || c.disabled) return; e.stopPropagation(); openMenu(c.closest('.obx-zchip').dataset.id, c); });
}
function peopleListSortable(ul) { if (ul._obx) return; ul._obx = true; ddSortable(ul, 'mini', { draggable: 'li[data-id]' }); }
function checkSortable(el) { if (el._obx) return; el._obx = true; ddSortable(el, 'plan', { draggable: '.obx-chk', filter: 'input, textarea, .seg button, .obx-tick' }); }
function enhanceCards() {
  const g = null;   // v245: Today's Goal is written text again (the day starter)
  if (g && !g.querySelector('.obx-plan')) {
    [...g.children].forEach(c => { c.style.display = 'none'; });
    const w = document.createElement('div'); w.className = 'obx-plan';
    w.innerHTML = `<div class="q-prompt">Which tasks are you doing today?</div><div class="obx-zone" data-zone="goal"></div>
      <div class="obx-zone-hint">Drag them in from <b>This week</b>. To take one out, drag it out of the box.</div>`;
    g.appendChild(w); zoneSortable(w.querySelector('.obx-zone'));
  }
  const c = byId('content-completion');
  if (c && !c.querySelector('.obx-plan')) {
    [...c.children].forEach(x => { x.style.display = 'none'; });
    const w = document.createElement('div'); w.className = 'obx-plan';
    // One box: today's tasks, and dropping more tasks anywhere on it adds them.
    w.innerHTML = `<div class="q-prompt">How did each of today's tasks go?</div>
      <div class="obx-zone checkbox" data-zone="more"><div class="obx-check" id="obx-check"></div><div class="obx-zone-empty more-hint"></div></div>
      <div class="obx-zone-hint">Finished early? Drag more tasks onto the box. Drag a task out to remove it. Tasks you mark Done join by themselves.</div>`;
    c.appendChild(w); zoneSortable(w.querySelector('.obx-zone'));
    w.querySelector('#obx-check').addEventListener('click', onCheckClick); checkSortable(w.querySelector('#obx-check'));
    w.querySelector('#obx-check').addEventListener('input', onCheckInput);
  }
  const bq = byId('content-blocker');
  if (bq && !bq.querySelector('.obx-plan')) {
    [...bq.children].forEach(x => { x.style.display = 'none'; });
    const w = document.createElement('div'); w.className = 'obx-plan obx-blkq';
    w.innerHTML = `<div class="q-prompt">Is anything blocking you?</div>
      <div class="obx-zone blkzone" data-zone="blocker"><div class="obx-blk" id="obx-blk"></div><div class="obx-zone-empty blk-hint">Drag the blocked task here</div></div>
      <button type="button" class="obx-allclear" id="obx-allclear"><i class="ti ti-check"></i>All clear, nothing is blocking me</button>
      <div class="obx-zone-hint">Pick who can unblock it and say why. It goes to them under their name. Drag a task out to take it off.</div>`;
    bq.appendChild(w);
    const list = w.querySelector('#obx-blk');
    if (typeof Sortable !== 'undefined') ddSortable(list, 'plan', { draggable: '.obx-blkrow', filter: 'input, button, .obx-blkwho' });
    w.addEventListener('click', onBlkClick); w.addEventListener('input', onBlkInput);
  }
  const wg = byId('content-completed'), wp = wg && wg.querySelector('.q-prompt');
  if (wp && !wp.dataset.obx) { wp.dataset.obx = '1'; wp.textContent = 'Anything extra you did that isn\'t in your tasks?'; }
  paintZones(); applyPlanToLog(); hookLoginSubmit();
}
function chipHTML(t, removable) {
  const b = bk(t), lbl = b === 'blocked' ? blockLabel(t) : LABEL[b];
  const ed = canEdit(t);
  return `<div class="obx-zchip" data-id="${esc(t.id)}" style="--s:${COLOR[b]}" title="Drag out to remove from today"><span class="zg"><i class="ti ti-grip-vertical"></i></span><span class="nm">${esc(t.name)}</span><button type="button" class="obx-chip sm" style="--s:${COLOR[b]}" ${ed ? '' : 'disabled'} title="Change status">${esc(lbl)}${ed ? '<i class="ti ti-chevron-down"></i>' : ''}</button></div>`;
}
function paintZones() {
  if (st.dd) return;
  paintBlockers();
  const tasks = planTasks();
  document.querySelectorAll('.obx-zone[data-zone="goal"]').forEach(z => {
    const html = tasks.length ? tasks.map(t => chipHTML(t, true)).join('') : '<div class="obx-zone-empty">Drop today\'s tasks here</div>';
    if (z.dataset.html !== html) { z.innerHTML = html; z.dataset.html = html; }
  });
  document.querySelectorAll('.obx-zone[data-zone="more"] .more-hint').forEach(h => {
    const txt = tasks.length ? '+ Drop more tasks here' : 'Drag the tasks you worked on today here';
    if (h.textContent !== txt) h.textContent = txt;   // only touch the DOM on change (a MutationObserver watches this card)
    h.closest('.obx-zone').classList.toggle('has', !!tasks.length);
  });
  const box = byId('obx-check'); if (!box) return;
  const sig = JSON.stringify(tasks.map(t => [t.id, t.name, t.status]));
  const ordered = tasks.filter(t => bucket(t.status) !== 'done').concat(tasks.filter(t => bucket(t.status) === 'done'));
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  box.innerHTML = tasks.length ? ordered.map(t => {
    const c = st.plan.check[t.id] || {}, b = bucket(t.status), lbl = b === 'blocked' ? blockLabel(t) : LABEL[b], ed = canEdit(t);
    if (b === 'done') return `<div class="obx-chk done-row" data-id="${esc(t.id)}"><div class="top"><span class="cgrip" title="Drag out to remove from today"><i class="ti ti-grip-vertical"></i></span><button type="button" class="obx-tick on" ${ed ? '' : 'disabled'} title="Done. Tap to reopen"><i class="ti ti-check"></i></button><span class="nm">${esc(t.name)}</span><span class="dn">DONE</span></div></div>`;
    return `<div class="obx-chk${String(c.reason || '').trim() ? ' rated' : ''}" data-id="${esc(t.id)}">
      <div class="top"><span class="cgrip" title="Drag out to remove from today"><i class="ti ti-grip-vertical"></i></span><button type="button" class="obx-tick" ${ed ? '' : 'disabled'} title="Mark done"><i class="ti ti-check"></i></button><span class="nm">${esc(t.name)}</span><button type="button" class="obx-chip sm" style="--s:${COLOR[b]}" ${ed ? '' : 'disabled'} title="Status it stays in">${esc(lbl)}${ed ? '<i class="ti ti-chevron-down"></i>' : ''}</button></div>
      <div class="prog"><input type="text" class="obx-reason" maxlength="300" placeholder="Why isn't it done? Where is it at?" value="${esc(c.reason || '')}"></div></div>`;
  }).join('') : '';
}
function onCheckClick(e) {
  const row = e.target.closest('.obx-chk'); if (!row) return; const id = row.dataset.id, t = find(id); if (!t) return;
  const tick = e.target.closest('.obx-tick');
  if (tick && !tick.disabled) { if (typeof haptic === 'function') haptic(12); setStatus(t, bucket(t.status) === 'done' ? 'TODO' : 'DONE', st.rows.get(id)); return; }
  const lv = e.target.closest('[data-lv]');
  if (lv) {
    const c = st.plan.check[id] = st.plan.check[id] || {}; c.level = c.level === lv.dataset.lv ? '' : lv.dataset.lv;
    if (typeof haptic === 'function') haptic(8); savePlan();
    const inp = byId('obx-check').querySelector(`.obx-chk[data-id="${CSS.escape(id)}"] .obx-reason`); if (inp && c.level && !inp.value.trim()) inp.focus(); return;
  }
  const chip = e.target.closest('.obx-chip'); if (chip && !chip.disabled) openMenu(id, chip);
}
function onCheckInput(e) {
  const ta = e.target.closest('.obx-reason'); if (!ta) return; const row = ta.closest('.obx-chk'), id = row.dataset.id;
  const c = (st.plan.check[id] = st.plan.check[id] || {}); c.reason = ta.value; row.classList.toggle('rated', !!ta.value.trim());
  st.plan.day = todayStr(); LS.set('obx_plan_' + st.me, st.plan); applyPlanToLog();
}

window.__obxFbOk = () => !!auth.currentUser; window.__obxFbToken = () => auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve('');   // the log page's requests use this sign-in (renewed silently)
window.OBXTasks = { onCredential: signInWithToken, signOut: () => fbSignOut(auth).catch(() => {}), show: () => setOpen(true),
  // For the Meeting page of the daily log: who is on the team, open tasks to link, and booking.
  me: () => st.me || '',
  people: () => (st.people || []).map(p => ({ email: canonical(p.email), name: nameOf(p.email) })),
  avatar: email => avatarHTML(email),
  diag: () => { const all = [...st.open.values()], byN = {}, dup = [], bad = []; all.forEach(t => { const k = (t.parentId || '') + '|' + (t.name || '').trim().toLowerCase(); (byN[k] = byN[k] || []).push(t); if (t.syncError || (t.dirty && t.syncedAt && Date.now() - ((t.syncedAt.seconds || 0) * 1000) > 600000)) bad.push({ id: t.id, name: t.name, err: t.syncError || '', dirty: !!t.dirty, f: t.dirtyFields }); });
    Object.values(byN).forEach(g => { if (g.length > 1) dup.push(g.map(t => ({ id: t.id, notionId: t.notionId || '', name: t.name, src: t.source || '', by: (t.createdBy || '').split('@')[0] }))); });
    return { open: all.length, dirty: all.filter(t => t.dirty).length, noParent: all.filter(t => !t.parentId && Number(t.level) >= 2).map(t => ({ id: t.id, name: t.name })), dup, bad, blockedNoInfo: all.filter(t => bucket(t.status) === 'blocked' && !hasBlock(t)).map(t => t.name) }; },
  blocks: () => allTasks().filter(t => bucket(t.status) === 'blocked' && !t.archived).map(t => ({ id: t.id, name: t.name, status: t.status, owner: ownerOf(t), by: t.block && (t.block || {}).by, why: t.block && (t.block || {}).why, from: t.block && t.block.from })),   // read-only, for checking blockers
  tasks: () => [...st.open.values()].filter(t => !t.archived && Number(t.level || 2) >= 2 && !['hidden', 'done'].includes(bucket(t.status))).map(t => ({ id: t.id, name: t.name || '', where: (crumbsOf(t).list || []).slice(-1)[0] || t.pillarName || '', status: LABEL[bucket(t.status)] || '', bucket: bucket(t.status), deadline: t.deadline || '', owner: canonical(ownerOf(t) || ''), level: t.level, pillarName: t.pillarName || '', objectiveId: t.objectiveId || '' })),
  pickObjective: (anchor, cb) => openPicker(null, anchor, o => cb({ id: o.id, name: o.name, level: 1, pillarName: o.pillar || '' })),
  // After a meeting: decisions and action items. Each action item becomes a task in Notion (via the sync), owned by the person named.
  saveOutcomes: async (id, out) => {
    const m = (st.meetings || []).find(x => x.id === id); if (!m || !isMeEmail(m.by)) throw new Error('Only the person who booked it can close it.');
    const made = [];
    for (const a of (out.actions || [])) {
      const tid = await createActionTask(a, out.parent, m.title);
      made.push({ what: a.what, who: a.who, due: a.due, taskId: tid || '' });
    }
    await updateDoc(doc(db, 'meetings', id), { outcomes: { decisions: out.decisions || [], actions: made, parentName: (out.parent && out.parent.name) || '', at: serverTimestamp(), by: st.me } });
    emit({ i: 'ti-checklist', c: '#48FFA2', v: 'closed the meeting', o: m.title || '', to: made.length + ' action' + (made.length === 1 ? '' : 's') });
    return made.length;
  },
  meetings: () => (st.meetings || []).slice(),
  openRoom: id => openRoom(id),
  paintRoom: () => paintRoom(true),
  closeRoom: () => closeRoom(),
  roomId: () => ROOM.id,
  offToday: () => { const d = (st.today && st.today.day === todayStr() && st.today.people) || {}; return Object.keys(d).map(e => ({ email: canonical(e), off: (d[e].off || []).map(w => ({ from: w.from || '', to: w.to || '', full: !!w.full })) })).filter(x => x.off.length); },
  bookMeeting: async m => {
    if (!st.user) throw new Error('Sign in first (top of the Tasks panel).');
    const ref2 = doc(collection(db, 'meetings'));
    const days = (m.days || []).slice().sort();
    await setDoc(ref2, { title: m.title, goal: m.goal || '', where: m.where, attendees: m.attendees, agenda: m.agenda, agendaMin: m.agendaMin || [], items: m.items || [], followFrom: m.followFrom || '', tasks: m.tasks, notes: m.notes || '',
      days, firstDay: days[0] || '', lastDay: days[days.length - 1] || '', from: m.from || '', to: m.to || '',
      by: st.me, byName: nameOf(st.me), createdAt: serverTimestamp() });
    emit({ i: 'ti-calendar-event', c: '#43D9FF', v: 'booked a meeting', o: m.title, to: m.when || '' });
    return ref2.id;
  },
  cancelMeeting: async id => {
    const m = (st.meetings || []).find(x => x.id === id); if (!m || !isMeEmail(m.by)) throw new Error('Only the person who booked it can cancel it.');
    await deleteDoc(doc(db, 'meetings', id));
    emit({ i: 'ti-calendar-x', c: '#8a8f98', v: 'cancelled the meeting', o: m.title || '' });
  } };
var _meetUnused = 0;
// ---- day strip: the top edge of the page is a slim ruler of days (today lit), replacing the old colour bar ----
// The day strip shows the current quarter of the year: every day of its three months across the full width,
// with a green bar moving left to right as the quarter goes by (today in solid green, weekends hatched).
function quarterInfo() {
  const today = FMT_DAY.format(new Date()), [y, m] = today.split('-').map(Number), qm = Math.floor((m - 1) / 3) * 3;
  const q0 = Date.UTC(y, qm, 1), q1 = Date.UTC(y, qm + 3, 1), n = Math.round((q1 - q0) / 864e5);
  const [ty, tm, td] = today.split('-').map(Number), ti = Math.round((Date.UTC(ty, tm - 1, td) - q0) / 864e5);
  const rn = new Date(), mins = (Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hour12: false }).format(rn)) % 24) * 60 + rn.getMinutes();
  return { y, q: qm / 3 + 1, q0, n, ti, prog: Math.min(1, (ti + mins / 1440) / n) };
}
function dayStrip() {
  const bar = document.querySelector('.colorbar'); if (!bar) return;
  const Q = quarterInfo(), cw = window.innerWidth / Q.n;
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const sig = Q.q0 + '|' + Q.ti + '|' + Math.round(cw * 10);
  if (bar.dataset.sig !== sig) {
    bar.dataset.sig = sig;
    let h = `<b class="qprog"><i class="qhead"></i></b>`; let mons = ''; const labs = [];
    const wkNo = d => { const sun = new Date(d.getTime() - d.getUTCDay() * 864e5), j = new Date(Date.UTC(sun.getUTCFullYear(), 0, 1)), first = new Date(Date.UTC(sun.getUTCFullYear(), 0, 1 + (7 - j.getUTCDay()) % 7)); return Math.round((sun - first) / 864e5 / 7) + 1; };
    for (let i = 0; i < Q.n; i++) {
      const x = new Date(Q.q0 + i * 864e5), wd = x.getUTCDay(), dd = x.getUTCDate();
      const cls = (i === Q.ti ? ' now' : '') + (wd === 5 || wd === 6 ? ' we' : '') + (dd === 1 ? ' m1' : '') + (i < Q.ti ? ' past' : '');
      const lbl = i === Q.ti || cw >= 16 || dd === 1 ? String(dd) : '';
      if (dd === 1) labs.push({ i, t: MON[x.getUTCMonth()], m: 1 });   // month names sit faintly under the strip
      if (wd === 0) labs.push({ i: i + 2.5, t: String(wkNo(x)) });   // centered on the week's work days (Sun to Thu)   // week numbers (Sunday weeks) under each week's first day
      h += `<i class="${cls.trim()}" data-d="${i - Q.ti}" data-ts="${Q.q0 + i * 864e5}" style="width:${(100 / Q.n).toFixed(4)}%">${lbl}</i>`;
    }
    labs.sort((a, b) => a.i - b.i || (b.m || 0) - (a.m || 0));
    for (let k = 0; k < labs.length; k++) {   // a month and a week label within 2 days of each other share one label, so they never overlap
      const a = labs[k], b = labs[k + 1];
      if (b && b.i - a.i <= 3 && (a.m || b.m) && !(a.m && b.m)) { const mo = a.m ? a : b, wk = a.m ? b : a; mons += `<span class="qmon" style="left:${(mo.i / Q.n * 100).toFixed(4)}%">${mo.t}<em> · ${wk.t}</em></span>`; k++; continue; }
      mons += `<span class="qmon${a.m ? '' : ' qwk'}" style="left:${(a.i / Q.n * 100).toFixed(4)}%">${a.t}</span>`;
    }
    h += mons;
    bar.classList.add('obx-days', 'obx-q'); document.body.classList.add('obx-qbar'); bar.innerHTML = h;
  }
  const pb = bar.querySelector('.qprog'), lb = bar.querySelector('.qlbl');
  if (pb) pb.style.width = (Q.prog * 100).toFixed(3) + '%';
  if (lb) lb.remove();
  bar.dataset.q = `Q${Q.q} ${Q.y} · ${Math.floor(Q.prog * 100)}% done · ${Q.n - Q.ti - 1} days left`;   // shown under the strip on hover, never over the days
  if (typeof stripPeek === 'function') stripPeek();
}
// PAGE tab: on the right edge under LOG, opens the task page full height on the right, and closes it again
function pageTab() {
  let t = byId('obx-pagetab');
  if (!t) { t = document.createElement('button'); t.type = 'button'; t.id = 'obx-pagetab'; t.title = 'Open or close the task page on the right';
    t.innerHTML = '<i class="ti ti-chevron-left"></i><span>PAGE</span>'; document.body.appendChild(t);
    t.onclick = () => { if (document.body.classList.contains('obx-side-on')) closeSide(); else openSide(); }; }
  const lg = byId('obx-logtab'), r = lg && lg.getBoundingClientRect();
  if (r && r.height) { t.style.top = Math.round(r.bottom + 8) + 'px'; t.style.height = Math.round(r.height) + 'px'; }   // same height as LOG
}
setInterval(pageTab, 1000); window.addEventListener('resize', pageTab);
// the edge tabs are slim: hovering one opens it at once; when the mouse leaves it starts closing right away, slowly at first, then fast
document.addEventListener('pointerover', e => { const t = e.target.closest && e.target.closest('#obx-tab, #obx-logtab, #obx-pagetab'); if (!t) return;
  clearTimeout(t._slimT); t.classList.add('obx-wide'); if (t._out) return;
  t._out = ev => { if (t.contains(ev.relatedTarget)) return; clearTimeout(t._slimT); t.classList.remove('obx-wide'); };   // it starts closing at once, slowly (the CSS eases in over half a second), so leaving gives instant feedback
  t.addEventListener('pointerout', t._out); });
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#obx-people [data-rt]'); if (!b) return; e.stopPropagation(); e.preventDefault();
  const li = b.closest('[data-id]'), t = li && find(li.dataset.id); if (!t) return; if (!canEdit(t)) { toast('Only its owner can tick it.'); return; }
  setOcc(t, todayStr(), b.dataset.rt); if (typeof haptic === 'function') haptic(8); }, true);

// ---- DAY STRIP (bottom of Today): the work day like the shift bar under the weekday (blue 1st shift, white break, orange 2nd shift),
// bright up to now, with every routine that has a time today as a notched mark (solid done, striped coming up, white skipped).
const DS_SEG = [[9 * 60, 13 * 60, '67,217,255'], [13 * 60, 14 * 60, '255,255,255'], [14 * 60, 17 * 60, '255,184,0']];
function dsGrad(a, b, al) { const pc = m => ((m - a) / (b - a) * 100).toFixed(3) + '%', parts = [];
  const segs = [[a, 9 * 60, '255,255,255', 0.35], ...DS_SEG.map(x => [...x, 1]), [17 * 60, b, '255,255,255', 0.35]].filter(x => x[1] > x[0]);
  segs.forEach(([s0, e0, c, k]) => { const col = 'rgba(' + c + ',' + (0.9 * al * k).toFixed(3) + ')'; parts.push(col + ' ' + pc(Math.max(a, s0)), col + ' ' + pc(Math.min(b, e0))); });
  return 'linear-gradient(90deg, transparent calc(100% - 2px), rgba(0,0,0,' + (al < 1 ? 0.6 : 0.85) + ') calc(100% - 2px)) 0 0 / calc(100% / ' + ((b - a) / 60) + ') 100% repeat-x, linear-gradient(90deg, ' + parts.join(', ') + ') 0 0 / 100% 100% no-repeat'; }
// space kept at the bottom of the screen: with the day bar, its height plus the same gap the page has under the top strip
function botGap() { const db = byId('obx-daystrip'); if (!db) return 20; const cb = document.querySelector('.colorbar'), hr = document.querySelector('.container > .header-row');
  const tb = cb ? cb.getBoundingClientRect().bottom : 0, top = hr ? hr.getBoundingClientRect().top : 44; return db.offsetHeight + Math.max(20, Math.min(48, Math.round(top - tb))); }
function dayStripPaint(force) {
  // the work day, 9 AM to 5 PM, as a thin strip along the bottom of the screen: the twin of the month-days strip at the top
  let box = byId('obx-daystrip');
  if (!box) { if (!document.body || !st.user) return; box = document.createElement('div'); box.id = 'obx-daystrip'; box.className = 'obx-daybar'; document.body.appendChild(box); document.body.classList.add('obx-has-daybar'); setTimeout(() => window.dispatchEvent(new Event('resize')), 0); }
  const tday = todayStr(), marks = [];
  allTasks().forEach(t => { if (taskType(t) !== 'routine' || t.archived || !routineOn(t, tday)) return; const r = repOf(t); if (!r.time) return; const [hh, mm] = r.time.split(':').map(Number); marks.push({ t, m: hh * 60 + mm, o: occOf(t, tday), tm: r.time }); });
  const now = riyadhNow().min + (new Date().getSeconds() / 60), nh = Math.floor(now / 60);
  /* my time off today, drawn over the strip (clipped to 9 AM to 5 PM) */
  const meDay = (st.today && st.today.day === tday && st.today.people && st.today.people[canonical(st.me)]) || null;
  const offs = ((meDay && meDay.off) || []).map(w => w.full ? { f: 540, t: 1020, r: w.reason || 'Time off' } : { f: toMin(w.from) ?? 0, t: toMin(w.to) ?? 1440, r: w.reason || 'Time off' }).filter(w => w.t > w.f && w.t > 540 && w.f < 1020).map(w => ({ ...w, f: Math.max(540, w.f), t: Math.min(1020, w.t) }));
  const sig = JSON.stringify([nh, marks.map(x => [x.t.id, x.m, x.o, x.t.name, ownerOf(x.t)]), offs]);
  if (box.dataset.sig !== sig || force) {
    box.dataset.sig = sig;
    const seg = h => h >= 9 && h < 13 ? 's1' : h === 13 ? 'brk' : h >= 14 && h < 17 ? 's2' : 'off', lab = h => h === 0 ? '12 AM' : h === 12 ? '12 PM' : h === 9 ? '9 AM' : String(h % 12);
    const cells = Array.from({ length: 8 }, (_, k) => k + 9).map(h => `<i class="${seg(h)}${h < nh ? ' past' : ''}${h === nh ? ' now' : ''}">${lab(h)}</i>`).join('');
    const mk = marks.filter(x => x.m >= 540 && x.m < 1020).sort((x, y) => x.m - y.m).map(x => `<button type="button" class="ds-mk ${x.o || 'up'}" data-id="${esc(x.t.id)}" style="left:${((x.m - 540) / 4.8).toFixed(3)}%" title="${esc(t12(x.tm) + ' · ' + x.t.name + ' · ' + nameOf(ownerOf(x.t)) + (x.o === 'done' ? ' · done' : x.o === 'skip' ? ' · skipped' : ''))}"></button>`).join('');
    const hm = m => t12(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
    const ofs = offs.map(w => `<span class="ds-off" style="left:${((w.f - 540) / 4.8).toFixed(3)}%;width:${((w.t - w.f) / 4.8).toFixed(3)}%" title="${esc(w.r + ' · ' + hm(w.f) + ' to ' + hm(w.t))}"><b>OFF</b></span>`).join('');
    box.innerHTML = `${cells}<span class="ds-ruler"></span><span class="dprog"><span class="dhead"></span></span>${ofs}${mk}<span class="dlbl"></span>`;
  }
  { const g = botGap() + 'px'; if (document.documentElement.style.getPropertyValue('--obx-bgap') !== g) { document.documentElement.style.setProperty('--obx-bgap', g); window.dispatchEvent(new Event('resize')); } }
  const p = Math.max(0, Math.min(100, (now - 540) / 4.8)), pr = box.querySelector('.dprog'), lb = box.querySelector('.dlbl');
  if (pr) pr.style.width = p.toFixed(3) + '%';
  const sg = now >= 540 && now < 780 ? ['1ST SHIFT', 's1', 780] : now >= 780 && now < 840 ? ['BREAK', 'brk', 840] : now >= 840 && now < 1020 ? ['2ND SHIFT', 's2', 1020] : ['OFF', 'off', 0];
  box.dataset.seg = sg[1];
  if (lb) { const left = sg[2] ? Math.max(0, Math.round(sg[2] - now)) : 0, txt = sg[0] + (left ? ' · ' + (left >= 60 ? Math.floor(left / 60) + 'h ' + (left % 60) + 'm' : left + 'm') + ' LEFT' : ''); if (lb.textContent !== txt) lb.textContent = txt; }
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#obx-daystrip .ds-mk'); if (!b) return; e.stopPropagation(); try { openFromToday(b.dataset.id); } catch (x) { selectTask(b.dataset.id); } }, true);
setInterval(() => { if (!document.hidden) try { dayStripPaint(); } catch (e) {} }, 3000);
setTimeout(() => { try { dayStripPaint(true); } catch (e) {} }, 1500);
// ---- TIMELINE: drops down from the day strip at the top. A port of the agreed design (OFF BOX timeline design), fed with the real tasks. ----
const TL = { on: LS.get('obx_tl_on', false), s: { dw: LS.get('obx_tl_dw', 20), hc: -1, hr: -1, px: 0, py: 0, rh: null, hb: null, open: LS.get('obx_tl_open2', {}) },
  show: LS.get('obx_tl_show', { work: true, ms: true, rt: true }), H: [], sig: '', v: null, lastSel: null, centred: false };
// type: the site's own mono face everywhere, like the rest of the system
const tlDay = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : null; };
function tlSet(p) {   // setState: hover-only changes repaint only the hover layer; everything else repaints the timeline
  const next = { ...TL.s, ...p }; if (JSON.stringify(next) === JSON.stringify(TL.s)) return;
  const light = Object.keys(p).every(k => ['hc', 'hr', 'px', 'py'].includes(k)); TL.s = next;
  if ('open' in p) LS.set('obx_tl_open2', TL.s.open); if ('dw' in p) LS.set('obx_tl_dw', TL.s.dw);
  light ? tlPaintHover() : tlRender(true);
}
function tlToggle(on) {
  TL.on = on === undefined ? !TL.on : !!on; LS.set('obx_tl_on', TL.on);
  document.body.classList.toggle('obx-tl-on', TL.on);
  if (TL.on) { TL.sig = ''; TL.centred = false; tlRender(true); }
  requestAnimationFrame(() => { if (window.__obxPin) window.__obxPin(); });
}
// ---------- the design's renderVals, with the sample rows replaced by the real tree ----------
function tlVals() {
  const S = TL.s, dw = S.dw, LW = 264, RH = 20, H = []; const h = f => (H.push(f), H.length - 1);
  let tree; try { tree = treeData(); } catch (e) { return null; }
  const { out } = tree, today = tlDay(FMT_DAY.format(new Date()));
  const span1 = n => { const t = n.t || n.doc; if (!t) return null; const a = tlDay(startOf(t)), b0 = tlDay(t.deadline); if (a == null && b0 == null) return null; const s = a == null ? b0 : a, e = b0 == null ? s : b0; return [Math.min(s, e), Math.max(s, e)]; };
  const sub = n => { let lo = null, hi = null; const go = (k, self) => { const sp = self ? null : span1(k); if (sp) { lo = lo == null ? sp[0] : Math.min(lo, sp[0]); hi = hi == null ? sp[1] : Math.max(hi, sp[1]); } k.kids.forEach(c => go(c, false)); }; go(n, n.lvl < 2); if (n.lvl >= 2) { const sp = span1(n); if (sp) { lo = lo == null ? sp[0] : Math.min(lo, sp[0]); hi = hi == null ? sp[1] : Math.max(hi, sp[1]); } } return lo == null ? null : [lo, hi]; };
  let lo = today - 14, hi = today + 70; out.forEach(p => { const s = sub(p); if (s) { lo = Math.min(lo, s[0] - 3); hi = Math.max(hi, s[1] + 7); } });
  lo = Math.max(lo, today - 120); hi = Math.min(hi, today + 365); lo -= new Date(lo * 864e5).getUTCDay();
  const N = hi - lo + 1, TODAY = today - lo, IX = d => d - lo;
  const day = i => new Date((lo + i) * 864e5);
  const wkOf = d => { const sun = new Date(d.getTime() - d.getUTCDay() * 864e5), y = sun.getUTCFullYear(), j = new Date(Date.UTC(y, 0, 1)), first = new Date(Date.UTC(y, 0, 1 + (7 - j.getUTCDay()) % 7)); return { y, w: Math.round((sun - first) / 864e5 / 7) + 1 }; };
  const MN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const seg = (arr, key, label, cur, i) => { const l = arr[arr.length - 1]; if (l && l.key === key) l.n++; else arr.push({ key, label, n: 1, cur, a: i }); };
  const RH0 = S.rh, rsel = (k, a, n) => ({ enter: h(() => tlSet({ rh: { k, a, n } })), leave: h(() => tlSet({ rh: null })), click: h(() => { const sc = byId('obx-tl-scroll'); if (sc) sc.scrollTo({ left: a * dw, behavior: 'smooth' }); }) }), ron = (k, a) => !!RH0 && RH0.k === k && RH0.a === a;
  const months = [], weeks = [], days = [], tW = wkOf(day(TODAY)), tD = day(TODAY);
  for (let i = 0; i < N; i++) {
    const d = day(i), W = wkOf(d), y = d.getUTCFullYear(), wd = d.getUTCDay(), we = wd === 5 || wd === 6, t = i === TODAY;
    seg(months, y * 100 + d.getUTCMonth(), MN[d.getUTCMonth()], d.getUTCMonth() === tD.getUTCMonth() && y === tD.getUTCFullYear(), i);
    seg(weeks, W.y * 100 + W.w, 'W-' + W.w, W.y === tW.y && W.w === tW.w, i);
    days.push({ i, t, we, rs: rsel('d', i, 1), n: dw >= 20 ? d.getUTCDate() : (d.getUTCDate() % 5 === 0 || t ? d.getUTCDate() : '') });
  }
  const segSt = (s, big) => 'flex: none; width: ' + (s.n * dw) + 'px; box-sizing: border-box; display: flex; align-items: center; padding: 0 8px; overflow: hidden; white-space: nowrap; ' +
    (big ? "font: 700 12px/1 'IBM Plex Mono', monospace; letter-spacing: 0.5px; " : "justify-content: center; font: 700 10px/1 'IBM Plex Mono', monospace; letter-spacing: 1px; ") +
    (s.cur ? 'color: #39D98A; background: rgba(57,217,138,0.08); box-shadow: inset 0 0 0 1px #39D98A;' : (big ? 'color: #E6E6E6;' : 'color: #7A7A7A;') + ' box-shadow: inset -1px 0 0 #343434, inset 0 -1px 0 #343434;');
  months.forEach(s => { Object.assign(s, rsel('m', s.a, s.n)); s.st = segSt(s, true) + (ron('m', s.a) ? ' background-color: rgba(255,255,255,0.10); color: #FFFFFF;' : '') + ' cursor: pointer;'; });
  weeks.forEach(s => { Object.assign(s, rsel('w', s.a, s.n)); s.st = segSt(s) + (ron('w', s.a) ? ' background-color: rgba(255,255,255,0.10); color: #FFFFFF;' : '') + ' cursor: pointer;'; });
  const WORKSHAPE = 'clip-path: polygon(0 0, 100% 0, 100% 100%, 6px 100%, 0 calc(100% - 6px));';
  const RGB = hx => [1, 3, 5].map(i => parseInt(hx.slice(i, i + 2), 16)).join(',');
  const MIX = (hex, a) => 'rgb(' + RGB(hex).split(',').map(v => Math.round(v * a + 14 * (1 - a))).join(',') + ')';
  const BARS = [], items = [], lines = [], tints = [], rows = [];
  const OUTLINE = (l, t, w, hh, color, al) => items.push({ name: '', st: 'position: absolute; z-index: 1; pointer-events: none; left: ' + l + 'px; top: ' + t + 'px; width: ' + w + 'px; height: ' + hh + 'px; background: url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hh + '"><path d="M0.5 0.5 H' + (w - 0.5) + ' V' + (hh - 0.5) + ' H6.5 L0.5 ' + (hh - 6.5) + ' Z" fill="none" stroke="rgba(' + RGB(color) + ',' + (al || 0.22) + ')" stroke-width="1"/></svg>') + '") no-repeat 0 0', in: '' });
  const LIVE = (a, b) => a <= TODAY && TODAY <= b ? ' animation: tlLive 3.2s ease-in-out infinite;' : '';
  const open = S.open, isOpen = n => n.lvl === 1 ? open[n.id] !== false : !!open[n.id];
  const toggle = id => h(() => { const n = TL.v && TL.v.byId.get(id); tlSet({ open: { ...open, [id]: !(n ? isOpen(n) : open[id]) } }); });
  const CHEV = on => 'flex: none; margin-right: 6px; transition: transform .15s ease; transform: rotate(' + (on ? 0 : -90) + 'deg)';
  const TXW = t => t.length * 6 + 16;
  // ---- the tree, walked into rows (pillar, objective, task, subtask) ----
  const byIdN = new Map(), rowOf = new Map();
  const walk = (n, depth, pc) => {
    byIdN.set(n.id, n);
    const kind = n.lvl === 0 ? 'pillar' : n.lvl === 1 ? 'obj' : depth === 2 ? 'task' : 'sub', group = kind === 'pillar' || kind === 'obj' || n.kids.length > 0;
    const label = kind === 'pillar' ? String(n.name).toUpperCase() : n.lvl >= 2 ? n.t.name : n.name, PCRGB = RGB(pc), i = rows.length;
    rowOf.set(n.id, i);
    rows.push({ n, pc, label, group, depth, kind, count: '', countSt: '', sel: n.id === st.sel,
      head: 'position: relative; height: ' + RH + 'px; box-sizing: border-box; display: flex; align-items: center; padding: 0 10px 0 ' + (kind === 'pillar' ? 12 : 12 + depth * 14) + 'px; white-space: nowrap; overflow: hidden; cursor: pointer; ' +
        (kind === 'pillar' ? 'background: rgba(' + PCRGB + ',0.10); box-shadow: inset 3px 0 0 ' + pc + ', inset 0 -1px 0 #1E1E1E; color: ' + pc + "; font: 700 11px/1 'IBM Plex Mono', monospace; letter-spacing: 1.5px;"
          : kind === 'obj' ? 'background: rgba(' + PCRGB + ",0.04); color: #E6E6E6; font: 600 11px/1 'IBM Plex Mono', monospace;"
          : 'color: ' + (kind === 'sub' ? '#9A9A9A' : '#CFCFCF') + "; font: 500 11px/1 'IBM Plex Mono', monospace;"),
      guide: 'display: none',
      icon: kind === 'pillar' ? 'flex: none; width: 10px; height: 10px; margin-right: 9px; background: ' + pc + '; clip-path: polygon(0 0, 100% 0, 100% 100%, 3px 100%, 0 calc(100% - 3px))'
        : kind === 'obj' ? 'flex: none; width: 12px; height: 12px; margin-right: 8px; background: ' + pc + '; clip-path: polygon(0 0, 12px 0, 12px 4px, 8px 4px, 8px 8px, 4px 8px, 4px 12px, 0 12px)'
        : 'flex: none; margin-right: 8px; width: 14px; height: 9px; background: #8A8A8A; clip-path: polygon(0 0, 100% 0, 100% 100%, 3px 100%, 0 calc(100% - 3px));',
      slot: (kind === 'task' || kind === 'sub') && !group ? 'flex: none; width: 15px' : 'display: none',
      chev: CHEV(kind === 'pillar' ? true : isOpen(n)),
      click: kind === 'pillar' ? -1 : group ? toggle(n.id) : -1, sclick: n.lvl >= 2 ? h(() => { selectTask(n.id); }) : -1 });
    if (kind === 'pillar' || isOpen(n)) n.kids.forEach(k => walk(k, depth + 1, pc));
  };
  out.forEach(p => walk(p, 0, p.color));
  // subtask rails, as in the design
  rows.forEach((r, i) => {
    if (r.kind !== 'sub') return;
    const C = 'rgba(230,230,230,0.28)', L = [];
    for (let d = 3; d <= r.depth; d++) {
      const X = 12 + (d - 1) * 14 + 4, P = 12 + d * 14, end = d === r.depth && !r.group ? P + 12 : P - 1;
      let more = false; for (let k = i + 1; k < rows.length && rows[k].kind === 'sub' && rows[k].depth >= d; k++) if (rows[k].depth === d) { more = true; break; }
      if (d < r.depth) { if (more) L.push('linear-gradient(' + C + ',' + C + ') ' + X + 'px 0 / 2px ' + RH + 'px no-repeat'); }
      else L.push('linear-gradient(' + C + ',' + C + ') ' + X + 'px 0 / 2px ' + (more ? RH : 11) + 'px no-repeat', 'linear-gradient(' + C + ',' + C + ') ' + (X + 2) + 'px 9px / ' + (end - X - 2) + 'px 2px no-repeat');
    }
    r.guide = 'position: absolute; left: 0; top: 0; right: 0; bottom: 0; pointer-events: none; background: ' + L.join(', ');
  });
  rows.forEach(r => { const n = r.n; if (!r.group) return; const c = r.kind === 'pillar' ? n.kids.length : n.kids.length; if (!c) return;
    r.count = r.kind === 'pillar' ? c + ' OBJ' : String(c);
    r.countSt = "margin-left: auto; padding-left: 8px; flex: none; font: 700 9px/1 'IBM Plex Mono', monospace; letter-spacing: 0.5px; " + (r.kind === 'pillar' ? 'padding: 3px 6px; background: rgba(255,255,255,0.08); color: inherit' : 'color: #6E6E6E'); });
  // progress: Done 100%, Active and Blocked 50%, To do 0%, over every task under it
  const prog = n => { let d = 0, tot = 0; const go = k => k.kids.forEach(c => { if (!c.kids.length && c.t) { tot++; const b = bucket(c.t.status); d += b === 'done' ? 1 : (b === 'active' || b === 'blocked') ? 0.5 : 0; } go(c); }); go(n); return tot ? [d, tot] : null; };
  const PROG = (r, a, b, p, color, on) => { const W = (b - a + 1) * dw, pw = Math.round(W * p[0] / p[1]), pct = Math.round(100 * p[0] / p[1]) + '%';
    rows[r].count = pct;
    if (on) items.push({ name: '', in: '', st: 'position: absolute; z-index: 3; pointer-events: none; left: ' + (a * dw) + 'px; width: ' + W + 'px; top: ' + (r * RH) + 'px; height: 2px; background: linear-gradient(90deg, ' + MIX(color, 0.75) + ' 0 ' + pw + 'px, ' + MIX(color, 0.22) + ' ' + pw + 'px);' });
    if (TXW(rows[r].label) + 15 + 16 + TXW(pct) > W) return;
    items.push({ name: pct, st: 'position: absolute; z-index: 3; pointer-events: none; left: ' + (a * dw) + 'px; width: ' + W + 'px; top: ' + (r * RH) + 'px; height: ' + RH + 'px;',
      in: "height: 100%; display: flex; align-items: center; justify-content: flex-end; padding: 0 8px; font: 700 9px/1 'IBM Plex Mono', monospace; letter-spacing: 0.5px; color: " + (on ? '#8A8A8A' : 'rgba(255,255,255,0.75)') }); };
  const byNid = new Map(); rows.forEach(r => { const t = r.n.t || r.n.doc; if (t && t.notionId) byNid.set(t.notionId, r.n.id); });
  const waiting = t => bucket(t.status) === 'todo' && (t.blockedByIds || []).some(x => { const k = find(x) || find(byNid.get(x)); return k && bucket(k.status) !== 'done'; });
  const bar = (r, a, b, k, grp, p) => { const R = rows[r], on = grp && isOpen(R.n);
    const stone = k === 'todo' && waiting(R.n.t);
    const faint = stone ? MIX(R.pc, 1 - Math.pow(0.93, R.depth - 1)) : MIX(R.pc, 0.16), solid = MIX(R.pc, 0.46), dd = b - a + 1;
    const fillDays = k === 'done' ? dd : (k === 'todo' || k === 'backlog') ? 0 : Math.max(1, Math.min(dd - 1, TODAY - a + 1));
    const fw = p ? Math.round(dd * dw * p[0] / p[1]) : fillDays * dw, corner = k === 'blocked' ? 'linear-gradient(225deg, #FFB800 0 6px, transparent 6px), ' : stone ? 'repeating-linear-gradient(45deg, rgba(255,255,255,0.05) 0 4px, transparent 4px 8px), ' : '';
    const W = Math.max(dd * dw, 10), edge = 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + RH + '"><path d="M0.5 0.5 H' + (W - 0.5) + ' V' + (RH - 0.5) + ' H6.5 L0.5 ' + (RH - 6.5) + ' Z" fill="none" stroke="' + solid + '"/></svg>') + '") 0 0 / ' + W + 'px ' + RH + 'px no-repeat, ';
    const kc = { bg: corner + edge + 'linear-gradient(90deg, ' + solid + ' 0 ' + fw + 'px, ' + faint + ' ' + fw + 'px)', fg: stone ? '#7A7A7A' : '#FFFFFF', solid }, name = R.label, w = W;
    if (!on) BARS.push({ r, a, b, c: kc.solid, live: stone ? '' : LIVE(a, b) });
    items.push({ name, grp: !!grp, chev: CHEV(on), click: grp ? toggle(R.n.id) : h(() => selectTask(R.n.id)),
      enter: h(() => tlSet({ hb: { n: name, l: a * dw, t: r * RH, w, bg: kc.bg, fg: kc.fg, g: !!grp, o: on } })), leave: h(() => tlSet({ hb: null })),
      st: 'position: absolute; z-index: 2; left: ' + (a * dw) + 'px; width: ' + w + 'px; top: ' + (r * RH) + 'px; height: ' + RH + 'px; background: ' + (on ? 'transparent' : kc.bg) + '; ' + (on ? '' : WORKSHAPE) + ' cursor: ' + (stone ? 'not-allowed' : 'pointer') + ';' + (on || stone ? '' : LIVE(a, b)),
      in: 'width: 100%; height: 100%; box-sizing: border-box; padding: 0 ' + (p ? 36 : 8) + "px 0 8px; display: flex; align-items: center; font: 700 10px/1 'IBM Plex Mono', monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: " + (on ? '#E6E6E6' : kc.fg) });
    if (p) PROG(r, a, b, p, R.pc, on);
  };
  // Milestone (Types board): one day = a short solid marker; a range = a tinted bar to the end date. Purple, big 45° cut bottom-right.
  const MSCUT = 'clip-path: polygon(0 0, 100% 0, 100% 4px, calc(100% - 14px) 100%, 0 100%);';
  const msMark = r => { const R = rows[r], t = R.n.t, done = bucket(t.status) === 'done', e0 = tlDay(t.deadline || t.start), s0 = t.start ? tlDay(t.start) : e0; if (e0 == null) return;
    const a = IX(Math.min(s0, e0)), b = IX(Math.max(s0, e0)), one = !t.start || a === b, name = R.label, w = one ? Math.max(dw, Math.min(150, name.length * 6.4 + 26)) : (b - a + 1) * dw;
    const bg = one ? (done ? '#A78BFA' : 'linear-gradient(#141414,#141414) padding-box, #A78BFA') : (done ? 'rgba(167,139,250,0.55)' : 'rgba(167,139,250,0.26)');
    items.push({ name, click: h(() => selectTask(R.n.id)), enter: h(() => tlSet({ hb: null })), leave: h(() => tlSet({ hb: null })),
      st: 'position: absolute; z-index: 3; left: ' + (a * dw) + 'px; width: ' + w + 'px; top: ' + (r * RH + 1) + 'px; height: ' + (RH - 2) + 'px; cursor: pointer; background: ' + bg + '; ' + (one ? (done ? '' : 'border: 1px solid #A78BFA; box-sizing: border-box;') : 'box-shadow: inset 2px 0 0 #A78BFA;') + MSCUT + (!done && a <= TODAY && TODAY <= b ? ' animation: tlLive 3.2s ease-in-out infinite;' : ''),
      in: "width: 100%; height: 100%; box-sizing: border-box; padding: 0 16px 0 8px; display: flex; align-items: center; gap: 6px; font: 700 10px/1 'IBM Plex Mono', monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: " + (one && done ? '#0E0E0E' : '#E3DAFF') }); };
  // Routine (Types board): one notched mark each time it comes up; solid once done, striped when coming up, faint when skipped
  const RTCUT = 'clip-path: polygon(0 0, calc(50% - 6px) 0, calc(50% - 4px) 2px, calc(50% + 4px) 2px, calc(50% + 6px) 0, 100% 0, 100% 100%, calc(50% + 6px) 100%, calc(50% + 4px) calc(100% - 2px), calc(50% - 4px) calc(100% - 2px), calc(50% - 6px) 100%, 0 100%);';
  const rtMarks = r => { const R = rows[r], t = R.n.t, o = t.occ || {}, d0 = day(0), base = Math.floor(d0.getTime() / 864e5);
    routineHits(t, base, base + N - 1).forEach(dn => { const i = dn - base, ds = dstr(dn), v = o[ds], past = i < TODAY;
      const bg = v === 'done' ? '#39D98A' : v === 'skip' ? 'repeating-linear-gradient(45deg, rgba(230,230,230,0.35) 0 2px, transparent 2px 4px)' : past ? 'rgba(57,217,138,0.18)' : 'repeating-linear-gradient(45deg, rgba(57,217,138,0.6) 0 2px, transparent 2px 4px)';
      items.push({ name: '', click: h(() => selectTask(R.n.id)), in: '', st: 'position: absolute; z-index: 3; left: ' + (i * dw + Math.max(1, (dw - Math.min(20, dw - 2)) / 2)) + 'px; width: ' + Math.max(6, Math.min(20, dw - 2)) + 'px; top: ' + (r * RH + 3) + 'px; height: ' + (RH - 6) + 'px; cursor: pointer; background: ' + bg + '; ' + (dw >= 14 ? RTCUT : '') }); }); };
  const objCard = (r, a, b, color, total, p) => { const R = rows[r], on = isOpen(R.n), rgb = RGB(color), pw = p ? Math.round((b - a + 1) * dw * p[0] / p[1]) : 0;
    let r1 = r; for (let k = r + 1; k < rows.length && (rows[k].kind === 'task' || rows[k].kind === 'sub'); k++) r1 = k;
    if (on) items.push({ name: '', in: '', st: 'position: absolute; z-index: 1; pointer-events: none; left: ' + (a * dw) + 'px; width: ' + ((b - a + 1) * dw) + 'px; top: ' + (r * RH) + 'px; height: ' + ((r1 - r + 1) * RH) + 'px; background: rgba(' + rgb + ',0.07); ' + WORKSHAPE });
    if (on) OUTLINE(a * dw, r * RH, (b - a + 1) * dw, (r1 - r + 1) * RH, color);
    const name = R.label + (on || p ? '' : '  ·  ' + total);
    items.push({ name, grp: true, chev: CHEV(on), click: toggle(R.n.id),
      enter: on ? -1 : h(() => tlSet({ hb: { n: name, l: a * dw, t: r * RH, w: (b - a + 1) * dw, k: 'obj', c: color, g: true } })), leave: h(() => tlSet({ hb: null })),
      st: 'position: absolute; z-index: 2; left: ' + (a * dw) + 'px; width: ' + ((b - a + 1) * dw) + 'px; top: ' + (r * RH) + 'px; height: ' + RH + 'px; cursor: pointer; background: ' + (on ? 'transparent' : p ? 'linear-gradient(90deg, ' + MIX(color, 0.46) + ' 0 ' + pw + 'px, ' + MIX(color, 0.16) + ' ' + pw + 'px)' : 'rgba(' + rgb + ',0.28)') + '; ' + (on ? '' : WORKSHAPE),
      in: 'width: 100%; height: 100%; box-sizing: border-box; padding: 0 ' + (p ? 36 : 8) + "px 0 8px; display: flex; align-items: center; font: 700 10px/1 'IBM Plex Mono', monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: " + (on || !p ? color : '#FFFFFF') });
    if (p) PROG(r, a, b, p, color, on); };
  const frame = (r0, r1, a, b) => { items.push({ name: '', in: '', st: 'position: absolute; z-index: 1; pointer-events: none; left: ' + (a * dw) + 'px; width: ' + ((b - a + 1) * dw) + 'px; top: ' + (r0 * RH) + 'px; height: ' + ((r1 - r0 + 1) * RH) + 'px; background: rgba(' + RGB(rows[r0].pc) + ',0.07); ' + WORKSHAPE });
    OUTLINE(a * dw, r0 * RH, (b - a + 1) * dw, (r1 - r0 + 1) * RH, rows[r0].pc, 0.12); };
  for (let i = 0; i < N; i++) if (day(i).getUTCDay() === 5) tints.push({ st: 'position: absolute; z-index: 0; pointer-events: none; top: 0; bottom: 0; left: ' + (i * dw) + 'px; width: ' + (Math.min(2, N - i) * dw) + 'px; background: repeating-linear-gradient(45deg, rgba(255,255,255,0.016) 0 4px, transparent 4px 5.66px)' });
  let depPath = '', depNodes = '';
  const dep = (r1, a, r2, b) => {
    const x1 = a * dw, x2 = b * dw, yA = r1 * RH + 10 + 0.5, yB = r2 * RH + 10 + 0.5, dy = Math.abs(yB - yA), S2 = 6, hh = v => v + 0.5;
    const node = (px, py) => { depNodes += '<rect x="' + (px - 1) + '" y="' + (py - 1) + '" width="3" height="3" fill="#FFB800"/>'; };
    if (x2 - x1 >= 2 * S2 + dy) { const sx = x2 - S2 - dy; depPath += 'M' + x1 + ' ' + yA + ' H' + sx + ' L' + (sx + dy) + ' ' + yB + ' H' + x2 + ' '; node(x1, yA - 0.5); node(x2 - 1, yB - 0.5); return; }
    if (x2 - x1 >= 2 * S2) { const xm = Math.round((x1 + x2) / 2); depPath += 'M' + x1 + ' ' + yA + ' H' + hh(xm) + ' V' + yB + ' H' + x2 + ' '; node(x1, yA - 0.5); node(x2 - 1, yB - 0.5); return; }
    const A = BARS.find(x => x.r === r1), aStart = (A ? A.a : a - 1) * dw, yBot = (r1 + (r2 > r1 ? 1 : 0)) * RH, d = Math.abs(yB - yBot);
    const xs = Math.max(aStart + 9, Math.min(x1 - 8, x2 - S2 - d)) + 0.5;
    if (x2 - xs >= d + S2) depPath += 'M' + xs + ' ' + yBot + ' L' + (xs + d) + ' ' + yB + ' H' + x2 + ' ';
    else depPath += 'M' + xs + ' ' + yBot + ' V' + yB + ' H' + x2 + ' ';
    node(xs - 0.5, yBot); node(x2, yB - 0.5); };
  // ---- marks for the real tasks ----
  const DEPS = [];
  rows.forEach((R, r) => {
    const n = R.n;
    if (R.kind === 'pillar') return;
    if (R.kind === 'obj') { const sp = sub(n); if (sp) objCard(r, IX(sp[0]), IX(sp[1]), R.pc, n.kids.length, prog(n)); return; }
    const tty = n.t && !n.kids.length ? taskType(n.t) : 'work';
    if (tty === 'milestone') { if (TL.show.ms) msMark(r); return; }
    if (tty === 'routine') { if (TL.show.rt) rtMarks(r); return; }
    if (!TL.show.work) return;
    const sp = n.kids.length ? sub(n) : span1(n); if (!sp) return;
    const a = IX(sp[0]), b = IX(sp[1]), k = bucket(n.t.status);
    if (n.kids.length && isOpen(n)) { let r1 = r; while (r1 + 1 < rows.length && rows[r1 + 1].depth > R.depth) r1++; frame(r, r1, a, b); }
    bar(r, a, b, k, n.kids.length ? n.kids.length : 0, n.kids.length ? (prog(n) || [0, 1]) : null);
    (n.t.blockedByIds || []).forEach(x => { const kid = find(x) ? x : byNid.get(x); if (kid != null && rowOf.has(kid)) DEPS.push([kid, n.id]); });
  });
  if (TL.show.work) DEPS.forEach(([f, t2]) => { const rf = rowOf.get(f), rt2 = rowOf.get(t2), F = rows[rf].n, T = rows[rt2].n; const fs = F.kids.length ? sub(F) : span1(F), ts = T.kids.length ? sub(T) : span1(T); if (fs && ts) dep(rf, IX(fs[1]) + 1, rt2, IX(ts[0])); });
  BARS.forEach(x => BARS.forEach(y => { if (y.r !== x.r + 1) return; const l = Math.max(x.a * dw + 6, y.a * dw), rr = Math.min((x.b + 1) * dw, (y.b + 1) * dw); if (rr <= l) return;
    items.push({ name: '', in: '', st: 'position: absolute; z-index: 2; pointer-events: none; left: ' + l + 'px; width: ' + (rr - l) + 'px; top: ' + (y.r * RH - 1) + 'px; height: 1px; background: ' + x.c + ';' + x.live });
    items.push({ name: '', in: '', st: 'position: absolute; z-index: 2; pointer-events: none; left: ' + l + 'px; width: ' + (rr - l) + 'px; top: ' + (y.r * RH) + 'px; height: 1px; background: ' + y.c + ';' + y.live }); }));
  const HB = S.hb;
  return { H, rows, items, lines, tints, months, weeks, days, N, dw, RH, LW, TODAY, day, byId: byIdN, rowOf, lo,
    fullName: HB ? HB.n : '',
    fullSt: HB && !HB.o ? 'position: absolute; z-index: 6; pointer-events: none; left: ' + HB.l + 'px; top: ' + HB.t + 'px; min-width: ' + HB.w + 'px; height: ' + RH + 'px; box-sizing: border-box; padding: 0 8px 0 ' + (HB.g ? 23 : 8) + "px; display: flex; align-items: center; white-space: nowrap; font: 700 10px/1 'IBM Plex Mono', monospace; background: " + (HB.k === 'obj' ? MIX(HB.c, 0.28) : HB.bg) + '; color: ' + (HB.k === 'obj' ? HB.c : HB.fg) + '; ' + WORKSHAPE : 'display: none',
    depSvg: 'position: absolute; z-index: 3; left: 0; top: 0; width: ' + (N * dw) + 'px; height: ' + (rows.length * RH) + 'px; pointer-events: none; background: url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + N * dw + '" height="' + rows.length * RH + '"><path d="' + (depPath || 'M0 0') + '" fill="none" stroke="#FFB800" stroke-width="1"/>' + depNodes + '</svg>') + '") no-repeat 0 0',
    rulerBand: RH0 ? 'position: absolute; z-index: 1; top: 0; bottom: 0; pointer-events: none; left: ' + (RH0.a * dw) + 'px; width: ' + (RH0.n * dw) + 'px; background: rgba(255,255,255,0.045)' : 'display: none',
    treeCol: 'position: sticky; left: 0; z-index: 4; flex: none; width: ' + LW + 'px; background: #121212; box-shadow: inset -1px 0 0 #2A2A2A',
    plot: 'position: relative; flex: none; width: ' + (N * dw) + 'px; height: ' + (rows.length * RH) + 'px',
    canvasW: 'position: relative; width: ' + (LW + N * dw) + 'px; min-height: 100%',
    corner: "position: sticky; left: 0; z-index: 6; flex: none; width: " + LW + "px; box-sizing: border-box; padding: 0 16px; display: flex; align-items: center; background: #121212; box-shadow: inset -1px 0 0 #343434, inset 0 -1px 0 #343434; font: 700 10px/1 'IBM Plex Mono', monospace; letter-spacing: 2px; color: #6E6E6E",
    corner2: 'position: sticky; left: 0; z-index: 6; flex: none; width: ' + LW + 'px; background: #121212; box-shadow: inset -1px 0 0 #343434, inset 0 -1px 0 #343434',
    bgCols: 'position: absolute; left: 0; top: 0; bottom: 0; width: ' + (N * dw) + 'px; background-image: linear-gradient(90deg, #1A1A1A 1px, transparent 1px), conic-gradient(from 270deg at 2px 2px, #131313 90deg, transparent 0); background-size: ' + (7 * dw) + 'px 100%, ' + dw + 'px 20px; background-position: 0 0, -1px -1px',
    todayLine: 'position: absolute; z-index: 0; top: 0; bottom: 0; left: ' + (TODAY * dw) + 'px; width: ' + dw + 'px; background: rgba(57,217,138,0.16); animation: tlBreathe 3.2s ease-in-out infinite' };
}
const tlQ = v => String(v == null ? '' : v).replace(/"/g, '&quot;');   // styles carry url("…") drawings: quote them for the attribute
// ---------- the design's markup ----------
const tlA = (k, i) => i >= 0 ? ` data-${k}="${i}"` : '';
const tlEv = o => tlA('c', o.click) + tlA('e', o.enter) + tlA('l', o.leave);
function tlDaysHTML(v) { const S = TL.s, dw = v.dw;
  return v.days.map(d => { const hv = (d.i === S.hc || (S.rh && S.rh.k === 'd' && S.rh.a === d.i)) && !d.t;
    const st = (hv ? 'color: #FFFFFF !important; background: rgba(255,255,255,0.12); ' : '') + 'flex: none; width: ' + dw + "px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; font: " + (d.t ? '800' : '600') + " 10px/1 'IBM Plex Mono', monospace; box-shadow: inset -1px 0 0 #2C2C2C, inset 0 -1px 0 #2C2C2C; cursor: pointer; " + (d.t ? 'color: #0A0A0A; background: #39D98A;' : d.we ? 'color: #4C4C4C; background: #0E0E0E;' : d.i < v.TODAY ? 'color: #6E6E6E;' : 'color: #D6D6D6;');
    return `<div style="${tlQ(st)}"${tlEv(d.rs)}>${d.n}</div>`; }).join(''); }
function tlTreeHTML(v) { const S = TL.s;
  return v.rows.map((r, i) => { const hot = i === S.hr || r.sel;
    const chev = r.group ? `<svg width="9" height="6" viewBox="0 0 9 6" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style="${tlQ(r.chev)}"><path d="M1 1.25 L4.5 4.75 L8 1.25"></path></svg>` : '';
    return `<div style="${r.head}${hot ? ' box-shadow: inset 0 0 0 1px rgba(255,255,255,0.35); color: #FFFFFF;' : ''}"${tlA('c', r.click >= 0 ? r.click : r.sclick)}><span style="${tlQ(r.guide)}"></span><span style="${tlQ(r.slot)}"></span>${chev}<span style="${tlQ(r.icon)}"></span><span style="overflow: hidden; text-overflow: ellipsis; min-width: 0">${esc(r.label)}</span>${r.count ? `<span style="${tlQ(r.countSt || "margin-left: auto; padding-left: 8px; flex: none; font: 700 9px/1 'IBM Plex Mono', monospace; color: #6E6E6E")}">${esc(r.count)}</span>` : ''}</div>`; }).join(''); }
function tlHoverHTML(v) { const S = TL.s, dw = v.dw, RH = v.RH, hc = S.hc, hr = S.hr, hov = hc >= 0 && hr >= 0 && hr < v.rows.length && hc < v.N; if (!hov) return '';
  const hd = v.day(hc), WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], NOPE = 'position: absolute; pointer-events: none; ';
  return `<div style="${NOPE}z-index: 1; top: 0; bottom: 0; left: ${hc * dw}px; width: ${dw}px; background: rgba(255,255,255,0.035)"></div>
    <div style="${NOPE}z-index: 1; left: 0; right: 0; top: ${hr * RH}px; height: ${RH}px; background: rgba(255,255,255,0.035)"></div>
    <div style="${NOPE}z-index: 5; left: ${hc * dw - 1}px; top: ${hr * RH - 1}px; width: ${dw + 2}px; height: ${RH + 2}px; box-sizing: border-box; background: linear-gradient(rgba(10,10,10,0.55), rgba(10,10,10,0.55)) 2px 2px / calc(100% - 4px) calc(100% - 4px) no-repeat; box-shadow: inset 0 0 0 2px #E6E6E6"></div>
    <div style="${NOPE}z-index: 7; left: ${hc * dw + dw / 2 - 4}px; top: ${hr * RH + RH / 2 - 1}px; width: 8px; height: 2px; background: #FFFFFF"></div>
    <div style="${NOPE}z-index: 7; left: ${hc * dw + dw / 2 - 1}px; top: ${hr * RH + RH / 2 - 4}px; width: 2px; height: 8px; background: #FFFFFF"></div>
    <div style="${NOPE}z-index: 8; left: ${S.px + 12}px; top: ${S.py + 12}px; padding: 4px 7px; background: #FFFFFF; color: #0A0A0A; font: 700 10px/1 'IBM Plex Mono', monospace; white-space: nowrap; clip-path: polygon(0 0, 100% 0, 100% 100%, 4px 100%, 0 calc(100% - 4px))">${WD[hd.getUTCDay()]} ${MS3[hd.getUTCMonth()]} ${hd.getUTCDate()}  ·  ${esc(v.rows[hr].label)}</div>`; }
function tlBuild() {
  let el = byId('obx-tl'); if (el) return el;
  el = document.createElement('section'); el.id = 'obx-tl';
  const c = document.querySelector('.container'); c.parentNode.insertBefore(el, c);
  // events from the design's handlers, by index
  const run = (attr, e) => { const t = e.target.closest && e.target.closest('[data-' + attr + ']'); if (!t || !el.contains(t)) return null; const f = TL.v && TL.v.H[+t.dataset[attr]]; if (f) f(e, t); return t; };
  el.addEventListener('click', e => {
    if (e.target.closest('[data-tlz]')) { tlSet({ dw: +e.target.closest('[data-tlz]').dataset.tlz }); return; }
    const sh = e.target.closest('[data-tlshow]'); if (sh) { TL.show[sh.dataset.tlshow] = !TL.show[sh.dataset.tlshow]; LS.set('obx_tl_show', TL.show); tlRender(true); return; }
    if (e.target.closest('[data-tltoday]')) { const sc = byId('obx-tl-scroll'); if (sc && TL.v) sc.scrollTo({ left: Math.max(0, (TL.v.TODAY - 7) * TL.v.dw), behavior: 'smooth' }); return; }
    if (e.target.closest('[data-tlx]')) { tlToggle(false); return; }
    run('c', e);
  });
  el.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-e]'); if (t && !t.contains(e.relatedTarget)) run('e', e); });
  el.addEventListener('mouseout', e => { const t = e.target.closest && e.target.closest('[data-l]'); if (t && !t.contains(e.relatedTarget)) { const f = TL.v && TL.v.H[+t.dataset.l]; if (f) f(); } });
  el.addEventListener('mousemove', e => { const p = e.target.closest && e.target.closest('#obx-tl-plot'); if (!p || !TL.v) return; const r = p.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    tlSet({ hc: Math.floor(x / TL.v.dw), hr: Math.floor(y / TL.v.RH), px: Math.round(x), py: Math.round(y) }); });
  el.addEventListener('mouseleave', () => tlSet({ hc: -1, hr: -1 }));
  el.addEventListener('mouseout', e => { if (e.target.closest && e.target.closest('#obx-tl-plot') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('#obx-tl-plot'))) tlSet({ hc: -1, hr: -1 }); });
  // hold the right mouse button and drag: the timeline moves freely in any direction (no menu pops up)
  let pan = null;
  el.addEventListener('pointerdown', e => { if (e.button !== 2) return; const sc = byId('obx-tl-scroll'); if (!sc || !sc.contains(e.target)) return;
    e.preventDefault(); pan = { x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop }; el.setPointerCapture(e.pointerId); el.classList.add('obx-tl-panning'); });
  el.addEventListener('pointermove', e => { if (!pan) return; const sc = byId('obx-tl-scroll'); if (!sc) return; sc.scrollLeft = pan.l - (e.clientX - pan.x); sc.scrollTop = pan.t - (e.clientY - pan.y); });
  const endPan = e => { if (!pan) return; pan = null; el.classList.remove('obx-tl-panning'); try { el.releasePointerCapture(e.pointerId); } catch (x) {} };
  el.addEventListener('pointerup', endPan); el.addEventListener('pointercancel', endPan);
  el.addEventListener('contextmenu', e => { if (byId('obx-tl-scroll') && byId('obx-tl-scroll').contains(e.target)) e.preventDefault(); });
  el.addEventListener('wheel', e => { if (!e.ctrlKey || !TL.v) return; e.preventDefault(); const steps = [12, 16, 20, 24, 32, 40, 48, 64], k = steps.indexOf(TL.s.dw), v = steps[Math.max(0, Math.min(steps.length - 1, (k < 0 ? 2 : k) + (e.deltaY < 0 ? 1 : -1)))]; tlSet({ dw: v }); }, { passive: false });
  return el;
}
// the hover cursor keeps its pieces and only moves them, so the ring, the plus and the tag glide from cell to cell
function tlPaintHover() { const v = TL.v; if (!v) return; const d = byId('obx-tl-days'), t = byId('obx-tl-tree'), hv = byId('obx-tl-hov'); if (d) d.innerHTML = tlDaysHTML(v); if (t) t.innerHTML = tlTreeHTML(v);
  if (!hv) return; const tmp = document.createElement('div'); tmp.innerHTML = tlHoverHTML(v); const nw = [...tmp.children];
  if (!nw.length) { hv.classList.add('off'); return; }
  const was = hv.classList.contains('off') || hv.children.length !== nw.length; hv.classList.remove('off');
  if (was) { hv.innerHTML = ''; nw.forEach(n => hv.appendChild(n)); hv.classList.add('snap'); requestAnimationFrame(() => hv.classList.remove('snap')); return; }
  const cell = TL.s.hc + ',' + TL.s.hr, moved = cell !== TL.cell; TL.cell = cell;
  nw.forEach((n, i) => { const o = hv.children[i]; if (o.getAttribute('style') !== n.getAttribute('style')) o.setAttribute('style', n.getAttribute('style')); if (o.textContent !== n.textContent) o.textContent = n.textContent;
    if (moved && (i === 3 || i === 4)) { o.classList.remove('pop'); void o.offsetWidth; o.classList.add('pop'); } }); }
function tlRender(force) {
  if (!TL.on) return;
  const el = tlBuild(), v = tlVals(); if (!v) return;
  const sig = JSON.stringify([TL.s.dw, TL.s.open, TL.s.rh, TL.s.hb, TL.show, st.sel, v.rows.map(r => [r.n.id, r.label, r.n.t ? [r.n.t.status, startOf(r.n.t), r.n.t.deadline, r.n.t.blockedByIds, r.n.t.type || '', r.n.t.rep || '', r.n.t.occ || '', r.n.t.start || ''] : 0]), v.lo]);
  if (!force && sig === TL.sig) return; TL.sig = sig; TL.v = v;
  const dw = v.dw, zb = on => "padding: 7px 12px; border: none; cursor: pointer; font: 700 10px/1 'IBM Plex Mono', monospace; letter-spacing: 1px; " + (on ? 'background: #43D9FF; color: #0A0A0A;' : 'background: transparent; color: #9A9A9A;');
  const chip = (k, n, on, shape) => `<span data-tlshow="${k}" style="cursor: pointer; ${shape}${on ? '' : ' opacity: 0.35;'}">${n}</span>`;
  const sc0 = byId('obx-tl-scroll'), keep = sc0 ? [sc0.scrollLeft, sc0.scrollTop] : null;
  el.innerHTML = `<div class="obx-tl-wrap">
  <div style="flex: none; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 8px 20px; background: #141414; border-bottom: 1px solid #2A2A2A">
    <span style="font: 700 17px/1 'IBM Plex Mono', monospace; letter-spacing: 3px; color: #E6E6E6">TIMELINE</span>
    <div style="display: flex; border: 1px solid #333"><button type="button" data-tlz="40" style="${tlQ(zb(dw >= 36))}">DAYS</button><button type="button" data-tlz="20" style="${tlQ(zb(dw >= 18 && dw < 36))}">WEEKS</button><button type="button" data-tlz="12" style="${tlQ(zb(dw < 18))}">MONTHS</button></div>
    <div style="display: flex; gap: 6px; font-size: 10px; font-weight: 700; letter-spacing: 1px; font-family: 'IBM Plex Mono', monospace">
      ${chip('work', 'WORK', TL.show.work, 'padding: 6px 10px; background: #262626; color: #CFCFCF; clip-path: polygon(0 0, 100% 0, 100% 100%, 4px 100%, 0 calc(100% - 4px));')}
      ${chip('ms', 'MILESTONES', TL.show.ms, 'padding: 6px 12px 6px 10px; background: rgba(167,139,250,0.22); color: #C9B8FF; clip-path: polygon(0 0, 100% 0, 100% 6px, calc(100% - 18px) 100%, 0 100%);')}
      ${chip('rt', 'ROUTINES', TL.show.rt, 'padding: 6px 10px; background: rgba(57,217,138,0.18); color: #9BEFC4; clip-path: polygon(0 0, calc(50% - 7px) 0, calc(50% - 5px) 2px, calc(50% + 5px) 2px, calc(50% + 7px) 0, 100% 0, 100% 100%, calc(50% + 7px) 100%, calc(50% + 5px) calc(100% - 2px), calc(50% - 5px) calc(100% - 2px), calc(50% - 7px) 100%, 0 100%);')}
    </div>
    <div style="flex: 1"></div>
    <span data-tltoday="1" style="cursor: pointer; padding: 7px 12px; border: 1px solid #39D98A; color: #39D98A; font: 700 10px/1 'IBM Plex Mono', monospace; letter-spacing: 1px">TODAY</span>
    <button type="button" data-tlx="1" aria-label="Close timeline" style="width: 30px; height: 30px; border: 1px solid #333; background: #1C1C1C; color: #E6E6E6; font-size: 16px; cursor: pointer; display: flex; align-items: center; justify-content: center"><i class="ti ti-chevron-up"></i></button>
  </div>
  <div id="obx-tl-scroll" class="obx-tl-scroll" style="flex: 1; overflow: auto; position: relative">
    <div style="${tlQ(v.canvasW)}">
      <div style="position: sticky; top: 0; z-index: 5; background: #121212; box-shadow: inset 0 1px 0 #343434, 0 1px 0 #3A3A3A">
        <div style="display: flex; height: 20px"><div style="${tlQ(v.corner)}"><svg width="12" height="10" viewBox="0 0 12 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style="margin-right: 8px"><path d="M0 1h12M0 5h8M0 9h10"/></svg>ALL TASKS</div>${v.months.map(m => `<div style="${tlQ(m.st)}"${tlEv(m)}>${m.label}&nbsp;<span style="color: #6E6E6E; font-weight: 500">${String(Math.floor(m.key / 100))}</span></div>`).join('')}</div>
        <div style="display: flex; height: 20px"><div style="${tlQ(v.corner2)}"></div>${v.weeks.map(m => `<div style="${tlQ(m.st)}"${tlEv(m)}>${m.label}</div>`).join('')}</div>
        <div style="display: flex; height: 20px"><div style="${tlQ(v.corner2)}"></div><div id="obx-tl-days" style="display: flex">${tlDaysHTML(v)}</div></div>
      </div>
      <div style="display: flex">
        <div id="obx-tl-tree" style="${tlQ(v.treeCol)}">${tlTreeHTML(v)}</div>
        <div id="obx-tl-plot" style="${tlQ(v.plot)}">
          <div style="${tlQ(v.bgCols)}"></div>
          <div style="${tlQ(v.rulerBand)}"></div>
          <div style="${tlQ(v.depSvg)}"></div>
          <div style="${tlQ(v.fullSt)}">${esc(v.fullName)}</div>
          ${v.tints.map(t => `<div style="${tlQ(t.st)}"></div>`).join('')}
          <div class="tl-today" style="${tlQ(v.todayLine)}"></div>
          ${v.lines.map(x => `<div style="${tlQ(x.st)}"></div>`).join('')}
          ${v.items.map(b => `<div style="${tlQ(b.st)}"${tlEv({ click: b.click == null ? -1 : b.click, enter: b.enter == null ? -1 : b.enter, leave: b.leave == null ? -1 : b.leave })}><div style="${tlQ(b.in)}">${b.grp ? `<svg width="9" height="6" viewBox="0 0 9 6" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style="${tlQ(b.chev)}"><path d="M1 1.25 L4.5 4.75 L8 1.25"></path></svg>` : ''}${esc(b.name)}</div></div>`).join('')}
          <div id="obx-tl-hov">${tlHoverHTML(v)}</div>
        </div>
      </div>
    </div>
  </div></div>`;
  const sc = byId('obx-tl-scroll');
  if (keep) { sc.scrollLeft = keep[0]; sc.scrollTop = keep[1]; }
  else sc.scrollLeft = Math.max(0, (v.TODAY - 7) * dw);
  tlFollowSel();
}
// selecting a task anywhere (the side panel, Today, a bar) brings the timeline to it: its parents open, and it is centred
function tlFollowSel() {
  if (!TL.on || !TL.v || !st.sel || TL.lastSel === st.sel) return;
  const v = TL.v; let n = null; try { n = treeData().out; } catch (e) { return; }
  // open every parent above the selected task
  const path = []; const seek = (k, trail) => { if (k.id === st.sel) { path.push(...trail); return true; } return k.kids.some(c => seek(c, [...trail, k])); };
  if (!n.some(p => seek(p, []))) { TL.lastSel = st.sel; return; }
  const need = path.filter(k => k.lvl >= 1 && !(k.lvl === 1 ? TL.s.open[k.id] !== false : TL.s.open[k.id]));
  if (need.length) { const o = { ...TL.s.open }; need.forEach(k => { o[k.id] = true; }); TL.s.open = o; LS.set('obx_tl_open2', o); TL.sig = ''; tlRender(true); return; }
  TL.lastSel = st.sel;
  const r = v.rowOf.get(st.sel), sc = byId('obx-tl-scroll'); if (r == null || !sc) return;
  const it = v.rows[r], t = it.n.t || it.n.doc || {}, a0 = tlDay(startOf(t)), b0 = tlDay(t.deadline), a = (a0 == null ? b0 : a0), b = (b0 == null ? a : b0);
  const mid = a == null ? v.TODAY : ((Math.min(a, b) + Math.max(a, b)) / 2 - v.lo);
  sc.scrollTo({ left: Math.max(0, (mid + 0.5) * v.dw - (sc.clientWidth - v.LW) / 2), top: Math.max(0, r * v.RH + 60 - sc.clientHeight / 2), behavior: 'smooth' });
}
setInterval(() => { if (TL.on) { tlRender(false); tlFollowSel(); } }, 700);
// the day strip opens the timeline
{ const hook = () => { const bar = document.querySelector('.colorbar'); if (bar && !bar._tl) { bar._tl = 1; bar.addEventListener('click', e => { e.stopPropagation(); tlToggle(); }); } }; hook(); setTimeout(hook, 500); }
if (TL.on) setTimeout(() => tlToggle(true), 400);
function stripPeek() {   // the selected task's dates, drawn under the day strip; shows while the mouse is on the strip
  const bar = document.querySelector('.colorbar.obx-days'); if (!bar) return;
  let pk = bar.querySelector('.obx-days-peek'); if (!pk) { pk = document.createElement('div'); pk.className = 'obx-days-peek'; bar.appendChild(pk); }
  { let qq = pk.querySelector('.qinfo'); if (!qq) { qq = document.createElement('span'); qq.className = 'qinfo'; } if (qq.textContent !== (bar.dataset.q || '')) qq.textContent = bar.dataset.q || ''; pk._qq = qq; }
  const t = st.sel && find(st.sel), first = bar.querySelector('i'); if (!t || !first) { pk.innerHTML = '<span class="hint">Click to open the timeline</span>'; pk.appendChild(pk._qq); return; }
  const Q = quarterInfo(), cw = (bar.clientWidth || window.innerWidth) / Q.n, today = tlDay(FMT_DAY.format(new Date())), back = Q.ti;
  const a0 = tlDay(startOf(t)), b0 = tlDay(t.deadline), a = a0 == null ? b0 : a0, b = b0 == null ? a : b0;
  if (a == null) { pk.innerHTML = `<span class="hint">${esc(t.name)} · no dates · click to open the timeline</span>`; pk.appendChild(pk._qq); return; }
  const l0 = (Math.min(a, b) - today + back) * cw, w0 = (Math.abs(b - a) + 1) * cw, l = Math.max(0, l0), w = Math.max(0, Math.min(bar.clientWidth || window.innerWidth, l0 + w0) - l), c = (PILLARS.find(p => p[0] === PILLAR_IMG(t.pillarName)) || [0, 0, '#E6E6E6'])[2];
  const k = `${t.id}|${l}|${w}|${t.name}|${c}`; if (pk.dataset.k === k) return; pk.dataset.k = k;
  pk.innerHTML = `<i class="pb" style="left:${l}px;width:${Math.max(w, 10)}px;--pc:${c}"><span>${esc(t.name)}</span></i>`; pk.appendChild(pk._qq);
}
setInterval(stripPeek, 700);
// ---- BACKUP: one click downloads everything (tasks with dates and statuses, pages, comments, days, logs state, the tree) as one file.
// First click shows how many reads it will cost (counted cheaply first); second click within 6 seconds runs it.
const BK_COLS = ['tasks', 'docs', 'comments', 'days', 'activity', 'profiles', 'meetings', 'images', 'meta', 'tree'];
async function exportBackup(btn) {
  const lb = btn.querySelector('span');
  if (!btn._armed) {
    lb.textContent = 'Counting…';
    let n = 0, ok = 0; for (const c of BK_COLS) { try { n += (await getCountFromServer(collection(db, c))).data().count; ok++; } catch (e) {} } if (!ok) { lb.textContent = 'Can\'t reach the database now'; setTimeout(() => { lb.textContent = ''; }, 4000); return; }
    btn._armed = n; lb.textContent = `${n.toLocaleString()} reads (${(n / 500).toFixed(1)}% of today's free limit) · click again`;
    clearTimeout(btn._t); btn._t = setTimeout(() => { btn._armed = 0; lb.textContent = ''; }, 6000); return;
  }
  clearTimeout(btn._t); btn._armed = 0; lb.textContent = 'Backing up…';
  const iso = v => (v && typeof v.toDate === 'function') ? v.toDate().toISOString() : v;
  const clean = o => JSON.parse(JSON.stringify(o, (k, v) => iso(v)));
  const out = { kind: 'OFF BOX operations backup', made: new Date().toISOString(), by: st.me, collections: {} };
  out.skipped = {};
  for (const c of BK_COLS) { try { const s = await getDocs(collection(db, c)); out.collections[c] = s.docs.map(d => ({ id: d.id, ...clean(d.data()) })); } catch (e) { out.skipped[c] = String(e.code || e.message || e); } }   // a part we can't read is noted in the file, the rest still saves
  if (!Object.keys(out.collections).length) { lb.textContent = 'Backup failed: can\'t reach the database now'; setTimeout(() => { lb.textContent = ''; }, 6000); return; }
  const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `offbox-backup-${todayStr()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  const total = Object.values(out.collections).reduce((x, l) => x + l.length, 0);
  lb.textContent = `Saved ${total.toLocaleString()} items`; setTimeout(() => { lb.textContent = ''; }, 5000);
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#obx-backup'); if (b) exportBackup(b); });
dayStrip(); setInterval(dayStrip, 60e3); window.addEventListener('resize', () => dayStrip());

mount();
try {
  const a = JSON.parse(localStorage.getItem('offbox_auth_v1') || 'null');
  if (a && a.token && a.exp * 1000 > Date.now() + 30000) signInWithToken(a.token);
} catch (e) {}

// ---- Stay current: the page checks for a newer build and swaps itself in, so nobody runs an old version.
var PANEL_V = (new URL(import.meta.url).searchParams.get('v')) || '?';
function initSelfUpdate() {
  PANEL_V = (new URL(import.meta.url).searchParams.get('v')) || '?';
  const v = byId('obx-ver'); if (v) v.textContent = 'v' + PANEL_V;
  let pending = false;
  let nextV = '';
  const check = async () => {
    try {
      const t = await fetch(location.pathname.replace(/[^/]*$/, '') + 'index.html?x=' + Date.now(), { cache: 'no-store' }).then(r => r.text());
      const m = t.match(/tasks-panel\.js\?v=(\d+)/); if (!m) return;
      if (m[1] === PANEL_V) { try { sessionStorage.removeItem('obx_upd_to'); } catch (e) {} return; }   // up to date
      pending = true; nextV = m[1]; tryReload();
    } catch (e) {}
  };
  // never yank the page from someone using it: update by itself only when the tab is in the background or nobody touched it for 5 minutes
  if (!initSelfUpdate._act) { initSelfUpdate._act = Date.now(); ['pointerdown', 'keydown', 'wheel'].forEach(ev => addEventListener(ev, () => { initSelfUpdate._act = Date.now(); }, { passive: true, capture: true })); }
  const busy = () => st.dd || st.editing || (document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) || (document.activeElement && document.activeElement.isContentEditable) || (!document.hidden && Date.now() - initSelfUpdate._act < 5 * 60e3);
  const tryReload = () => {
    if (!pending) return;
    if (busy()) {   // you're in the middle of something: tell you, and let you update when you're ready
      if (!tryReload._told) { tryReload._told = obxToast(`New version ready`, { kind: 'update', from: PANEL_V, to: nextV, sticky: true, refresh: true, action: { label: 'Update now', fn: hardRefresh } }); }
      setTimeout(tryReload, 4000); return; }
    if (tryReload._told) { toastOut(tryReload._told); tryReload._told = null; }
    // the page reloaded once but the browser still served the old copy: ask for the hard refresh
    try { if (sessionStorage.getItem('obx_upd_to') === nextV) { obxToast(`Old version v${PANEL_V} · newest v${nextV}`, { kind: 'warn', sticky: true, refresh: true, action: { label: 'Refresh', fn: hardRefresh } }); pending = false; return; } sessionStorage.setItem('obx_upd_to', nextV); } catch (e) {}
    obxToast(`Updating to version ${nextV || 'new'}…`, { kind: 'update', from: PANEL_V, to: nextV, ms: 2600 });
    try { if (typeof window.saveDraft === 'function') window.saveDraft(); } catch (e) {}   // your answers are kept and come back after the reload
    setTimeout(() => { if (!busy()) { window.__obxUpdating = true; hardRefresh(); } else setTimeout(tryReload, 4000); }, 1200);   // a fresh fetch, so it never lands on the old copy and asks again
  };
  setTimeout(check, 5000); setInterval(check, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

// ---- The Island: a live strip in the Tasks header. Everyone's photo on the left; on the right, what just
// happened ("Rakan moved CRM → Ammar"), live while someone drags, then a calm rotation of what each person is up to.
var ISL = { q: [], cur: null, seen: {}, born: Date.now(), hist: [], amb: 0, ambAt: 0, once: {} };
function emit(e) {
  if (!e || !st.user || !st.me) return;
  const ev = { id: Math.random().toString(36).slice(2, 9), at: rtNow(), ct: Date.now(), i: e.i || 'ti-point', c: e.c || '#43D9FF', v: String(e.v || '').slice(0, 40), o: String(e.o || '').slice(0, 70), to: String(e.to || '').slice(0, 40), te: String(e.te || ''), tk: e.tk ? 1 : 0, live: e.live || '', fin: e.fin ? 1 : 0 };
  try { markAction([ev.v, ev.o, ev.to ? '→ ' + ev.to : ''].filter(Boolean).join(' ')); } catch (x) {}
  islPush({ ...ev, at: Date.now(), who: st.me || '' });
  if (st.myConn) {
    const now = Date.now();
    if (ev.live && !ev.fin && now - (ISL.sentLive || 0) < 160) { clearTimeout(ISL.liveT); ISL.liveT = setTimeout(() => emit(e), 170); return; }
    if (ev.live) ISL.sentLive = now;
    update(st.myConn, { ev }).catch(() => {});
  }
}
function emitOnce(key, ms, e) { const now = Date.now(); if (now - (ISL.once[key] || 0) < ms) return; ISL.once[key] = now; emit(e); }
function islIngest() {
  Object.values(st.presence || {}).forEach(p => {
    const ev = p.ev; if (!ev || !ev.id) return;
    const k = canonical(p.email); if (isMeEmail(k)) return;
    const prev = ISL.seen[k]; ISL.seen[k] = ev.id;
    if (prev === ev.id) return;
    if (prev === undefined && !(Math.abs(Date.now() - (Number(ev.ct || ev.at) || 0)) < 15000)) return;   // old news from before you opened the page
    islPush({ ...ev, who: k });
  });
}
function islPush(ev) {
  if (!ev.live || ev.fin) { ISL.hist.unshift(ev); ISL.hist = ISL.hist.slice(0, 30); paintIslLog(); }
  const c = ISL.cur;
  if (ev.live && c && c.kind === 'ev' && c.ev.live === ev.live && canonical(c.ev.who) === canonical(ev.who)) { c.ev = ev; c.at = Date.now(); islPaint(c, true); return; }
  if (ev.live) { const i = ISL.q.findIndex(x => x.live === ev.live && canonical(x.who) === canonical(ev.who)); if (i >= 0) { ISL.q[i] = ev; return; } }
  if (isMeEmail(ev.who)) {   // your own actions answer you right away, no waiting in line
    ISL.q = ISL.q.filter(x => !isMeEmail(x.who));
    const c2 = ISL.cur, fresh = c2 && c2.kind === 'ev' && !isMeEmail(c2.ev.who) && Date.now() - c2.at < 700;
    if (fresh) { ISL.q.unshift(ev); return; }
    islShow({ kind: 'ev', ev, at: Date.now() }); return;
  }
  ISL.q.push(ev); if (ISL.q.length > 8) ISL.q.splice(0, ISL.q.length - 8);
  islTick();
}
function islTick() {
  const now = Date.now(), c = ISL.cur;
  const holding = c && c.kind === 'ev' && c.ev.live && !c.ev.fin && isMeEmail(c.ev.who) && st.dd;
  if (ISL.q.length) {
    const min = ISL.q.length > 2 ? 900 : 1700;
    if (!c || c.kind !== 'ev' || (!holding && now - c.at > min)) { islShow({ kind: 'ev', ev: ISL.q.shift(), at: now }); return; }
    return;
  }
  if (holding) return;
  if (!c || (c.kind === 'ev' && now - c.at > 5200) || (c.kind === 'amb' && now - c.at > 4800)) islAmbient();
}
function islAmbient() {
  const all = (st.people || []).map(p => p.email);
  Object.values(st.presence || {}).forEach(p => { if (!all.some(e => canonical(e) === canonical(p.email))) all.push(p.email); });
  const here = all.map(e => ({ e, i: presInfo(e) })).filter(x => x.i.state !== 'off');
  const others = here.filter(x => !isMeEmail(x.e));
  let line;
  if (!st.user) line = { i: 'ti-lock', c: '#8a8f98', html: 'Sign in to see your team live' };
  else if (!others.length) line = { i: 'ti-armchair', c: '#8a8f98', html: `<b>Just you</b> here right now <span class="dim">· ${Math.max(0, all.length - 1)} away</span>` };
  else {
    ISL.amb = (ISL.amb + 1) % others.length;
    const x = others[ISL.amb], i = x.i, act = String(i.act || '').replace(/^!/, '');
    const what = act ? esc(act.length > 60 ? act.slice(0, 59) + '…' : act) : esc(i.line.charAt(0).toLowerCase() + i.line.slice(1));
    line = { who: x.e, i: PRES_ICON[i.state] || 'ti-point', c: { drag: '#43D9FF', type: '#A78BFA', active: '#48FFA2', watch: '#43D9FF' }[i.state] || '#8a8f98', html: `${what}<span class="dim"> · ${here.length} here</span>` };
  }
  const sig = JSON.stringify(line);
  if (ISL.cur && ISL.cur.kind === 'amb' && ISL.cur.sig === sig) { ISL.cur.at = Date.now(); return; }
  islShow({ kind: 'amb', line, sig, at: Date.now() });
}
function youify(t, me) { t = String(t || ''); return me ? t.replace(/^(is|are) /, '').replace(/\btheir\b/g, 'your') : t; }
// one sentence for the bar and the history: [photo] verb [task box] → [photo or place]
function evHTML(e) {
  const me = isMeEmail(e.who);
  const obj = e.o ? (e.tk ? ` <em class="tk"><i class="ti ti-file-text"></i>${esc(e.o)}</em>` : ` <em>${esc(youify(e.o, me))}</em>`) : '';
  const dest = e.te ? ` <i class="ti ti-arrow-narrow-right obx-isl-ar"></i> <span class="obx-isl-to">${avatarHTML(e.te)}${e.to ? `<span>${esc(e.to)}</span>` : ''}</span>` : e.to ? ` <i class="ti ti-arrow-narrow-right obx-isl-ar"></i> <u>${esc(e.to)}</u>` : '';
  return `${esc(youify(e.v, me))}${obj}${dest}`;
}
function firstName(email) { return isMeEmail(email) ? 'You' : String(nameOf(email) || '').split(/\s+/)[0]; }
function islHTML(c) {
  if (c.kind === 'amb') { const l = c.line; return `${l.who ? `<span class="obx-isl-av">${avatarHTML(l.who)}</span>` : ''}<i class="ti ${l.i} obx-isl-ic"></i><span class="obx-isl-tx">${l.html}</span>`; }
  const e = c.ev, me = isMeEmail(e.who);
  return `<span class="obx-isl-av">${avatarHTML(e.who)}</span><i class="ti ${esc(e.i)} obx-isl-ic"></i><span class="obx-isl-tx">${evHTML(e)}</span>${e.live && !e.fin ? '<span class="obx-isl-live"></span>' : ''}`;
}
function islShow(c) {
  const feed = byId('obx-isl-feed'); if (!feed) return;
  const cap = byId('obx-isl-cap'), w0 = cap.getBoundingClientRect().width;
  ISL.cur = c;
  [...feed.children].forEach(o => { if (o.classList.contains('out')) return; o.classList.add('out'); setTimeout(() => o.remove(), 380); });
  const el = document.createElement('div'); el.className = 'obx-isl-ev in ' + c.kind; el.style.setProperty('--c', c.kind === 'ev' ? c.ev.c : c.line.c);
  el.innerHTML = islHTML(c); feed.appendChild(el); c.el = el;
  islResize(cap, w0);
  if (c.kind === 'ev') islFlash(c.ev.c);
}
function islFlash(col) {
  const h = document.querySelector('#obx-card .obx-hdr'); if (!h) return;
  h.style.setProperty('--c', col); h.classList.remove('pop'); void h.offsetWidth; h.classList.add('pop');
}
function islPaint(c, flash) {
  if (!c.el) return; const cap = byId('obx-isl-cap'), w0 = cap.getBoundingClientRect().width;
  c.el.style.setProperty('--c', c.ev.c); c.el.innerHTML = islHTML(c); cap.style.setProperty('--c', c.ev.c);
  islResize(cap, w0);
  if (flash && c.ev.fin) islFlash(c.ev.c);
}
function islResize(cap, w0) { return;   // fixed width now: the strip never grows or shrinks

  cap.style.transition = 'none'; cap.style.width = ''; const w1 = cap.getBoundingClientRect().width;
  if (Math.abs(w1 - w0) < 1 || !w0) { cap.style.transition = ''; return; }
  cap.style.width = w0 + 'px'; void cap.offsetWidth; cap.style.transition = ''; cap.style.width = w1 + 'px';
  clearTimeout(cap._t); cap._t = setTimeout(() => { cap.style.transition = 'none'; cap.style.width = ''; void cap.offsetWidth; cap.style.transition = ''; }, 520);
}
// Click the strip: the last 30 things that happened, newest first.
// Click the bar: a log with three tabs. For me: every comment and blocker sent to you. All comments: the team's
// latest comments and blockers on every task (loaded only when opened). Live feed: what happened since you opened the page.
const ALLC = { at: 0, list: [], busy: false };
const plainMd = t => String(t || '').replace(/```[\s\S]*?```/g, ' [code] ').split('\n').map(l => l.replace(/^\s*(#{1,3}\s+|>\s?|[-*•]\s+\[( |x|X)\]\s+|[-*•]\s+|\d+[.)]\s+)/, '').replace(/^\s*\|?\s*:?-{2,}.*$/, '').replace(/\s*\|\s*/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '')).filter(l => l.trim()).join(' / ').replace(/\*\*|__|~~|`/g, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').slice(0, 220);
function cmLogRow(c, un) {
  const t = find(c.taskId), k = c.kind === 'block' ? '<i class="k bl">BLOCKED</i>' : c.kind === 'unblock' ? '<i class="k ok">SOLVED</i>' : '';
  return `<div class="r cmr${un ? ' un' : ''}" data-task="${esc(c.taskId || '')}" data-cid="${esc(c.id || '')}">${avatarHTML(c.by)}<div class="cb"><div class="ch"><b>${esc(t ? t.name : (c.taskName || 'A task'))}</b>${k}<small>${esc(agoShort(tsMs(c.at) / 1000))}</small></div><div class="cx"><em>${esc(String(nameOf(c.by) || c.byName || '').split(' ')[0])}:</em> ${esc(plainMd(c.text))}</div></div>${un ? '<i class="dot"></i>' : ''}</div>`;
}
function paintIslLog() {
  const m = byId('obx-isl-log'); if (!m || !m.classList.contains('on')) return;
  const tab = m.dataset.tab || 'msgs', unread = [...INB.items.values()].filter(cmUnread).length;
  const tabs = `<div class="h tabs"><button type="button" data-it="msgs" class="${tab === 'msgs' ? 'on' : ''}">For me${unread ? ` <b>${unread}</b>` : ''}</button><button type="button" data-it="all" class="${tab === 'all' ? 'on' : ''}">All comments</button><button type="button" data-it="feed" class="${tab === 'feed' ? 'on' : ''}">Live feed</button>${tab === 'msgs' && unread ? '<button type="button" class="rd" data-rd="1">Mark all read</button>' : ''}</div>`;
  let body = '';
  if (tab === 'feed') {
    const ago = at => presAgo(Number(at) || Date.now());
    body = ISL.hist.length ? ISL.hist.map(e => `<div class="r" style="--c:${esc(e.c)}">${avatarHTML(e.who)}<i class="ti ${esc(e.i)}"></i><span class="obx-isl-tx">${evHTML(e)}</span><small>${ago(e.at)}</small></div>`).join('') : '<div class="none">Nothing yet. Things show up here the moment anyone does something.</div>';
  } else if (tab === 'msgs') {
    const list = [...INB.items.values()].filter(c => !c.deleted && canonical(c.by) !== canonical(st.me)).sort((a, b) => tsMs(b.at) - tsMs(a.at)).slice(0, 60);
    body = list.length ? list.map(c => cmLogRow(c, cmUnread(c))).join('') : '<div class="none">No comments or blockers for you in the last week.</div>';
  } else {
    if (Date.now() - ALLC.at > 120000 && !ALLC.busy) {   // about 60 reads, at most once every 2 minutes, only while this tab is open
      ALLC.busy = true;
      getDocs(query(collection(db, 'comments'), orderBy('at', 'desc'), limit(60))).then(sn => { ALLC.list = sn.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.deleted); ALLC.at = Date.now(); }).catch(e => { ALLC.err = e.code || e.message; }).finally(() => { ALLC.busy = false; paintIslLog(); });
    }
    body = ALLC.list.length ? ALLC.list.map(c => cmLogRow(c, false)).join('') : `<div class="none">${ALLC.busy ? 'Loading…' : ALLC.err ? 'Could not load: ' + esc(ALLC.err) : 'No comments yet.'}</div>`;
  }
  m.innerHTML = tabs + `<div class="lb">${body}</div>`;
}
function openIslLog(tab) {
  const cap = byId('obx-isl-cap'); if (!cap) return;
  let m = byId('obx-isl-log');
  if (!m) { m = document.createElement('div'); m.id = 'obx-isl-log'; document.body.appendChild(m);
    m.addEventListener('click', e => {
      const tb = e.target.closest('[data-it]'); if (tb) { m.dataset.tab = tb.dataset.it; LS.set('obx_isl_tab', tb.dataset.it); paintIslLog(); return; }
      if (e.target.closest('[data-rd]')) { [...new Set([...INB.items.values()].map(c => c.taskId))].forEach(id => { INB.seen[id] = Date.now(); }); LS.set('obx_cm_seen', INB.seen); paintBell(); paintUnread(); paintIslLog(); return; }
      const r = e.target.closest('.cmr[data-task]'); if (r && r.dataset.task) { m.classList.remove('on'); if (r.dataset.cid) cmGo(r.dataset.task, r.dataset.cid); else openFromToday(r.dataset.task, { comments: true }); }   // jump to that exact message
    }); }
  m.dataset.tab = tab || LS.get('obx_isl_tab', 'msgs');
  const r = cap.getBoundingClientRect(), w = Math.max(390, Math.min(560, r.width));
  m.style.width = w + 'px'; m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px'; m.style.top = (r.bottom + 8) + 'px';
  m.classList.add('on'); paintIslLog();
  if (!m._off) { m._off = ev => { if (!ev.target.closest('#obx-isl-log, #obx-isl-cap, .ntf-more')) { m.classList.remove('on'); document.removeEventListener('pointerdown', m._off, true); } }; }
  setTimeout(() => document.addEventListener('pointerdown', m._off, true), 0);
}
function initIsland() {
  const cap = byId('obx-isl-cap'); if (!cap) return;
  { // a soft light follows your pointer across the bar
    const h = document.querySelector('#obx-card .obx-hdr');
    if (h) { let raf = 0; h.addEventListener('pointermove', e => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const r = h.getBoundingClientRect(); h.style.setProperty('--mx', (e.clientX - r.left) + 'px'); h.style.setProperty('--my', (e.clientY - r.top) + 'px'); h.classList.add('lit'); }); });
      h.addEventListener('pointerleave', () => h.classList.remove('lit')); }
  }
  setTimeout(() => { setInterval(islTick, 300); islAmbient(); }, 0);   // ISL is set further down this file
  cap.addEventListener('click', e => {
    if (e.target.closest('.obx-pres')) return;
    const m = byId('obx-isl-log'); if (m && m.classList.contains('on')) { m.classList.remove('on'); return; }
    openIslLog();
  });
  // The daily log side: modes, answers, writing, submitting.
  const cardTitle = el => { if (el.closest('#notes-section')) return ((byId('notes-title') || {}).textContent || 'Notes').trim(); if (el.closest('#timeoff-section')) return 'Time off'; const c = el.closest('.question-card'); const t = c && c.querySelector('.q-header-block .title'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const MODE = { 'btn-in': ['switched to', 'Log in', 'ti-login', '#48FFA2'], 'btn-off': ['opened', 'Time off', 'ti-calendar-off', '#FFDD43'], 'btn-meet': ['opened', 'Meeting', 'ti-calendar-event', '#43D9FF'], 'btn-out': ['switched to', 'Log out', 'ti-logout', '#FF4483'] };
  document.addEventListener('click', e => {
    const el = e.target; if (!e.isTrusted || !el || !el.closest || el.closest('#obx-col')) return;
    const mb = el.closest('.mode-btn'); if (mb && MODE[mb.id]) { const m = MODE[mb.id]; emit({ v: m[0], o: m[1], i: m[2], c: m[3] }); return; }
    if (el.closest('#submit-btn-late')) { emit({ v: 'submitted', o: 'yesterday\'s log', i: 'ti-send', c: '#48FFA2' }); return; }
    if (el.closest('#submit-btn') && document.body.classList.contains('mode-meet')) return;   // booking a meeting reports itself
    if (el.closest('#submit-btn')) { const m = document.querySelector('.mode-btn.active-out') ? 'their log out' : document.querySelector('.mode-btn.active-off') ? 'time off' : 'their log in'; emit({ v: 'submitted', o: m, i: 'ti-send', c: '#48FFA2' }); return; }
    if (el.closest('#name-prefix')) { emitOnce('prefix', 6000, { v: 'is changing their title', o: '', i: 'ti-id-badge-2', c: '#A78BFA' }); return; }
    const nb = el.closest('.name-act-btn'); if (nb) { emit({ v: (nb.getAttribute('aria-label') || 'used a tool').toLowerCase(), o: '', i: 'ti-tool', c: '#8a8f98' }); return; }
    const b = el.closest('button'); if (!b || !b.closest('.question-card')) return;
    const title = cardTitle(b); if (!title) return;
    if (b.classList.contains('q-info-btn')) return;
    if (b.classList.contains('q-reset-btn')) { emit({ v: 'reset', o: title, i: 'ti-refresh', c: '#FF4483' }); return; }
    if (b.classList.contains('q-copy-btn')) { emit({ v: 'copied', o: title, i: 'ti-copy', c: '#8a8f98' }); return; }
    if (b.classList.contains('q-paste-btn')) { emit({ v: 'pasted into', o: title, i: 'ti-clipboard', c: '#8a8f98' }); return; }
    const card = b.closest('.question-card'), val = (b.textContent || '').replace(/\s+/g, ' ').trim();
    const col = getComputedStyle(card).getPropertyValue('--q-color').trim() || '#43D9FF';
    if (/energy/i.test(card.id)) { emit({ v: 'rated', o: title, i: 'ti-bolt', c: col }); return; }   // how someone feels stays private
    if (val && val.length <= 18) emit({ v: 'answered', o: title, to: val.charAt(0) + val.slice(1).toLowerCase(), i: 'ti-circle-check', c: col });
    else emitOnce('btn:' + title, 4000, { v: 'is working on', o: title, i: 'ti-pointer', c: col });
  }, true);
  document.addEventListener('input', e => {
    const el = e.target; if (!e.isTrusted || !el || !el.closest || el.closest('#obx-col')) return;
    if (el.id === 'name-input') { emitOnce('name', 15000, { v: 'is editing their name', o: '', i: 'ti-user-edit', c: '#A78BFA' }); return; }
    const title = cardTitle(el); if (!title) return;
    emitOnce('w:' + title, 25000, { v: 'is writing', o: title, i: 'ti-pencil', c: '#A78BFA' });   // never what they type
  }, true);
  // Panel: All tasks sidebar and the info panel.
  document.addEventListener('click', e => {
    const el = e.target; if (!el || !el.closest) return;
    const flip = (v, o) => emit({ v, o, i: v === 'expanded' ? 'ti-chevron-down' : 'ti-chevron-right', c: '#8a8f98' });
    const sb = el.closest('.obx-sec-btn');
    if (sb && !el.closest('.obx-sec-add')) { const k = sb.dataset.sec, nm = ((SECTIONS.find(x => x.key === k) || {}).title || k); setTimeout(() => { const sec = byId('obx-sec-' + k); flip(sec && sec.classList.contains('collapsed') ? 'collapsed' : 'expanded', nm.charAt(0) + nm.slice(1).toLowerCase()); }, 60); return; }
    if (el.closest('#obx-today-h') && !el.closest('#obx-allbtn')) { setTimeout(() => { const t = byId('obx-today'); flip(t && t.classList.contains('collapsed') ? 'collapsed' : 'expanded', 'Today\'s goals'); }, 60); return; }
    if (el.closest('#obx-tree-min')) { emit({ v: 'closed', o: 'All tasks', i: 'ti-layout-sidebar-left-collapse', c: '#8a8f98' }); return; }
    const tog = el.closest('#obx-tree-body .obx-tn');
    if (tog && el.closest('.obx-tn-tog, .obx-tn-b.tg')) { const nid = tog.dataset.node, n = (tog.querySelector('.obx-tn-name') || tog).textContent.trim().replace(/^\s*OBJ\s*[:\-]\s*/i, ''); setTimeout(() => { const now = document.querySelector(`#obx-tree-body .obx-tn[data-node="${CSS.escape(nid || '')}"]`); const open = now && (now.classList.contains('open') || !!now.querySelector('.obx-tn-tog.open, .obx-tn-b.tg.open')); flip(open ? 'expanded' : 'collapsed', n); }, 60); return; }
    if (el.closest('#obx-tree-rail')) { emit({ v: 'opened', o: 'All tasks', i: 'ti-list-tree', c: '#43D9FF' }); return; }
    const tn = el.closest('#obx-tree-body .obx-tn');
    if (tn && !tn.classList.contains('task')) { const n = (tn.querySelector('.obx-tn-name') || tn).textContent.trim(); emitOnce('tree:' + n, 6000, { v: 'is browsing', o: n.replace(/^\s*OBJ\s*[:\-]\s*/i, ''), to: 'All tasks', i: 'ti-list-tree', c: '#43D9FF' }); }
    if (el.closest('#obx-team')) setTimeout(() => emit({ v: 'is looking at', o: (byId('obx-scope') || {}).textContent === 'MINE' ? 'their own tasks' : 'everyone\'s tasks', i: 'ti-users', c: '#43D9FF' }), 50);
    if (el.closest('#obx-allbtn')) emit({ v: 'is checking', o: 'everyone\'s day', i: 'ti-users-group', c: '#43D9FF' });
  }, true);
}

// ---- All tasks: drag a task to reorder it or give it a new parent --------------------------------------
// Top third of a row: goes above it. Bottom third: below it (or first inside it, if it is open). Middle: inside it.
function treeMeta() {
  const { out } = treeData(), parent = new Map(), depth = new Map(), node = new Map(), pillar = new Map();
  const walk = (n, dep, par, pil) => { node.set(n.id, n); depth.set(n.id, dep); parent.set(n.id, par ? par.id : ''); pillar.set(n.id, pil); n.kids.forEach(k => walk(k, dep + 1, n, pil)); };
  out.forEach(p => walk(p, 0, null, p));
  return { parent, depth, node, pillar };
}
function treeUnder(m, id, anc) { let p = m.parent.get(id), g = 0; while (p && g++ < 40) { if (p === anc) return true; p = m.parent.get(p); } return false; }
function treeNm(n) { return n ? String((n.t && n.t.name) || n.name || (n.doc && n.doc.name) || '').replace(/^\s*OBJ\s*[:\-]\s*/i, '') : ''; }
function treeTarget(d) {
  const body = byId('obx-tree-body'), m = d.tm;
  const vis = x => x && x.dataset && x.dataset.node && !x.classList.contains('obx-dd-hide') && x.offsetParent;
  const rows = [...body.querySelectorAll(':scope > .obx-tn[data-node]')].filter(vis);
  if (/^p:/.test(d.id)) {
    const pills = rows.filter(x => m.depth.get(x.dataset.node) === 0 && x.dataset.node !== 'p:other'), order = pills.map(x => x.dataset.node).filter(x => x !== d.id);
    let index = order.length, before = null;
    for (const x of pills) { if (x.dataset.node === d.id) continue; const b = x.getBoundingClientRect(); if (d.y < b.top + b.height / 2) { index = order.indexOf(x.dataset.node); before = x; break; } }
    if (!before) { const oth = rows.find(x => x.dataset.node === 'p:other'); if (oth) before = oth; }
    return { kind: 'tree', parent: '__root', index, before, into: null, el: null, depth: 0, color: '#43D9FF', pname: 'pillars', same: true };
  }
  let r = null;
  for (const x of rows) { const b = x.getBoundingClientRect(); if (d.y >= b.top && d.y < b.bottom) { r = x; break; } }
  if (!r) { const last = rows[rows.length - 1]; if (last && d.y >= last.getBoundingClientRect().bottom) r = last; else return d.tgt; }   // over the slot: keep it
  const id = r.dataset.node, n = m.node.get(id); if (!n) return d.tgt;
  const b = r.getBoundingClientRect(), rel = (d.y - b.top) / b.height, dep = m.depth.get(id);
  const no = why => ({ kind: 'no', el: r, why });
  if (id === d.id || treeUnder(m, id, d.id)) return no('A task can\'t go inside itself.');
  if (dep === 0 && rel <= 0.28) return no('Drop it inside a pillar, an objective or a task.');
  const kidsOf = pid => ((m.node.get(pid) || {}).kids || []).map(k => k.id).filter(x => x !== d.id);
  const open = st.treeOpen.has(id) && n.kids.some(k => k.id !== d.id);
  const nextVis = x => { x = x.nextElementSibling; while (x && !vis(x)) x = x.nextElementSibling; return x; };
  const afterTree = row => { const d0 = m.depth.get(row.dataset.node); let x = nextVis(row); while (x && m.depth.get(x.dataset.node) > d0) x = nextVis(x); return x; };
  let parent, index, before = null, into = null;
  if (rel > 0.28 && rel < 0.72) { parent = id; index = kidsOf(id).length; into = r; }
  else if (rel <= 0.28) { parent = m.parent.get(id); index = kidsOf(parent).indexOf(id); before = r; }
  else if (open) { parent = id; index = 0; before = nextVis(r); }
  else { parent = m.parent.get(id); index = kidsOf(parent).indexOf(id) + 1; before = afterTree(r); }
  if (!parent) return no('Drop it inside a pillar, an objective or a task.');
  const pn = m.node.get(parent);
  if (m.depth.get(parent) === 0 && m.parent.get(d.id) !== parent && !(pn && pn.doc && pn.doc.id)) return no('This pillar isn\'t linked to Notion yet.');
  return { kind: 'tree', parent, index: Math.max(0, index), before, into, el: into, depth: m.depth.get(parent) + 1, color: (m.pillar.get(parent) || {}).color || '#43D9FF', pname: treeNm(pn), same: m.parent.get(d.id) === parent };
}
function treeSlot(d, tg) {   // a thin line at the exact spot and depth; rows never move
  const body = byId('obx-tree-body'); if (!body) return;
  const want = tg && tg.kind === 'tree' && !tg.into;
  if (!want) { if (d.tslot) d.tslot.classList.remove('on'); return; }
  if (!d.tslot) { d.tslot = document.createElement('div'); d.tslot.className = 'obx-tline'; d.tslot.innerHTML = '<i></i>'; body.appendChild(d.tslot); }
  if (d.tslot.parentNode !== body) body.appendChild(d.tslot);
  let y;
  if (tg.before) y = tg.before.offsetTop;
  else { const rows = [...body.querySelectorAll(':scope > .obx-tn[data-node]')].filter(x => x.offsetParent); const last = rows[rows.length - 1]; y = last ? last.offsetTop + last.offsetHeight : 0; }
  const first = !d.tslot.classList.contains('on');
  if (first) d.tslot.style.transition = 'none';
  d.tslot.style.setProperty('--d', tg.depth); d.tslot.style.setProperty('--pc', tg.color);
  d.tslot.style.transform = `translateY(${Math.round(y - 1)}px)`;
  if (first) { void d.tslot.offsetWidth; d.tslot.style.transition = ''; }
  d.tslot.classList.add('on');
}
// Save the drop: the new order of that parent's children (shared with the team) and, if it changed, the parent itself (goes to Notion).
function treeApply(d, tg) {
  const m = d.tm, id = d.id;
  if (/^p:/.test(id)) { const ord = treeData().out.map(p => p.id).filter(x => x !== id && x !== 'p:other'); ord.splice(Math.min(tg.index, ord.length), 0, id); LS.set('obx_pillar_order', ord); _treeSig = ''; renderTree(); return false; }   // pillar order is yours alone, on this device
  const t = find(id); if (!t) return false;
  const pn = m.node.get(tg.parent), ks = (pn.kids || []).map(k => k.id).filter(x => x !== id);
  ks.splice(Math.min(tg.index, ks.length), 0, id);
  const moved = m.parent.get(id) !== tg.parent;
  if (moved) {
    const chain = []; for (let p = tg.parent, g = 0; p && g < 40; p = m.parent.get(p), g++) chain.unshift(p);
    const pil = m.node.get(chain[0]) || {}, obj = chain.find(x => m.depth.get(x) === 1) || '';
    const raw = x => { const nn = m.node.get(x) || {}; return x === chain[0] ? (pil.name || '') : String((nn.doc && nn.doc.name) || nn.name || ''); };
    const toPillar = m.depth.get(tg.parent) === 0, pid = toPillar ? ((m.node.get(tg.parent) || {}).doc || {}).id : tg.parent;
    const fields = { parentId: pid, parentName: raw(tg.parent), objectiveId: toPillar ? id : obj, pillarName: pil.name || '', level: m.depth.get(tg.parent) + 1, crumbs: chain.map(raw) };
    const dirt = ['parent'];
    // an objective's name starts with "OBJ:"; it comes off when it becomes a task and goes on when a task becomes an objective
    const nm = String(t.name || ''), isObj = /^\s*OBJ\s*[:\-]/i.test(nm);
    if (toPillar && !isObj) { fields.name = 'OBJ: ' + nm; dirt.push('name'); }
    else if (!toPillar && isObj && Number(t.level) === 1) { fields.name = nm.replace(/^\s*OBJ\s*[:\-]\s*/i, ''); dirt.push('name'); }
    write(id, fields, dirt);
    Object.assign(t, fields);   // shows right away; the saved copy follows a moment later
    st.treeOpen.add(tg.parent); LS.set('obx_tree_open', [...st.treeOpen]);
  }
  setTreeOrder(tg.parent, ks);
  _treeSig = '';
  return moved;
}
function setTreeOrder(pid, ids, quiet) {
  const prev = ((st.treeOrder || {})[pid] || []).slice();
  if (JSON.stringify(prev) === JSON.stringify(ids)) return;
  st.treeOrder = { ...st.treeOrder, [pid]: ids.slice() };
  if (!quiet) record({ label: 'Order in All tasks', undo: () => setTreeOrder(pid, prev, true), redo: () => setTreeOrder(pid, ids, true) });
  _treeSig = ''; renderTree();
  setDoc(doc(db, 'tree', 'order'), { parents: { [pid]: ids.slice(0, 400) }, by: st.me, updatedAt: serverTimestamp() }, { merge: true })
    .catch(e => toast('Order not saved: ' + (e.code === 'permission-denied' ? 'not allowed yet' : (e.code || e.message))));
}

// Hold a task over a closed parent for a moment: it opens, so you can drop it exactly where you want inside.
function treeHoverOpen(d, tg) {
  const id = tg && tg.kind === 'tree' && tg.into ? tg.parent : '';
  if (id === d.hoverId) return;
  clearTimeout(d.expT); if (d.hoverEl) d.hoverEl.classList.remove('will-open');
  d.hoverId = id; d.hoverEl = null;
  const n = id && d.tm.node.get(id);
  if (!n || !n.kids.some(k => k.id !== d.id)) return;
  d.hoverEl = tg.into; d.hoverEl.classList.add('will-open');
  d.expT = setTimeout(() => {
    if (st.dd !== d || d.hoverId !== id) return;
    if (d.hoverEl) d.hoverEl.classList.remove('will-open', 'obx-dd-over');
    st.treeOpen.add(id); LS.set('obx_tree_open', [...st.treeOpen]);
    if (d.tslot) d.tslot.classList.remove('on');
    st._treeAnim = Date.now() + 500; _treeSig = ''; renderTree(true);
    d.tgt = null; d.hoverId = '';
    if (typeof haptic === 'function') haptic(6);
    setTimeout(() => { if (st.dd === d) ddUpdate(d); }, 250);   // the rows have grown in: find the spot again
  }, 650);
}
// Update the tree without replacing the rows that exist (the card you are dragging must stay where it is).
function treeReconcile(body, html) {
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  const old = new Map([...body.querySelectorAll(':scope > .obx-tn[data-node]')].map(x => [x.dataset.node, x]));
  const next = [...tmp.children].map(n => {
    const k = n.dataset && n.dataset.node, o = k && old.get(k);
    if (!o) return n;
    old.delete(k);
    if (o.classList.contains('obx-dd-hide') || o.classList.contains('obx-tn-dragging') || (st.dd && o === st.dd.item)) return o;   // the dragged card and its children: leave them alone
    if (o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML;
    if (o.className !== n.className) o.className = n.className;
    const sa = n.getAttribute('style') || ''; if ((o.getAttribute('style') || '') !== sa) o.setAttribute('style', sa);
    return o;
  });
  next.forEach((el, i) => { if (body.children[i] !== el) body.insertBefore(el, body.children[i] || null); });
  old.forEach(o => { if (!(st.dd && o === st.dd.item) && !o.classList.contains('obx-dd-hide')) o.remove(); });
  [...body.children].forEach(c => { if (!c.dataset.node && !next.includes(c) && !c.classList.contains('obx-tline')) c.remove(); });
}


// ---- Trash: drop any task without sub-tasks here to archive it (status Archived, synced to Notion). Never deletes. ----
var TRASH_KEY = 'obx_trash';
function trashTarget(d, el) {
  const t = find(d.id); if (!t) return { kind: 'no', el, why: 'That task is not loaded.' };
  const m = d.tm || (d.tm2 = d.tm2 || treeMeta()), n = m.node.get(d.id);
  if (n && n.kids && n.kids.length) return { kind: 'no', el, why: `It has ${n.kids.length} task${n.kids.length > 1 ? 's' : ''} under it. Move or archive those first.` };
  return { kind: 'trash', el };
}
function archiveTask(id) {
  const t = find(id); if (!t) return;
  const list = LS.get(TRASH_KEY, []).filter(x => x.id !== id);
  list.unshift({ id, name: t.name || '', prev: t.status || 'TODO', at: Date.now() });
  LS.set(TRASH_KEY, list.slice(0, 40));
  if (st.plan && st.plan.ids.includes(id)) removeToday(id);
  daysWith(id).forEach(em => { if (!isMeEmail(em)) writeDay(em, dayIdsOf(em).filter(x => x !== id)); });
  write(id, { status: 'Archived', open: false, closedDay: '' }, ['status']);
  paintTrash();
  toast(`Moved "${(t.name || '').slice(0, 40)}" to the trash. Ctrl+Z, or open the trash to restore it.`);
}
function restoreTask(id) {
  const list = LS.get(TRASH_KEY, []), e = list.find(x => x.id === id); if (!e) return;
  LS.set(TRASH_KEY, list.filter(x => x.id !== id));
  const back = e.prev && e.prev !== 'Archived' ? e.prev : 'TODO';
  write(id, { status: back, open: !['DONE', 'APPROVED', 'Cancelled'].includes(back), closedDay: '' }, ['status'], true);
  emit({ tk: 1, i: 'ti-arrow-back-up', c: '#48FFA2', v: 'restored', o: e.name, to: 'from the trash' });
  paintTrash(); paintTrashList();
  toast(`"${(e.name || '').slice(0, 40)}" is back.`);
}
function paintTrash() { const TRASH_KEY = 'obx_trash'; const n = byId('obx-trash-n'); if (!n) return; const c = LS.get(TRASH_KEY, []).length; n.textContent = c ? String(c) : ''; n.hidden = !c; }
function trashBounce() { const t = byId('obx-trash'); if (!t) return; t.classList.remove('gulp'); void t.offsetWidth; t.classList.add('gulp'); }
function paintTrashList() {
  const m = byId('obx-trash-pop'); if (!m || !m.classList.contains('on')) return;
  const list = LS.get(TRASH_KEY, []);
  m.innerHTML = `<div class="h"><i class="ti ti-trash"></i>Trash<span>${list.length ? 'trashed from this browser' : ''}</span></div>` + (list.length
    ? list.map(e => `<div class="r"><i class="ti ti-file-text"></i><span title="${esc(e.name)}">${esc(e.name)}</span><small>${esc(presAgo(e.at))}</small><button type="button" data-id="${esc(e.id)}">Restore</button></div>`).join('')
    : '<div class="none">Empty. Drag a task here to throw it away.</div>');
}
function initTrash() {
  const t = byId('obx-trash'); if (!t) return;
  paintTrash();
  t.addEventListener('click', () => {
    if (st.dd) return;
    let m = byId('obx-trash-pop');
    if (!m) { m = document.createElement('div'); m.id = 'obx-trash-pop'; document.body.appendChild(m); m.addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) restoreTask(b.dataset.id); }); }
    if (m.classList.contains('on')) { m.classList.remove('on'); return; }
    const r = t.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(window.innerWidth - 338, r.left + r.width / 2 - 165)) + 'px'; m.style.bottom = (window.innerHeight - r.top + 8) + 'px';
    m.classList.add('on'); paintTrashList();
    setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!ev.target.closest('#obx-trash-pop, #obx-trash')) { m.classList.remove('on'); document.removeEventListener('pointerdown', off, true); } }, true), 0);
  });
}


// Today only holds To do, Active, Blocked and Done. A task sent to the Backlog (or archived) leaves every today list:
// your Today's Goal, your Goal check, and every founder's day.
function purgeBacklogFromToday() {
  if (!st.user || !st.plan || !st.ready) return;
  const out = id => { const t = find(id); return !!t && ['backlog', 'todo', 'hidden'].includes(bucket(t.status)); };   // Active is today; To do is this week, so it leaves today's goals
  const mine = (st.plan.ids || []).filter(out);
  if (mine.length) { st.plan.ids = st.plan.ids.filter(x => !mine.includes(x)); mine.forEach(id => { delete st.plan.check[id]; }); savePlan(); }
  const gone = id => { const t = find(id); return !!t && ['backlog', 'hidden'].includes(bucket(t.status)); };   // their own page drops their To do tasks; we only clear what's truly gone
  (st.people || []).forEach(p => {
    if (isMeEmail(p.email)) return;
    const ids = dayIdsOf(p.email), keep = ids.filter(x => !gone(x));
    if (keep.length !== ids.length) writeDay(p.email, keep, true);
  });
}


// An action item from a meeting: a new task under the chosen parent, owned by the person named, due on the date given.
async function createActionTask(a, parent, meetingTitle) {
  if (!st.user || !parent || !a || !a.what) return '';
  const pid = parent.notionId || parent.id;
  if (!pid || /^local_/.test(pid)) throw new Error('The parent is not in Notion yet. Pick another one.');
  const plevel = parent.level === undefined || parent.level === '' ? 1 : Number(parent.level);
  const me = st.people.find(p => p.email === st.me || (p.alt || []).includes(st.me));
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const id = 'local_' + rnd;
  await setDoc(doc(db, 'tasks', id), {
    name: capName(String(a.what)).slice(0, 200), status: 'TODO', open: true, parentId: pid, parentName: parent.name || '',
    pillarName: plevel === 0 ? parent.name : (parent.pillarName || parent.pillar || ''),
    objectiveId: plevel === 1 ? pid : (parent.objectiveId || ''), level: plevel + 1, assigneeEmails: [me ? me.email : st.me], assigneeNames: [me ? me.name : (st.user.displayName || '')],
    deadline: a.due || todayStr(), priority: '', source: 'meeting', createdBy: st.me, createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: ['name', 'status', 'deadline'], notionId: null, closedDay: ''
  });
  const who = canonical(a.who || '');
  if (who && !isMeEmail(who)) {   // hand it to its owner before it goes to Notion
    await updateDoc(doc(db, 'tasks', id), { assigneeEmails: [who], assigneeNames: [nameOf(who)], updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: arrayUnion('assignee') });
  }
  return id;
}


// =====================================================================================================
// MEETINGS v2: meetings feed tasks, tasks feed meetings.
// A booked meeting shows in Today's goals with a countdown, its linked tasks carry a badge, and the
// meeting itself runs here, live: one timeline, a playhead, host controls synced to everyone, and a
// decision card that changes the task on the board the moment it is saved.
// =====================================================================================================
var ROOM = { id: '', tick: 0, drag: null, pinned: {}, endAsk: false, noDec: false, dform: null };
var _ctS = 0, _ctV = ''; var calToday = () => { const x = Math.floor(Date.now() / 1000); if (x !== _ctS) { _ctS = x; _ctV = FMT_DAY.format(new Date()); } return _ctV; };   // the calendar date in Riyadh (todayStr is the work day, which flips at 9:00)
var mKey = e => canonical(e || '').replace(/\./g, ',');                       // map keys can't hold dots
var mDate = (day, hhmm) => new Date((day || todayStr()) + 'T' + (hhmm || '00:00') + ':00');
var mStart = m => mDate(m.firstDay, m.from), mEnd = m => mDate(m.lastDay || m.firstDay, m.to);
var mPeople = m => [...new Set([m.by, ...(m.attendees || [])].filter(Boolean).map(canonical))];
var mItems = m => (Array.isArray(m.items) && m.items.length) ? m.items
  : (m.agenda || []).map((t, i) => ({ id: 'a' + i, title: t, taskId: '', min: (m.agendaMin || [])[i] || 0 }));
var mHost = m => !!m && isMeEmail(m.by);
var mState = m => m.ended ? 'ended' : m.live && m.live.startedAt ? 'live' : (mEnd(m) < new Date() ? 'late' : 'booked');
function mWhen(m) {
  const s = mStart(m), today = calToday() === m.firstDay;
  return (today ? 'Today' : s.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })) + ' ' + t12(m.from);
}
function mCountdown(m) {
  const st2 = mState(m); if (st2 === 'live') return 'LIVE'; if (st2 === 'ended') return 'DONE';
  const ms = mStart(m) - Date.now();
  if (ms <= 0) return mEnd(m) > new Date() ? 'NOW' : 'NOT CLOSED';
  const mins = Math.ceil(ms / 60000);
  return mins >= 60 ? 'IN ' + Math.floor(mins / 60) + 'H ' + String(mins % 60).padStart(2, '0') + 'M' : 'IN ' + mins + ' MIN';
}
function meetingsToday(email) {
  const k = canonical(email), tday = calToday();
  return (st.meetings || []).filter(m => m.firstDay === tday && !m.ended && mPeople(m).includes(k)).sort((a, b) => String(a.from).localeCompare(String(b.from)));
}
// Which upcoming meeting puts a task on its agenda? Used for the calendar badge on task rows.
function meetBadgeFor(taskId) {
  const m = (st.meetings || []).filter(x => !x.ended && mEnd(x) > new Date() && mItems(x).some(i => i.taskId === taskId)).sort((a, b) => mStart(a) - mStart(b))[0];
  return m ? { id: m.id, when: mWhen(m), title: m.title } : null;
}
function meetBadgeHTML(taskId) {
  const b = meetBadgeFor(taskId);
  return b ? `<span class="obx-mtg-badge" data-mid="${esc(b.id)}" title="${esc('On the agenda: ' + b.title + ', ' + b.when)}"><i class="ti ti-calendar-event"></i>${esc(b.when.replace(/^Today /, ''))}</span>` : '';
}
function meetChipsHTML(email) {
  return meetingsToday(email).map(m => {
    const cd = mCountdown(m), live = cd === 'LIVE';
    return `<div class="obx-mtg-chip${live ? ' live' : ''}" data-mid="${esc(m.id)}" title="${esc(m.goal || m.title)}"><i class="ti ti-brand-discord"></i><span class="t">${esc(m.title)}</span><span class="w">${esc(t12(m.from))}</span><span class="cd">${esc(cd)}</span></div>`;
  }).join('');
}

// ---- the room -------------------------------------------------------------------------------------
function curMeeting() { return (st.meetings || []).find(m => m.id === ROOM.id) || null; }
// The meeting runs inside the Meeting page of the log, like Time Off: the page's cards turn into the live view.
function openRoom(id) {
  ROOM.id = id; ROOM.endAsk = false; ROOM.dform = null; ROOM.view = null;
  if (window.OBXMeeting && window.OBXMeeting.showRoom) window.OBXMeeting.showRoom(id);
  clearInterval(ROOM.tick); ROOM.tick = setInterval(() => paintRoom(false), 1000);
  const m = curMeeting(); if (m) emit({ i: 'ti-door-enter', c: '#43D9FF', v: 'opened the meeting', o: m.title });
  voiceEnter(id);
  setTimeout(() => { const r = byId('obx-room'); const c = r && r.querySelector('.question-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
}
function closeRoom() { clearInterval(ROOM.tick); voiceLeave(); ROOM.id = ''; if (window.OBXMeeting && window.OBXMeeting.hideRoom) window.OBXMeeting.hideRoom(); }
function roomMounted() { const r = byId('obx-room'); return !!(r && r.isConnected); }
async function meetUpdate(fields) {
  const m = curMeeting(); if (!m) return;
  try { await updateDoc(doc(db, 'meetings', m.id), fields); }
  catch (e) { toast('Not saved: ' + (e.code === 'permission-denied' ? 'only the host can do that' : (e.code || e.message))); }
}

// Timeline maths: done items use their real length, the current one grows past its plan (red), the rest are planned.
function tlModel(m) {
  const items = mItems(m), lv = m.live || {}, log = lv.log || [], now = Date.now();
  const idx = m.ended ? items.length : (lv.startedAt ? (lv.idx || 0) : -1);
  const blocks = items.map((it, i) => {
    const plan = Math.max(1, Number(it.min) || 5);
    const L = log.find(x => x.id === it.id);
    if (L && L.end) { const act = Math.max(0.2, (L.end - L.start) / 60000); return { it, i, plan, len: act, state: act > plan + 0.25 ? 'over' : 'done', act }; }
    if (i === idx && lv.itemAt) { const el = (now - lv.itemAt) / 60000; return { it, i, plan, len: Math.max(plan, el), el, state: el > plan ? 'running-over' : 'running' }; }
    return { it, i, plan, len: plan, state: 'next' };
  });
  const total = blocks.reduce((s, b) => s + b.len, 0) || 1;
  let head = null;
  if (idx >= 0 && idx < items.length && lv.itemAt) head = blocks.slice(0, idx).reduce((s, b) => s + b.len, 0) + (now - lv.itemAt) / 60000;
  const planned = items.reduce((s, it) => s + (Number(it.min) || 0), 0);
  return { blocks, total, head, idx, planned };
}
function fmtMin(x) { const s = Math.max(0, Math.round(x * 60)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function paintRoom(full) {
  const m = curMeeting();
  if (!roomMounted()) return;
  if (!m) { byId('rm-main').innerHTML = '<div class="rm-empty">This meeting was cancelled.</div>'; byId('rm-tl').innerHTML = ''; byId('rm-head').innerHTML = '<button type="button" class="rm-btn" data-a="close"><i class="ti ti-arrow-left"></i>Back</button>'; return; }
  const host = mHost(m), state = mState(m), model = tlModel(m), items = mItems(m);
  // header: title, goal, people (present or missing), I'm in, copy, end, close
  const present = m.present || {};
  const ppl = mPeople(m).map(e => { const v = voiceOf(e, m); return `<span class="rm-p${present[mKey(e)] ? ' in' : ''} v-${v.k}${v.talk ? ' talk' : ''}" data-email="${esc(e)}" title="${esc(nameOf(e) + ': ' + v.label)}">${avatarHTML(e)}<em class="rm-vs">${v.k === 'muted' || v.k === 'blocked' ? '<i class="ti ti-microphone-off"></i>' : ''}${esc(v.label)}</em></span>`; }).join('');
  const amIn = !!present[mKey(st.me)];
  const head = `<div class="rm-ttl"><span class="rm-state s-${state}">${state === 'live' ? '<i></i>LIVE' : state === 'ended' ? 'ENDED' : state === 'late' ? 'NOT STARTED' : esc(mCountdown(m))}</span><b>${esc(m.title)}</b><small><i class="ti ti-target-arrow"></i>${esc(m.goal || 'No goal written')}</small></div>
    <div class="rm-ppl">${ppl}</div>
    <div class="rm-acts">${state !== 'ended' ? `<button type="button" class="rm-btn${amIn ? ' on' : ''}" data-a="in">${amIn ? '<i class="ti ti-check"></i>I\'m in' : '<i class="ti ti-hand-stop"></i>I\'m in'}</button>` : ''}
      <button type="button" class="rm-btn" data-a="copy" title="Copy for Discord, Telegram or Notion"><i class="ti ti-copy"></i>Copy</button>
      ${host && state !== 'ended' ? (state === 'live' ? '<button type="button" class="rm-btn end" data-a="end"><i class="ti ti-player-stop"></i>End meeting</button>' : '<button type="button" class="rm-btn go" data-a="start"><i class="ti ti-player-play"></i>Start meeting</button>') : ''}
      <button type="button" class="rm-btn" data-a="close" title="Back to booking"><i class="ti ti-arrow-left"></i>Back</button></div>`;
  if (full || byId('rm-head').dataset.sig !== head) { byId('rm-head').innerHTML = head; byId('rm-head').dataset.sig = head; }
  // 5-minute banner, or over time
  const ban = byId('rm-banner'), left = (mEnd(m) - Date.now()) / 60000;
  if (state === 'live' && left <= 5) { ban.hidden = false; ban.className = 'rm-banner' + (left < 0 ? ' over' : ''); ban.innerHTML = left < 0 ? `<i class="ti ti-alarm"></i>${Math.ceil(-left)} min over time. Confirm decisions and end it.` : `<i class="ti ti-hourglass-low"></i>Wrap up, confirm decisions. ${Math.max(0, Math.ceil(left))} min left.`; }
  else ban.hidden = true;
  if (!ROOM.drag) paintTimeline(m, model, host, state);
  paintMain(m, model, host, state, full);
  paintRoomSummary(m, model, state);
  paintVoice(full);
}
function paintRoomSummary(m, model, state) {
  const body = byId('timeoff-summary-body'); if (!body) return;
  let html;
  if (state === 'ended') html = summaryHTML(m);
  else {
    const decs = m.decisions || [];
    html = `<div class="rm-agl">${mItems(m).map((it, i) => { const b = model.blocks[i], cls = !b ? '' : b.state === 'done' ? 'done' : b.state === 'over' ? 'over' : b.state.startsWith('running') ? 'cur' : ''; const n = decs.filter(d => d.itemId === it.id).length; return `<div class="rm-agi ${cls}" data-i="${i}"><span class="n">${i + 1}</span><span class="t">${it.taskId ? '<i class="ti ti-file-text"></i>' : ''}${esc(it.title)}</span>${n ? `<span class="d">${n} decision${n > 1 ? 's' : ''}</span>` : ''}<span class="m">${it.min || 0}m</span></div>`; }).join('')}</div>
      ${decs.length ? `<div class="rm-sum-sec"><span>Decisions so far</span>${decs.map(decisionCard).join('')}</div>` : ''}`;
  }
  if (body.dataset.sig !== html) { body.innerHTML = html; body.dataset.sig = html; }
}
function paintTimeline(m, model, host, state) {
  const tl = byId('rm-tl'), W = model.total;
  const blocks = model.blocks.map(b => {
    const w = (b.len / W) * 100, planW = (b.plan / b.len) * 100;
    const cls = b.state === 'running' || b.state === 'running-over' ? 'cur' + (b.state === 'running-over' ? ' over' : '') : b.state;
    const lbl = b.state === 'done' || b.state === 'over' ? fmtMin(b.act) + ' / ' + b.plan + 'm' : b.state.startsWith('running') ? fmtMin(b.el) + ' / ' + b.plan + 'm' : b.plan + 'm';
    const canEdit = host && state !== 'ended' && (b.state === 'next' || b.state.startsWith('running'));
    return `<div class="rm-blk ${cls}${canEdit ? ' ed' : ''}" data-i="${b.i}" style="width:${w}%;--plan:${planW}%" title="${esc(b.it.title)}">
      <span class="pl"></span><span class="nm">${b.it.taskId ? '<i class="ti ti-file-text"></i>' : ''}${esc(b.it.title || 'Untitled point')}</span><span class="mn">${esc(lbl)}</span>${canEdit ? '<i class="rm-grip" data-i="' + b.i + '"></i>' : ''}</div>`;
  }).join('');
  const head = model.head != null ? `<i class="rm-ph" style="left:${Math.min(100, (model.head / W) * 100)}%"></i>` : '';
  const html = `<div class="rm-bar">${blocks}${head}</div><div class="rm-tl-foot"><span>${model.planned} min planned</span><span>${state === 'live' ? 'Elapsed ' + fmtMin((Date.now() - m.live.startedAt) / 60000) : state === 'ended' ? 'Took ' + fmtMin(((m.ended.at || Date.now()) - (m.live ? m.live.startedAt : Date.now())) / 60000) : t12(m.from) + ' to ' + t12(m.to)}</span>${host && state !== 'ended' ? '<span class="hint">Drag a block\'s right edge to change its time, drag a block to reorder</span>' : ''}</div>`;
  if (tl.dataset.sig !== html) { tl.innerHTML = html; tl.dataset.sig = html; }
}
function curItem(m, model) {
  const items = mItems(m);
  if (ROOM.view != null && items[ROOM.view]) return { it: items[ROOM.view], i: ROOM.view };
  const i = model.idx >= 0 && model.idx < items.length ? model.idx : 0;
  return items[i] ? { it: items[i], i } : null;
}
function decisionCard(dc) {
  const t = dc.taskId ? find(dc.taskId) : null;
  return `<div class="rm-dec k-${esc(dc.kind)}"><span class="rm-dec-k">${dc.kind === 'wont' ? 'WE WON\'T' : 'WE WILL'}</span><span class="rm-dec-t">${esc(dc.text)}</span>
    <span class="rm-dec-m">${avatarHTML(dc.owner)}<b>${esc(nameOf(dc.owner).split(' ')[0])}</b> · ${dc.due ? esc(new Date(dc.due + 'T12:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short' })) : 'no deadline'}${dc.created ? ' · <em>new task</em>' : dc.status ? ' · task → ' + esc(LABEL[bucket(dc.status)] || dc.status) : ''}${t ? ' · ' + esc(t.name) : ''}</span></div>`;
}
function paintMain(m, model, host, state, full) {
  const main = byId('rm-main'), side = byId('rm-side');
  if (state === 'ended') { const html = summaryHTML(m); if (main.dataset.sig !== html) { main.innerHTML = html; main.dataset.sig = html; } side.innerHTML = ''; side.dataset.sig = ''; return; }
  const c = curItem(m, model), decs = (m.decisions || []);
  if (!c) { main.innerHTML = '<div class="rm-empty">No agenda points.</div>'; return; }
  const isCur = model.idx === c.i && state === 'live';
  const top = `<div class="rm-cur-h"><span class="rm-cur-n">${c.i + 1}/${mItems(m).length}</span><b>${esc(c.it.title || 'Untitled point')}</b><span class="rm-cur-t">${isCur ? fmtMin((Date.now() - m.live.itemAt) / 60000) + ' / ' + (c.it.min || 0) + ':00' : (c.it.min || 0) + ' min'}</span>
    ${host && state === 'live' ? `<button type="button" class="rm-btn go" data-a="next">${model.idx >= mItems(m).length - 1 ? '<i class="ti ti-flag"></i>Finish last point' : '<i class="ti ti-player-skip-forward"></i>Next'}</button>` : ''}</div>`;
  const mine = decs.filter(d => d.itemId === c.it.id);
  const list = mine.length ? mine.map(decisionCard).join('') : '<div class="rm-nodec">No decision on this point yet.</div>';
  const form = host && state === 'live' ? decideFormHTML(m, c.it) : (state !== 'live' ? `<div class="rm-wait">${host ? 'Press <b>Start meeting</b> when everyone is in.' : 'The host starts the meeting. Press <b>I\'m in</b> so they know you are here.'}</div>` : '');
  const endAsk = ROOM.endAsk && host ? `<div class="rm-endask"><b>End the meeting?</b>${decs.length ? `<span>${decs.length} decision${decs.length > 1 ? 's' : ''} saved.</span>` : `<label><input type="checkbox" data-a="nodec"${ROOM.noDec ? ' checked' : ''}> No decision needed</label><span>Every meeting ends with a decision, or says it didn't need one.</span>`}<button type="button" class="rm-btn end" data-a="endgo"${decs.length || ROOM.noDec ? '' : ' disabled'}>End now</button><button type="button" class="rm-btn" data-a="endno">Keep going</button></div>` : '';
  const html = `${endAsk}${top}<div class="rm-decs">${list}</div>`;
  // keep the decision form out of the 1-second repaint, or typing would be wiped
  if (main.dataset.sig !== html + '|' + (form ? 'f' : '')) {
    const keep = main.querySelector('.rm-form');
    main.innerHTML = html + '<div id="rm-formslot"></div>'; main.dataset.sig = html + '|' + (form ? 'f' : '');
    const slot = main.querySelector('#rm-formslot');
    if (form) { if (keep && keep.dataset.item === c.it.id) slot.replaceWith(keep); else { slot.outerHTML = form; } } else slot.remove();
  }
  // side panel: the linked task
  const t = c.it.taskId ? find(c.it.taskId) : null;
  const sid = (t ? t.id + t.status + t.deadline + ownerOf(t) : 'none') + c.it.id;
  if (side.dataset.sig !== sid) {
    side.dataset.sig = sid;
    if (!t) side.innerHTML = `<div class="rm-side-h">Topic</div><div class="rm-side-empty">This point is not a task yet. A decision on it creates a new task in To do.</div>`;
    else {
      side.innerHTML = `<div class="rm-side-h">Linked task</div><div class="rm-side-n">${iconHTML(t.icon)}<b>${esc(t.name)}</b></div>${crumbHTML(t)}
        <div class="rm-side-row"><span class="obx-chip-s" style="--s:${COLOR[bucket(t.status)] || '#8a8f98'}">${esc(bucket(t.status) === 'blocked' ? blockLabel(t) : LABEL[bucket(t.status)] || t.status)}</span>${t.deadline ? `<span class="rm-due${isLate(t) ? ' late' : ''}"><i class="ti ti-calendar"></i>${esc(isLate(t) ? 'Late · ' : '')}${esc(new Date(t.deadline + 'T12:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short' }))}</span>` : ''}${avatarHTML(ownerOf(t))}</div>
        <div class="rm-side-desc" id="rm-side-desc"><span class="rm-load">Loading the description…</span></div>`;
      loadContent(t).then(cn => { const box = byId('rm-side-desc'); if (!box || side.dataset.sig !== sid) return; const cb = cleanBlocks(cn.blocks || []); box.innerHTML = cn.error ? `<span class="rm-load">${esc(cn.error)}</span>` : (cb.blocks.length ? blocksHTML(cb.blocks) : '<span class="rm-load">No description.</span>'); });
    }
  }
}
function decideFormHTML(m, it) {
  const ppl = mPeople(m), t = it.taskId ? find(it.taskId) : null, f = ROOM.dform && ROOM.dform.item === it.id ? ROOM.dform : (ROOM.dform = { item: it.id, kind: 'will', text: '', owner: t ? ownerOf(t) : st.me, due: '', none: false, status: t ? 'ACTIVE' : 'TODO', parent: null });
  return `<div class="rm-form" data-item="${esc(it.id)}"><div class="rm-form-h">Decision</div>
    <div class="rm-seg"><button type="button" data-a="kind" data-k="will" class="${f.kind === 'will' ? 'on' : ''}">We will</button><button type="button" data-a="kind" data-k="wont" class="${f.kind === 'wont' ? 'on' : ''}">We won't</button></div>
    <input type="text" class="rm-in" data-f="text" maxlength="160" placeholder="${f.kind === 'wont' ? 'e.g. extend the deadline for the trailer' : 'e.g. ship the Steam page copy by Sunday'}" value="${esc(f.text)}">
    <div class="rm-form-row"><label>Owner<select data-f="owner">${ppl.map(e => `<option value="${esc(e)}"${canonical(f.owner) === e ? ' selected' : ''}>${esc(nameOf(e).split(' ')[0])}</option>`).join('')}</select></label>
      <label>Deadline<input type="date" data-f="due" value="${esc(f.due)}"${f.none ? ' disabled' : ''}></label><label class="rm-none"><input type="checkbox" data-f="none"${f.none ? ' checked' : ''}>None</label>
      ${t ? `<label>Task becomes<select data-f="status">${[['ACTIVE', 'Active'], ['DONE', 'Done'], ['Cancelled', 'Cancelled'], ['TODO', 'To do'], ['', 'Keep as is']].map(([v, l]) => `<option value="${v}"${f.status === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : `<label>Goes under<button type="button" class="rm-under" data-a="under">${f.parent ? esc(String(f.parent.name).replace(/^\s*OBJ\s*[:\-]\s*/i, '')) : 'Pick'}</button></label>`}</div>
    <div class="rm-form-foot"><span class="rm-form-hint"></span><button type="button" class="rm-btn go" data-a="decide"><i class="ti ti-gavel"></i>Save decision</button></div></div>`;
}
function summaryHTML(m) {
  const items = mItems(m), log = (m.live && m.live.log) || [], decs = m.decisions || [];
  const rows = items.map(it => { const L = log.find(x => x.id === it.id), act = L && L.end ? (L.end - L.start) / 60000 : 0; return `<tr><td>${esc(it.title)}</td><td>${it.min || 0}m</td><td class="${act > (it.min || 0) + 0.25 ? 'over' : ''}">${act ? fmtMin(act) : 'skipped'}</td></tr>`; }).join('');
  const pl = items.reduce((s, it) => s + (Number(it.min) || 0), 0), ac = log.reduce((s, L) => s + (L.end ? (L.end - L.start) / 60000 : 0), 0);
  const made = decs.filter(d => d.created), upd = decs.filter(d => !d.created && d.taskId);
  return `<div class="rm-sum"><div class="rm-sum-h"><i class="ti ti-flag-check"></i>Meeting summary</div>
    ${m.ended && m.ended.noDecision && !decs.length ? '<div class="rm-nodec">Ended with no decision needed.</div>' : ''}
    <div class="rm-sum-sec"><span>Decisions</span>${decs.length ? decs.map(decisionCard).join('') : '<div class="rm-nodec">None</div>'}</div>
    <div class="rm-sum-sec two"><div><span>New tasks</span>${made.length ? made.map(d => `<div class="rm-li"><i class="ti ti-square-plus"></i>${esc(d.text)}</div>`).join('') : '<div class="rm-nodec">None</div>'}</div>
      <div><span>Updated tasks</span>${upd.length ? upd.map(d => { const t = find(d.taskId); return `<div class="rm-li"><i class="ti ti-refresh"></i>${esc(t ? t.name : d.taskName || 'task')}${d.status ? ' → ' + esc(LABEL[bucket(d.status)] || d.status) : ''}</div>`; }).join('') : '<div class="rm-nodec">None</div>'}</div></div>
    <div class="rm-sum-sec"><span>Time</span><table class="rm-time"><tr><th>Point</th><th>Planned</th><th>Actual</th></tr>${rows}<tr class="tot"><td>Total</td><td>${pl}m</td><td class="${ac > pl ? 'over' : ''}">${fmtMin(ac)}</td></tr></table></div></div>`;
}
function copyText(m) {
  const items = mItems(m), log = (m.live && m.live.log) || [], decs = m.decisions || [];
  const L = [];
  L.push('MEETING: ' + m.title);
  L.push('When: ' + mStart(m).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' }) + ', ' + t12(m.from) + ' to ' + t12(m.to) + ' (Discord)');
  if (m.goal) L.push('Goal: ' + m.goal);
  L.push('People: ' + mPeople(m).map(e => nameOf(e)).join(', '));
  L.push(''); L.push('AGENDA');
  items.forEach((it, i) => { const lg = log.find(x => x.id === it.id), act = lg && lg.end ? ' (took ' + fmtMin((lg.end - lg.start) / 60000) + ')' : ''; L.push((i + 1) + '. ' + it.title + ' [' + (it.min || 0) + ' min]' + act); });
  if (decs.length) {
    L.push(''); L.push('DECISIONS');
    decs.forEach(d => L.push('- ' + (d.kind === 'wont' ? "We won't " : 'We will ') + d.text.replace(/^we (will|won't)\s*/i, '') + ' (' + nameOf(d.owner) + (d.due ? ', by ' + d.due : '') + ')'));
    const acts = decs.filter(d => d.created || d.taskId);
    if (acts.length) { L.push(''); L.push('ACTIONS'); acts.forEach(d => { const t = d.taskId && find(d.taskId); L.push('- ' + (t ? t.name : d.text) + ': ' + nameOf(d.owner) + (d.due ? ', due ' + d.due : '') + (d.created ? ' (new task)' : d.status ? ' (' + (LABEL[bucket(d.status)] || d.status) + ')' : '')); }); }
  } else if (m.ended && m.ended.noDecision) { L.push(''); L.push('No decision needed.'); }
  const pl = items.reduce((s, it) => s + (Number(it.min) || 0), 0), ac = log.reduce((s, x) => s + (x.end ? (x.end - x.start) / 60000 : 0), 0);
  if (ac) { L.push(''); L.push('Time used: ' + fmtMin(ac) + ' of ' + pl + ' min planned'); }
  const tr = transcriptText(m); if (tr) { L.push(''); L.push('TRANSCRIPT'); L.push(tr); }
  return L.join('\n');
}

// ---- host actions -----------------------------------------------------------------------------------
function logClose(m, now) { const lv = m.live || {}, items = mItems(m), it = items[lv.idx || 0], log = (lv.log || []).slice(); if (it && lv.itemAt) { const k = log.findIndex(x => x.id === it.id); const row = { id: it.id, start: lv.itemAt, end: now }; if (k >= 0) log[k] = row; else log.push(row); } return log; }
function roomClick(e) {
  const m = curMeeting(), b = e.target.closest('[data-a]');
  const blk = e.target.closest('.rm-blk'); if (blk && !b && !ROOM.moved) { ROOM.view = Number(blk.dataset.i) === (tlModel(m).idx) ? null : Number(blk.dataset.i); paintRoom(true); return; }
  if (!b) return;
  const a = b.dataset.a, now = Date.now();
  if (a === 'close') { closeRoom(); return; }
  if (!m) return;
  if (a === 'in') { const k = mKey(st.me), pr = { ...(m.present || {}) }; if (pr[k]) delete pr[k]; else pr[k] = now; meetUpdate({ present: pr }); if (!pr[k]) { micStop('room'); return; } micAsk(); emit({ i: 'ti-hand-stop', c: '#48FFA2', v: 'is in the meeting', o: m.title }); return; }
  if (a === 'mute') { if (VO.on) micStop('muted'); else micAsk(); return; }
  if (a === 'lang') { VO.lang = VO.lang === 'ar-SA' ? 'en-US' : 'ar-SA'; try { localStorage.setItem('obx_tr_lang', VO.lang); } catch (x) {} if (VO.rec) { try { VO.rec.stop(); } catch (x) {} } pubVoice(); paintVoice(true); return; }
  if (a === 'trok') { try { localStorage.setItem('obx_tr_ok', '1'); } catch (x) {} VO.notice = false; paintVoice(true); micStart(); return; }
  if (a === 'trdl') { downloadTranscript(m); return; }
  if (a === 'trlive') { VO.follow = true; const f = byId('rm-feed'); if (f) f.scrollTop = f.scrollHeight; paintVoice(true); return; }
  if (a === 'copy') { const txt = copyText(m); (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast('Copied. Paste it in Discord, Telegram or Notion.')).catch(() => { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Copied.'); }); return; }
  if (!mHost(m)) return;
  if (a === 'start') { const pr = { ...(m.present || {}) }; pr[mKey(st.me)] = pr[mKey(st.me)] || now; meetUpdate({ live: { startedAt: now, idx: 0, itemAt: now, log: [] }, present: pr }); ROOM.view = null; emit({ i: 'ti-player-play', c: '#48FFA2', v: 'started the meeting', o: m.title }); if (!VO.on) micAsk(); return; }
  if (a === 'next') { const lv = m.live || {}, log = logClose(m, now), items = mItems(m), nx = (lv.idx || 0) + 1; ROOM.view = null; ROOM.dform = null; meetUpdate({ live: { ...lv, idx: Math.min(nx, items.length), itemAt: nx < items.length ? now : 0, log } }); return; }
  if (a === 'end') { ROOM.endAsk = true; ROOM.noDec = false; paintRoom(true); return; }
  if (a === 'endno') { ROOM.endAsk = false; paintRoom(true); return; }
  if (a === 'endgo') {
    if (!(m.decisions || []).length && !ROOM.noDec) return;
    const lv = m.live || {}, log = (lv.idx || 0) < mItems(m).length ? logClose(m, now) : (lv.log || []);
    ROOM.endAsk = false;
    meetUpdate({ live: { ...lv, itemAt: 0, log }, ended: { at: now, noDecision: !(m.decisions || []).length && ROOM.noDec, by: st.me } });
    emit({ i: 'ti-flag-check', c: '#48FFA2', v: 'ended the meeting', o: m.title, to: (m.decisions || []).length + ' decisions' });
    return;
  }
  if (a === 'kind') { ROOM.dform.kind = b.dataset.k; b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); return; }
  if (a === 'under') { openPicker(null, b, o => { ROOM.dform.parent = { id: o.id, name: o.name, level: 1, pillarName: o.pillar || '' }; b.textContent = String(o.name).replace(/^\s*OBJ\s*[:\-]\s*/i, ''); }); return; }
  if (a === 'decide') saveDecision(m, b);
}
function roomInput(e) {
  const el = e.target;
  if (el.dataset && el.dataset.a === 'nodec') { ROOM.noDec = el.checked; paintRoom(true); return; }
  const f = el.dataset && el.dataset.f; if (!f || !ROOM.dform) return;
  if (f === 'none') { ROOM.dform.none = el.checked; const d = el.closest('.rm-form').querySelector('[data-f="due"]'); if (d) d.disabled = el.checked; return; }
  ROOM.dform[f] = el.value;
}
async function saveDecision(m, btn) {
  const f = ROOM.dform, form = btn.closest('.rm-form'), hint = form.querySelector('.rm-form-hint');
  const it = mItems(m).find(x => x.id === f.item), t = it && it.taskId ? find(it.taskId) : null;
  const say = (msg) => { hint.textContent = msg; hint.className = 'rm-form-hint warn'; };
  if (!f.text.trim()) return say('Write the decision in one sentence.');
  if (!f.owner) return say('Pick the owner.');
  if (!f.none && !f.due) return say('Pick a deadline, or tick None.');
  if (!t && !f.parent) return say('Pick where the new task goes.');
  btn.disabled = true; hint.className = 'rm-form-hint'; hint.textContent = 'Saving…';
  const due = f.none ? '' : f.due, owner = canonical(f.owner);
  const sentence = (f.kind === 'wont' ? "We won't " : 'We will ') + f.text.trim().replace(/^we (will|won'?t)\s+/i, '');
  const dc = { id: Math.random().toString(36).slice(2, 9), itemId: f.item, kind: f.kind, text: f.text.trim(), owner, due, at: Date.now() };
  try {
    if (t) {
      const fields = { deadline: due };
      if (f.status) { fields.status = f.status; fields.open = !['DONE', 'APPROVED', 'Cancelled'].includes(f.status); fields.closedDay = fields.open ? '' : todayStr(); }
      const rest = (t.assigneeEmails || []).filter(e => canonical(e) !== owner);
      fields.assigneeEmails = [owner, ...rest].slice(0, 6); fields.assigneeNames = fields.assigneeEmails.map(nameOf);
      await write(t.id, fields, ['deadline', 'assignee', ...(f.status ? ['status'] : [])]);
      dc.taskId = t.id; dc.taskName = t.name; dc.status = f.status || '';
      pinDecision(t, sentence, m);
    } else {
      const id = await createActionTask({ what: sentence, who: owner, due }, f.parent, m.title);
      dc.taskId = id; dc.created = true; dc.taskName = sentence;
    }
    await updateDoc(doc(db, 'meetings', m.id), { decisions: arrayUnion(dc) });
    emit({ i: 'ti-gavel', c: '#FFB800', v: 'decided', o: sentence, to: nameOf(owner).split(' ')[0] });
    ROOM.dform = null; form.remove(); byId('rm-main').dataset.sig = ''; paintRoom(true);
  } catch (err) { btn.disabled = false; say('Not saved: ' + ((err && (err.code || err.message)) || err)); }
}
// The decision is pinned at the top of the task's description in Notion, with the meeting date.
async function pinDecision(t, sentence, m) {
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id); if (!nid) return;
  try {
    const cn = await loadContent(t, true); if (cn.error) return;
    const body = blocksToMd(cleanBlocks(cn.blocks || []).blocks);
    const day = mStart(m).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    const md = '> **Decision · ' + day + ' · ' + m.title.replace(/[*_`]/g, '') + ':** ' + sentence.replace(/[*_`]/g, '') + (body ? '\n' + body : '');
    const idToken = auth.currentUser && auth.currentUser.getIdToken ? await auth.currentUser.getIdToken() : '';
    const r = await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'setContent', id: nid, idToken, md }) });
    const j = await r.json();
    if (!j.ok) toast(j.error === 'complex' ? 'Decision saved. Its Notion page is too complex to pin it to the description.' : 'Decision saved, but not pinned in Notion: ' + (j.detail || j.error));
    else _content.set(nid, { at: Date.now(), blocks: j.blocks || [] });
  } catch (e) { console.warn('[OBX] pin', e); }
}

// ---- timeline editing (host): drag a right edge to change minutes, drag a block to reorder ----------
function tlDown(e) {
  const m = curMeeting(); if (!m || !mHost(m) || m.ended) return;
  const grip = e.target.closest('.rm-grip'), blk = e.target.closest('.rm-blk.ed');
  if (!grip && !blk) return;
  const bar = byId('rm-tl').querySelector('.rm-bar'), W = bar.getBoundingClientRect().width, model = tlModel(m);
  const i = Number((grip || blk).dataset.i), b = model.blocks[i];
  const pxPerMin = W / model.total;
  ROOM.moved = false;
  if (grip) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, el = grip.closest('.rm-blk'), base = b.plan;
    ROOM.drag = { kind: 'size', i, min: base };
    const mv = ev => { ROOM.moved = true; const v = Math.max(1, Math.min(120, Math.round(base + (ev.clientX - x0) / pxPerMin))); ROOM.drag.min = v; el.querySelector('.mn').textContent = v + 'm'; el.style.width = ((Math.max(v, b.len - b.plan + v) / model.total) * 100) + '%'; };
    const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); const v = ROOM.drag.min; ROOM.drag = null; if (v !== base) { const items = mItems(m).map((x, k) => k === i ? { ...x, min: v } : x); meetUpdate({ items }); } setTimeout(() => { ROOM.moved = false; }, 0); };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    return;
  }
  if (b.state !== 'next') return;   // only points not started yet can move
  const x0 = e.clientX, el = blk, others = [...bar.querySelectorAll('.rm-blk')];
  ROOM.drag = { kind: 'move', i, to: i };
  const mv = ev => {
    const dx = ev.clientX - x0; if (Math.abs(dx) > 4) ROOM.moved = true; if (!ROOM.moved) return;
    el.classList.add('moving'); el.style.transform = `translateX(${dx}px)`;
    const cx = el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
    let to = i; others.forEach((o, k) => { if (o === el || model.blocks[k].state !== 'next') return; const r = o.getBoundingClientRect(); if (cx > r.left + r.width / 2 && k > i) to = Math.max(to, k); if (cx < r.left + r.width / 2 && k < i) to = Math.min(to, k); });
    ROOM.drag.to = to;
    others.forEach((o, k) => { o.classList.toggle('drop-before', k === to && to < i); o.classList.toggle('drop-after', k === to && to > i); });
  };
  const up = () => {
    document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
    const to = ROOM.drag.to; ROOM.drag = null; el.style.transform = ''; el.classList.remove('moving'); others.forEach(o => o.classList.remove('drop-before', 'drop-after'));
    if (to !== i) { const items = mItems(m).slice(); const [x] = items.splice(i, 1); items.splice(to, 0, x); meetUpdate({ items }); }
    byId('rm-tl').dataset.sig = ''; setTimeout(() => { ROOM.moved = false; }, 0);
  };
  document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
}
function initMeetings() {
  // the live view lives in the log page; listen at the document so redraws never lose the handlers
  document.addEventListener('click', e => { if (e.target.closest && (e.target.closest('#obx-room') || e.target.closest('.rm-agi'))) { const a = e.target.closest('.rm-agi'); if (a) { ROOM.view = Number(a.dataset.i); paintRoom(true); return; } roomClick(e); } });
  document.addEventListener('input', e => { if (e.target.closest && e.target.closest('#obx-room')) roomInput(e); });
  document.addEventListener('change', e => { if (e.target.closest && e.target.closest('#obx-room')) roomInput(e); });
  document.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('#rm-tl')) tlDown(e); });
  document.addEventListener('click', e => {
    const c = e.target.closest && e.target.closest('.obx-mtg-chip, .obx-mtg-badge'); if (!c) return;
    e.preventDefault(); e.stopPropagation(); openRoom(c.dataset.mid);
  }, true);
  setInterval(() => { if (!st.dd && (st.meetings || []).length) { const box = byId('obx-people'); if (box) box.dataset.html = ''; renderToday(); } }, 30000);
}


// ---- live transcript and who's talking ---------------------------------------------------------------
// Speech to text: the browser's own SpeechRecognition (Chrome and Edge; Chrome sends the audio to Google).
// Talking glow: the mic level from the Web Audio API. Status and the grey "still talking" text go
// through live presence; finished lines are saved under the meeting (meetings/{id}/lines).
var VO = { on: false, running: false, rec: null, stream: null, ctx: null, an: null, lvlT: 0, above: 0, below: 0, talk: false, interim: '', fails: 0, warn: '',
  lang: (() => { try { return localStorage.getItem('obx_tr_lang') || 'ar-SA'; } catch (e) { return 'ar-SA'; } })(),
  pub: null, pubT: 0, mid: '', lines: [], unsub: null, follow: true, notice: false, status: 'room' };
function SRc() { return window.SpeechRecognition || window.webkitSpeechRecognition; }
var VLABEL = { room: 'In the room', live: 'Live', muted: 'Muted', blocked: 'Mic blocked', away: 'Away' };
function pubVoice(now) {
  VO.pub = VO.mid ? { m: VO.mid, s: VO.status, t: !!VO.talk, i: (VO.interim || '').slice(-240), l: VO.lang.slice(0, 2), u: Date.now() } : null;
  clearTimeout(VO.pubT);
  const go = () => { if (st.myConn) update(st.myConn, { voice: VO.pub }).catch(e => console.warn('[OBX] voice', e.code || e)); };
  if (now) go(); else VO.pubT = setTimeout(go, 250);
}
function voiceEnter(id) {
  if (VO.mid === id) { pubVoice(true); return; }
  voiceLeave(true);
  VO.mid = id; VO.status = 'room'; VO.lines = []; VO.follow = true; VO.warn = '';
  VO.unsub = onSnapshot(collection(db, 'meetings', id, 'lines'), sn => {
    VO.lines = sn.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.at || 0) - (b.at || 0));
    paintVoice();
  }, e => { VO.warn = e.code === 'permission-denied' ? 'The transcript is not switched on in the database yet.' : 'Could not load the transcript.'; paintVoice(true); });
  pubVoice(true);
}
function voiceLeave(keepPub) {
  micStop('room', true);
  if (VO.unsub) { try { VO.unsub(); } catch (e) {} VO.unsub = null; }
  VO.mid = ''; VO.lines = []; VO.interim = ''; VO.notice = false;
  if (!keepPub) pubVoice(true);
}
window.addEventListener('pagehide', () => { if (VO.mid) { VO.mid = ''; pubVoice(true); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && VO.on && !VO.running) recStart(); });

function micAsk() {
  let ok = false; try { ok = localStorage.getItem('obx_tr_ok') === '1'; } catch (e) {}
  if (!ok) { VO.notice = true; paintVoice(true); const c = byId('rm-tr'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  micStart();
}
async function micStart() {
  if (VO.on) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { VO.status = 'blocked'; VO.warn = 'This browser has no mic access.'; pubVoice(true); paintVoice(true); return; }
  try {
    VO.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) { VO.status = 'blocked'; VO.warn = 'Mic blocked. Allow the microphone for this site (the icon in the address bar), then press Unmute.'; pubVoice(true); paintVoice(true); return; }
  if (!VO.mid) { VO.stream.getTracks().forEach(t => t.stop()); VO.stream = null; return; }
  VO.on = true; VO.status = 'live'; VO.warn = ''; VO.fails = 0;
  try {
    VO.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = VO.ctx.createMediaStreamSource(VO.stream); VO.an = VO.ctx.createAnalyser(); VO.an.fftSize = 512; src.connect(VO.an);
    const buf = new Uint8Array(VO.an.fftSize);
    VO.lvlT = setInterval(() => {   // 10 times a second: 300 ms above the line = talking, 800 ms below = stopped
      VO.an.getByteTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / buf.length), now = Date.now();
      if (rms > 0.035) { VO.below = 0; VO.above = VO.above || now; if (!VO.talk && now - VO.above >= 300) { VO.talk = true; pubVoice(true); paintVoice(); } }
      else { VO.above = 0; VO.below = VO.below || now; if (VO.talk && now - VO.below >= 800) { VO.talk = false; pubVoice(true); paintVoice(); } }
    }, 100);
  } catch (e) { console.warn('[OBX] meter', e); }
  if (!SRc()) VO.warn = 'Live transcript works in Chrome or Edge. Your talking light still works here.';
  else recStart();
  pubVoice(true); paintVoice(true);
  const m = curMeeting(); if (m) emit({ i: 'ti-microphone', c: '#48FFA2', v: 'is live in the meeting', o: m.title });
}
function micStop(status, quiet) {
  VO.on = false; VO.running = false;
  if (VO.rec) { const r = VO.rec; VO.rec = null; try { r.onend = null; r.onresult = null; r.abort(); } catch (e) {} }
  clearInterval(VO.lvlT); VO.lvlT = 0;
  if (VO.stream) { VO.stream.getTracks().forEach(t => t.stop()); VO.stream = null; }
  if (VO.ctx) { try { VO.ctx.close(); } catch (e) {} VO.ctx = null; }
  VO.talk = false; VO.interim = ''; VO.status = status || 'room';
  if (!quiet) { pubVoice(true); paintVoice(true); }
}
function recStart() {
  const SR = SRc(); if (!SR || !VO.on || VO.running) return;
  let r = VO.rec;
  if (!r) {
    r = VO.rec = new SR();
    r.continuous = true; r.interimResults = true;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], txt = ((res[0] && res[0].transcript) || '').trim();
        if (!txt) continue;
        if (res.isFinal) saveLine(txt); else interim += (interim ? ' ' : '') + txt;
      }
      if (VO.fails >= 3) VO.warn = '';
      VO.fails = 0; VO.interim = interim; pubVoice(); paintVoice();
    };
    r.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { micStop('blocked'); VO.warn = 'Speech to text is blocked in this browser.'; paintVoice(true); return; }
      if (e.error !== 'no-speech' && e.error !== 'aborted') VO.fails++;
      if (VO.fails >= 3) { VO.warn = 'The transcript keeps stopping (' + e.error + '). Still trying to restart.'; paintVoice(true); }
    };
    r.onend = () => { VO.running = false; if (VO.on && VO.rec === r && !document.hidden) setTimeout(recStart, 250); };   // Chrome stops after silence or about a minute
  }
  r.lang = VO.lang;
  try { r.start(); VO.running = true; } catch (e) { VO.running = true; }
}
function curItemId(m) { const lv = m && m.live; if (!lv || !lv.startedAt || m.ended) return ''; const it = mItems(m)[lv.idx || 0]; return it ? it.id : ''; }
function isArabic(t) { return /[؀-ۿ]/.test(t || ''); }
function saveLine(text) {
  const m = curMeeting(); if (!m || !VO.mid) return;
  const line = { by: st.me, name: nameOf(st.me) || '', text: text.slice(0, 2000), lang: isArabic(text) ? 'ar' : 'en', at: Date.now(), item: curItemId(m), createdAt: serverTimestamp() };
  VO.lines.push({ id: 'p' + line.at, ...line, _pending: true }); paintVoice();
  addDoc(collection(db, 'meetings', VO.mid, 'lines'), line).catch(e => { console.warn('[OBX] line', e.code || e); VO.warn = e.code === 'permission-denied' ? 'Lines are not being saved: the transcript is not switched on in the database yet.' : 'A line failed to save.'; paintVoice(true); });
}
function voiceOf(email, m) {
  if (isMeEmail(email) && m && VO.mid === m.id) return { k: VO.status, talk: VO.talk, label: VLABEL[VO.status], i: VO.interim };
  const pres = st.presence || {}, p = pres[email] || Object.values(pres).find(x => canonical(x.email) === canonical(email));
  const v = p && p.voice && m && p.voice.m === m.id ? p.voice : null;
  if (!v) return { k: 'away', talk: false, label: m && (m.present || {})[mKey(email)] ? 'Away' : 'Not here', i: '' };
  return { k: v.s || 'room', talk: !!v.t && v.s === 'live', label: VLABEL[v.s] || 'In the room', i: v.s === 'live' ? (v.i || '') : '' };
}
function hm12(ms) { const d = new Date(ms); let h = d.getHours(); const mi = String(d.getMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + mi + ' ' + ap; }
function paintVoice(full) {
  const box = byId('rm-tr'), m = curMeeting(); if (!box || !m) return;
  const vs = mPeople(m).map(e => ({ e, v: voiceOf(e, m) }));
  document.querySelectorAll('#rm-head .rm-p[data-email]').forEach(el => {
    const x = vs.find(y => y.e === el.dataset.email); if (!x) return;
    el.classList.toggle('talk', !!x.v.talk); ['room', 'live', 'muted', 'blocked', 'away'].forEach(k => el.classList.toggle('v-' + k, x.v.k === k));
    const em = el.querySelector('.rm-vs'); if (em && em.dataset.t !== x.v.label) { em.dataset.t = x.v.label; em.innerHTML = (x.v.k === 'muted' || x.v.k === 'blocked' ? '<i class="ti ti-microphone-off"></i>' : '') + esc(x.v.label); }
  });
  const anyLive = vs.some(x => x.v.k === 'live'), talking = vs.filter(x => x.v.talk).map(x => firstName(x.e));
  const mine = VO.status === 'live' || VO.status === 'muted' || VO.status === 'blocked';
  const top = `<span class="rm-tr-badge${anyLive ? ' on' : ''}"><i></i>${anyLive ? 'Transcribing' : 'Transcript off'}</span>
    <span class="rm-tr-talk">${talking.length ? `<i class="ti ti-microphone"></i>Talking now: <b>${esc(talking.join(', '))}</b>` : ''}</span>
    <span class="rm-tr-acts">${mine ? `<button type="button" class="rm-btn${VO.on ? '' : ' end'}" data-a="mute">${VO.on ? '<i class="ti ti-microphone-off"></i>Mute' : '<i class="ti ti-microphone"></i>Unmute'}</button>` : ''}
      <button type="button" class="rm-btn" data-a="lang" title="The language you speak in">${VO.lang === 'ar-SA' ? 'عربي' : 'English'}</button>
      <button type="button" class="rm-btn" data-a="trdl" title="Download the transcript"${VO.lines.length ? '' : ' disabled'}><i class="ti ti-download"></i>.txt</button></span>`;
  const tb = byId('rm-tr-top'); if (tb && (full || tb.dataset.sig !== top)) { tb.innerHTML = top; tb.dataset.sig = top; }
  const nb = byId('rm-tr-note');
  if (nb) {
    const nh = VO.notice ? `<div class="rm-tr-notice"><i class="ti ti-info-circle"></i><div><b>This meeting is transcribed.</b> What you say is written down with your name and saved with the meeting. Chrome sends the audio to Google to turn it into text. Headphones on, and keep this tab open and in front.</div><button type="button" class="rm-btn go" data-a="trok">OK</button></div>`
      : VO.warn ? `<div class="rm-tr-warn"><i class="ti ti-alert-triangle"></i>${esc(VO.warn)}</div>` : !SRc() ? '<div class="rm-tr-warn"><i class="ti ti-alert-triangle"></i>Live transcript works in Chrome or Edge only.</div>' : '';
    if (nb.dataset.sig !== nh) { nb.innerHTML = nh; nb.dataset.sig = nh; }
  }
  const feed = byId('rm-feed'); if (!feed) return;
  const items = mItems(m), title = id => { const it = items.find(x => x.id === id); return it ? it.title : ''; };
  const sig = VO.lines.length + ':' + VO.lines.filter(l => l._pending).length + ':' + m.id + ':' + (m.ended ? 1 : 0);
  if (full || feed.dataset.sig !== sig) {
    let last = null;
    const html = VO.lines.map(l => {
      let h = ''; if (l.item !== last) { last = l.item; h += `<div class="rm-fsec">${esc(title(l.item) || (l.item ? 'Topic' : 'Before the agenda'))}</div>`; }
      const ar = l.lang === 'ar' || isArabic(l.text);
      return h + `<div class="rm-fl${l._pending ? ' pend' : ''}" dir="${ar ? 'rtl' : 'ltr'}"><span class="rm-fl-m" dir="ltr">${hm12(l.at)}</span> <b>${esc(String(l.name || nameOf(l.by)).split(/\s+/)[0])}:</b> <span class="rm-fl-t">${esc(l.text)}</span></div>`;
    }).join('');
    const live = byId('rm-feed-live') || Object.assign(document.createElement('div'), { id: 'rm-feed-live' });
    feed.innerHTML = html || `<div class="rm-fempty">${m.ended ? 'Nothing was said with the mic on.' : 'Press <b>I\'m in</b> to turn your mic on. Every line shows here with who said it.'}</div>`;
    feed.appendChild(live); feed.dataset.sig = sig;
  }
  const live = byId('rm-feed-live');
  if (live) { const ih = vs.filter(x => x.v.i).map(x => `<div class="rm-fl interim" dir="${isArabic(x.v.i) ? 'rtl' : 'ltr'}"><span class="rm-fl-m" dir="ltr"><i class="ti ti-wave-sine"></i></span> <b>${esc(String(nameOf(x.e) || '').split(/\s+/)[0])}:</b> <span class="rm-fl-t">${esc(x.v.i)}</span></div>`).join(''); if (live.dataset.sig !== ih) { live.innerHTML = ih; live.dataset.sig = ih; } }
  if (!feed._obxScroll) { feed._obxScroll = 1; feed.addEventListener('scroll', () => { const atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 30; if (VO.follow !== atEnd) { VO.follow = atEnd; const j = byId('rm-jump'); if (j) j.hidden = atEnd; } }); }
  if (VO.follow) feed.scrollTop = feed.scrollHeight;
  const j = byId('rm-jump'); if (j) j.hidden = VO.follow;
}
function transcriptText(m) {
  const lines = VO.mid === m.id ? VO.lines : []; if (!lines.length) return '';
  const items = mItems(m), out = []; let last = null;
  lines.forEach(l => { if (l.item !== last) { last = l.item; const it = items.find(x => x.id === l.item); out.push('', '## ' + (it ? it.title : 'Before the agenda')); } out.push('[' + hm12(l.at) + '] ' + String(l.name || nameOf(l.by)).split(/\s+/)[0] + ': ' + l.text); });
  return out.join('\n').trim();
}
function downloadTranscript(m) {
  const txt = 'MEETING: ' + m.title + '\n' + (m.goal ? 'DECIDE: ' + m.goal + '\n' : '') + '\n' + (transcriptText(m) || '(no lines)') + '\n';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/plain;charset=utf-8' }));
  a.download = (m.title || 'meeting').replace(/[^\w؀-ۿ -]+/g, '').trim().replace(/\s+/g, '-') + '-transcript.txt';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}


// ---- Log In question 2: blockers are tasks. Drop one in, pick who can unblock it, say why. -------------
// On submit the task is Blocked, it sits in your day, and the person unblocking it gets it under their name.
function blkItems() { const b = st.plan.blk || {}; return Object.keys(b).map(id => ({ id, t: find(id), who: b[id].who || '', why: b[id].why || '' })).filter(x => x.t); }
function addBlocker(id) {
  const t = find(id); if (!t) return;
  if (st.plan.day !== todayStr()) st.plan = { day: todayStr(), ids: [], check: {}, removed: [], blk: {}, clear: false };
  st.plan.blk = st.plan.blk || {}; st.plan.clear = false;
  if (!st.plan.blk[id]) st.plan.blk[id] = { who: (t.block && (t.block || {}).by) || '', why: (t.block && (t.block || {}).why) || '' };
  st.plan.removed = (st.plan.removed || []).filter(x => x !== id);
  if (!st.plan.ids.includes(id)) st.plan.ids.push(id);
  savePlan();   // it turns Blocked once you've said who unblocks it and what will (the rule everywhere)
}
function paintBlockers() {
  const box = byId('obx-blk'); if (!box) return;
  const items = blkItems(), me = canonical(st.me);
  const ppl = (st.people || []).filter(p => canonical(p.email) !== me);
  const sig = JSON.stringify([items.map(x => [x.id, x.t.name, x.t.status, x.who]), ppl.map(p => p.email), !!st.plan.clear]);
  const zone = box.closest('.obx-zone'); if (zone) zone.classList.toggle('has', !!items.length);
  const ac = byId('obx-allclear'); if (ac) { ac.classList.toggle('on', !items.length && !!st.plan.clear); ac.hidden = !!items.length; }
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  box.innerHTML = items.map(x => {
    const lbl = bucket(x.t.status) === 'blocked' ? blockLabel(x.t) : 'BLOCKED';
    return `<div class="obx-blkrow${x.who && x.why.trim() ? ' ok' : ''}" data-id="${esc(x.id)}">
      <div class="top"><span class="cgrip" title="Drag out to take it off"><i class="ti ti-grip-vertical"></i></span><span class="nm">${esc(x.t.name)}</span><button type="button" class="obx-chip sm" style="--s:${COLOR.blocked}" title="What kind of blocker">${esc(lbl)}<i class="ti ti-chevron-down"></i></button></div>
      <div class="obx-blkwho"><span class="l">Who can unblock it?</span>${ppl.filter(p => canonical(p.email) !== canonical(ownerOf(x.t) || st.me)).map(p => `<button type="button" class="obx-blkp${canonical(x.who) === canonical(p.email) ? ' on' : ''}" data-who="${esc(p.email)}" title="${esc(nameOf(p.email))}">${avatarHTML(p.email, 'sm')}<span>${esc(String(nameOf(p.email)).split(/\s+/)[0])}</span></button>`).join('')}</div>
      <input type="text" class="obx-blkwhy" maxlength="1500" placeholder="What's blocking it? One line" value="${esc(x.why)}"></div>`;
  }).join('');
}
function onBlkClick(e) {
  if (e.target.closest('#obx-allclear')) { st.plan.clear = !st.plan.clear; if (typeof haptic === 'function') haptic(8); savePlan(); return; }
  const row = e.target.closest('.obx-blkrow'); if (!row) return; const id = row.dataset.id, b = (st.plan.blk || {})[id]; if (!b) return;
  const pb = e.target.closest('.obx-blkp');
  if (pb) { b.who = canonical(b.who) === canonical(pb.dataset.who) ? '' : pb.dataset.who; if (typeof haptic === 'function') haptic(8); savePlan(); blkCommitSoon(id); const inp = document.querySelector(`#obx-blk .obx-blkrow[data-id="${CSS.escape(id)}"] .obx-blkwhy`); if (inp && b.who && !inp.value.trim()) inp.focus(); return; }
  const chip = e.target.closest('.obx-chip'); if (chip) { e.stopPropagation(); openMenu(id, chip, true); }
}
function onBlkInput(e) {
  const inp = e.target.closest('.obx-blkwhy'); if (!inp) return; const row = inp.closest('.obx-blkrow'), b = (st.plan.blk || {})[row.dataset.id]; if (!b) return;
  b.why = inp.value; row.classList.toggle('ok', !!(b.who && b.why.trim())); blkCommitSoon(row.dataset.id);
  st.plan.day = todayStr(); LS.set('obx_plan_' + st.me, st.plan); applyPlanToLog();
}
var _blkT = {};
function blkCommitSoon(id) { clearTimeout(_blkT[id]); _blkT[id] = setTimeout(() => { const x = blkItems().find(y => y.id === id); if (x && x.who && x.why.trim()) commitBlocker(x); }, 900); }
function commitBlocker(x) {
  if (!x.who || String(x.why || '').trim().length < 5 || canonical(x.who) === canonical(ownerOf(x.t) || st.me)) return;   // a blocker always has someone else to unblock it and how
  const t = x.t, has = (t.assigneeEmails || []).some(e => canonical(e) === canonical(x.who));
  if (t.block && canonical((t.block || {}).by) === canonical(x.who) && (t.block || {}).why === x.why.trim() && bucket(t.status) === 'blocked') return;
  const f = { block: { by: canonical(x.who), why: x.why.trim().slice(0, 1500), owner: canonical(ownerOf(t) || st.me), from: canonical(st.me), day: todayStr(), added: !has && !(t.block && t.block.added === false && canonical((t.block || {}).by) === canonical(x.who)) } }, dirty = [];
  if (bucket(t.status) !== 'blocked') { f.status = 'BLOCKED'; f.open = true; f.closedDay = ''; dirty.push('status'); }
  if (!has) { const em = [...(t.assigneeEmails || []), canonical(x.who)].slice(0, 6); f.assigneeEmails = em; f.assigneeNames = em.map(nameOf); dirty.push('assignee'); }
  write(t.id, f, dirty);
}
function sendBlockers() {
  blkItems().forEach(x => {
    if (!x.who || x.why.trim().length < 5 || canonical(x.who) === canonical(ownerOf(x.t) || st.me)) return;
    const t = x.t, has = (t.assigneeEmails || []).some(e => canonical(e) === canonical(x.who));
    const f = { block: { by: canonical(x.who), why: x.why.trim().slice(0, 1500), owner: canonical(ownerOf(t) || st.me), from: canonical(st.me), day: todayStr(), added: !has } }, dirty = [];
    if (bucket(t.status) !== 'blocked') { f.status = 'BLOCKED'; f.open = true; f.closedDay = ''; dirty.push('status'); }
    if (!has) { const em = [...(t.assigneeEmails || []), canonical(x.who)].slice(0, 6); f.assigneeEmails = em; f.assigneeNames = em.map(nameOf); dirty.push('assignee'); }
    write(t.id, f, dirty);
    emit({ i: 'ti-hand-stop', c: COLOR.blocked, v: 'is blocked on', o: t.name, to: '', te: canonical(x.who) });
  });
}
// Under the unblocker's name in Today's goals: the tasks they have to unblock for someone.
function unblockFor(email) {
  const k = canonical(email);
  return allTasks().filter(t => t.block && canonical((t.block || {}).by) === k && bucket(t.status) === 'blocked' && !t.archived && !isParent(t));   // a parent never shows as a blocker (only the subtask that waits)
}
window.__obxBlockForm = id => openBlockForm(find(id), 'BLOCKED', null);   // test hook: opens the Block form for a task
window.__obxdd = () => st.dd && { x: st.dd.x, y: st.dd.y, src: st.dd.src, tgt: st.dd.tgt && (st.dd.tgt.kind + ':' + (st.dd.tgt.key || '')) };


// ---- Task page: a Notion-style document on the live layer --------------------------------------------
// You write here and it is saved to the live layer (Firestore docs/{taskId}) right away, block by block,
// so several people can write at once and see each other. Notion is updated in the background: nobody waits.
// Pages edited in Notion come back the next time the task is opened.
// The page is one writing surface (select across lines, move with the arrows like a document), laid out on
// a 24px dotted grid: every line, heading, list, table row, code line, divider and picture takes whole steps.
var DOC = { topen: new Set(), id: '', unsub: null, data: null, blocks: [], dirty: new Set(), del: new Set(), orderDirty: false, saveT: 0, pushT: 0, pushing: false,
  focus: '', typedAt: 0, slash: null, seeded: {}, lastLocal: 0, closed: new Set(), cur: '' };
const DOC_TEXT = new Set(['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'quote', 'callout', 'toggle']);
const LISTY = new Set(['bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle']);
const SLASH_ALIAS = { to_do: ['todo', 'checkbox', 'check', 'task list'], bulleted_list_item: ['bullet', 'list', 'ul'], numbered_list_item: ['number', 'ol', 'list'], heading_1: ['h1', 'title'], heading_2: ['h2'], heading_3: ['h3'], toggle: ['toggle', 'fold', 'collapse'], toggle_h1: ['th1'], toggle_h2: ['th2'], toggle_h3: ['th3'], divider: ['hr', 'line', 'separator'], image: ['img', 'picture', 'photo'], callout: ['note', 'info'], code: ['snippet'], paragraph: ['text', 'plain'], tasklink: ['link', 'button'], poll: ['vote', 'decision'], quote: ['blockquote'] };
const SLASH = [
  ['task', 'Task toggle', 'ti-file-text', 'A task that opens inside this page, with its own page'],
  ['paragraph', 'Text', 'ti-letter-t', 'Just start writing'],
  ['heading_1', 'Heading 1', 'ti-h-1', 'Big section heading'],
  ['heading_2', 'Heading 2', 'ti-h-2', 'Medium section heading'],
  ['heading_3', 'Heading 3', 'ti-h-3', 'Small section heading'],
  ['bulleted_list_item', 'Bulleted list', 'ti-list', 'Type - and a space'],
  ['numbered_list_item', 'Numbered list', 'ti-list-numbers', 'Type 1. and a space'],
  ['to_do', 'To-do list', 'ti-square-check', 'Type [] and a space'],
  ['toggle', 'Toggle list', 'ti-caret-right', 'Type > and a space. Hides what\'s inside'],
  ['toggle_h1', 'Toggle heading 1', 'ti-h-1', 'A big heading that opens and closes'],
  ['toggle_h2', 'Toggle heading 2', 'ti-h-2', 'A medium heading that opens and closes'],
  ['toggle_h3', 'Toggle heading 3', 'ti-h-3', 'A small heading that opens and closes'],
  ['tasklink', 'Task button', 'ti-square-arrow-right', 'A task name in a box, inside your text. Press it to open the task'],
  ['poll', 'Decision / vote', 'ti-chart-bar', 'Ask the team to vote, then mark the decision (shows in the comments too)'],
  ['image', 'Image', 'ti-photo', 'Upload a picture or take a photo'],
  ['file', 'File', 'ti-paperclip', 'Attach any file (saved to Google Drive)'],
  ['table', 'Table', 'ti-table', 'Rows and columns'],
  ['quote', 'Quote', 'ti-quote', 'Type " and a space'],
  ['callout', 'Callout', 'ti-info-square-rounded', 'Make it stand out'],
  ['code', 'Code', 'ti-code', 'Type ``` '],
  ['divider', 'Divider', 'ti-separator', 'Type ---'],
  ['pagebreak', 'Page break', 'ti-page-break', 'Start a new A4 page here (export)']
];
const COLORS = [['', 'Default'], ['gray', 'Gray'], ['brown', 'Brown'], ['orange', 'Orange'], ['yellow', 'Yellow'], ['green', 'Green'], ['blue', 'Blue'], ['purple', 'Purple'], ['pink', 'Pink'], ['red', 'Red']];
const GRID = 24;
function bid() { return 'b' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3); }
function newBlock(k, t, extra) { return Object.assign({ id: bid(), k: k || 'paragraph', t: t || '', h: 1 }, extra || {}); }
function docRef(id) { return doc(db, 'docs', id); }
// Firestore can't hold a list inside a list, and rejects empty values: tables are stored as text.
function storeB(b) { const o = JSON.parse(JSON.stringify(b)); if (o.rows) { o.rj = JSON.stringify(o.rows); delete o.rows; } return o; }
function storeAll(bs) { return Object.fromEntries(bs.map(b => [b.id, storeB(b)])); }
function loadDocData(d) {
  if (!d) return d; const b = {};
  Object.entries(d.b || {}).forEach(([k, v]) => {
    const o = Object.assign({}, v);
    if (o.rj) { try { o.rows = JSON.parse(o.rj); } catch (e) { o.rows = [['']]; } delete o.rj; }
    if (!o.h) { if (o.k !== 'code') o.t = mdToHtml(o.t || ''); if (o.rows) o.rows = o.rows.map(r => r.map(c => mdToHtml(c || ''))); o.h = 1; }   // older pages were stored as markdown
    b[k] = o;
  });
  return Object.assign({}, d, { b });
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + s.length; }
function taskAsLine(b) {
  if (!b || b.k !== 'task') return b;
  const t = find(b.task), nm = t ? t.name : b.name || 'Task', nid = String((t && t.notionId) || (/^local_/.test(b.task) ? '' : b.task)).replace(/-/g, '');
  return Object.assign({}, b, { k: 'paragraph', t: nid ? `<a href="https://www.notion.so/${nid}">▸ ${esc(nm)}</a>` : '▸ ' + esc(nm) });
}
function taskFromLine(b) {
  const r = b.r || []; if (b.k !== 'paragraph' || r.length !== 1 || !/^▸ /.test(r[0].t || '') || !r[0].h) return null;
  const hex = (String(r[0].h).match(/[0-9a-f]{32}/i) || [])[0]; if (!hex) return null;
  let id = ''; for (const m of [st.open, st.closedToday]) m.forEach((t, k) => { if (!id && String(t.notionId || k).replace(/-/g, '').toLowerCase() === hex.toLowerCase()) id = k; });
  if (!id) id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return newBlock('task', '', { task: id, name: r[0].t.replace(/^▸ /, ''), d: Math.min(b.d || 0, 8), nid: b.nid });
}
function trimBlocks(blocks) { const out = (blocks || []).slice(); const empty = b => b && b.k === 'paragraph' && !plainOf(b.t); while (out.length && empty(out[out.length - 1])) out.pop(); while (out.length && empty(out[0])) out.shift(); return out; }
const sigRuns = html => mergeRuns(htmlToRich(html).map(x => { const o = Object.assign({}, x); delete o.tk; delete o.pg; return o; }));
function mergeRuns(rs) { const out = []; rs.forEach(r => { const p = out[out.length - 1], k = o => JSON.stringify(Object.assign({}, o, { t: '' })); if (p && k(p) === k(r)) p.t += r.t; else out.push(Object.assign({}, r)); }); return out.map(r => Object.assign(r, { t: r.t.replace(/\u00a0/g, ' ') })); }
function docSig(blocks) { return hashStr(JSON.stringify(trimBlocks(blocks).map(b => [b.k === 'pagebreak' ? 'divider' : b.k, b.k === 'raw' ? b.nid : JSON.stringify(b.k === 'code' ? b.t : sigRuns(b.t)), b.x ? 1 : 0, b.d || 0, b.rows ? JSON.stringify(b.rows.map(r => r.map(c => htmlToRich(c)))) : 0, b.hdr ? 1 : 0, b.em || '', b.lang || '', b.lv || 0].concat(b.k === 'image' || b.k === 'file' ? [b.img || b.fid || b.url || ''] : [])))); }
function plainOf(html) { const d = document.createElement('div'); d.innerHTML = html || ''; d.querySelectorAll('.lchip').forEach(c => { const n = c.querySelector('.lnm'); c.replaceWith((n && n.dataset.n) || 'link'); }); return d.textContent.replace(/ /g, ' ').trim(); }

// ---- rich text: what the editor shows (a small, clean HTML) <-> what Notion holds (annotated runs) --------
// runs: [{t, b, i, u, s, c (code), h (link), col (Notion colour, e.g. 'blue' or 'blue_background')}]
function mdToHtml(md) {
  let h = esc(md || '');
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${u}">${t}</a>`);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/~~([^~]+)~~/g, '<s>$1</s>').replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, '$1<i>$2</i>');
  return h.replace(/\n/g, '<br>');
}
// a gap: click anywhere on the grid and the text starts on that dot. It is a stop at a grid column, like a tab.
// a task button inside the text: a small box with the task's name; press it to open that task
function taskChipHtml(id, name) { const t = find(id); return `<span class="tlink" data-tk="${esc(id)}" contenteditable="false"><i class="ti ti-file-text"></i>${esc(t ? t.name : name || 'Task')}</span>`; }
// ---- link buttons: every link in a page shows as a short named button (Google files get their real product icon) ----
const GIC = 'https://ssl.gstatic.com/images/branding/product/2x/';
function linkKind(u) {
  let x; try { x = new URL(u); } catch (e) { return { k: 'web', name: String(u).slice(0, 40), icon: '' }; }
  const h = x.hostname.replace(/^www\./, ''), p = x.pathname;
  if (x.origin === location.origin && x.searchParams.get('t') && x.searchParams.get('cm')) {   // a link to one message on this site
    const t = typeof find === 'function' && find(x.searchParams.get('t')), c = (typeof CM !== 'undefined' && CM.list.find(y => y.id === x.searchParams.get('cm'))) || (typeof INB !== 'undefined' && INB.items.get(x.searchParams.get('cm')));
    const who = c && c.by ? String(nameOf(c.by) || '').split(' ')[0] : '';
    return { k: 'msg', name: (who ? who + ' · ' : 'Message · ') + (t ? String(t.name).slice(0, 34) : 'a task'), icon: '' };
  }
  const G = (k, name, ic) => ({ k, name, icon: GIC + ic + '_48dp.png', g: 1 });
  if (h === 'docs.google.com') {
    if (/^\/spreadsheets/.test(p)) return G('sheets', 'Google Sheet', 'sheets_2020q4');
    if (/^\/document/.test(p)) return G('docs', 'Google Doc', 'docs_2020q4');
    if (/^\/presentation/.test(p)) return G('slides', 'Google Slides', 'slides_2020q4');
    if (/^\/forms/.test(p)) return G('forms', 'Google Form', 'forms_2020q4');
    return G('drive', 'Google Drive', 'drive_2020q4');
  }
  if (h === 'forms.gle') return G('forms', 'Google Form', 'forms_2020q4');
  if (h === 'drive.google.com') return /\/folders\//.test(p) ? G('drive', 'Drive folder', 'drive_2020q4') : G('drive', 'Drive file', 'drive_2020q4');
  if (h === 'calendar.google.com') return G('calendar', 'Calendar', 'calendar_2020q4');
  if (h === 'mail.google.com') return G('gmail', 'Gmail', 'gmail_2020q4');
  if (h === 'meet.google.com') { const c = p.replace(/^\//, '').split('/')[0]; return G('meet', c ? 'Meet · ' + c : 'Google Meet', 'meet_2020q4'); }
  if (h === 'sites.google.com') return G('sites', 'Google Site', 'sites_2020q4');
  if (h === 'keep.google.com') return G('keep', 'Keep note', 'keep_2020q4');
  if (h === 'youtube.com' || h === 'youtu.be' || h === 'm.youtube.com') return G('youtube', 'YouTube video', 'youtube');
  // anything else: the site, plus the last readable part of the address
  const seg = decodeURIComponent((p.split('/').filter(Boolean).pop() || '')).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+]+/g, ' ').replace(/\b[0-9a-f]{20,}\b/gi, '').trim();
  const nice = seg && seg.length > 2 && !/^\d+$/.test(seg) ? seg.charAt(0).toUpperCase() + seg.slice(1) : '';
  return { k: 'web', name: (h + (nice ? ' · ' + nice : '')).slice(0, 48), icon: 'https://www.google.com/s2/favicons?sz=64&domain=' + encodeURIComponent(h) };
}
// older pages keep plain <a> links: show them as buttons too
function chipify(html) {
  if (html && html.indexOf('lchip') >= 0) html = html.replace(/\u200b(?=<span class="lchip)/g, '\u2060').replace(/(<\/button><\/span>)\u200b/g, '$1\u2060');   // pages saved before: no line break next to a button
  if (!html || html.indexOf('<a ') < 0) return html;
  return html.replace(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (m, h, inner) => {
    const d = document.createElement('div'); d.innerHTML = '<a href="' + h + '"></a>'; const url = d.firstChild.getAttribute('href') || '';
    if (!/^https?:/i.test(url) || /<br/i.test(inner)) return m;
    d.innerHTML = inner; return linkChipHtml(url, d.textContent);
  });
}
// comments: addresses inside the text become link buttons, the rest stays plain text
function cmText(t) {
  return String(t || '').split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((part, i) => i % 2 ? linkChipHtml(part, '') : esc(part)).join('');
}
// Comments draw like the task page: headings, bullets (nested), numbered lists, checkboxes, tables, quotes,
// code blocks, dividers, and bold / italic / strike / code / links inside the text. Written as plain markdown.
function cmInline(t) {
  return String(t || '').split(/(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>"|]+[^\s<>".,;:!?)\]|])/g).map((part, i) => {
    if (i % 2) { const nm = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/); return nm ? linkChipHtml(nm[2], nm[1]) : linkChipHtml(part, ''); }   // [name](address) shows the name on the button
    let h = esc(part);
    const keep = []; h = h.replace(/`([^`]+)`/g, (m, c) => { keep.push('<code>' + c + '</code>'); return '\u0000' + (keep.length - 1) + '\u0000'; });
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/~~([^~]+)~~/g, '<s>$1</s>').replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?=[^\w*]|$)/g, '$1<i>$2</i>').replace(/(^|[^\w])_([^_\s][^_]*)_(?=[^\w]|$)/g, '$1<i>$2</i>');
    h = h.replace(/(^|\s)@([A-Za-z؀-ۿ][\w؀-ۿ]*)/g, (m, sp, nm) => sp + mentionChip(nm));
    return h.replace(/\u0000(\d+)\u0000/g, (m, n) => keep[+n]);
  }).join('');
}
// @name shows as a small button with the person's photo (like link buttons); @everyone / @all / @team with a group icon
function mentionChip(nm) {
  const n = String(nm).toLowerCase();
  if (['everyone', 'all', 'team'].includes(n)) return `<span class="mchip all" title="Everyone on the team"><i class="ti ti-users"></i>everyone</span>`;
  const p = (st.people || []).find(q => String(q.name || '').split(' ')[0].toLowerCase() === n);
  if (!p) return '@' + esc(nm);
  return `<span class="mchip" title="${esc(p.name)}">${avatarHTML(p.email, 'sm')}${esc(String(p.name).split(' ')[0])}</span>`;
}
function cmRich(text) {
  const L = String(text || '').replace(/\r/g, '').split('\n'), out = []; let i = 0;
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const listRe = /^(\s*)([-*•]|\d+[.)])\s+(\[( |x|X)\]\s+)?(.*)$/;
  while (i < L.length) {
    const l = L[i];
    if (/^\s*```/.test(l)) { const lang = (l.match(/^\s*```\s*([\w+#.-]+)/) || [])[1] || ''; const buf = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) buf.push(L[i++]); i++;
      out.push(`<div class="cbw"><div class="cbh"><span class="lang">${esc((typeof HL_NAME !== 'undefined' && HL_NAME[lang.toLowerCase()]) || lang)}</span><button type="button" class="cbcp" title="Copy code"><i class="ti ti-copy"></i>Copy</button></div><pre class="cb"><code${lang ? ` class="language-${esc(lang.toLowerCase())}"` : ''}>${esc(buf.join('\n'))}</code></pre></div>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows = []; while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) rows.push(L[i++]);
      const isSep = r => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(r);
      const head = rows.length > 1 && isSep(rows[1]) ? cells(rows[0]) : null, body = rows.filter((r, k) => !(head && k <= 1));
      const n = Math.max(head ? head.length : 0, ...body.map(r => cells(r).length));
      const tr = (cs, tag) => '<tr>' + Array.from({ length: n }, (_, k) => `<${tag}>${cmInline(cs[k] || '')}</${tag}>`).join('') + '</tr>';
      out.push(`<div class="tw"><table>${head ? '<thead>' + tr(head, 'th') + '</thead>' : ''}<tbody>${body.map(r => tr(cells(r), 'td')).join('')}</tbody></table></div>`); continue;
    }
    if (listRe.test(l)) {
      const items = []; while (i < L.length && listRe.test(L[i])) { const m = L[i].match(listRe); items.push({ ln: i, d: Math.min(6, Math.floor(m[1].replace(/\t/g, '  ').length / 2)), ol: /\d/.test(m[2]), num: parseInt(m[2], 10), ck: m[3] ? (m[4].toLowerCase() === 'x' ? 2 : 1) : 0, t: m[5] }); i++; }
      out.push('<div class="ls">' + items.map(it => `<div class="li${it.ck ? ' ck' : it.ol ? ' ol' : ''}${it.ck === 2 ? ' on' : ''}"${it.ck ? ` data-ln="${it.ln}" title="Tick or untick"` : ''} style="--d:${it.d}">${it.ck ? `<i class="ti ${it.ck === 2 ? 'ti-square-check-filled' : 'ti-square'}"></i>` : it.ol ? `<em>${it.num}.</em>` : '<i class="dot"></i>'}<span>${cmInline(it.t)}</span></div>`).join('') + '</div>'); continue;
    }
    let m;
    if ((m = l.match(/^\s*(#{1,3})\s+(.*)$/))) { out.push(`<div class="h h${m[1].length}">${cmInline(m[2])}</div>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if ((m = l.match(/^\s*!>\s?(\S+)?\s*(.*)$/))) { const em = m[1] && !/^[\w*_~`\[]/.test(m[1]) ? m[1] : '💡', tx = m[1] && em !== m[1] ? m[1] + ' ' + m[2] : m[2]; out.push(`<div class="cco"><span class="em">${esc(em)}</span><div>${cmInline(tx)}</div></div>`); i++; continue; }
    if (/^\s*>\s?/.test(l)) { const buf = []; while (i < L.length && /^\s*>\s?/.test(L[i])) buf.push(L[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${buf.map(cmInline).join('<br>')}</blockquote>`); continue; }
    if (!l.trim()) { if (out.length && out[out.length - 1] !== '<div class="sp"></div>') out.push('<div class="sp"></div>'); i++; continue; }
    const buf = []; while (i < L.length && L[i].trim() && !listRe.test(L[i]) && !/^\s*(```|\||#{1,3}\s|>|!>|(-{3,}|\*{3,})\s*$)/.test(L[i])) buf.push(L[i++]);
    if (!buf.length) { buf.push(L[i++]); }
    out.push(`<p>${buf.map(cmInline).join('<br>')}</p>`);
  }
  while (out.length && out[out.length - 1] === '<div class="sp"></div>') out.pop();
  return `<div class="md">${out.join('')}</div>`;
}
// Pasting from a page, Sheets, Notion or Docs: tables and lists come in as the same markdown, so they draw the same way
function htmlToMd(html) {
  const d = document.createElement('div'); d.innerHTML = html;
  const txt = n => (n.textContent || '').replace(/\s+/g, ' ').trim();
  const inl = n => { let o = ''; n.childNodes.forEach(c => { if (c.nodeType === 3) o += c.textContent.replace(/\s+/g, ' '); else if (c.nodeType === 1) { const t = c.tagName, x = inl(c); if (t === 'B' || t === 'STRONG' || (c.style && +c.style.fontWeight >= 600)) o += x.trim() ? `**${x.trim()}**` : x; else if (t === 'I' || t === 'EM') o += x.trim() ? `_${x.trim()}_` : x; else if (t === 'S' || t === 'DEL' || t === 'STRIKE') o += `~~${x}~~`; else if (t === 'CODE') o += '`' + x + '`'; else if (t === 'A' && /^https?:/.test(c.getAttribute('href') || '')) o += c.getAttribute('href'); else if (t === 'BR') o += ' '; else o += x; } }); return o; };
  const lines = [];
  const walk = (n, depth) => {
    n.childNodes.forEach(c => {
      if (c.nodeType === 3) { const t = c.textContent.trim(); if (t) lines.push(t); return; }
      if (c.nodeType !== 1) return; const t = c.tagName;
      if (t === 'TABLE') { const rows = [...c.querySelectorAll('tr')].map(r => [...r.children].map(x => inl(x).trim().replace(/\|/g, '/'))); if (!rows.length) return; const n2 = Math.max(...rows.map(r => r.length)); const fix = r => '| ' + Array.from({ length: n2 }, (_, k) => r[k] || '').join(' | ') + ' |'; lines.push(fix(rows[0]), '|' + ' --- |'.repeat(n2), ...rows.slice(1).map(fix)); lines.push(''); return; }
      if (t === 'UL' || t === 'OL') { let k = 1; [...c.children].forEach(li => { if (li.tagName !== 'LI') return; const sub = [...li.children].filter(x => x.tagName === 'UL' || x.tagName === 'OL'); const clone = li.cloneNode(true); clone.querySelectorAll('ul,ol').forEach(x => x.remove()); const cb = li.querySelector('input[type=checkbox]'); lines.push('  '.repeat(depth) + (cb ? (cb.checked ? '- [x] ' : '- [ ] ') : t === 'OL' ? (k++) + '. ' : '- ') + inl(clone).trim()); sub.forEach(s2 => walk({ childNodes: [s2] }, depth + 1)); }); return; }
      if (/^H[1-6]$/.test(t)) { lines.push('#'.repeat(Math.min(3, +t[1])) + ' ' + inl(c).trim()); return; }
      if (t === 'HR') { lines.push('---'); return; }
      if (t === 'PRE') { lines.push('```', c.textContent.replace(/\n$/, ''), '```'); return; }
      if (t === 'BLOCKQUOTE') { inl(c).trim().split('\n').forEach(x => lines.push('> ' + x)); return; }
      if (t === 'BR') { lines.push(''); return; }
      if (c.querySelector && c.querySelector('table,ul,ol,h1,h2,h3,h4,pre,blockquote,hr,p,div')) { walk(c, depth); return; }
      const x = inl(c).trim(); if (x) lines.push(x);
    });
  };
  walk(d, 0);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// the comment box: Enter keeps a list going, pasted tables and lists stay tables and lists, small buttons add a block
function cmComposer(ta) {
  if (ta._rich) return; ta._rich = 1;
  ta.addEventListener('paste', e => {
    const h = e.clipboardData && e.clipboardData.getData('text/html'); if (!h || !/<(table|ul|ol|h[1-6]|pre|blockquote)\b/i.test(h)) return;
    const md = htmlToMd(h); if (!md) return; e.preventDefault(); cmInsert(ta, md);
  });
  ta.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || (ta.classList.contains('cme') ? !e.shiftKey : e.shiftKey)) return;   // the message box: Enter continues a list; while editing: Shift+Enter
    const v = ta.value, p = ta.selectionStart, ls = v.lastIndexOf('\n', p - 1) + 1, line = v.slice(ls, p), m = line.match(/^(\s*)([-*•]|(\d+)[.)])\s+(\[( |x|X)\]\s+)?(.*)$/);
    if (!m) return; e.preventDefault();
    if (!m[6].trim()) { ta.setRangeText('', ls, p, 'end'); ta.dispatchEvent(new Event('input')); return; }   // an empty item ends the list
    const next = m[3] ? (parseInt(m[3], 10) + 1) + m[2].slice(-1) : m[2];
    cmInsert(ta, '\n' + m[1] + next + ' ' + (m[4] ? '[ ] ' : ''));
  });
}
// Code blocks: real colours for the language (written after ``` or detected), its name, and a Copy button, like Notion.
let _hlP = null;
function loadHl() {
  if (window.hljs) return Promise.resolve(window.hljs);
  if (_hlP) return _hlP;
  _hlP = new Promise(res => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css'; document.head.appendChild(l);
    const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js'; sc.onload = () => res(window.hljs); sc.onerror = () => res(null); document.head.appendChild(sc);
  });
  return _hlP;
}
const HL_NAME = { js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript', py: 'Python', python: 'Python', json: 'JSON', html: 'HTML', xml: 'HTML', css: 'CSS', bash: 'Bash', shell: 'Shell', sh: 'Shell', sql: 'SQL', csharp: 'C#', cs: 'C#', cpp: 'C++', c: 'C', java: 'Java', go: 'Go', rust: 'Rust', php: 'PHP', ruby: 'Ruby', yaml: 'YAML', markdown: 'Markdown', plaintext: 'Plain text', lua: 'Lua', kotlin: 'Kotlin', swift: 'Swift', gdscript: 'GDScript' };
function hlCode(root) {
  const blocks = [...(root || document).querySelectorAll('.cbw code:not([data-hl])')]; if (!blocks.length) return;
  loadHl().then(hl => blocks.forEach(c => {
    if (c.dataset.hl) return; c.dataset.hl = 1;
    const lab = c.closest('.cbw').querySelector('.lang');
    if (!hl) { if (lab && !lab.textContent) lab.textContent = 'Code'; return; }
    try {
      const m = (c.className.match(/language-([\w+#.-]+)/) || [])[1];
      const r = m && hl.getLanguage(m) ? hl.highlight(c.textContent, { language: m, ignoreIllegals: true }) : hl.highlightAuto(c.textContent);
      c.innerHTML = r.value; c.classList.add('hljs');
      if (lab) lab.textContent = HL_NAME[r.language] || HL_NAME[m] || (r.language ? r.language.charAt(0).toUpperCase() + r.language.slice(1) : 'Code');
    } catch (e) { if (lab && !lab.textContent) lab.textContent = 'Code'; }
  }));
}
new MutationObserver(recs => { if (hlCode._t || !recs.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches('.cbw, .obx-cm, .md') || n.querySelector('.cbw'))))) return;   // only when code blocks were added (the clock ticking used to wake this every second)
  if (hlCode._t) return; hlCode._t = setTimeout(() => { hlCode._t = 0; hlCode(); }, 120); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener('click', e => {
  const cp = e.target.closest && e.target.closest('.cbcp');
  if (cp) { e.stopPropagation(); const code = cp.closest('.cbw').querySelector('code'); navigator.clipboard.writeText(code ? code.textContent : '').then(() => { cp.classList.add('ok'); cp.innerHTML = '<i class="ti ti-check"></i>Copied'; setTimeout(() => { cp.classList.remove('ok'); cp.innerHTML = '<i class="ti ti-copy"></i>Copy'; }, 1400); }).catch(() => toast('Could not copy')); return; }
  // tick a checkbox inside a comment: anyone on the team can tick any message's checklist. Ticks are kept beside the
  // text (ticks: {line: true/false}) so nobody has to be allowed to change someone else's words
  const li = e.target.closest && e.target.closest('.obx-cm .x .li.ck[data-ln]'); if (!li) return;
  e.stopPropagation();
  const cid = (li.closest('.obx-cm') || {}).dataset && li.closest('.obx-cm').dataset.cid, c = cid && CM.list.find(x => x.id === cid); if (!c || c._pending) return;
  const n = +li.dataset.ln, before = cmEff(c), lines = before.split('\n'); if (!lines[n] || !/\[( |x|X)\]/.test(lines[n])) return;
  const on = /\[( )\]/.test(lines[n]), oldTicks = Object.assign({}, c.ticks || {}), ticks = Object.assign({}, oldTicks, { [n]: on });
  c.ticks = ticks; const after = cmEff(c);
  const allDone = /^\s*[-*•]\s+\[ \]/m.test(before) && !/^\s*[-*•]\s+\[ \]/m.test(after) && /^\s*[-*•]\s+\[(x|X)\]/m.test(after), bub = li.closest('.obx-cm');
  const box0 = (li.querySelector('.ckb, i, input') || li).getBoundingClientRect();   // where you clicked, before the redraw
  paintComments();
  if (allDone) { const r0 = { left: box0.left, top: box0.top, width: Math.max(14, box0.width), height: Math.max(14, box0.height) };
    confetti({ getBoundingClientRect: () => r0 }); }   // the whole checklist is done: the burst comes out of the box you just ticked
  const setT = t => { const x = CM.list.find(y => y.id === cid); if (x) { x.ticks = t; paintComments(); } return updateDoc(doc(db, 'comments', cid), { ticks: t, ticksAt: serverTimestamp() }).catch(err => toast('Not ticked: ' + (err.code === 'permission-denied' ? 'not allowed' : (err.code || err.message)))); };
  record({ label: 'Checklist tick', undo: () => setT(oldTicks), redo: () => setT(ticks) });
  updateDoc(doc(db, 'comments', cid), { ticks, ticksAt: serverTimestamp() }).catch(err => { c.ticks = oldTicks; paintComments(); toast('Not ticked: ' + (err.code === 'permission-denied' ? 'not allowed' : (err.code || err.message))); });
}, true);
// comments float over the bottom of the page as a glass panel: the page scrolls on underneath, blurred
// fold / unfold / full size of the comments: the same slide as the task details panel (same speed and curve, height only, no fading)
function cmAnim(box, change) {
  if (box._cmA) { box._cmA.cancel(); box._cmA = null; }
  const h0 = box.getBoundingClientRect().height; change(); if (typeof cmLayout === 'function') cmLayout();
  const h1 = box.getBoundingClientRect().height; if (Math.abs(h1 - h0) < 4 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ease = 'cubic-bezier(.2,.8,.2,1)', ms = 320; box.classList.add('cm-anim');
  box._cmA = box.animate([{ top: 'auto', height: h0 + 'px' }, { top: 'auto', height: h1 + 'px' }], { duration: ms, easing: ease });
  box._cmA.onfinish = box._cmA.oncancel = () => { box.classList.remove('cm-anim'); box._cmA = null; cmLayout(); const l2 = box.querySelector('.obx-cmts-l'); if (l2 && !box.classList.contains('min')) l2.scrollTop = l2.scrollHeight; };   // land on the newest message
  const l = box.querySelector('.obx-cmts-l'); if (l && h1 > h0) l.animate([{ transform: 'translateY(14px)' }, { transform: 'none' }], { duration: ms, easing: ease });
}
// the lowest the comments go: the bar + the message box (the formatting toolbar and the messages fold away)
function cmMinH(box) { const q = s => box.querySelector(s), h = q('.obx-cmts-h'), i = q('.obx-cmts-in'), e = q('.obx-ceedit'); return (h ? h.offsetHeight : 37) + (i ? i.offsetHeight + 2 : 50) + (e ? e.offsetHeight + 6 : 0); }
// close to the bottom the toolbar and the message list get out of the way, so the message box is never pushed down
function cmTight(box) { const t = box.querySelector('.obx-cm-tools'), th = (t && t.offsetHeight) || 26; box.classList.toggle('cm-tight', box.classList.contains('min') || box.getBoundingClientRect().height < cmMinH(box) + th + 20); }
function cmLayout() {
  const box = byId('obx-cmts'), ds = byId('obx-docscroll'), sec = document.querySelector('#obx-info-body > .obx-ix-sec'); if (!box) return;
  const mh = cmMinH(box) + 'px'; if (box.style.getPropertyValue('--cmmin') !== mh) box.style.setProperty('--cmmin', mh); cmTight(box);
  const bar = document.querySelector('#obx-info-body > .obx-ix-bar');   // full size: right under the status row
  const ct = (bar ? bar.offsetTop + bar.offsetHeight + 6 : sec ? sec.offsetTop : 64) + 'px'; if (box.style.getPropertyValue('--cmtop') !== ct) box.style.setProperty('--cmtop', ct);
  if (ds) { const pb = Math.round(box.offsetHeight + 8) + 'px'; if (ds.style.paddingBottom !== pb) ds.style.paddingBottom = pb; }   // only write when it changes (no layout loop)
}
function cmFullBtn(box) { const b = box && box.querySelector('[data-cmx]'); if (!b) return; const on = document.body.classList.contains('obx-cm-full'); b.classList.toggle('on', on); b.title = on ? 'Show the page again' : 'Comments full size (hide the page)'; b.innerHTML = `<i class="ti ${on ? 'ti-arrows-minimize' : 'ti-arrows-maximize'}"></i>`; }
function cmDayLabel(ms) {
  const k = d => new Date(d + 3 * 3600e3).toISOString().slice(0, 10), now = Date.now();
  if (k(ms) === k(now)) return 'Today'; if (k(ms) === k(now - 864e5)) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' });
}
const CM_COLORS = ['#43D9FF', '#FF6FA8', '#48FFA2', '#FFC83C', '#A78BFA', '#FF8A4C', '#7CC4FF'];
function cmNameColor(e) { const k = canonical(e || ''); let h = 0; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0; return CM_COLORS[h % CM_COLORS.length]; }
// a small burst of confetti from an element (a checklist finished, a decision made)
function confetti(el) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // real physics: each piece is thrown up and out, gravity pulls it back down, air slows it, and it tumbles and flutters as it falls
  const r = el.getBoundingClientRect(), x0 = r.left + r.width / 2, y0 = r.top + r.height * 0.4, dpr = Math.min(2, window.devicePixelRatio || 1);
  const cv = document.createElement('canvas'); cv.className = 'obx-cfc'; cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; document.body.appendChild(cv);
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const cols = ['#43D9FF', '#FF3D7F', '#48FFA2', '#FFDD43', '#A78BFA', '#FFFFFF', '#FF8A4C'];
  const P = Array.from({ length: 90 }, () => { const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.95, v = 520 + Math.random() * 620;
    return { x: x0 + (Math.random() - 0.5) * r.width * 0.5, y: y0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 6 + Math.random() * 6, h: 3 + Math.random() * 5, rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 14, tilt: Math.random() * Math.PI * 2, vt: 4 + Math.random() * 8, c: cols[(Math.random() * cols.length) | 0], round: Math.random() < 0.25, life: 2.6 + Math.random() * 1.4 }; });
  let last = performance.now(), t = 0;
  const step = now => {
    const dt = Math.min(0.033, (now - last) / 1000); last = now; t += dt;
    g.clearRect(0, 0, innerWidth, innerHeight); let alive = 0;
    for (const p of P) {
      if (t > p.life || p.y > innerHeight + 40) continue; alive++;
      p.vy += 1500 * dt;                                   // gravity
      const drag = Math.exp(-2.4 * dt); p.vx *= drag; p.vy *= p.vy > 0 ? Math.exp(-3.2 * dt) : drag;   // air: falling pieces reach a gentle top speed
      p.tilt += p.vt * dt; p.vx += Math.sin(p.tilt) * 60 * dt;   // flutter side to side as it falls
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      const fade = Math.min(1, (p.life - t) / 0.5);
      g.save(); g.globalAlpha = Math.max(0, fade); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.abs(Math.cos(p.tilt)) * 0.85 + 0.15);
      g.fillStyle = p.c; if (p.round) { g.beginPath(); g.arc(0, 0, p.h * 0.7, 0, Math.PI * 2); g.fill(); } else g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      g.restore();
    }
    if (alive) requestAnimationFrame(step); else cv.remove();
  };
  requestAnimationFrame(step);
}
// ---- Decisions & votes: one poll lives in polls/<id>; it can sit in the comments and in the task page at the same time (same votes)
const POLL = { map: new Map(), unsub: null, task: '' };
function pollHTML(pid, c) {
  const p = POLL.map.get(pid); if (!p) return `<div class="obx-poll ld"><i class="ti ti-chart-bar"></i>${esc(String((c && c.text) || 'Decision').split('\n')[0].replace(/^🗳️?\s*/, ''))}</div>`;
  const votes = p.votes || {}, tot = Object.keys(votes).length, me = canonical(st.me), mineV = votes[me.replace(/\./g, ',')];
  const by = (p.opts || []).map((o, i) => Object.entries(votes).filter(([, v]) => v === i).map(([e]) => e.replace(/,/g, '.')));
  const canDecide = canonical(p.by) === me || (Array.isArray(p.who) && p.who.some(w => canonical(w) === me)) || (find(p.taskId) && canonical(ownerOf(find(p.taskId)) || '') === me);
  // clean v3: click an answer to vote (click another to change, click yours again to take it back);
  // whoever asked or owns the task presses the gavel on an answer to decide, and can press another gavel to change it
  const tk = find(p.taskId), people = (p.who && p.who.length) ? p.who.map(canonical) : [...new Set([...(tk ? [ownerOf(tk), ...((tk.assigneeEmails || []).slice(1))] : []), p.by].filter(Boolean).map(canonical))];
  const voted = new Set(Object.keys(votes).map(k => canonical(k.replace(/,/g, '.')))), waiting = p.closed ? [] : people.filter(e => !voted.has(e));
  const cols = (p.opts || []).length >= 2 && (p.opts || []).every(o => String(o).length <= 22) ? ' two' : '';
  const decided = p.closed && p.decided != null;
  const rows = (p.opts || []).map((o, i) => { const n = by[i].length, pct = tot ? Math.round(n / tot * 100) : 0, win = p.decided === i && decided, lose = decided && !win;
    return `<div class="po3${mineV === i ? ' mine' : ''}${win ? ' win' : ''}${lose ? ' lose' : ''}" style="--p:${pct}%"><button type="button" class="pv3" data-pv="${esc(pid)}" data-i="${i}" ${decided && !canDecide ? 'disabled' : ''} title="${canDecide ? (win ? 'Double-click to undo the decision' : decided ? 'Double-click to make this the decision' : (mineV === i ? 'Your vote' : 'Click to vote') + ' · double-click to decide') : decided ? '' : mineV === i ? 'Your vote (click to take it back)' : 'Vote for this'}"><span class="pf"></span>`
      + `<span class="pc">${win ? '<i class="ti ti-circle-check-filled"></i>' : mineV === i ? '<i class="ti ti-circle-dot-filled"></i>' : '<i class="ti ti-circle"></i>'}</span><span class="pt">${esc(o)}</span>`
      + `<span class="pa">${by[i].slice(0, 4).map(e => avatarHTML(e, 'sm')).join('')}</span><span class="pn">${n || ''}</span></button>`
      + `</div>`; /* no gavel: deciders double-click the answer itself */ }).join('');
  const state = decided ? '<span class="pst ok">Decided</span>' : waiting.length ? `<span class="pst">${waiting.slice(0, 5).map(e => avatarHTML(e, 'sm')).join('')}<em>to vote</em></span>` : (tot ? '<span class="pst ok2"><i class="ti ti-checks"></i></span>' : '');
  return `<div class="obx-poll v3${decided ? ' decided' : ''}" data-pid="${esc(pid)}"><div class="ph3"><i class="ti ti-chart-bar"></i><span class="pq">${esc(p.q || '')}</span>${state}</div><div class="pl${cols}">${rows}</div></div>`;
}
function paintPolls() {
  document.querySelectorAll('.obx-poll[data-pid], .obx-poll.ld').forEach(el => { const pid = el.dataset.pid || (el.closest('[data-poll]') || {}).dataset && el.closest('[data-poll]').dataset.poll; if (!pid) return; const h = pollHTML(pid); const w = document.createElement('div'); w.innerHTML = h; const n = w.firstElementChild; if (n && el.outerHTML !== n.outerHTML) el.replaceWith(n); });
  const l = document.querySelector('#obx-cmts .obx-cmts-l'); if (l) l.dataset.h = '';
  if (typeof paintComments === 'function') paintComments();
}
async function pollVote(pid, i) {
  const p = POLL.map.get(pid); if (!p || p.closed) return;
  const key = canonical(st.me).replace(/\./g, ','), votes = Object.assign({}, p.votes || {});
  const before = Object.assign({}, p.votes || {});
  if (votes[key] === i) delete votes[key]; else votes[key] = i;
  p.votes = votes; paintPolls();
  const setV = v => { const q = POLL.map.get(pid); if (q) { q.votes = v; paintPolls(); } return updateDoc(doc(db, 'polls', pid), { votes: v, updatedAt: serverTimestamp() }).catch(e => toast('Vote not saved: ' + (e.code || e.message))); };
  record({ label: 'Vote', undo: () => setV(before), redo: () => setV(votes) });
  try { await updateDoc(doc(db, 'polls', pid), { votes, updatedAt: serverTimestamp() }); } catch (e) { toast('Vote not saved: ' + (e.code || e.message)); }
}
let pollClickT = 0;
async function pollDecideNow(pid, i) {
  const p = POLL.map.get(pid); if (!p) return;
  const me = canonical(st.me), canDecide = canonical(p.by) === me || (Array.isArray(p.who) && p.who.some(w => canonical(w) === me)) || (find(p.taskId) && canonical(ownerOf(find(p.taskId)) || '') === me);
  if (!canDecide) { toast('Only the person who asked or the task owner can decide.'); return; }
  const undo = p.closed && p.decided === i;   // pressing the decided answer again takes the decision back
  const f = undo ? { closed: false, decided: null, updatedAt: serverTimestamp() } : { closed: true, decided: i, decidedBy: me, decidedAt: serverTimestamp(), updatedAt: serverTimestamp() };
  const before = { closed: !!p.closed, decided: p.decided == null ? null : p.decided };
  Object.assign(p, f); paintPolls(); if (!undo) setTimeout(() => { const el = document.querySelector(`.obx-poll[data-pid="${CSS.escape(pid)}"] .win`); if (el) confetti(el); }, 60);
  try { await updateDoc(doc(db, 'polls', pid), f); record({ label: undo ? 'Decision undone' : 'Decided', undo: () => { Object.assign(p, before); paintPolls(); return updateDoc(doc(db, 'polls', pid), { ...before, updatedAt: serverTimestamp() }); }, redo: () => pollDecideNow(pid, i) }); }
  catch (err) { Object.assign(p, before); paintPolls(); toast('Not saved: ' + (err.code || err.message)); }
}
function pollDecideMenu(btn, pid) {
  const p = POLL.map.get(pid); if (!p) return;
  document.querySelectorAll('.obx-pmenu').forEach(x => x.remove());
  const m = document.createElement('div'); m.className = 'obx-pmenu';
  m.innerHTML = '<div class="h">Make it the decision</div>' + (p.opts || []).map((o, i) => `<button type="button" data-di="${i}">${esc(o)}</button>`).join('') + '<button type="button" class="cl" data-di="-1">Close the vote, no decision</button>';
  document.body.appendChild(m); const r = btn.getBoundingClientRect(); m.style.left = Math.min(innerWidth - 240, r.left) + 'px'; m.style.top = (r.bottom + 6) + 'px';
  m.onclick = async e => { const b = e.target.closest('[data-di]'); if (!b) return; const i = +b.dataset.di; m.remove();
    const f = i >= 0 ? { closed: true, decided: i, decidedBy: canonical(st.me), decidedAt: serverTimestamp(), updatedAt: serverTimestamp() } : { closed: true, updatedAt: serverTimestamp() };
    Object.assign(p, f); paintPolls(); if (i >= 0) setTimeout(() => { const el = document.querySelector(`.obx-poll[data-pid="${CSS.escape(pid)}"] .win`); if (el) confetti(el); }, 60);
    try { await updateDoc(doc(db, 'polls', pid), f); if (i >= 0 && CM.id === p.taskId) addComment(p.taskId, `Decided: **${(p.opts || [])[i]}**\n> ${p.q}`, 'comment'); } catch (err) { toast('Not saved: ' + (err.code || err.message)); } };
  setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!ev.target.closest('.obx-pmenu')) { m.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}
// the "new decision" card: a question and 2 to 6 choices. where = 'comment' (posts it in the comments) or a page block to fill
function pollForm(anchor, onDone) {
  document.querySelectorAll('.obx-pform').forEach(x => x.remove());
  const f = document.createElement('div'); f.className = 'obx-pform';
  f.innerHTML = `<div class="h"><i class="ti ti-chart-bar"></i>New decision</div><div class="wl">Question</div><textarea class="q" maxlength="200" rows="2" placeholder="What do we need to decide?"></textarea><div class="wl">Choices <span class="wlh">drag <i class="ti ti-grip-vertical"></i> to reorder</span></div><div class="os"></div><button type="button" class="add"><i class="ti ti-plus"></i>Add a choice</button><div class="wl">Who decides</div><div class="whos"></div><div class="ft"><button type="button" class="cn">Cancel</button><button type="button" class="ok">Post</button></div>`;
  const osBox = f.querySelector('.os'), renum = () => [...osBox.children].forEach((r, k) => { r.querySelector('.onum').textContent = k + 1; r.querySelector('.o').placeholder = 'Choice ' + (k + 1); r.querySelector('.ox').disabled = osBox.children.length <= 2; });
  const addRow = () => { if (osBox.children.length >= 6) return null; const row = document.createElement('div'); row.className = 'orow'; row.innerHTML = `<span class="og" title="Drag to reorder"><i class="ti ti-grip-vertical"></i></span><span class="onum"></span><input class="o" maxlength="80"><button type="button" class="ox" title="Remove"><i class="ti ti-x"></i></button>`; osBox.appendChild(row); renum(); return row; };
  addRow(); addRow();
  osBox.addEventListener('click', e => { const x = e.target.closest('.ox'); if (x && osBox.children.length > 2) { x.closest('.orow').remove(); renum(); } });
  osBox.addEventListener('keydown', e => { if (!e.altKey || !/^Arrow(Up|Down)$/.test(e.key)) return; e.preventDefault(); e.stopPropagation(); const row = e.target.closest('.orow'); if (!row) return; if (e.key === 'ArrowUp' && row.previousElementSibling) osBox.insertBefore(row, row.previousElementSibling); else if (e.key === 'ArrowDown' && row.nextElementSibling) osBox.insertBefore(row.nextElementSibling, row); renum(); row.querySelector('.o').focus(); });
  // drag to reorder: the card follows the cursor, lifted; the others glide out of its way; on release it settles into its slot
  osBox.addEventListener('pointerdown', e => {
    if (e.button !== 0) return; const g = e.target.closest('.og'); if (!g) return; e.preventDefault();
    if (osBox._end) osBox._end();
    const row = g.closest('.orow'), osTop = () => osBox.getBoundingClientRect().top, grab = e.clientY - row.getBoundingClientRect().top, h = row.offsetHeight;
    let y = e.clientY, raf = 0;
    row.classList.add('drag'); f.classList.add('dragging'); row.style.transition = 'box-shadow 0.15s, border-color 0.15s';
    const glide = (els, before) => els.forEach(x => { const d = before.get(x) - x.getBoundingClientRect().top; if (!d) return; x.style.transition = 'none'; x.style.transform = `translateY(${d}px)`; requestAnimationFrame(() => requestAnimationFrame(() => { x.style.transition = 'transform 0.24s cubic-bezier(0.2,0.9,0.3,1)'; x.style.transform = ''; })); });
    const frame = () => { raf = 0;
      const want = Math.max(-6, Math.min(osBox.scrollHeight - h + 6, y - osTop() - grab)), mid = want + h / 2;
      const sib = [...osBox.children].filter(x => x !== row), after = sib.find(x => mid < x.offsetTop + x.offsetHeight / 2) || null;
      if (after !== row.nextElementSibling && !(after === null && row === osBox.lastElementChild)) {
        const before = new Map(sib.map(x => [x, x.getBoundingClientRect().top]));
        after ? osBox.insertBefore(row, after) : osBox.appendChild(row); renum(); glide(sib, before);
      }
      row.style.transform = `translateY(${want - row.offsetTop}px) scale(1.03) rotate(-0.8deg)`; };
    const mv = ev => { y = ev.clientY; if (!raf) raf = requestAnimationFrame(frame); };
    const end = () => { if (osBox._end !== end) return; if (raf) { cancelAnimationFrame(raf); frame(); } osBox._end = null;   // a fast flick still lands where the cursor let go
      removeEventListener('pointermove', mv, true); removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); removeEventListener('blur', end); removeEventListener('keydown', esc, true);
      row.style.transition = 'transform 0.28s cubic-bezier(0.25,1.4,0.4,1), box-shadow 0.2s'; row.style.transform = '';
      row.classList.remove('drag'); f.classList.remove('dragging'); row.classList.add('dropped');
      setTimeout(() => { row.classList.remove('dropped'); row.style.transition = ''; }, 420); };
    const esc = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); end(); } };
    osBox._end = end;
    addEventListener('pointermove', mv, true); addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true); addEventListener('blur', end); addEventListener('keydown', esc, true);
    frame(); });
  document.body.appendChild(f);
  const r = anchor.getBoundingClientRect(), h = Math.max(300, f.offsetHeight); f.style.left = Math.max(8, Math.min(innerWidth - 420, r.left)) + 'px'; f.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + 'px';
  const q = f.querySelector('.q'); q.focus();
  // pick the people who should vote: they get tagged (a notification) and the box shows who still has to answer
  { const tk0 = find(CM.id || st.sel), pre = new Set(tk0 ? [ownerOf(tk0), ...((tk0.assigneeEmails || []).slice(1))].filter(Boolean).map(canonical) : []), seen = new Set();
    const ppl = (st.people || []).map(x => canonical(x.email)).filter(e => e && !seen.has(e) && seen.add(e));
    f.querySelector('.whos').innerHTML = ppl.map(e => `<button type="button" class="wp${pre.has(e) ? ' on' : ''}" data-e="${esc(e)}" title="${esc(nameOf(e) || e)}">${avatarHTML(e, 'sm')}<span>${esc(String(nameOf(e) || e).split(' ')[0])}</span></button>`).join('');
    f.querySelector('.whos').onclick = e => { const b = e.target.closest('.wp'); if (b) b.classList.toggle('on'); }; }
  f.querySelector('.add').onclick = () => { const row = addRow(); if (row) row.querySelector('.o').focus(); };
  const close = () => f.remove();
  f.querySelector('.cn').onclick = close;
  f.addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Enter') { e.preventDefault(); f.querySelector('.ok').click(); } });
  f.querySelector('.ok').onclick = async () => {
    const qq = q.value.trim(), opts = [...f.querySelectorAll('.o')].map(i => i.value.trim()).filter(Boolean);
    if (!qq || opts.length < 2) { toast('Write the question and at least 2 choices.'); return; }
    const tid = CM.id || st.sel; if (!tid) return; close();
    try {
      const who = [...f.querySelectorAll('.wp.on')].map(b => b.dataset.e);
      const ref = await addDoc(collection(db, 'polls'), { taskId: tid, q: qq.slice(0, 200), opts: opts.slice(0, 6), votes: {}, closed: false, decided: null, who, by: canonical(st.me), byName: nameOf(st.me) || '', at: serverTimestamp(), updatedAt: serverTimestamp() });
      POLL.map.set(ref.id, { id: ref.id, taskId: tid, q: qq, opts, votes: {}, closed: false, decided: null, who, by: canonical(st.me) });
      onDone(ref.id, qq, opts);
    } catch (e) { toast('Not created: ' + (e.code || e.message)); }
  };
}
document.addEventListener('click', e => {
  const v = e.target.closest && e.target.closest('[data-pv]'); if (v) { e.preventDefault(); e.stopPropagation();
    // one click = vote; a double click = make it the decision (for whoever asked or owns the task)
    const pid = v.dataset.pv, i = +v.dataset.i; const row = v.closest('.po3');
    const pp = POLL.map.get(pid), meC = canonical(st.me), mayDecide = !!pp && (canonical(pp.by) === meC || (Array.isArray(pp.who) && pp.who.some(w => canonical(w) === meC)) || (find(pp.taskId) && canonical(ownerOf(find(pp.taskId)) || '') === meC));
    if (mayDecide) {   /* deciders: first click votes and asks "click again to decide"; the second click (within 3s) decides or undoes */
      const now = Date.now(), armed = POLL_ARM && POLL_ARM.pid === pid && POLL_ARM.i === i && now < POLL_ARM.until;
      if (armed) { POLL_ARM = null; pollArmPaint(); if (row) { row.classList.remove('stamp'); void row.offsetWidth; row.classList.add('stamp'); } pollDecideNow(pid, i); return; }
      const isDecided = pp.closed && pp.decided != null, isWin = isDecided && pp.decided === i;
      POLL_ARM = { pid, i, until: now + 3000, msg: isWin ? 'Click again to undo' : 'Click again to decide' };
      if (!isDecided && !(row && row.classList.contains('mine'))) { if (row) { row.classList.remove('tap'); void row.offsetWidth; row.classList.add('tap'); } pollVote(pid, i); }
      pollArmPaint(); return; }
    if (pp && pp.closed && pp.decided != null) return;
    if (e.detail >= 2) { const p = pp; if (mayDecide) { if (row) { row.classList.remove('stamp'); void row.offsetWidth; row.classList.add('stamp'); } pollDecideNow(pid, i); } return; }   // double click = decide
    if (row) { row.classList.remove('tap'); void row.offsetWidth; row.classList.add('tap'); }   // instant press feedback
    pollVote(pid, i); return; }
  const g = e.target.closest && e.target.closest('[data-pdi]'); if (g) { e.preventDefault(); e.stopPropagation(); const row = g.closest('.po3'); if (row) { row.classList.remove('stamp'); void row.offsetWidth; row.classList.add('stamp'); } pollDecideNow(g.dataset.pdi, +g.dataset.i); return; }
  const d = e.target.closest && e.target.closest('[data-pd]'); if (d) { e.preventDefault(); e.stopPropagation(); pollDecideMenu(d, d.dataset.pd); }
}, true);
// ===== The message box is a small version of the task page editor: same blocks, same drawing, same shortcuts =====
// Lines are page blocks (text, headings, lists, to-dos, quotes, callouts, code, tables, dividers), @ tags become person chips
// and links become link buttons as you write. Sent as the same markdown the comments draw.
const CE = { el: null, blocks: [], send: null, slash: null, men: null };
const CE_SLASH = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'quote', 'callout', 'code', 'table', 'divider', 'poll'];
const CE_LIST = ['bulleted_list_item', 'numbered_list_item', 'to_do'];
function ceEditStart(id, c, row) {
  if (!CE.el) return; ceEditEnd(true);
  CE.edit = { id, c, draft: CE.blocks.slice() };
  document.querySelectorAll('#obx-cmts .obx-cm.editing').forEach(r => r.classList.remove('editing')); row && row.classList.add('editing');
  const inn = CE.el.closest('.obx-cmts-in'), bar = document.createElement('div'); bar.className = 'obx-ceedit';
  bar.innerHTML = `<i class="ti ti-pencil"></i><div class="t"><b>Editing message</b><span>${esc((() => { const d = document.createElement('div'); d.innerHTML = cmRich(cmEff(c)); d.querySelectorAll('.lchip').forEach(x => x.textContent = ' ' + ((x.querySelector('.lnm') || {}).dataset || {}).n + ' '); return d.textContent.replace(/[\u2060]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90); })())}</span></div><button type="button" title="Cancel (Esc)"><i class="ti ti-x"></i></button>`;
  bar.querySelector('button').onclick = ev => { ev.stopPropagation(); ceEditEnd(); };
  inn.parentNode.insertBefore(bar, inn);
  CE.blocks = mdToBlocks(cmEff(c)); if (!CE.blocks.length) CE.blocks = [newBlock('paragraph')];
  ceHistReset(); ceRender(CE.blocks[CE.blocks.length - 1].id, -1); CE.el.classList.add('editing');
}
function ceEditEnd(keep) {
  if (!CE.edit) return; const d = CE.edit.draft; CE.edit = null;
  document.querySelectorAll('.obx-ceedit').forEach(x => x.remove()); document.querySelectorAll('#obx-cmts .obx-cm.editing').forEach(r => r.classList.remove('editing'));
  if (CE.el) { CE.el.classList.remove('editing'); if (!keep) { CE.blocks = d && d.length ? d : [newBlock('paragraph')]; ceHistReset(); ceRender(); } }
  setTimeout(paintComments, 0);
}
async function ceEditSave(v) {
  const { id, c } = CE.edit || {}; if (!id) return;
  if (!v || v === cmEff(c)) { ceEditEnd(); return; }
  const old = c.text; c.text = v; c.edited = true; const hadT = c.ticks && Object.keys(c.ticks).length; c.ticks = {}; ceEditEnd();
  if (hadT) updateDoc(doc(db, 'comments', id), { ticks: {}, ticksAt: serverTimestamp() }).catch(() => {});   // the ticks are now part of the edited text
  try { await updateDoc(doc(db, 'comments', id), { text: v.slice(0, 4000), edited: true, editedAt: serverTimestamp() });
    record({ label: 'Comment edited', undo: () => cmWrite(id, { text: old, edited: true, editedAt: serverTimestamp() }), redo: () => cmWrite(id, { text: v.slice(0, 4000), edited: true, editedAt: serverTimestamp() }) }); }
  catch (err) { c.text = old; paintComments(); toast('Not saved: ' + (err.code === 'permission-denied' ? 'not allowed' : (err.code || err.message))); }
}
function ceReset() { CE.blocks = [newBlock('paragraph')]; ceHistReset(); ceRender(CE.blocks[0].id, 0); }
// undo / redo inside the message box (its own history, like the task page): Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y
function ceHistReset() { CE.hist = []; CE.fut = []; CE.cur = JSON.stringify(CE.blocks); CE.ts = 0; }
function ceSnap(force) {
  if (CE.restoring || !CE.hist) return; const s = JSON.stringify(CE.blocks); if (s === CE.cur) return;
  const now = Date.now(); if (force || now - CE.ts > 700) { CE.hist.push(CE.cur); if (CE.hist.length > 200) CE.hist.shift(); }
  CE.fut = []; CE.cur = s; CE.ts = force ? 0 : now;
}
function ceUndo(dir) {
  ceSync(); ceSnap(true);
  const from = dir < 0 ? CE.hist : CE.fut, to = dir < 0 ? CE.fut : CE.hist; if (!from || !from.length) return false;
  to.push(CE.cur); CE.cur = from.pop(); CE.ts = 0;
  CE.restoring = true; try { CE.blocks = JSON.parse(CE.cur); const last = CE.blocks[CE.blocks.length - 1]; ceRender(last && last.id, -1); } finally { CE.restoring = false; }
  return true;
}
function ceInit(el, send) {
  CE.el = el; CE.send = send; CE.blocks = [newBlock('paragraph')]; ceHistReset(); ceRender();
  el.addEventListener('input', ceInput);
  el.addEventListener('keydown', ceKey);
  el.addEventListener('paste', cePaste);
  el.addEventListener('click', e => {
    const ck = e.target.closest('.ck'); if (ck) { e.preventDefault(); const b = ceBlk(ck); if (b) { ceSync(); b.x = !b.x; ceRender(b.id, -1); } return; }
    const add = e.target.closest('[data-tadd]'); if (add) { e.preventDefault(); const b = ceBlk(add); if (b) { ceSync(); const w = Math.max(...b.rows.map(r => r.length)); if (add.dataset.tadd === 'row') b.rows.push(Array(w).fill('')); else b.rows.forEach(r => r.push('')); ceRender(); } }
  });
  el.addEventListener('blur', () => setTimeout(() => { if (!el.contains(document.activeElement)) { ceCloseMenus(); } }, 150));
}
const ceBlk = node => { const pb = node && node.closest && node.closest('.obx-ce .obx-pb'); return pb ? CE.blocks.find(b => b.id === pb.dataset.b) : null; };
const ceEd = id => CE.el && CE.el.querySelector(`.obx-pb[data-b="${CSS.escape(id)}"] .tx`);
function ceRender(focusId, pos) {
  const el = CE.el; if (!el) return;
  const nums = numbers(CE.blocks);
  el.innerHTML = CE.blocks.map(b => `<div class="obx-pb k-${b.k}" data-b="${esc(b.id)}" style="--d:${b.d || 0}">${blockInner(b, nums[b.id])}</div>`).join('');
  el.classList.toggle('empty', CE.blocks.length === 1 && CE.blocks[0].k === 'paragraph' && !plainOf(CE.blocks[0].t));
  ceSnap(true); if (typeof cmLayout === 'function') cmLayout();
  if (focusId) { const ed = ceEd(focusId) || el.querySelector(`.obx-pb[data-b="${CSS.escape(focusId)}"] .cell`); if (ed) { ed.focus && el.focus(); placeCaret(ed, pos === -1 ? ed.textContent.length : (pos || 0)); } }
}
function ceSync() {
  if (!CE.el) return;
  CE.el.querySelectorAll(':scope > .obx-pb').forEach(pb => {
    const b = CE.blocks.find(x => x.id === pb.dataset.b); if (!b) return;
    if (b.k === 'table') { b.rows = b.rows.map((r, ri) => r.map((c, ci) => { const cell = pb.querySelector(`.cell[data-r="${ri}"][data-c="${ci}"]`); return cell ? cleanHtml(cell.innerHTML) : c; })); return; }
    const tx = pb.querySelector('.tx'); if (!tx) return;
    b.t = b.k === 'code' ? tx.textContent : cleanHtml(tx.innerHTML);
  });
  // a block the browser merged or removed: keep only what is still on screen
  const ids = new Set([...CE.el.querySelectorAll(':scope > .obx-pb')].map(x => x.dataset.b)); CE.blocks = CE.blocks.filter(b => ids.has(b.id));
  if (!CE.blocks.length) { CE.blocks = [newBlock('paragraph')]; ceRender(CE.blocks[0].id, 0); }
  CE.el.classList.toggle('empty', CE.blocks.length === 1 && CE.blocks[0].k === 'paragraph' && !plainOf(CE.blocks[0].t));
}
function ceCaretBlock() { const sel = window.getSelection(); if (!sel.rangeCount) return null; const n = sel.focusNode; const ed = n && (n.nodeType === 1 ? n : n.parentNode).closest && (n.nodeType === 1 ? n : n.parentNode).closest('.obx-ce .tx'); const b = ed && ceBlk(ed); return b ? { b, ed, off: caretOffset(ed) } : null; }
function ceInput() {
  ceSync(); ceSnap(); if (typeof cmLayout === 'function') cmLayout();   // the folded panel grows with the message box
  const c = ceCaretBlock(); if (!c) { ceCloseMenus(); return; }
  // the page's typing shortcuts: "- " list, "1. " numbers, "[] " to-do, "# " heading, "> " quote, "``` " code, "--- " line
  if (c.b.k === 'paragraph') {
    const txt = c.ed.textContent.replace(/ /g, ' ');
    const sc = [[/^[-*•] $/, 'bulleted_list_item'], [/^1[.)] $/, 'numbered_list_item'], [/^\[\]\s?$|^\[ \] $/, 'to_do'], [/^# $/, 'heading_1'], [/^## $/, 'heading_2'], [/^### $/, 'heading_3'], [/^> $/, 'quote'], [/^```$/, 'code'], [/^---$/, 'divider'], [/^!> $/, 'callout']];
    for (const [re, k] of sc) if (re.test(txt.slice(0, c.off)) && c.off === txt.slice(0, c.off).length) { const rest = c.ed.innerHTML.replace(/^(?:!&gt;|!>|&gt;|>|[-*•]|1[.)]|\[\s?\]|#{1,3}|```|---)(?:\s|&nbsp;)?/, ''); ceTurn(k, rest); return; }
  }
  if (c.b.k !== 'code') { const sel = window.getSelection(), n = sel.focusNode, o = sel.focusOffset;
    if (n && n.nodeType === 3 && /[\s\u00a0]$/.test(n.data.slice(0, o))) { const m = n.data.slice(0, o - 1).match(/(https?:\/\/[^\s\u00a0]+)$/);
      if (m && !(n.parentNode.closest && n.parentNode.closest('a,.lchip'))) { const r = document.createRange(); r.setStart(n, o - 1 - m[1].length); r.setEnd(n, o - 1); r.deleteContents();
        const tmp = document.createElement('span'); tmp.innerHTML = linkChipHtml(m[1], ''); const chip = tmp.firstElementChild; r.insertNode(chip);
        const after = chip.nextSibling, cr = document.createRange(); if (after && after.nodeType === 3) cr.setStart(after, 1); else cr.setStartAfter(chip); cr.collapse(true); sel.removeAllRanges(); sel.addRange(cr); ceSync(); } } }
  ceMentionCheck(c); ceSlashCheck(c);
}
function ceTurn(k, html) {
  ceSync(); const c = ceCaretBlock(); let b = c ? c.b : CE.blocks[CE.blocks.length - 1];
  if (k === 'poll') { ceCloseMenus(); pollForm(CE.el, (pid, q, opts) => addComment(CM.id, '🗳️ ' + q + '\n' + opts.map(o => '- ' + o).join('\n'), 'comment', { pollId: pid })); return; }
  if (html !== undefined) b.t = html;
  if (k === 'divider' || k === 'table') {
    const blk = k === 'table' ? newBlock('table', '', { rows: [['', ''], ['', '']], hdr: true }) : newBlock('divider');
    if (b.k === 'paragraph' && !plainOf(b.t)) { Object.assign(b, blk, { id: b.id }); } else CE.blocks.splice(CE.blocks.indexOf(b) + 1, 0, b = Object.assign(blk));
    const nx = newBlock('paragraph'); CE.blocks.splice(CE.blocks.indexOf(b) + 1, 0, nx); ceRender(k === 'table' ? b.id : nx.id, 0); return;
  }
  b.k = k; if (k === 'to_do') b.x = false; if (k === 'callout') b.em = b.em || '💡'; if (k === 'code') b.t = plainOf(b.t);
  ceRender(b.id, -1);
}
function ceKey(e) {
  if (CE.men && ceMenKey(e)) return;
  if (CE.slash && ceSlashKey(e)) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) { e.preventDefault(); ceCloseMenus(); const k = e.key.toLowerCase(); const dir = k === 'y' || e.shiftKey ? 1 : -1; if (!ceUndo(dir) && typeof undoRedo === 'function') undoRedo(dir); return; }   // nothing left in the box: undo the last change on the site (a sent comment, a tick, a vote...)
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ceSync(); CE.send && CE.send(); return; }
  if (e.key === 'Escape' && CE.edit) { e.preventDefault(); ceEditEnd(); return; }
  if (e.key === 'Tab') {   // inside a table: Tab / Shift+Tab move between cells, past the last cell adds a row
    const sel = window.getSelection(), n = sel.focusNode, cell = n && (n.nodeType === 1 ? n : n.parentNode).closest && (n.nodeType === 1 ? n : n.parentNode).closest('.obx-ce .cell');
    if (cell) { e.preventDefault(); ceSync(); const b = ceBlk(cell), r = +cell.dataset.r, cc = +cell.dataset.c, w = b.rows[0].length; let nr = r, nc = cc + (e.shiftKey ? -1 : 1);
      if (nc >= w) { nc = 0; nr++; } if (nc < 0) { nc = w - 1; nr--; } if (nr < 0) return; if (nr >= b.rows.length) { b.rows.push(Array(w).fill('')); ceRender(); }
      const t = CE.el.querySelector(`.obx-pb[data-b="${CSS.escape(b.id)}"] .cell[data-r="${nr}"][data-c="${nc}"]`); if (t) placeCaret(t, (t.textContent || '').length); return; }
  }
  const c = ceCaretBlock(); if (!c) return;
  const { b, ed } = c;
  if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
  if (e.key === 'Enter') {
    if (b.k === 'code') { e.preventDefault(); document.execCommand('insertText', false, '\n'); return; }
    e.preventDefault(); ceSync();
    if (CE_LIST.includes(b.k) && !plainOf(b.t)) { b.k = 'paragraph'; b.d = 0; ceRender(b.id, 0); return; }   // Enter on an empty list line ends the list
    const sel = window.getSelection(), r = sel.getRangeAt(0).cloneRange(); r.setEndAfter(ed.lastChild || ed); const frag = r.extractContents(); const tmp = document.createElement('div'); tmp.appendChild(frag);
    b.t = cleanHtml(ed.innerHTML);
    const nb = newBlock(CE_LIST.includes(b.k) || b.k === 'quote' ? b.k : 'paragraph', cleanHtml(tmp.innerHTML), { d: CE_LIST.includes(b.k) ? (b.d || 0) : 0 });
    if (nb.k === 'to_do') nb.x = false;
    CE.blocks.splice(CE.blocks.indexOf(b) + 1, 0, nb); ceRender(nb.id, 0); return;
  }
  if (e.key === 'Backspace' && c.off === 0 && window.getSelection().isCollapsed) {
    ceSync();
    if (b.k !== 'paragraph') { e.preventDefault(); if ((b.d || 0) > 0) b.d--; else { b.k = 'paragraph'; } ceRender(b.id, 0); return; }
    const i = CE.blocks.indexOf(b), pv = CE.blocks[i - 1]; if (!pv) return;
    e.preventDefault();
    if (pv.k === 'divider' || pv.k === 'table') { CE.blocks.splice(i - 1, 1); ceRender(b.id, 0); return; }
    const len = (pv.k === 'code' ? pv.t : plainOf(pv.t)).length; pv.t = (pv.t || '') + (b.t || ''); CE.blocks.splice(i, 1); ceRender(pv.id, len); return;
  }
  if (e.key === 'Tab' && CE_LIST.includes(b.k)) { e.preventDefault(); ceSync(); b.d = Math.max(0, Math.min(4, (b.d || 0) + (e.shiftKey ? -1 : 1))); ceRender(b.id, c.off); return; }
  if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]); }
}
function cePaste(e) {
  const cd = e.clipboardData; if (!cd) return;
  const h = cd.getData('text/html'), t = cd.getData('text/plain');
  if (h && /<(table|ul|ol|h[1-6]|pre|blockquote)\b/i.test(h)) { e.preventDefault(); ceInsertMd(htmlToMd(h)); return; }
  if (t && /^https?:\/\/\S+$/.test(t.trim())) { e.preventDefault(); document.execCommand('insertHTML', false, linkChipHtml(t.trim(), '') + '&nbsp;'); ceSync(); return; }   // a pasted address becomes a link button
  if (t && /\n/.test(t) && /^\s*([-*•]|\d+[.)]|#{1,3}|>|\||```)/m.test(t)) { e.preventDefault(); ceInsertMd(t); return; }
  if (t) { e.preventDefault(); document.execCommand('insertText', false, t); }
}
function ceInsertMd(md) { ceSync(); const c = ceCaretBlock(), add = mdToBlocks(md); if (!add.length) return; const at = c ? CE.blocks.indexOf(c.b) : CE.blocks.length - 1; const cur = CE.blocks[at];
  if (cur && cur.k === 'paragraph' && !plainOf(cur.t)) CE.blocks.splice(at, 1, ...add); else CE.blocks.splice(at + 1, 0, ...add);
  const last = add[add.length - 1]; ceRender(last.id, -1); }
// markdown -> page blocks (pasting, editing a sent comment)
function mdToBlocks(md) {
  const out = [], L = String(md || '').replace(/\r/g, '').split('\n'); let i = 0;
  const inl = t => mdToHtml(String(t).replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<]+)/g, (m0, n, u, bare) => '\u0001' + encodeURIComponent(JSON.stringify([u || bare, n || ''])) + '\u0002')).replace(/\u0001([^\u0002]+)\u0002/g, (m0, j) => { const [u, n] = JSON.parse(decodeURIComponent(j)); return linkChipHtml(u, n); }).replace(/(^|\s)@([A-Za-z؀-ۿ][\w؀-ۿ]*)/g, (m, sp, nm) => { const p = (st.people || []).find(q => String(q.name || '').split(' ')[0].toLowerCase() === nm.toLowerCase()); return sp + (p ? mentionHtml(canonical(p.email), String(p.name).split(' ')[0]) : '@' + nm); });
  while (i < L.length) {
    const l = L[i]; let m;
    if (/^\s*```/.test(l)) { const buf = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) buf.push(L[i++]); i++; out.push(newBlock('code', buf.join('\n'))); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) { const r = L[i++]; if (/^\s*\|?\s*:?-{2,}/.test(r)) continue; rows.push(r.trim().replace(/^\||\|$/g, '').split('|').map(x => inl(x.trim()))); } out.push(newBlock('table', '', { rows, hdr: true })); continue; }
    if ((m = l.match(/^(\s*)[-*•]\s+\[( |x|X)\]\s+(.*)$/))) { out.push(newBlock('to_do', inl(m[3]), { x: m[2] !== ' ', d: Math.floor(m[1].length / 2) })); i++; continue; }
    if ((m = l.match(/^(\s*)[-*•]\s+(.*)$/))) { out.push(newBlock('bulleted_list_item', inl(m[2]), { d: Math.floor(m[1].length / 2) })); i++; continue; }
    if ((m = l.match(/^(\s*)\d+[.)]\s+(.*)$/))) { out.push(newBlock('numbered_list_item', inl(m[2]), { d: Math.floor(m[1].length / 2) })); i++; continue; }
    if ((m = l.match(/^\s*(#{1,3})\s+(.*)$/))) { out.push(newBlock('heading_' + m[1].length, inl(m[2]))); i++; continue; }
    if ((m = l.match(/^\s*!>\s?(\S+)?\s*(.*)$/)) && /^\s*!>/.test(l)) { out.push(newBlock('callout', inl(m[2] || ''), { em: m[1] || '💡' })); i++; continue; }
    if ((m = l.match(/^\s*>\s?(.*)$/))) { out.push(newBlock('quote', inl(m[1]))); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push(newBlock('divider')); i++; continue; }
    out.push(newBlock('paragraph', inl(l))); i++;
  }
  while (out.length > 1 && out[out.length - 1].k === 'paragraph' && !plainOf(out[out.length - 1].t)) out.pop();
  return out;
}
// page blocks -> the markdown the comments are stored in
function ceInlineMd(html) {
  const d = document.createElement('div'); d.innerHTML = html || '';
  const walk = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return c.textContent.replace(/ /g, ' ');
    if (c.nodeType !== 1) return '';
    if (c.classList.contains('mention')) return '@' + String(c.textContent || '').replace(/^@/, '').split(' ')[0];
    if (c.classList.contains('mchip')) return '@' + (c.dataset.m || c.textContent.trim());
    if (c.classList.contains('lchip')) { const u = c.dataset.h || '', nm = (c.querySelector('.lnm') || {}).dataset; const n = nm && nm.n; return n && n !== linkKind(u).name ? `[${n}](${u})` : u; }
    if (c.classList.contains('tlink')) return c.textContent;
    const t = c.tagName, x = walk(c);
    if (t === 'B' || t === 'STRONG') return x.trim() ? `**${x}**` : x;
    if (t === 'I' || t === 'EM') return x.trim() ? `_${x}_` : x;
    if (t === 'S' || t === 'STRIKE' || t === 'DEL') return `~~${x}~~`;
    if (t === 'CODE') return '`' + x + '`';
    if (t === 'A') { const h = c.getAttribute('href') || ''; return /^https?:/.test(h) ? (x && x !== h ? `[${x}](${h})` : h) : x; }
    if (t === 'BR') return '\n';
    return x;
  }).join('');
  return walk(d).replace(/⁠/g, '');
}
window.__ceToMd = () => ceToMd();
function ceToMd() {
  ceSync(); const nums = numbers(CE.blocks);
  return CE.blocks.map(b => {
    const ind = '  '.repeat(b.d || 0), t = b.k === 'code' ? b.t : ceInlineMd(b.t);
    switch (b.k) {
      case 'heading_1': return '# ' + t; case 'heading_2': return '## ' + t; case 'heading_3': return '### ' + t;
      case 'bulleted_list_item': return ind + '- ' + t; case 'numbered_list_item': return ind + (nums[b.id] || 1) + '. ' + t;
      case 'to_do': return ind + '- [' + (b.x ? 'x' : ' ') + '] ' + t;
      case 'quote': return t.split('\n').map(x => '> ' + x).join('\n');
      case 'callout': return '!> ' + (b.em || '💡') + ' ' + t;
      case 'code': return '```\n' + (b.t || '') + '\n```';
      case 'divider': return '---';
      case 'table': { const rows = (b.rows || []).map(r => '| ' + r.map(c => ceInlineMd(c).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ') + ' |'); if (!rows.length) return ''; return [rows[0], '|' + ' --- |'.repeat((b.rows[0] || []).length), ...rows.slice(1)].join('\n'); }
      default: return t;
    }
  }).join('\n').replace(/\n{3,}/g, '\n\n');
}
// '/' in the message box: the page's block menu
function ceCloseMenus() { CE.slash = null; CE.men = null; const a = byId('obx-ceslash'); if (a) a.remove(); const m = byId('obx-cemen'); if (m) m.remove(); }
function ceSlashCheck(c) {
  const txt = c.ed.textContent.slice(0, c.off), m = txt.match(/(?:^|\s)\/([\w ]{0,20})$/);
  if (!m || c.b.k === 'code') { if (CE.slash) { CE.slash = null; const a = byId('obx-ceslash'); if (a) a.remove(); } return; }
  const q = m[1].toLowerCase().trim(), items = CE_SLASH.map(k => SLASH.find(x => x[0] === k)).filter(Boolean).filter(x => !q || x[1].toLowerCase().includes(q) || x[0].includes(q.replace(/\s/g, '_')));
  if (!items.length) { CE.slash = null; const a = byId('obx-ceslash'); if (a) a.remove(); return; }
  CE.slash = { b: c.b.id, items, i: Math.min(CE.slash ? CE.slash.i : 0, items.length - 1), cut: m[1].length + 1 };
  let menu = byId('obx-ceslash'); if (!menu) { menu = document.createElement('div'); menu.id = 'obx-ceslash'; menu.className = 'obx-slashlike'; document.body.appendChild(menu); menu.addEventListener('mousedown', ev => { ev.preventDefault(); const it = ev.target.closest('[data-i]'); if (it) { CE.slash.i = +it.dataset.i; ceSlashPick(); } }); }
  menu.innerHTML = `<div class="h">Blocks</div>` + items.map((s, i) => `<div class="it${i === CE.slash.i ? ' on' : ''}" data-i="${i}"><span class="ic"><i class="ti ${s[2]}"></i></span><span class="tx"><b>${esc(s[1])}</b><small>${esc(s[3])}</small></span></div>`).join('');
  const sel = window.getSelection(), rr = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : c.ed.getBoundingClientRect(), mh = menu.offsetHeight;
  menu.style.left = Math.min(rr.left, innerWidth - 270) + 'px'; menu.style.top = Math.max(8, rr.top - 6 - mh) + 'px';   // the box sits at the bottom: the menu opens upwards
  const on = menu.querySelector('.it.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function ceSlashKey(e) {
  const s = CE.slash, menu = byId('obx-ceslash'); if (!menu) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); s.i = (s.i + (e.key === 'ArrowDown' ? 1 : -1) + s.items.length) % s.items.length; menu.querySelectorAll('.it').forEach((x, i) => x.classList.toggle('on', i === s.i)); const on = menu.querySelector('.it.on'); if (on) on.scrollIntoView({ block: 'nearest' }); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); ceSlashPick(); return true; }
  if (e.key === 'Escape') { e.preventDefault(); ceCloseMenus(); return true; }
  return false;
}
function ceSlashPick() {
  const s = CE.slash; if (!s) return; const k = s.items[s.i][0], b = CE.blocks.find(x => x.id === s.b); ceCloseMenus(); if (!b) return;
  const ed = ceEd(b.id); if (ed) { const off = caretOffset(ed); deleteRange(ed, off - s.cut, off); b.t = cleanHtml(ed.innerHTML); placeCaret(ed, Math.max(0, off - s.cut)); }
  ceTurn(k);
}
// '@' in the message box: pick a teammate, they show as a person chip right away
function ceMentionCheck(c) {
  const sel = window.getSelection(); const n = sel.focusNode, o = sel.focusOffset;
  if (!n || n.nodeType !== 3) { if (CE.men) { CE.men = null; const m = byId('obx-cemen'); if (m) m.remove(); } return; }
  const m = n.data.slice(0, o).match(/(?:^|[\s ])@([^\s @]{0,24})$/);
  if (!m) { if (CE.men) { CE.men = null; const x = byId('obx-cemen'); if (x) x.remove(); } return; }
  const q = m[1].toLowerCase(), seen = new Set();
  const people = (st.people || []).map(p => canonical(p.email)).filter(e => e && e !== canonical(st.me) && !seen.has(e) && seen.add(e)).map(e => ({ e, n: nameOf(e) }));
  const items = [{ e: '', n: 'everyone' }, ...people].filter(x => !q || x.n.toLowerCase().split(/\s+/).some(w => w.startsWith(q)) || x.n.toLowerCase().includes(q) || x.e.startsWith(q)).slice(0, 8);
  if (!items.length) { CE.men = null; const x = byId('obx-cemen'); if (x) x.remove(); return; }
  CE.men = { node: n, start: o - m[1].length - 1, end: o, items, i: CE.men && CE.men.node === n ? Math.min(CE.men.i, items.length - 1) : 0 };
  let menu = byId('obx-cemen'); if (!menu) { menu = document.createElement('div'); menu.id = 'obx-cemen'; menu.className = 'obx-menlike'; document.body.appendChild(menu); menu.addEventListener('pointerdown', ev => { ev.preventDefault(); const it = ev.target.closest('[data-i]'); if (it) ceMenPick(+it.dataset.i); }); }
  menu.innerHTML = items.map((x, i) => `<div class="it${i === CE.men.i ? ' on' : ''}" data-i="${i}">${x.e ? avatarHTML(x.e, 'mav') : '<span class="mav all"><i class="ti ti-users"></i></span>'}<span>${esc(x.e ? x.n : 'everyone')}</span></div>`).join('');
  const r = document.createRange(); r.setStart(n, CE.men.start); r.collapse(true); const rr = r.getClientRects()[0] || n.parentNode.getBoundingClientRect();
  menu.style.left = Math.round(Math.min(rr.left, innerWidth - 230)) + 'px'; menu.style.top = Math.round(Math.max(8, rr.top - menu.offsetHeight - 6)) + 'px';
}
function ceMenKey(e) {
  const m = CE.men, menu = byId('obx-cemen'); if (!menu) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); m.i = (m.i + (e.key === 'ArrowDown' ? 1 : -1) + m.items.length) % m.items.length; menu.querySelectorAll('.it').forEach((x, i) => x.classList.toggle('on', i === m.i)); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); ceMenPick(m.i); return true; }
  if (e.key === 'Escape') { e.preventDefault(); ceCloseMenus(); return true; }
  return false;
}
function ceMenPick(i) {
  const m = CE.men; if (!m || !m.items[i] || !m.node.isConnected) { ceCloseMenus(); return; }
  const it = m.items[i], r = document.createRange(); r.setStart(m.node, m.start); r.setEnd(m.node, m.end); r.deleteContents();
  const tmp = document.createElement('span'); tmp.innerHTML = it.e ? mentionHtml(it.e, String(it.n).split(' ')[0]) : '<span class="mention all" data-m="" contenteditable="false">@everyone</span>';
  const chip = tmp.firstChild, sp = document.createTextNode(' '); r.insertNode(sp); r.insertNode(chip);
  const sel = window.getSelection(), c = document.createRange(); c.setStart(sp, 1); c.collapse(true); sel.removeAllRanges(); sel.addRange(c);
  ceCloseMenus(); ceSync();
}
function cmInsert(ta, s) { ta.focus(); ta.setRangeText(s, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
function cmToolsHtml() { return `<div class="obx-cm-tools"><button type="button" data-ins="- " title="Bullet list"><i class="ti ti-list"></i></button><button type="button" data-ins="1. " title="Numbered list"><i class="ti ti-list-numbers"></i></button><button type="button" data-ins="- [ ] " title="Checklist"><i class="ti ti-checkbox"></i></button><button type="button" data-ins="## " title="Heading"><i class="ti ti-heading"></i></button><button type="button" data-tbl="1" title="Table"><i class="ti ti-table"></i></button><button type="button" data-ins="> " title="Quote"><i class="ti ti-quote"></i></button><button type="button" data-code="1" title="Code"><i class="ti ti-code"></i></button><button type="button" data-poll="1" title="Decision / vote"><i class="ti ti-chart-bar"></i></button><span class="hint">Enter: new line · Ctrl+Enter: send</span></div>`; }
function cmToolsWire(box, ta) {
  const tl = box.querySelector('.obx-cm-tools'); if (!tl || tl._w) return; tl._w = 1;
  tl.addEventListener('mousedown', e => e.preventDefault());
  tl.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (ta && ta.classList && ta.classList.contains('obx-ce')) {   // the page-style editor: the button turns the current line into that block
      if (b.dataset.poll) { pollForm(b, (pid, q, opts) => addComment(CM.id, '🗳️ ' + q + '\n' + opts.map(o => '- ' + o).join('\n'), 'comment', { pollId: pid })); return; }
      const k = b.dataset.tbl ? 'table' : b.dataset.code ? 'code' : ({ '- ': 'bulleted_list_item', '1. ': 'numbered_list_item', '- [ ] ': 'to_do', '## ': 'heading_2', '> ': 'quote' })[b.dataset.ins];
      if (k) ceTurn(k); return;
    }
    const v = ta.value, p = ta.selectionStart, atStart = p === 0 || v[p - 1] === '\n', nl = atStart ? '' : '\n';
    if (b.dataset.poll) { pollForm(b, (pid, q, opts) => addComment(CM.id, '🗳️ ' + q + '\n' + opts.map(o => '- ' + o).join('\n'), 'comment', { pollId: pid })); return; }
    if (b.dataset.tbl) cmInsert(ta, nl + '| Column | Column |\n| --- | --- |\n|  |  |\n');
    else if (b.dataset.code) cmInsert(ta, nl + '```\n\n```');
    else cmInsert(ta, nl + b.dataset.ins);
    ta.style.height = ''; ta.style.height = Math.min(220, ta.scrollHeight) + 'px';
  });
}
function linkChipHtml(url, name) {
  const L = linkKind(url), nm = String(name || '').trim() && String(name).trim() !== url ? String(name).trim() : L.name;
  return `\u2060<span class="lchip k-${L.k}${L.g ? ' g' : ''}" data-h="${esc(url)}" contenteditable="false" title="${esc(url)}">`
    + (L.k === 'msg' ? '<i class="ti ti-message-circle lic"></i>' : L.icon ? `<img class="lic" src="${esc(L.icon)}" alt="" draggable="false" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'ti ti-link lic'}))">` : '<i class="ti ti-link lic"></i>')
    + `<span class="lnm" data-n="${esc(nm)}"></span><button type="button" class="lcp" tabindex="-1" title="Copy link"><i class="ti ti-copy"></i></button></span>\u2060`;
}
function taskByNotion(nid) { const n = String(nid || '').replace(/-/g, ''); return n ? allTasks().find(t => String(t.notionId || '').replace(/-/g, '') === n) : null; }
function mentionHtml(email, name) { return `<span class="mention" data-m="${esc(email)}" contenteditable="false">@${esc(name || nameOf(email))}</span>`; }
function gapHtml(col) { return `<span class="gap" data-col="${Math.max(1, Math.min(60, col | 0))}" contenteditable="false"></span>`; }
function layoutGaps(root) {
  const gs = (root || document).querySelectorAll('#obx-doc .gap'); if (!gs.length) return;
  gs.forEach(g => {
    const tx = g.closest('.tx'); if (!tx) return;
    g.style.width = '0px';
    const left = g.getBoundingClientRect().left - tx.getBoundingClientRect().left, col = +g.dataset.col || 1;
    let w = col * GRID - left; if (w < 2) w = Math.ceil((left + 2) / GRID) * GRID - left;
    g.style.width = Math.max(0, Math.round(w)) + 'px';
  });
}
function richToHtml(r) {
  return (r || []).map(x => {
    if (x.g) return gapHtml(x.g);
    if (x.m) return mentionHtml(x.m, String(x.t || '').replace(/^@/, ''));
    if (x.tk) return taskChipHtml(x.tk, x.t);
    if (x.pg) { const tk = taskByNotion(x.pg); if (tk) return taskChipHtml(tk.id, x.t); }
    if (x.h && /^https?:/.test(x.h) && !/\n/.test(x.t || '')) return linkChipHtml(x.h, x.t);
    let t = esc(x.t || '').replace(/\n/g, '<br>'); if (!t) return '';
    if (x.c) t = `<code>${t}</code>`; if (x.b) t = `<b>${t}</b>`; if (x.i) t = `<i>${t}</i>`; if (x.u) t = `<u>${t}</u>`; if (x.s) t = `<s>${t}</s>`;
    if (x.bg) t = `<span data-c="${esc(x.bg)}">${t}</span>`;
    if (x.col && x.col !== 'default') t = `<span data-c="${esc(x.col)}">${t}</span>`;
    if (x.h && /^https?:/.test(x.h)) t = `<a href="${esc(x.h)}">${t}</a>`;
    return t;
  }).join('');
}
function htmlToRich(html) {
  const root = typeof html === 'string' ? Object.assign(document.createElement('div'), { innerHTML: html || '' }) : html;
  const out = [];
  const walk = (n, f) => {
    if (n.nodeType === 3) { const t = n.nodeValue.replace(/ /g, ' ').replace(/[​⁠]/g, ''); if (t) out.push(Object.assign({ t }, f)); return; }
    if (n.nodeType !== 1) return;
    const tg = n.tagName, g = Object.assign({}, f), sty = n.style || {};
    if (tg === 'BR') { out.push(Object.assign({ t: '\n' }, f)); return; }
    if (n.classList && n.classList.contains('mention')) { out.push(Object.assign({ t: n.textContent || '@', m: n.dataset.m || '' }, f)); return; }
    if (n.classList && n.classList.contains('lchip')) { const nm = n.querySelector('.lnm'); out.push(Object.assign({}, f, { t: (nm && (nm.dataset.n || nm.textContent)) || n.dataset.h || 'Link', h: n.dataset.h || '' })); return; }
    if (n.classList && n.classList.contains('tlink')) { out.push(Object.assign({ t: n.textContent || 'Task', tk: n.dataset.tk || '' }, f)); return; }
    if (n.classList && n.classList.contains('gap')) { out.push(Object.assign({ t: '  ', g: Math.max(1, Math.min(60, +n.dataset.col || 1)) }, f)); return; }
    if (n.getAttribute && n.getAttribute('contenteditable') === 'false') return;
    if (tg === 'B' || tg === 'STRONG' || Number(sty.fontWeight) >= 600 || sty.fontWeight === 'bold') g.b = 1;
    if (tg === 'I' || tg === 'EM' || sty.fontStyle === 'italic') g.i = 1;
    if (tg === 'U' || /underline/.test(sty.textDecoration || '')) g.u = 1;
    if (tg === 'S' || tg === 'STRIKE' || tg === 'DEL' || /line-through/.test(sty.textDecoration || '')) g.s = 1;
    if (tg === 'CODE') g.c = 1;
    if (tg === 'A' && /^https?:/.test(n.getAttribute('href') || '')) g.h = n.getAttribute('href');
    if (n.dataset && n.dataset.c) { if (/_background$/.test(n.dataset.c)) g.bg = n.dataset.c; else g.col = n.dataset.c; }
    const block = (tg === 'DIV' || tg === 'P') && out.length && out[out.length - 1].t.slice(-1) !== '\n';
    if (block) out.push(Object.assign({ t: '\n' }, f));
    [...n.childNodes].forEach(x => walk(x, g));
  };
  [...root.childNodes].forEach(x => walk(x, {}));
  // join neighbours that look the same; drop a trailing newline
  const m = [];
  out.forEach(x => { const p = m[m.length - 1], k = o => JSON.stringify([o.b, o.i, o.u, o.s, o.c, o.h, o.col, o.bg]); if (p && !p.g && !x.g && !p.m && !x.m && k(p) === k(x)) p.t += x.t; else m.push(Object.assign({}, x)); });
  if (m.length && m[m.length - 1].t.endsWith('\n')) { m[m.length - 1].t = m[m.length - 1].t.slice(0, -1); if (!m[m.length - 1].t) m.pop(); }
  return m;
}
function cleanHtml(html) { return richToHtml(htmlToRich(html)); }
// Notion page blocks (from the sync) -> page blocks. Anything we can't edit here stays as it is (shown read-only).
function notionToDoc(raw) {
  const { blocks } = cleanBlocks(raw || []);
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], d = b.d || 0;
    if (b.k === 'table') {
      const rows = [];
      while (i + 1 < blocks.length && blocks[i + 1].k === 'table_row' && (blocks[i + 1].d || 0) > d) { i++; rows.push((blocks[i].cells || []).map(c => richToHtml(c))); }
      out.push(newBlock('table', '', { rows: rows.length ? rows : [['', ''], ['', '']], hdr: !!b.hdr, d: Math.min(d, 2), nid: b.nid }));
      continue;
    }
    { const tb = taskFromLine(b); if (tb) { out.push(tb); continue; } }
    if (/^heading_/.test(b.k) && b.tg) { out.push(newBlock('toggle', richToHtml(b.r), { lv: +b.k.slice(-1), d: Math.min(d, 8), nid: b.nid })); continue; }
    if (DOC_TEXT.has(b.k) || b.k === 'code' || b.k === 'divider' || b.k === 'pagebreak') {
      const x = newBlock(b.k, b.k === 'code' ? (b.r || []).map(r => r.t).join('') : richToHtml(b.r), { d: Math.min(d, 3), nid: b.nid });
      if (b.k === 'to_do') x.x = !!b.x; if (b.k === 'callout') x.em = b.em || '💡'; if (b.k === 'code') x.lang = b.lang || '';
      out.push(x); continue;
    }
    if (b.k === 'image' && b.nid) { const m = mediaOfNid(b.nid); if (m) { out.push(newBlock('image', '', { img: m, d: Math.min(d, 3), nid: b.nid })); continue; } }
    if (b.k === 'file' && /drive\.google\.com/.test(b.href || '')) { out.push(newBlock('file', '', { url: b.href, fid: (String(b.href).match(/\/d\/([\w-]+)/) || [])[1] || '', name: b.cap || 'File', d: Math.min(d, 3), nid: b.nid })); continue; }
    // images, bookmarks, sub-pages...: keep them whole, with whatever sits inside them
    const group = [b]; while (i + 1 < blocks.length && (blocks[i + 1].d || 0) > d) group.push(blocks[++i]);
    out.push(newBlock('raw', '', { html: blocksHTML(group.map(g => Object.assign({}, g, { d: (g.d || 0) - d }))), nid: b.nid }));
  }
  return out.length ? out : [newBlock('paragraph')];
}
function docList() { const d = DOC.data || {}; return (d.order || []).map(id => d.b && d.b[id]).filter(Boolean); }

// ---- open / live updates ---------------------------------------------------------------------------------
function docOpen(t) {
  const box = byId('obx-doc'); if (!box) return;
  if (DOC.id === t.id && DOC.data) { renderDoc(true); if (HIST.id !== DOC.id) histReset(); return; }
  docClose();
  DOC.id = t.id; DOC.data = null; DOC.blocks = []; box.innerHTML = '<div class="obx-info-load" contenteditable="false"><i></i><i></i><i></i></div>';
  DOC.closed = tgLoad(t.id);   /* closed toggles stay closed when you come back (this device) */
  const id = t.id;
  DOC.unsub = onSnapshot(docRef(id), snap => {
    if (DOC.id !== id) return;
    if (!snap.exists()) { if (!DOC.seeded[id]) { DOC.seeded[id] = 1; seedDoc(id); } return; }
    DOC._snapPending = !!(snap.metadata && snap.metadata.hasPendingWrites); DOC._snapCache = !!(snap.metadata && snap.metadata.fromCache);
    mergeIncoming(loadDocData(snap.data()));
    if (!DOC.pulled) { DOC.pulled = id; setTimeout(() => pullNotion(id), 400); }
  }, e => { box.innerHTML = `<div class="obx-info-err" contenteditable="false"><i class="ti ti-alert-circle"></i>${e.code === 'permission-denied' ? 'The live pages are not switched on yet.' : 'Could not open this page.'}</div>`; });
}
class TgSet extends Set { add(v) { super.add(v); if (this._on) tgSave(); return this; } delete(v) { const r = super.delete(v); if (this._on && r) tgSave(); return r; } }
function tgLoad(id) { let ids = []; try { ids = (LS.get('obx_tg_closed', {}) || {})[id] || []; } catch (e) {} const s = new TgSet(ids); s._on = true; return s; }
function tgSave() { try { const m = LS.get('obx_tg_closed', {}) || {}; const id = DOC.id; if (!id) return; delete m[id]; if (DOC.closed.size) m[id] = [...DOC.closed].slice(0, 300); const ks = Object.keys(m); if (ks.length > 150) ks.slice(0, ks.length - 150).forEach(k => delete m[k]); LS.set('obx_tg_closed', m); } catch (e) {} }
function docClose() {
  if (DOC.id) flushDoc();
  if (DOC.unsub) { try { DOC.unsub(); } catch (e) {} DOC.unsub = null; }
  setEdit('', '');
  DOC.id = ''; DOC.data = null; DOC.blocks = []; DOC.pulled = ''; DOC.cur = ''; closeSlash(); closeFmt();
}
async function seedDoc(id) {
  const t = find(id); if (!t) return;
  const blank = [newBlock('paragraph')];
  DOC.data = { order: blank.map(b => b.id), b: Object.fromEntries(blank.map(b => [b.id, b])), notionSig: '' };
  renderDoc(true); histReset();
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id);
  let blocks = blank, nsig = '';
  if (nid) { const v = await loadContent(t, true); if (!v.error && v.blocks) { blocks = notionToDoc(v.blocks); nsig = docSig(blocks); } }
  if (DOC.id !== id) return;
  if (DOC.lastLocal && Date.now() - DOC.lastLocal < 60000 && docList().some(b => plainOf(b.t))) { blocks = docList(); nsig = ''; }   // you already started writing
  try { await setDoc(docRef(id), { order: blocks.map(b => b.id), b: storeAll(blocks), notionSig: nsig, task: id, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: st.me }); }
  catch (e) { console.warn('[OBX] doc seed', e.code || e); }
}
// Someone else changed it (or our own write came back): update only what changed, never under your cursor.
function mergeIncoming(inc) {
  if (HIST.t) histCommit();
  try { return mergeIncoming0(inc); } finally { if (DOC.data) { if (HIST.id !== DOC.id) histReset(); else HIST.snap = histSnap(); } }
}
function mergeIncoming0(inc) {
  const prev = DOC.data;
  if (!prev || !DOC.blocks.length) { DOC.data = inc; renderDoc(true); return; }
  const editing = DOC.cur && Date.now() - DOC.typedAt < 2500;
  const b = Object.assign({}, inc.b || {});
  DOC.dirty.forEach(id => { if (prev.b && prev.b[id]) b[id] = prev.b[id]; });
  DOC.del.forEach(id => { delete b[id]; });
  if (editing && prev.b && prev.b[DOC.cur]) b[DOC.cur] = prev.b[DOC.cur];
  let order = DOC.orderDirty ? prev.order : (inc.order || []);
  /* an older copy of the page can arrive after you made or deleted a line: keep your own lines until the database has them
     (that older copy used to delete the line you were typing in, and the cursor fell to the top of the page) */
  { const now = Date.now(), fr = DOC.fresh || (DOC.fresh = new Map()), gn = DOC.gone || (DOC.gone = new Map()), io = new Set(inc.order || []);
    fr.forEach((t, id) => { if (now - t > 20000 || (io.has(id) && !DOC._snapPending)) fr.delete(id); });
    gn.forEach((t, id) => { if (now - t > 20000 || (!io.has(id) && !DOC._snapPending)) gn.delete(id); });
    if (!DOC.orderDirty) {
      const lost = [...fr.keys()].filter(id => !io.has(id) && prev.b && prev.b[id] && (prev.order || []).includes(id)), back = order.filter(id => gn.has(id));
      if (lost.length || back.length) { order = prev.order; lost.forEach(id => { b[id] = prev.b[id]; }); }
    }
    gn.forEach((t, id) => { delete b[id]; });
  }
  const orderChanged = JSON.stringify(order) !== JSON.stringify(prev.order || []);
  DOC.data = Object.assign({}, inc, { b, order });
  if (orderChanged) renderDoc(true);
  else {   /* the database hands fields back in a different order: compare content, not key order (every save used to redraw every block) */
    const live = (() => { const e = curEd(), p = e && e.closest('.obx-pb'); return p ? p.dataset.b : ''; })();   /* never redraw the line the cursor is in */
    const ch = order.filter(id => { const nb = b[id], ob = prev.b && prev.b[id]; return nb && id !== (editing ? DOC.cur : '') && id !== live && canonJ(nb) !== canonJ(ob); });
    if (ch.length > 3) renderDoc(true); else ch.forEach(renderBlockAt);
  }
  paintDocPeople();
}
function canonJ(o) { if (o === undefined) return 'u'; if (o === null || typeof o !== 'object') return JSON.stringify(o); if (Array.isArray(o)) return '[' + o.map(canonJ).join(',') + ']'; return '{' + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canonJ(o[k])).join(',') + '}'; }
// Notion is the weekly backup: page and comment syncing with Notion happens on Fridays only (Riyadh), so work days stay light.
const notionDay = () => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', weekday: 'short' }).format(new Date()) === 'Fri';
async function pullNotion(id) {
  if (!notionDay()) return;
  const t = find(id); if (!t || DOC.id !== id) return;
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id); if (!nid) { schedulePush(); return; }
  const v = await loadContent(t, true); if (v.error || DOC.id !== id || !DOC.data) return;
  const nb = notionToDoc(v.blocks), nsig = docSig(nb), cur = docList(), csig = docSig(cur);
  if (nsig === (DOC.data.notionSig || '')) { if (csig !== nsig) schedulePush(); return; }
  if (csig === (DOC.data.notionSig || '') || !DOC.data.notionSig) {
    if (nsig === csig) { updateDoc(docRef(id), { notionSig: nsig, updatedAt: serverTimestamp(), updatedBy: st.me }).catch(() => {}); return; }
    if (DOC.cur && Date.now() - DOC.typedAt < 5000) return;   // you're writing right now: yours goes out instead
    try { await setDoc(docRef(id), { order: nb.map(b => b.id), b: storeAll(nb), notionSig: nsig, task: id, updatedAt: serverTimestamp(), updatedBy: st.me }); } catch (e) { console.warn('[OBX] pull', e.code || e); }
  } else schedulePush();   // changed both here and in Notion: the live page wins
}

// ---- saving: the live layer right away, Notion in the background ----------------------------------------
function touch(id) { histSoon(); DOC.dirty.add(id); DOC.lastLocal = Date.now(); clearTimeout(DOC.saveT); DOC.saveT = setTimeout(flushDoc, 280); docState('Saving', 'busy'); }
function touchOrder() { histSoon(); DOC.orderDirty = true; DOC.lastLocal = Date.now(); clearTimeout(DOC.saveT); DOC.saveT = setTimeout(flushDoc, 200); }
async function flushDoc() {
  clearTimeout(DOC.saveT);
  const id = DOC.id, data = DOC.data; if (!id || !data) return;
  if (!DOC.dirty.size && !DOC.del.size && !DOC.orderDirty) return;
  const f = { updatedAt: serverTimestamp(), updatedBy: st.me };
  DOC.dirty.forEach(k => { if (data.b[k]) f['b.' + k] = storeB(data.b[k]); });
  DOC.del.forEach(k => { f['b.' + k] = deleteField(); });
  if (DOC.orderDirty) f.order = data.order;
  DOC.dirty.clear(); DOC.del.clear(); DOC.orderDirty = false;
  try { await updateDoc(docRef(id), f); docState('Saved', 'ok'); }
  catch (e) {
    if (e.code === 'not-found') { try { await setDoc(docRef(id), { order: data.order, b: storeAll(Object.values(data.b)), notionSig: '', task: id, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: st.me }); docState('Saved', 'ok'); } catch (e2) { docState('Not saved', 'err'); } }
    else { console.warn('[OBX] page save', e.code || e, e.message || ''); docState('Not saved, retrying', 'err'); Object.keys(f).filter(k => k.startsWith('b.')).forEach(k => DOC.dirty.add(k.slice(2))); if (f.order) DOC.orderDirty = true; setTimeout(flushDoc, 3000); }
  }
  schedulePush();
}
function schedulePush() { clearTimeout(DOC.pushT); const id = DOC.id; DOC.pushT = setTimeout(() => pushNotion(id), 3500); }
async function pushNotion(id) {
  if (id && !notionDay()) { pendingPush(id, true); return; }   // kept, sent on Friday
  if (!id || DOC.pushing) { if (id) schedulePush(); return; }
  const t = find(id); if (!t) return;
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id);
  let data = DOC.id === id ? DOC.data : null;
  if (!data) { try { const s = await getDoc(docRef(id)); data = s.exists() ? loadDocData(s.data()) : null; } catch (e) {} }
  if (!data) return;
  const blocks = (data.order || []).map(k => data.b[k]).filter(Boolean), sig = docSig(blocks);
  if (sig === data.notionSig) { pendingPush(id, false); return; }
  if (!nid) { pendingPush(id, true); return; }
  DOC.pushing = true;
  try {
    const idToken = auth.currentUser && auth.currentUser.getIdToken ? await auth.currentUser.getIdToken() : '';
    const r = await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'setDoc', id: nid, idToken, blocks: trimBlocks(blocks).map(taskAsLine).map(b => ({ k: b.k === 'pagebreak' ? 'divider' : b.k, r: b.k === 'code' ? undefined : htmlToRich(b.t).map(x => { const o = Object.assign({}, x); if (!o.col && o.bg) o.col = o.bg; delete o.bg; delete o.g; delete o.m; if (o.tk) { const tk = find(o.tk); if (tk && tk.notionId) o.pg = String(tk.notionId).replace(/-/g, ''); delete o.tk; } return o; }), t: b.k === 'code' ? b.t : plainOf(b.t), x: b.x ? 1 : 0, d: b.d || 0, rows: b.rows ? b.rows.map(row => row.map(c => htmlToRich(c))) : undefined, hdr: b.hdr ? 1 : 0, em: b.em || '', lang: b.lang || '', lv: b.lv || 0, nid: b.k === 'raw' ? b.nid : '', img: b.img || undefined, url: b.k === 'file' ? b.url || '' : undefined, name: b.k === 'file' ? b.name || '' : undefined })), doc: id }) });
    const j = await r.json();
    if (j.ok) { await updateDoc(docRef(id), { notionSig: sig, notionAt: j.at || '', updatedAt: serverTimestamp(), updatedBy: st.me }).catch(() => {}); _content.delete(nid); pendingPush(id, false); if (DOC.id === id) docState('Synced to Notion', 'ok'); }
    else { pendingPush(id, true); console.warn('[OBX] notion push', j.error); }
  } catch (e) { pendingPush(id, true); }
  DOC.pushing = false;
}
// A page that failed to reach Notion is retried with a growing wait (30s, 1m, 2m ... up to 30m), from ONE open tab only.
// (Retrying every 30s from every tab, forever, used up the studio account's daily Google quota and stopped the log.)
function pendingPush(id, on) {
  const s = new Set(LS.get('obx_doc_push', [])), m = LS.get('obx_doc_push_m', {});
  if (on) { s.add(id); const n = ((m[id] && m[id].n) || 0) + 1; m[id] = { n, next: Date.now() + Math.min(30 * 60000, 30000 * Math.pow(2, n - 1)) }; }
  else { s.delete(id); delete m[id]; }
  LS.set('obx_doc_push', [...s]); LS.set('obx_doc_push_m', m);
}
const TAB_ID = Math.random().toString(36).slice(2);
setInterval(() => {
  if (!st.user) return;
  const lk = LS.get('obx_push_lead', null); if (lk && lk.tab !== TAB_ID && Date.now() - lk.at < 70000) return;   // another tab is doing it
  LS.set('obx_push_lead', { tab: TAB_ID, at: Date.now() });
  const m = LS.get('obx_doc_push_m', {}), now = Date.now();
  const due = LS.get('obx_doc_push', []).filter(id => !(m[id] && m[id].next > now)).slice(0, 2);   // at most two per round
  due.forEach(id => { const t = find(id); if (!t) { pendingPush(id, false); return; } if (t.notionId || !/^local_/.test(t.id)) pushNotion(id); });
}, 30000);
function docState(txt, cls) { const el = byId('obx-ix-save'); if (!el) return; if (el.textContent === txt && el.className === 'obx-ix-save ' + (cls || '') && cls !== 'ok') return; el.textContent = txt; el.className = 'obx-ix-save ' + (cls || ''); clearTimeout(el._t); if (cls === 'ok') el._t = setTimeout(() => { el.textContent = ''; }, 1800); }

// ---- drawing ---------------------------------------------------------------------------------------------
const NE = 'contenteditable="false"';
function blockInner(b, num) {
  const ph = b.k === 'paragraph' ? "Write, or type '/' for blocks" : b.k.startsWith('heading') ? 'Heading' : b.k === 'to_do' ? 'To-do' : b.k === 'quote' ? 'Quote' : b.k === 'callout' ? 'Callout' : b.k === 'toggle' ? 'Toggle' : 'List';
  const tx = cls => `<div class="tx ${cls || ''}" data-ph="${esc(ph)}">${chipify(b.t || '')}</div>`;
  switch (b.k) {
    case 'heading_1': return tx('h1'); case 'heading_2': return tx('h2'); case 'heading_3': return tx('h3');
    case 'bulleted_list_item': return `<span class="mk bul" ${NE}>${['•', '◦', '▪'][(b.d || 0) % 3]}</span>${tx()}`;
    case 'numbered_list_item': return `<span class="mk num" ${NE}>${num}.</span>${tx()}`;
    case 'to_do': return `<span class="ckw" ${NE}><button type="button" class="ck${b.x ? ' on' : ''}" tabindex="-1">${b.x ? '<i class="ti ti-check"></i>' : ''}</button></span>${tx(b.x ? 'done' : '')}`;
    case 'toggle': return `<span class="tgw" ${NE}><button type="button" class="tg${DOC.closed.has(b.id) ? '' : ' open'}" tabindex="-1" title="${DOC.closed.has(b.id) ? 'Open' : 'Close'}"><i class="ti ti-chevron-right"></i></button></span>${tx(b.lv ? 'h' + b.lv : '')}`;
    case 'quote': return tx('quote');
    case 'callout': if (b.poll) return `<div class="pollw" ${NE} data-poll="${esc(b.poll)}">${pollHTML(b.poll)}</div>`; return `<span class="em" ${NE}>${esc(b.em || '💡')}</span>${tx('callout')}`;
    case 'code': return `<pre class="tx code" spellcheck="false" data-ph="Code">${esc(b.t || '')}</pre>`;
    case 'divider': return `<div class="hr" ${NE}><i></i></div>`;
    case 'pagebreak': return `<div class="pgb" ${NE}><i></i><span>PAGE BREAK</span><i></i></div>`;
    case 'task': return taskLinkHTML(b.task, b.name, DOC.topen.has(b.id));
    case 'table': {
      const rows = b.rows && b.rows.length ? b.rows : [['', ''], ['', '']], w = Math.max(...rows.map(r => r.length));
      const cw = Array.from({ length: w }, (_, ci) => Math.max(2, (b.cw && b.cw[ci]) || 7)); let acc = 0;
      const hs = cw.map((c, ci) => { acc += c; return `<span class="colh" data-ci="${ci}" style="left:${acc * GRID - 3}px" ${NE}></span>`; }).join('');
      return `<div class="tblw"><div class="tbli"><table class="${b.hdr ? 'hdr' : ''}" style="width:${acc * GRID}px"><colgroup>${cw.map(c => `<col style="width:${c * GRID}px">`).join('')}</colgroup>${rows.map((r, ri) => `<tr>${Array.from({ length: w }, (_, ci) => `<td><div class="cell" data-r="${ri}" data-c="${ci}">${r[ci] || ''}</div></td>`).join('')}</tr>`).join('')}</table>${hs}</div>
        <button type="button" class="tadd col" data-tadd="col" title="Add a column" ${NE}><i class="ti ti-plus"></i></button><button type="button" class="tadd row" data-tadd="row" title="Add a row" ${NE}><i class="ti ti-plus"></i></button></div>`;
    }
    case 'image': return `<div class="imgw" ${NE}>${b.img ? `<span class="imgbox"><img data-img="${esc(b.img)}" alt="" draggable="false"><i class="imgrs ir-r" data-e="r" title="Drag: width, one grid square at a time"></i><i class="imgrs ir-b" data-e="b" title="Drag: height, one grid square at a time"></i><i class="imgrs ir-c" data-e="c" title="Drag: size, one grid square at a time"></i></span>` : '<div class="imgph">Image</div>'}</div>`;
    case 'file': return fileHTML(b);
    case 'raw': return `<div class="raw" ${NE}>${b.html || ''}<span class="rawtag"><i class="ti ti-brand-notion"></i>Edit this part in Notion</span></div>`;
    default: return tx();
  }
}
const COLHEX = { gray: '#9B9B9B', brown: '#C29A7A', orange: '#FF9A3C', yellow: '#FFDD43', green: '#48FFA2', blue: '#43D9FF', purple: '#A78BFA', pink: '#FF6FB0', red: '#FF5A5A' };
const BGHEX = { gray: 'rgba(155,155,155,0.16)', brown: 'rgba(194,154,122,0.16)', orange: 'rgba(255,154,60,0.15)', yellow: 'rgba(255,221,67,0.14)', green: 'rgba(72,255,162,0.12)', blue: 'rgba(67,217,255,0.13)', purple: 'rgba(167,139,250,0.15)', pink: 'rgba(255,111,176,0.15)', red: 'rgba(255,90,90,0.15)' };
/* a whole line takes a colour only when the colour covers all its text; a coloured word stays just that word */
const _lcT = document.createElement('template');
function lineColors(t) { const s = String(t || ''); if (s.indexOf('data-c="') < 0) return { fg: '', bg: '' };
  _lcT.innerHTML = s; const all = _lcT.content.textContent.replace(/\s+/g, ''); let fg = '', bg = '';
  _lcT.content.querySelectorAll('[data-c]').forEach(e => { if (e.textContent.replace(/\s+/g, '') !== all) return; const c = e.getAttribute('data-c'); if (/_background$/.test(c)) bg = bg || c.replace(/_background$/, ''); else fg = fg || c; });
  return { fg: COLHEX[fg] || '', bg: BGHEX[bg] || '' }; }
function lineStyle(b) { const c = lineColors(b.t); return (c.fg ? `--bc:${c.fg};` : '') + (c.bg ? `--bgc:${c.bg};` : ''); }
function paintLineColors(el, b) { const c = lineColors(b.t); el.style.setProperty('--bc', c.fg || ''); if (!c.fg) el.style.removeProperty('--bc'); if (c.bg) el.style.setProperty('--bgc', c.bg); else el.style.removeProperty('--bgc'); el.classList.toggle('has-fg', !!c.fg); el.classList.toggle('has-bg', !!c.bg); }
// ---- a task inside a page: opens like a toggle and shows that task's own page; nest pages as deep as you like
function taskLinkHTML(id, name, open) {
  const t = find(id), nm = t ? t.name : name || 'Task', stt = t ? bucket(t.status) : '';
  return `<div class="tl${open ? ' open' : ''}" data-task="${esc(id)}" ${NE}><div class="tlh"><span class="tln" data-tl="toggle">${esc(nm)}</span>${stt ? `<span class="tls s-${stt}">${esc((SECTIONS.find(x => x.key === stt) || {}).title || stt)}</span>` : ''}<button type="button" class="tg tlt${open ? ' open' : ''}" data-tl="toggle" tabindex="-1" title="${open ? 'Close' : 'Show its page'}"><i class="ti ti-chevron-down"></i></button><button type="button" class="tlgo" data-tl="go" tabindex="-1" title="Open this task"><i class="ti ti-arrow-up-right"></i></button></div>${open ? '<div class="tlbody" data-pending="1"></div>' : ''}</div>`;
}
const TLCACHE = new Map();
async function fillTaskLinks(root) {
  (root || document).querySelectorAll('#obx-doc .tlbody[data-pending]').forEach(async body => {
    body.removeAttribute('data-pending');
    const tl = body.closest('.tl'), id = tl.dataset.task, chain = []; for (let x = tl; x; x = x.parentNode && x.parentNode.closest && x.parentNode.closest('.tl')) chain.push(x.dataset.task);
    if (id === DOC.id || chain.slice(1).includes(id)) { body.innerHTML = '<div class="tlnote">This page is already open above.</div>'; paintDecor(); return; }
    if (chain.length > 5) { body.innerHTML = '<div class="tlnote">Open the task to see deeper pages.</div>'; paintDecor(); return; }
    const c = TLCACHE.get(id); let data = c && Date.now() - c.at < 20000 ? c.data : null;
    if (!data) { body.innerHTML = '<div class="tlnote">Loading…</div>'; paintDecor(); try { const sn = await getDoc(docRef(id)); data = sn.exists() ? loadDocData(sn.data()) : { order: [], b: {} }; TLCACHE.set(id, { at: Date.now(), data }); } catch (e) { body.innerHTML = '<div class="tlnote">Couldn\'t load this page.</div>'; paintDecor(); return; } }
    if (!body.isConnected) return;
    const list = (data.order || []).map(k => data.b && data.b[k]).filter(Boolean), shown = trimBlocks(list);
    if (!shown.length) {   // nothing yet: one empty line to start writing on; it becomes that page's first line
      const nb = { id: bid(), k: 'paragraph', t: '' }; data.order = data.order || []; data.b = data.b || {};
      body.dataset.doc = id; body.dataset.fresh = nb.id; data.b[nb.id] = nb; data.order.push(nb.id);
      body.innerHTML = blockHTML(nb, 0, false).replace(' cur"', '"');
      const tx = body.querySelector('.tx'); if (tx) { tx.setAttribute('contenteditable', 'true'); tx.setAttribute('data-ph', 'Write on this page…'); }
      paintDecor(); return;
    }
    const nums = numbers(shown);
    body.innerHTML = shown.map(b => b.k === 'task' ? `<div class="obx-pb k-task" style="--d:${b.d || 0}">${taskLinkHTML(b.task, b.name, false)}</div>` : blockHTML(b, nums[b.id], false).replace(' cur"', '"')).join('');
    // its text can be written right here: each line is its own little editor that saves to that task's page
    body.dataset.doc = id;
    body.querySelectorAll('.obx-pb[data-b] .tx').forEach(tx => { if (INNER_K.has((data.b[tx.closest('.obx-pb').dataset.b] || {}).k)) { tx.setAttribute('contenteditable', 'true'); tx.setAttribute('spellcheck', 'true'); } });
    paintDecor();
  });
}
function blockHTML(b, num, hidden) {
  const c = lineColors(b.t);
  return `<div class="obx-pb k-${b.k}${b.k === 'toggle' && b.lv ? ' tgh tgh' + b.lv : ''}${hidden ? ' tg-hidden' : ''}${b.id === DOC.cur ? ' cur' : ''}${c.fg ? ' has-fg' : ''}${c.bg ? ' has-bg' : ''}" data-b="${esc(b.id)}" style="--d:${b.d || 0};${lineStyle(b)}"><span class="obx-bgrip" ${NE} title="Drag to move. Click for options."><i class="ti ti-grip-vertical"></i></span>${blockInner(b, num)}</div>`;
}
function numbers(list) { const n = {}, c = {}; let prev = null; list.forEach(b => { const d = b.d || 0; if (b.k === 'numbered_list_item') { c[d] = prev && prev.k === 'numbered_list_item' && (prev.d || 0) >= d ? (c[d] || 0) + 1 : (prev && (prev.d || 0) > d && c[d] ? c[d] + 1 : 1); n[b.id] = c[d]; } else if ((b.d || 0) <= d) delete c[d]; prev = b; }); return n; }
function hiddenSet(list) { const h = new Set(); let hideBelow = null; list.forEach(b => { const d = b.d || 0; if (hideBelow !== null && d > hideBelow) { h.add(b.id); return; } hideBelow = null; if (b.k === 'toggle' && DOC.closed.has(b.id)) hideBelow = d; }); return h; }
function renderDoc() {
  const box = byId('obx-doc'); if (!box || !DOC.data) return; DOC.dver = (DOC.dver || 0) + 1; initMediaDrop();
  const list = docList(); if (!list.length) { const b = newBlock('paragraph'); DOC.data.order = [b.id]; DOC.data.b = Object.assign({}, DOC.data.b, { [b.id]: b }); list.push(b); }
  DOC.blocks = list;
  const caret = saveCaret(), nums = numbers(list), hid = hiddenSet(list);
  box.setAttribute('contenteditable', 'true'); box.spellcheck = true;
  const scr = byId('obx-docscroll'), st0 = scr ? scr.scrollTop : 0;
  const was = (DOC._lastIds || []); DOC._lastIds = list.map(b => b.id);
  box.innerHTML = list.map(b => blockHTML(b, nums[b.id], hid.has(b.id))).join('');
  if (caret) { if (box.querySelector(`.obx-pb[data-b="${CSS.escape(caret.b)}"]`)) restoreCaret(caret);
    else { /* the line you were on is gone: go to the nearest line above it, never the top of the page */ let k = was.indexOf(caret.b) - 1; while (k >= 0 && !DOC.data.b[was[k]]) k--; const to = k >= 0 ? was[k] : list[0] && list[0].id; if (to) focusBlock(to, 'end'); } }
  if (scr && Math.abs(scr.scrollTop - st0) > 1) scr.scrollTop = st0;
  fillTaskLinks(box);
  snapMedia(box);
  ensureTrailing();
  paintDocPeople(); moveCaretSoon(); paintDecor();
}
// There is always one empty line after the last written one, so you can just click and write.
function leftLine(id) {
  if (!DOC.data) return; const b = DOC.data.b[id];
  if (b && b.t && /class="gap"/.test(b.t) && b.k !== 'code') {
    const t = b.t.replace(/\u200b/g, '').replace(/(<span class="gap"[^>]*><\/span>)+\s*$/, '');
    if (t !== b.t) { b.t = t; touch(b.id); renderBlockAt(b.id); }
  }
  if (DOC.hold && Date.now() - DOC.hold < 120000) return;   // a picker is open: the line it will fill must stay
  trimTail();
}
// lines you opened at the end of the page but never wrote in are taken back
function trimTail() {
  if (!DOC.data) return; const o = DOC.data.order, curI = DOC.cur ? o.indexOf(DOC.cur) : -1;
  let keep = -1; for (let i = 0; i < o.length; i++) { const x = DOC.data.b[o[i]]; if (x && (x.k !== 'paragraph' || plainOf(x.t))) keep = i; }
  keep = Math.max(keep, curI);
  const drop = o.slice(keep + 1).filter((id, j, a) => j < a.length - 1 || (DOC.data.b[id] && DOC.data.b[id].d));
  if (!drop.length) return;
  drop.forEach(id => { removeBlock(id); const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(id)}"]`); if (el) el.remove(); });
  ensureTrailing(); paintDecor();
}
function ensureTrailing() {
  if (!DOC.data) return; const o = DOC.data.order, last = DOC.data.b[o[o.length - 1]];
  if (last && last.k === 'paragraph' && !plainOf(last.t) && !(last.d)) return;
  const p = newBlock('paragraph'); DOC.data.b[p.id] = p; o.push(p.id); touch(p.id); touchOrder();
  const box = docBox(); if (box) { const tmp = document.createElement('div'); tmp.innerHTML = blockHTML(p, 0, false); box.appendChild(tmp.firstElementChild); }
}
// Boxes around toggles (header line, and everything inside when open) and the faded grid after the last line.
var _decorRaf = 0;
// anything whose height isn't set by text (tables with wrapped cells or a scrollbar, code, callouts, pictures)
// gets padded to a whole number of grid lines, so every line after it stays on the dots
// scrolling moves the page a whole grid line at a time (wheel, trackpad, scrollbar, keys); tables scroll a column at a time
function stickFrame(sc) {
  const f = sc && sc.querySelector('#obx-decor .frame'); if (!f) return;
  const t0 = +f.dataset.top || 0, h0 = +f.dataset.h || 0, t = Math.max(t0, Math.min(sc.scrollTop, t0 + h0 - GRID));
  const top = t + 'px', h = (h0 - (t - t0)) + 'px'; if (f.style.top !== top) { f.style.top = top; f.style.height = h; }
  f.classList.toggle('stuck', t > t0);
}
function gridScroll(sc, box) {
  { let r = 0; sc.addEventListener('scroll', () => { if (!r) r = requestAnimationFrame(() => { r = 0; stickFrame(sc); }); }, { passive: true }); }
  const offY = () => { const b = docBox(); if (!b) return 0; const v = (b.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop) % GRID; return (v + GRID) % GRID; };
  const snapY = v => { const o = offY(), max = sc.scrollHeight - sc.clientHeight; return Math.max(0, Math.min(max, Math.round((v - o) / GRID) * GRID + o)); };
  let acc = 0, tgt = null, ttl = 0, hacc = 0, raf = 0;
  // one smooth glide that keeps up with fast scrolling: each frame closes a share of the gap, and lands exactly on the line
  const glide = () => {
    if (raf) return;
    const step = () => {
      const cur = sc.scrollTop, d = tgt - cur;
      if (Math.abs(d) < 0.6) { sc.scrollTop = tgt; raf = 0; return; }
      sc.scrollTop = cur + d * 0.28 + Math.sign(d) * Math.min(Math.abs(d), 0.5);
      ttl = Date.now(); raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  sc.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    const unit = e.deltaMode === 1 ? GRID : e.deltaMode === 2 ? sc.clientHeight : 1;
    const tw = e.target.closest && e.target.closest('#obx-doc .tblw');
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    if (tw && Math.abs(dx) > Math.abs(e.shiftKey ? 0 : e.deltaY) && tw.scrollWidth > tw.clientWidth) {
      e.preventDefault(); const dxx = dx * unit; let n; if (Math.abs(dxx) >= 40) { n = Math.sign(dxx); hacc = 0; } else { hacc += dxx; n = Math.trunc(hacc / GRID); if (!n) return; hacc -= n * GRID; }
      tw.scrollTo({ left: Math.max(0, Math.round(tw.scrollLeft / GRID) * GRID + n * GRID), behavior: 'smooth' }); return;
    }
    if (e.shiftKey || !e.deltaY) return;
    e.preventDefault();
    // one wheel notch = one grid line; a trackpad moves a line per 24px of swipe
    const dy = e.deltaY * unit; let n;
    if (Math.abs(dy) >= 40) { n = Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / 100)); acc = 0; }   // each notch is one line, even when the browser bundles several notches into one event else { acc += dy; n = Math.trunc(acc / GRID); if (!n) return; acc -= n * GRID; }
    const base = tgt != null && Date.now() - ttl < 400 ? tgt : snapY(sc.scrollTop);
    tgt = snapY(base + n * GRID); ttl = Date.now();
    glide();
  }, { passive: false });
  const settle = el => {
    if (el === sc) { if (raf || (Date.now() - ttl < 400 && tgt != null)) return; const v = snapY(sc.scrollTop); if (Math.abs(v - sc.scrollTop) >= 1) sc.scrollTo({ top: v, behavior: 'smooth' }); }
    else if (el.classList && el.classList.contains('tblw')) { const v = Math.round(el.scrollLeft / GRID) * GRID; if (Math.abs(v - el.scrollLeft) >= 1) el.scrollTo({ left: v, behavior: 'smooth' }); }
  };
  if ('onscrollend' in window) sc.addEventListener('scrollend', e => settle(e.target), true);
  else { let t = 0; sc.addEventListener('scroll', e => { clearTimeout(t); const el = e.target; t = setTimeout(() => settle(el), 160); }, true); }
}
function snapGrid(box) {
  const sc = box.parentNode;
  if (sc && !sc._ro) { sc._ro = new ResizeObserver(() => paintDecor()); sc._ro.observe(sc); gridScroll(sc, box); }
  if (!box._ro) { box._ro = new ResizeObserver(() => paintDecor()); box._ro.observe(box); }
  if (sc) { const cs = getComputedStyle(sc), avail = sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2, w = Math.max(GRID * 8, Math.floor(avail / GRID) * GRID); if (box.style.width !== w + 'px') box.style.width = w + 'px'; }
  layoutGaps(box); layoutMedia(box); fitGrips(); if (PG.on) schedulePages();
  // the page's bottom room is sized so even the furthest scroll lands on a grid line
  // there is always room to scroll on past the last line (about half a screen of empty grid to write in)
  if (sc) {
    const room = Math.max(GRID * 4, Math.ceil(sc.clientHeight * 0.55 / GRID) * GRID);
    if (box.dataset.room !== String(room)) { box.dataset.room = room; box.style.setProperty('min-height', `calc(100% + ${room}px)`, 'important'); box.style.setProperty('padding-bottom', `${room + (parseFloat(box.dataset.padx || '0'))}px`, 'important'); }
    const e0 = parseFloat(box.dataset.padx || '0'), max = sc.scrollHeight - sc.clientHeight;
    if (max > 0) { const off = (((box.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop) % GRID) + GRID) % GRID, m = (((max - off) % GRID) + GRID) % GRID;
      const e1 = m ? (e0 + GRID - m) % GRID : e0; if (Math.abs(e1 - e0) > 0.4) { box.dataset.padx = e1; box.style.setProperty('padding-bottom', `${room + e1}px`, 'important'); } }
  }
  box.querySelectorAll(':scope > .obx-pb.k-table').forEach(el => {
    const t = el.querySelector('table'), wr = el.querySelector('.tblw'); if (!t || !wr) return;
    const p = el.getBoundingClientRect(), r = t.getBoundingClientRect(), v = wr.getBoundingClientRect(), right = Math.min(r.right, v.right);
    const rb = el.querySelector('.tadd.row'), cb = el.querySelector('.tadd.col');
    if (rb) rb.style.cssText = `left:${Math.round(r.left - p.left)}px;width:${Math.round(right - r.left)}px;top:${Math.round(r.bottom - p.top)}px;height:${GRID}px`;
    if (cb) cb.style.cssText = `left:${Math.round(right - p.left)}px;width:${GRID}px;top:${Math.round(r.top - p.top)}px;height:${Math.round(r.height)}px`;
  });
  const fix = [];
  for (const el of box.children) {
    if (!el.classList.contains('obx-pb') || el.classList.contains('tg-hidden')) continue;
    const cur = parseFloat(el.style.paddingBottom) || 0, h = el.getBoundingClientRect().height - cur;
    const need = Math.max(0, Math.ceil((h - 0.5) / GRID) * GRID - h);
    if (Math.abs(need - cur) > 0.4) fix.push([el, need]);
  }
  fix.forEach(([el, need]) => el.style.setProperty('padding-bottom', need.toFixed(2) + 'px', 'important'));
}
function paintDecor() { if (!_decorRaf) _decorRaf = requestAnimationFrame(() => { _decorRaf = 0; drawDecor(); }); }
function drawDecor() {
  const sc = byId('obx-docscroll'), box = docBox(); if (!sc || !box || !DOC.data) return;
  // nothing moved since the last time: skip the whole pass (typing inside a line usually changes nothing here)
  const sig = (DOC.dver || 0) + '|' + box.offsetHeight + '|' + sc.clientWidth + '|' + box.childElementCount + '|' + DOC.closed.size + '|' + DOC.topen.size;
  if (sig === DOC.dsig && byId('obx-decor')) return;
  snapGrid(box);
  DOC.dsig = (DOC.dver || 0) + '|' + box.offsetHeight + '|' + sc.clientWidth + '|' + box.childElementCount + '|' + DOC.closed.size + '|' + DOC.topen.size;
  let layer = byId('obx-decor'); if (!layer) { layer = document.createElement('div'); layer.id = 'obx-decor'; layer.setAttribute('contenteditable', 'false'); sc.insertBefore(layer, sc.firstChild); }
  const pr = sc.getBoundingClientRect(), br = box.getBoundingClientRect(), Y = y => Math.round(y - pr.top + sc.scrollTop), X = x => Math.round(x - pr.left + sc.scrollLeft);
  const els = [...box.querySelectorAll(':scope > .obx-pb')], list = els.map(el => ({ el, b: DOC.data.b[el.dataset.b] })).filter(x => x.b);
  // the dotted grid lives here (under the toggle boxes); a tabbed line clears the dots under its indent
  // the page's outline sits on the outer grid lines; the dots fill the inside
  const fl = X(br.left) - GRID, fw = Math.round(br.width) + GRID * 2;
  // dots start on the text column; the step to their left is the margin for the move handle (never written on)
  const tl = X(br.left + (parseFloat(getComputedStyle(box).paddingLeft) || 0)), dl = Math.max(fl, tl);
  let html = `<div class="dots" style="left:${fl + 2}px;top:${Y(br.top) + 2}px;width:${fw - 4}px;clip-path:inset(0 0 0 ${Math.max(0, dl - fl - 2 - 3)}px);height:${Math.round(br.height) - 4}px"></div><div class="frame" data-top="${Y(br.top)}" data-h="${Math.round(br.height) + 1}" style="left:${fl}px;top:${Y(br.top)}px;width:${fw + 1}px;height:${Math.round(br.height) + 1}px"></div>`;
  list.forEach(x => {
    const d = x.b.d || 0; if (!d || x.el.classList.contains('tg-hidden') || x.b.k === 'table' || x.b.k === 'raw') return;
    const r = x.el.getBoundingClientRect();
    html += `<div class="indcov" style="left:${X(r.left) - d * GRID - 2}px;width:${d * GRID - 1}px;top:${Y(r.top) + 3}px;height:${Math.round(r.height)}px"></div>`;
  });
  list.forEach(x => {
    if (x.b.k !== 'table' || x.el.classList.contains('tg-hidden')) return;
    const t = x.el.querySelector('table'), w = x.el.querySelector('.tblw'); if (!t || !w) return;
    const r = t.getBoundingClientRect(), v = w.getBoundingClientRect(), L = Math.max(r.left, v.left), R = Math.min(r.right, v.right);
    html += `<div class="indcov" style="left:${X(L) - 2}px;width:${Math.round(R - L) + 4}px;top:${Y(r.top) - 2}px;height:${Math.round(r.height) + 4}px"></div>`;
  });
  list.forEach((x, i) => {
    if (x.b.k !== 'toggle' || x.el.classList.contains('tg-hidden')) return;
    const d = x.b.d || 0; let j = i + 1; while (j < list.length && (list[j].b.d || 0) > d) j++;
    const kids = j - i - 1, open = !DOC.closed.has(x.b.id), r = x.el.getBoundingClientRect();
    x.el.classList.toggle('tg-empty', kids === 0);
    const lastR = open && kids ? list[j - 1].el.getBoundingClientRect() : r;
    // a toggle inside a toggle sits a little inside its parent's box, so the two outlines never share a line
    let nest = 0; for (let k = i - 1, dd = d; k >= 0 && dd > 0; k--) { const pd = list[k].b.d || 0; if (pd < dd) { if (list[k].b.k === 'toggle') nest++; dd = pd; } }
    const inR = nest * 5, inB = nest * 4;
    /* a toggle box right on top of another one leaves a small gap, so the two outlines never double into one thick line */
    let nv = j; while (nv < list.length && list[nv].el.classList.contains('tg-hidden')) nv++;
    const gapB = nv < list.length && list[nv].b.k === 'toggle' && (list[nv].b.d || 0) === d ? 3 : 0;
    html += `<div class="tgbox${open ? ' open' : ''}${kids ? '' : ' empty'}" style="left:${X(r.left)}px;width:${Math.round(br.right - r.left - inR)}px;top:${Y(r.top)}px;height:${Math.round(lastR.bottom - r.top - (open && kids ? inB : 0)) - gapB}px;--hh:${Math.round(r.height)}px"></div>`;
  });
  const last = els[els.length - 1];
  if (last) { const lr = last.getBoundingClientRect(); html += `<div class="docend" style="left:${X(br.left)}px;width:${Math.round(br.width)}px;top:${Y(lr.bottom)}px;height:${Math.max(0, Math.round(br.bottom - lr.bottom))}px"></div>`; }
  if (layer.innerHTML !== html) layer.innerHTML = html;
  stickFrame(sc);
}
function renderBlockAt(id) {
  const box = byId('obx-doc'), b = DOC.data && DOC.data.b[id]; if (!box || !b) return;
  const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(id)}"]`); if (!el) { renderDoc(); return; }
  const list = docList(), tmp = document.createElement('div'); tmp.innerHTML = blockHTML(b, numbers(list)[id], hiddenSet(list).has(id));
  const caret = el.contains(window.getSelection().anchorNode) ? saveCaret() : null;
  const nel = tmp.firstElementChild; el.replaceWith(nel); snapMedia(nel); fillTaskLinks(nel); DOC.dver = (DOC.dver || 0) + 1;
  if (caret) restoreCaret(caret);
  paintDocPeople(); moveCaretSoon(); paintDecor();
}
function renumber() { const list = docList(), nums = numbers(list); document.querySelectorAll('#obx-doc > .obx-pb.k-numbered_list_item').forEach(el => { const m = el.querySelector('.mk.num'); if (m) m.textContent = nums[el.dataset.b] + '.'; }); }
function snapMedia(root) {
  (root || document).querySelectorAll('.raw img').forEach(img => {
    const fit = () => { const w = img.parentNode.clientWidth || 300, nw = img.naturalWidth || w, nh = img.naturalHeight || GRID; const h = Math.min(nh * Math.min(1, w / nw), 480); img.style.height = Math.max(GRID * 2, Math.round(h / GRID) * GRID) + 'px'; };
    if (img.complete && img.naturalWidth) fit(); else img.addEventListener('load', fit, { once: true });
  });
}

// ---- caret and selection helpers (the whole page is one writing surface) -----------------------------------
function docBox() { return byId('obx-doc'); }
function edOf(node) { const el = node && (node.nodeType === 1 ? node : node.parentNode); const ed = el && el.closest && el.closest('#obx-doc .tx, #obx-doc .cell'); return ed || null; }
function curEd() { const s = window.getSelection(); return s.rangeCount ? edOf(s.anchorNode) : null; }
// ---- undo / redo for the page: Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y). Typing is grouped into short bursts;
// formatting, new lines, moves and deletes each become one step. Someone else's edits are never undone.
const HIST = { id: '', snap: null, u: [], r: [], t: 0, caret: null };
function histSnap() { return DOC.data ? JSON.stringify({ o: DOC.data.order, b: DOC.data.b }) : null; }
function histReset() { HIST.id = DOC.id; HIST.snap = histSnap(); HIST.u = []; HIST.r = []; clearTimeout(HIST.t); HIST.t = 0; HIST.caret = saveCaret(); }
function histSoon() {
  if (HIST.id !== DOC.id) histReset();
  if (!HIST.t) HIST.pre = HIST.caret;
  clearTimeout(HIST.t); HIST.t = setTimeout(histCommit, 450);
}
function histCommit() {
  clearTimeout(HIST.t); HIST.t = 0;
  const s = histSnap(); if (s == null) return;
  if (HIST.snap != null && s !== HIST.snap) { HIST.u.push({ s: HIST.snap, c: HIST.pre || null }); if (HIST.u.length > 200) HIST.u.shift(); HIST.r = []; }
  HIST.snap = s; HIST.caret = saveCaret();
}
function histApply(s, c) {
  const o = JSON.parse(s), old = DOC.data.b || {};
  Object.keys(old).forEach(id => { if (!o.b[id]) { DOC.del.add(id); DOC.dirty.delete(id); } });
  Object.keys(o.b).forEach(id => { if (JSON.stringify(o.b[id]) !== JSON.stringify(old[id])) { DOC.dirty.add(id); DOC.del.delete(id); } });
  DOC.data.order = o.o; DOC.data.b = o.b; DOC.orderDirty = true; HIST.snap = s;
  DOC.lastLocal = Date.now(); clearTimeout(DOC.saveT); DOC.saveT = setTimeout(flushDoc, 250); docState('Saving', 'busy');
  closeSlash(); closeFmt(); renderDoc(); renumber();
  if (c) restoreCaret(c); HIST.caret = c || saveCaret();
}
function docUndo() {
  if (HIST.id !== DOC.id) return; if (HIST.t) histCommit();
  const e = HIST.u.pop(); if (!e) return;
  HIST.r.push({ s: HIST.snap, c: saveCaret() }); histApply(e.s, e.c);
}
function docRedo() {
  if (HIST.id !== DOC.id) return; if (HIST.t) histCommit();
  const e = HIST.r.pop(); if (!e) return;
  HIST.u.push({ s: HIST.snap, c: saveCaret() }); histApply(e.s, e.c);
}
function saveCaret() {
  const sel = window.getSelection(); if (!sel.rangeCount) return null;
  const ed = edOf(sel.focusNode); if (!ed) return null;
  const blk = ed.closest('.obx-pb'); const pre = document.createRange(); pre.selectNodeContents(ed); pre.setEnd(sel.focusNode, sel.focusOffset);
  return { b: blk.dataset.b, cell: ed.dataset.r != null ? [ed.dataset.r, ed.dataset.c] : null, off: pre.toString().length };
}
function restoreCaret(c) {
  const blk = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(c.b)}"]`); if (!blk) return;
  const ed = c.cell ? blk.querySelector(`.cell[data-r="${c.cell[0]}"][data-c="${c.cell[1]}"]`) : blk.querySelector('.tx'); if (!ed) return;
  placeCaret(ed, c.off, true);
}
function placeCaret(ed, off, still) {
  const box = docBox(); if (box && document.activeElement !== box) box.focus({ preventScroll: true });
  const sel = window.getSelection(), r = document.createRange();
  if (off === 'end' || off == null) { r.selectNodeContents(ed); r.collapse(false); }
  else {
    let left = off, node = null, o = 0; const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode; if (left <= n.nodeValue.length) { node = n; o = left; break; } left -= n.nodeValue.length; }
    if (node) { r.setStart(node, o); r.collapse(true); } else { r.selectNodeContents(ed); r.collapse(off > 0 ? false : true); }
  }
  sel.removeAllRanges(); sel.addRange(r);
  if (still) return;
  const blk = ed.closest('.obx-pb'); if (blk) blk.scrollIntoView({ block: 'nearest' });
}
function caretOffset(ed) { const sel = window.getSelection(); if (!sel.rangeCount) return 0; const r = sel.getRangeAt(0), pre = document.createRange(); pre.selectNodeContents(ed); try { pre.setEnd(r.startContainer, r.startOffset); } catch (e) { return 0; } return pre.toString().length; }
function caretAtStart(ed) { return window.getSelection().isCollapsed && caretOffset(ed) === 0; }
function caretAtEnd(ed) { return window.getSelection().isCollapsed && caretOffset(ed) === ed.textContent.length; }
function focusBlock(id, where) {
  const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(id)}"]`); if (!el) return;
  const ed = el.querySelector('.tx, .cell'); if (ed) placeCaret(ed, where === 'start' ? 0 : where === 'end' ? 'end' : where);
}
function deleteRange(ed, a, z) {
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let pos = 0, sN = null, sO = 0, eN = null, eO = 0;
  while (w.nextNode()) { const n = w.currentNode, L = n.nodeValue.length; if (!sN && a <= pos + L) { sN = n; sO = a - pos; } if (!eN && z <= pos + L) { eN = n; eO = z - pos; break; } pos += L; }
  if (!sN || !eN) return; const r = document.createRange(); r.setStart(sN, sO); r.setEnd(eN, eO); r.deleteContents();
}
function splitAtCaret(ed) {
  const sel = window.getSelection(); if (!sel.rangeCount) return [ed.innerHTML, ''];
  const r = sel.getRangeAt(0); r.deleteContents();
  const a = document.createRange(); a.selectNodeContents(ed); a.setEnd(r.startContainer, r.startOffset);
  const z = document.createRange(); z.selectNodeContents(ed); z.setStart(r.startContainer, r.startOffset);
  const da = document.createElement('div'), dz = document.createElement('div'); da.appendChild(a.cloneContents()); dz.appendChild(z.cloneContents());
  return [cleanHtml(da.innerHTML), cleanHtml(dz.innerHTML)];
}
function blkOf(el) { const b = el && el.closest && el.closest('#obx-doc .obx-pb'); return b && DOC.data ? DOC.data.b[b.dataset.b] : null; }
function idx(id) { return DOC.data.order.indexOf(id); }
function insertAfter(id, nb) { let i = id ? idx(id) : DOC.data.order.length - 1; if (i < 0) i = DOC.data.order.length - 1;   // an unknown spot means the end, never the top
  DOC.data.b[nb.id] = nb; DOC.data.order.splice(i + 1, 0, nb.id); (DOC.fresh = DOC.fresh || new Map()).set(nb.id, Date.now()); touch(nb.id); touchOrder(); }
function removeBlock(id) { const i = idx(id); if (i < 0) return; DOC.data.order.splice(i, 1); delete DOC.data.b[id]; DOC.dirty.delete(id); DOC.del.add(id); (DOC.gone = DOC.gone || new Map()).set(id, Date.now()); if (DOC.fresh) DOC.fresh.delete(id); touchOrder(); }
function setKind(b, k) {
  b.k = k; if (k === 'to_do') b.x = !!b.x; else delete b.x;
  if (k === 'callout') b.em = b.em || '💡';
  if (k === 'table') b.rows = b.rows || [['', ''], ['', '']];
  if (k === 'divider' || k === 'pagebreak') b.t = '';
  if (k === 'code') b.t = plainOf(b.t);
  touch(b.id); renderBlockAt(b.id); renumber();
}
// read a block's text back from the page
function syncBlockFromDom(el) {
  const b = DOC.data && DOC.data.b[el.dataset.b]; if (!b) return;
  if (b.k === 'table') { el.querySelectorAll('.cell').forEach(c => { const r = +c.dataset.r, ci = +c.dataset.c; if (b.rows[r]) b.rows[r][ci] = cleanHtml(c.innerHTML); }); touch(b.id); return; }
  const tx = el.querySelector('.tx'); if (!tx) return;
  b.t = b.k === 'code' ? tx.textContent : cleanHtml(tx.innerHTML); touch(b.id);
}
function selBlocks() {
  const sel = window.getSelection(); if (!sel.rangeCount) return [];
  const r = sel.getRangeAt(0), box = docBox(); if (!box || !box.contains(r.commonAncestorContainer)) return [];
  const els = [...box.querySelectorAll(':scope > .obx-pb')];
  return els.filter(el => r.intersectsNode(el));
}

// ---- typing ------------------------------------------------------------------------------------------------
const SHORT = [[/^#\s$/, 'heading_1'], [/^##\s$/, 'heading_2'], [/^###\s$/, 'heading_3'], [/^[-–*+•]\s$/, 'bulleted_list_item'], [/^1[.)]\s$/, 'numbered_list_item'], [/^\[\s?\]\s$/, 'to_do'], [/^\[x\]\s$/i, 'to_do'], [/^>\s$/, 'toggle'], [/^["“]\s$/, 'quote'], [/^```$/, 'code'], [/^!\s$/, 'callout']];
function caretTextOffset(ed) {
  const sel = window.getSelection(); if (!sel.rangeCount || !sel.isCollapsed) return -1;
  const r = sel.getRangeAt(0); if (!ed.contains(r.startContainer)) return -1;
  const pre = document.createRange(); pre.selectNodeContents(ed); pre.setEnd(r.startContainer, r.startOffset); return pre.toString().length;
}
function stripLead(ed, n) {
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
  while (n > 0 && (t = w.nextNode())) { const k = Math.min(n, t.data.length); t.data = t.data.slice(k); n -= k; }
}
/* While you write in a page, the decorations elsewhere on the screen (glows, stripes, moving lines) hold still,
   so every key gets the whole frame; they carry on 1.2s after the last key. No class toggles: those restyle the whole page. */
function typingCalm() {
  if (!DOC._calm) { try { DOC._calm = document.getAnimations().filter(a => a.playState === 'running' && typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation && !(a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('#obx-doc, #obx-docscroll'))); DOC._calm.forEach(a => { try { a.pause(); } catch (e) {} }); } catch (e) { DOC._calm = []; } }
  clearTimeout(DOC._calmT); DOC._calmT = setTimeout(() => { (DOC._calm || []).forEach(a => { try { if (a.playState === 'paused') a.play(); } catch (e) {} }); DOC._calm = null; }, DOC._calmMs || 1200); DOC._calmMs = 0;
}
/* the same calm while scrolling anywhere (lists, All tasks, the page): scrolling ran at ~27ms a frame with every decoration moving, 16ms without */
{ const onScroll = () => { DOC._calmMs = 500; typingCalm(); };
  document.addEventListener('scroll', onScroll, { capture: true, passive: true }); document.addEventListener('wheel', onScroll, { capture: true, passive: true }); }
function onDocInput(e) {
  const ed = curEd();
  DOC.typedAt = Date.now();
  typingCalm();
  if (ed && ed.querySelector('.gap')) layoutGaps(ed);
  if (ed) setTimeout(mentionCheck, 0); else closeMention();
  if (!ed) { const els = selBlocks(); if (els.length) els.forEach(syncBlockFromDom); else repairDoc(); moveCaretSoon(); return; }
  const blkEl = ed.closest('.obx-pb'), b = blkOf(ed); if (!b) return;
  if (e.inputType && /^format/.test(e.inputType)) { selBlocks().forEach(syncBlockFromDom); moveCaretSoon(); return; }
  if (ed.classList.contains('cell')) { const r = +ed.dataset.r, c = +ed.dataset.c; b.rows[r][c] = cleanHtml(ed.innerHTML); touch(b.id); moveCaretSoon(); return; }
  if (b.k === 'code') { b.t = ed.textContent; touch(b.id); moveCaretSoon(); return; }
  const txt = ed.textContent.replace(/ /g, ' ');
  if (b.k === 'paragraph') {
    const lead = (txt.match(/^([-–*+•]|1[.)]|>|\[\s?\]|\[x\]|["“]|#{1,3}|!)\s/i) || [])[0];
    if (lead && caretTextOffset(ed) === lead.length) {
      for (const [re, k] of SHORT) if (re.test(lead)) { stripLead(ed, lead.length); b.t = cleanHtml(ed.innerHTML); if (k === 'to_do' && /x/i.test(lead)) b.x = true; setKind(b, k); focusBlock(b.id, 'start'); return; }
    }
  }
  if (b.k === 'paragraph' && txt.length <= 4) {
    for (const [re, k] of SHORT) if (re.test(txt)) { b.t = ''; if (k === 'to_do' && /x/i.test(txt)) b.x = true; setKind(b, k); focusBlock(b.id, 'start'); return; }
    if (/^---$/.test(txt)) { b.t = ''; setKind(b, 'divider'); const nx = DOC.data.b[DOC.data.order[idx(b.id) + 1]]; let to = nx && nx.k === 'paragraph' && !plainOf(nx.t) ? nx : null; if (!to) { to = newBlock('paragraph'); insertAfter(b.id, to); renderDoc(); } focusBlock(to.id, 'start'); return; }
  }
  b.t = cleanHtml(ed.innerHTML);
  if (!ed.textContent && ed.innerHTML) ed.innerHTML = '';   // keep the "empty line" hint working
  touch(b.id);
  if (blkEl) paintLineColors(blkEl, b);
  if (DOC.data.order[DOC.data.order.length - 1] === b.id && plainOf(b.t)) ensureTrailing();
  paintDecor();
  slashCheck(ed, b);
  moveCaretSoon();
  if (blkEl) blkEl.classList.add('cur');
}
// something got typed where it shouldn't (between blocks): put the page back together from the model
function repairDoc() { const c = saveCaret(); renderDoc(); if (c) restoreCaret(c); }
// a selection over several lines: take it out of the model the way a document would
function deleteSelection() {
  const els = selBlocks(); if (els.length < 2) return false;
  const sel = window.getSelection(), r = sel.getRangeAt(0);
  const first = blkOf(els[0]), last = blkOf(els[els.length - 1]);
  const fEd = els[0].querySelector('.tx'), lEd = els[els.length - 1].querySelector('.tx');
  let before = '', after = '';
  if (fEd && fEd.contains(r.startContainer)) { const a = document.createRange(); a.selectNodeContents(fEd); a.setEnd(r.startContainer, r.startOffset); const d = document.createElement('div'); d.appendChild(a.cloneContents()); before = cleanHtml(d.innerHTML); }
  else if (fEd && r.comparePoint(fEd, 0) > 0) before = first.t || '';
  if (lEd && lEd.contains(r.endContainer)) { const z = document.createRange(); z.selectNodeContents(lEd); z.setStart(r.endContainer, r.endOffset); const d = document.createElement('div'); d.appendChild(z.cloneContents()); after = cleanHtml(d.innerHTML); }
  const keep = DOC_TEXT.has(first.k) ? first : (() => { const p = newBlock('paragraph'); DOC.data.b[p.id] = p; DOC.data.order.splice(idx(first.id), 0, p.id); touch(p.id); touchOrder(); return p; })();
  const at = plainOf(before).length + (before.match(/<br>/g) || []).length;
  keep.t = before + after; touch(keep.id);
  els.forEach(el => { const id = el.dataset.b; if (id !== keep.id) removeBlock(id); });
  renderDoc(); focusBlock(keep.id, at);
  return true;
}
function onDocKey(e) {
  if (DOC.mention && mentionKey(e)) return;
  if (DOC.slash && slashKey(e)) return;
  const sel = window.getSelection(), mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) { e.preventDefault(); if (e.key.toLowerCase() === 'y' || e.shiftKey) docRedo(); else docUndo(); return; }
  if (!mod && HIST.id === DOC.id && !HIST.t) HIST.caret = saveCaret();
  // several lines selected: typing, deleting, Enter and cutting act on the whole selection
  if (sel.rangeCount && !sel.isCollapsed && selBlocks().length > 1) {
    const printable = e.key.length === 1 && !mod && !e.altKey;
    if (printable || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') {
      e.preventDefault(); deleteSelection();
      if (printable) document.execCommand('insertText', false, e.key);
      else if (e.key === 'Enter') onDocKey(new KeyboardEvent('keydown', { key: 'Enter' }));
      return;
    }
    if (mod && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); fmtCmd(e.key.toLowerCase() === 'b' ? 'bold' : e.key.toLowerCase() === 'i' ? 'italic' : 'underline'); return; }
    return;
  }
  const ed = curEd(); if (!ed) { if (e.key.length === 1 && !mod) { e.preventDefault(); } return; }
  const b = blkOf(ed); if (!b) return;
  if (mod && !e.shiftKey && ['b', 'i', 'u'].includes(e.key.toLowerCase()) && b.k !== 'code') { e.preventDefault(); fmtCmd(e.key.toLowerCase() === 'b' ? 'bold' : e.key.toLowerCase() === 'i' ? 'italic' : 'underline'); return; }
  if (mod && e.shiftKey && e.key.toLowerCase() === 's' && b.k !== 'code') { e.preventDefault(); fmtCmd('strikeThrough'); return; }
  if (mod && e.key.toLowerCase() === 'e' && b.k !== 'code') { e.preventDefault(); fmtCode(); return; }
  if (mod && e.key.toLowerCase() === 'k' && b.k !== 'code') { e.preventDefault(); fmtLink(); return; }
  if (ed.classList.contains('cell')) return cellKey(e, ed, b);
  if (b.k === 'code') {
    if (e.key === 'Enter' && !mod) { e.preventDefault(); document.execCommand('insertText', false, '\n'); return; }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
    if (e.key === 'Escape' || (e.key === 'Enter' && mod)) { e.preventDefault(); const nb = newBlock('paragraph'); insertAfter(b.id, nb); renderDoc(); focusBlock(nb.id, 'start'); return; }
    if (e.key === 'Backspace' && caretAtStart(ed) && !ed.textContent) { e.preventDefault(); setKind(b, 'paragraph'); focusBlock(b.id, 'start'); }
    return;
  }
  if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    const empty = !ed.textContent.replace(/ /g, '').trim();
    // an empty list line: Enter steps out (first out of nesting, then out of the list)
    if (empty && b.k === 'toggle') { DOC.closed.delete(b.id); setKind(b, 'paragraph'); focusBlock(b.id, 'start'); return; }   /* an empty toggle: Enter turns it back into a plain line */
    if (empty && (LISTY.has(b.k) || ['quote', 'callout'].includes(b.k) || (b.k === 'paragraph' && b.d))) { if (b.d) { b.d--; touch(b.id); renderBlockAt(b.id); renumber(); focusBlock(b.id, 'start'); return; } setKind(b, 'paragraph'); focusBlock(b.id, 'start'); return; }
    const [before, after] = splitAtCaret(ed);
    b.t = before; touch(b.id);
    let nb;
    if (b.k === 'toggle' && !DOC.closed.has(b.id)) nb = newBlock('paragraph', after, { d: Math.min(8, (b.d || 0) + 1) });   // inside the toggle
    else if (LISTY.has(b.k)) nb = newBlock(b.k, after, { d: b.d || 0 });
    else nb = newBlock('paragraph', after, { d: b.d || 0 });
    if (!plainOf(before) && after && b.k.startsWith('heading')) nb.k = b.k;
    // after a closed toggle, the new line goes after everything hidden inside it
    let anchor = b.id;
    if (b.k === 'toggle' && DOC.closed.has(b.id)) { const list = docList(), i = list.indexOf(b); for (let j = i + 1; j < list.length && (list[j].d || 0) > (b.d || 0); j++) anchor = list[j].id; }
    insertAfter(anchor, nb); renderDoc(); focusBlock(nb.id, 'start');
    return;
  }
  if (e.key === 'Backspace' && caretAtStart(ed)) {
    e.preventDefault();
    if (b.k !== 'paragraph') { setKind(b, 'paragraph'); focusBlock(b.id, 'start'); return; }
    if (b.d) { b.d--; touch(b.id); renderBlockAt(b.id); focusBlock(b.id, 'start'); return; }
    const i = idx(b.id), prevId = DOC.data.order[i - 1], prev = prevId && DOC.data.b[prevId];
    if (!prev) return;
    if (prev.k === 'divider' || prev.k === 'pagebreak') {
      // an empty line under a divider goes away; a written one takes the divider's place
      if (!plainOf(b.t)) { removeBlock(b.id); renderDoc(); const before = DOC.data.order[idx(prevId) - 1]; if (before) focusBlock(before, 'end'); }
      else { removeBlock(prevId); renderDoc(); focusBlock(b.id, 'start'); }
      return;
    }
    if (prev.k === 'raw' || prev.k === 'table' || prev.k === 'code') { if (!plainOf(b.t)) { removeBlock(b.id); renderDoc(); focusBlock(prevId, 'end'); } return; }
    if (hiddenSet(docList()).has(prevId)) {   /* the line above is folded inside a closed toggle: join this line onto the toggle's title */
      const list = docList(), hid = hiddenSet(list); let j = list.findIndex(x => x.id === prevId); while (j > 0 && hid.has(list[j].id)) j--;
      const tg = list[j]; if (!tg || !DOC_TEXT.has(tg.k)) return;
      const tEl = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(tg.id)}"] .tx`), at2 = tEl ? tEl.textContent.length : 0;
      tg.t = (tg.t || '') + (b.t || ''); touch(tg.id); removeBlock(b.id); renderDoc(); focusBlock(tg.id, at2); return;
    }
    const pEl = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(prevId)}"] .tx`), at = pEl ? pEl.textContent.length : 0;
    prev.t = (prev.t || '') + (b.t || ''); touch(prevId); removeBlock(b.id); renderDoc(); focusBlock(prevId, at);
    return;
  }
  if (e.key === 'Delete' && caretAtEnd(ed)) {
    const i = idx(b.id), nextId = DOC.data.order[i + 1], next = nextId && DOC.data.b[nextId];
    if (next && hiddenSet(docList()).has(nextId)) { e.preventDefault(); return; }   /* never pull a folded line into a closed toggle's title */
    if (next && DOC_TEXT.has(next.k)) { e.preventDefault(); const at = ed.textContent.length; b.t = (b.t || '') + (next.t || ''); touch(b.id); removeBlock(nextId); renderDoc(); focusBlock(b.id, at); }
    else if (next && (next.k === 'divider' || next.k === 'pagebreak')) { e.preventDefault(); removeBlock(nextId); renderDoc(); focusBlock(b.id, 'end'); }
    return;
  }
  if (e.key === 'Tab' && DOC_TEXT.has(b.k) && !b.k.startsWith('heading')) {
    e.preventDefault();
    const i = idx(b.id), prev = DOC.data.b[DOC.data.order[i - 1]];
    const max = 8, off = caretOffset(ed);
    const d0 = b.d || 0, d1 = e.shiftKey ? Math.max(0, d0 - 1) : Math.min(max, d0 + 1); if (d1 === d0) return;
    /* a toggle (or any line with lines nested under it) moves together with everything inside it */
    const list = docList(), at = list.indexOf(b), kids = []; for (let j = at + 1; j < list.length && (list[j].d || 0) > d0; j++) kids.push(list[j]);
    b.d = d1; touch(b.id); kids.forEach(k => { k.d = Math.max(0, Math.min(max, (k.d || 0) + (d1 - d0))); touch(k.id); });
    if (kids.length || DOC.closed.size) renderDoc(); else { renderBlockAt(b.id); renumber(); }
    focusBlock(b.id, off); return;
  }
}
function cellKey(e, ed, b) {
  const r = +ed.dataset.r, c = +ed.dataset.c, rows = b.rows, w = Math.max(...rows.map(x => x.length));
  const go = (rr, cc) => { const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"] .cell[data-r="${rr}"][data-c="${cc}"]`); if (el) placeCaret(el, 'end'); };
  if (e.key === 'Tab') {
    e.preventDefault();
    let rr = r, cc = c + (e.shiftKey ? -1 : 1);
    if (cc >= w) { cc = 0; rr++; } if (cc < 0) { cc = w - 1; rr--; }
    if (rr >= rows.length) { rows.push(Array(w).fill('')); touch(b.id); renderBlockAt(b.id); }
    if (rr >= 0) go(rr, cc); return;
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (r + 1 >= rows.length) { rows.push(Array(w).fill('')); touch(b.id); renderBlockAt(b.id); } go(r + 1, c); return; }
  if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
  if (e.key === 'Backspace' && caretAtStart(ed)) { e.preventDefault(); if (!ed.textContent && rows.every(x => x.every(y => !plainOf(y)))) { const pv = DOC.data.order[idx(b.id) - 1]; removeBlock(b.id); renderDoc(); if (pv) focusBlock(pv, 'end'); } return; }
  if (e.key === 'Delete' && caretAtEnd(ed)) e.preventDefault();
  const lines = () => { const rs = ed.getClientRects(); const sel = window.getSelection(); const cr = sel.rangeCount ? (sel.getRangeAt(0).getClientRects()[0] || null) : null; const er = ed.getBoundingClientRect(); return { top: !cr || cr.top - er.top < 18, bottom: !cr || er.bottom - cr.bottom < 18 }; };
  const goStart = (rr, cc) => { const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"] .cell[data-r="${rr}"][data-c="${cc}"]`); if (el) placeCaret(el, 0); };
  if (e.key === 'ArrowDown' && !e.shiftKey && lines().bottom) { e.preventDefault(); if (r + 1 < rows.length) goStart(r + 1, c); else { const nx = DOC.data.order[idx(b.id) + 1]; if (nx) focusBlock(nx, 'start'); } return; }
  if (e.key === 'ArrowUp' && !e.shiftKey && lines().top) { e.preventDefault(); if (r > 0) go(r - 1, c); else { const pv = DOC.data.order[idx(b.id) - 1]; if (pv) focusBlock(pv, 'end'); } return; }
  if (e.key === 'ArrowRight' && !e.shiftKey && caretAtEnd(ed)) { e.preventDefault(); if (c + 1 < w) goStart(r, c + 1); else if (r + 1 < rows.length) goStart(r + 1, 0); else { const nx = DOC.data.order[idx(b.id) + 1]; if (nx) focusBlock(nx, 'start'); } return; }
  if (e.key === 'ArrowLeft' && !e.shiftKey && caretAtStart(ed)) { e.preventDefault(); if (c > 0) go(r, c - 1); else if (r > 0) go(r - 1, w - 1); else { const pv = DOC.data.order[idx(b.id) - 1]; if (pv) focusBlock(pv, 'end'); } return; }
}
function onDocBeforeInput(e) {
  if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); if (e.inputType === 'historyUndo') docUndo(); else docRedo(); return; }
  // never let the browser type outside a line (between blocks, in the margin)
  if (!/^insert|^delete/.test(e.inputType || '')) return;
  const sel = window.getSelection(); if (!sel.rangeCount) return;
  if (sel.isCollapsed && !curEd()) { e.preventDefault(); const els = [...docBox().querySelectorAll(':scope > .obx-pb')]; const near = els.find(el => el.contains(sel.anchorNode)) || els[els.length - 1]; if (near) focusBlock(near.dataset.b, 'end'); }
}
function onDocCut(e) {
  if (selBlocks().length < 2) { setTimeout(() => { selBlocks().forEach(syncBlockFromDom); const ed = curEd(); if (ed) syncBlockFromDom(ed.closest('.obx-pb')); }, 0); return; }
  const sel = window.getSelection(), d = document.createElement('div'); d.appendChild(sel.getRangeAt(0).cloneContents());
  e.clipboardData.setData('text/plain', sel.toString()); e.clipboardData.setData('text/html', d.innerHTML); e.preventDefault(); deleteSelection();
}
function onDocClick(e) {
  const tlb = e.target.closest('#obx-doc [data-tl]');
  if (tlb) {
    e.preventDefault(); const tl = tlb.closest('.tl'), id = tl.dataset.task;
    if (tlb.dataset.tl === 'go') { if (find(id)) selectTask(id); else toast('That task isn\'t on the board right now.'); return; }
    const top = tl.parentNode && tl.parentNode.matches('#obx-doc > .obx-pb') ? DOC.data.b[tl.parentNode.dataset.b] : null;
    const open = !tl.classList.contains('open');
    if (top) { if (open) DOC.topen.add(top.id); else DOC.topen.delete(top.id); }
    tl.classList.toggle('open', open); tlb.classList.toggle('open', open);
    const body = tl.querySelector(':scope > .tlbody'); if (body) body.remove();
    if (open) { tl.insertAdjacentHTML('beforeend', '<div class="tlbody" data-pending="1"></div>'); fillTaskLinks(tl); }
    paintDecor(); return;
  }
  const ck = e.target.closest('#obx-doc .ck');
  if (ck) { const b = blkOf(ck); b.x = !b.x; touch(b.id); renderBlockAt(b.id); if (typeof haptic === 'function') haptic(8); return; }
  const tg = e.target.closest('#obx-doc .tg');
  if (tg) {
    const b = blkOf(tg); if (!b) return;
    if (DOC.closed.has(b.id)) {
      DOC.closed.delete(b.id);
      const list = docList(), i = list.indexOf(b), nx = list[i + 1];
      if (!nx || (nx.d || 0) <= (b.d || 0)) { const nb = newBlock('paragraph', '', { d: Math.min(8, (b.d || 0) + 1) }); insertAfter(b.id, nb); renderDoc(); focusBlock(nb.id, 'start'); return; }
    } else DOC.closed.add(b.id);
    const c = saveCaret(); renderDoc(); if (c) restoreCaret(c); return;
  }
  const ta = e.target.closest('#obx-doc .tadd');
  if (ta) { const b = blkOf(ta), w = Math.max(...b.rows.map(r => r.length)); if (ta.dataset.tadd === 'row') b.rows.push(Array(w).fill('')); else b.rows.forEach(r => { while (r.length < w) r.push(''); r.push(''); }); touch(b.id); renderBlockAt(b.id); return; }
  const a = e.target.closest('#obx-doc a[href]'); if (a && (e.ctrlKey || e.metaKey)) { window.open(a.href, '_blank', 'noopener'); return; }
}
// Click anywhere below the last line: the page fills in empty lines down to there, and you write right there.
function colDragStart(e, h) {
  e.preventDefault(); e.stopPropagation();
  const el = h.closest('.obx-pb'), b = el && DOC.data.b[el.dataset.b]; if (!b) return;
  const tbl = el.querySelector('table'), cols = [...tbl.querySelectorAll('col')], ci = +h.dataset.ci;
  const cw = cols.map(c => Math.round(parseFloat(c.style.width) / GRID)), w0 = cw[ci], x0 = e.clientX;
  document.body.classList.add('obx-colres'); h.classList.add('on');
  const apply = () => { let acc = 0; cols.forEach((c, i) => { c.style.width = cw[i] * GRID + 'px'; }); tbl.style.width = cw.reduce((a, c) => a + c, 0) * GRID + 'px'; el.querySelectorAll('.colh').forEach((x, i) => { acc += cw[i]; x.style.left = acc * GRID - 3 + 'px'; }); DOC.dver = (DOC.dver || 0) + 1; paintDecor(); };
  const mv = ev => { const nw = Math.max(2, Math.round((w0 * GRID + ev.clientX - x0) / GRID)); if (nw !== cw[ci]) { cw[ci] = nw; apply(); } };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); document.body.classList.remove('obx-colres'); h.classList.remove('on'); b.cw = cw.slice(); touch(b.id); paintDecor(); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
// click on an empty part of the grid: the text will start on the dot you clicked
function clickOnGrid(e, box) {
  const pb = e.target.closest && e.target.closest('#obx-doc > .obx-pb'); if (!pb) return false;
  const b = DOC.data.b[pb.dataset.b]; if (!b || !DOC_TEXT.has(b.k) || b.k === 'code') return false;
  const tx = pb.querySelector('.tx'); if (!tx || e.target.closest('.mk, .ck, .tg, .em, .obx-bgrip, a')) return false;
  const tr = tx.getBoundingClientRect(); if (e.clientX < tr.left) return false;
  const rg = document.createRange(); rg.selectNodeContents(tx); const rects = [...rg.getClientRects()].filter(r => r.width || r.height);
  const lastR = rects[rects.length - 1], empty = !tx.textContent.length && !tx.querySelector('.gap');
  if (!empty && lastR && (e.clientY < lastR.top - 2 || e.clientY > lastR.bottom + 2)) return false;   // only on the last written row
  const endX = empty ? tr.left : lastR ? lastR.right : tr.left;
  const col = Math.round((e.clientX - tr.left) / GRID);
  if (col < 1 || col * GRID <= endX - tr.left + 4 || e.clientX - endX < GRID * 0.6) return false;
  e.preventDefault();
  tx.querySelectorAll('.gap').forEach(x => { if (!x.nextSibling || (x.nextSibling.nodeType === 3 && !x.nextSibling.data)) x.remove(); });
  tx.insertAdjacentHTML('beforeend', gapHtml(col) + '\u200b');
  b.t = cleanHtml(tx.innerHTML); touch(b.id); layoutGaps(pb);
  const z = tx.lastChild, r = document.createRange(); if (box !== document.activeElement) box.focus({ preventScroll: true });
  r.setStart(z, z.nodeType === 3 ? z.data.length : 0); r.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  DOC.gapLine = b.id; moveCaretSoon(); return true;
}
function onDocPointerDown(e) {
  if (e.button !== 0) return;
  const g = e.target.closest && e.target.closest('#obx-doc .obx-bgrip'); if (g) { blockDragStart(e, g); return; }
  const ch = e.target.closest && e.target.closest('#obx-doc .colh'); if (ch) { colDragStart(e, ch); return; }
  const box = docBox(); if (!box || !DOC.data) return;
  const els = [...box.querySelectorAll(':scope > .obx-pb:not(.tg-hidden)')]; if (!els.length) return;
  const lastEl = els[els.length - 1], lr = lastEl.getBoundingClientRect();
  if (e.clientY <= lr.bottom) return;
  if (!(e.target === box || e.target.id === 'obx-docscroll')) return;
  e.preventDefault();
  const n = Math.max(1, Math.floor((e.clientY - lr.bottom) / GRID) + 1);
  const last = DOC.data.b[lastEl.dataset.b];
  let anchor = last.id, to = null;
  // reuse empty lines already at the end
  for (let i = 0; i < n; i++) { const p = newBlock('paragraph'); insertAfter(anchor, p); anchor = p.id; to = p; }
  renderDoc(); focusBlock(to.id, 'end');
}

// ---- paste: tables (from Sheets, Excel, Notion, the web), lists and headings, plain text ------------------
function onDocPaste(e) {
  const cd = e.clipboardData, html = cd.getData('text/html'), text = cd.getData('text/plain');
  { const fl = [...(cd.files || [])]; if (fl.length) { e.preventDefault(); const b0 = blkOf(curEd()); addMedia(fl, b0 && b0.id); return; } }
  if (selBlocks().length > 1) deleteSelection();
  const ed = curEd(); if (!ed) { e.preventDefault(); return; }
  const b = blkOf(ed); if (!b) return;
  if (b.k === 'code' || ed.classList.contains('cell')) { e.preventDefault(); const tx0 = ed.classList.contains('cell') ? text.replace(/\t/g, ' ') : text; TXF.pasteAt = Date.now(); document.execCommand('insertText', false, tx0); pasteFxAt(ed, caretOffset(ed) - tx0.length, caretOffset(ed)); return; }
  let rows = null;
  if (html && /<table/i.test(html)) { const d = document.createElement('div'); d.innerHTML = html; const tb = d.querySelector('table'); if (tb) rows = [...tb.rows].map(tr => [...tr.cells].map(td => cleanHtml(td.innerHTML).replace(/<br>/g, ' '))); }
  if (!rows && /\t/.test(text) && /\n/.test(text.trim())) rows = text.replace(/\r/g, '').trim().split('\n').map(l => l.split('\t').map(c => esc(c)));
  e.preventDefault();
  if (rows && rows.length) {
    if (!plainOf(b.t) && b.k === 'paragraph') { Object.assign(b, { k: 'table', rows, hdr: true, t: '' }); touch(b.id); renderBlockAt(b.id); }
    else { insertAfter(b.id, newBlock('table', '', { rows, hdr: true })); renderDoc(); }
    return;
  }
  { const u = text.trim();
    if (/^https?:\/\/\S+$/i.test(u) && !/\s/.test(u)) {
      const sel = window.getSelection(), picked = sel && !sel.isCollapsed ? sel.toString().trim() : '';
      let nm = picked;
      if (!nm && html) { const d = document.createElement('div'); d.innerHTML = html; const as = d.querySelectorAll('a[href]'); if (as.length === 1) { const t2 = as[0].textContent.trim(); if (t2 && t2 !== u && !/^https?:/i.test(t2)) nm = t2; } }
      TXF.pasteAt = Date.now();
      let r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      if (!r || !ed.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); }
      r.deleteContents();
      const tmp = document.createElement('div'); tmp.innerHTML = linkChipHtml(u, nm);
      const chip = tmp.querySelector('.lchip'), z0 = document.createTextNode('\u2060'), sp = document.createTextNode('\u2060\u00a0');
      r.insertNode(sp); r.insertNode(chip); r.insertNode(z0);
      const aft = document.createRange(); aft.setStartAfter(sp); aft.collapse(true); sel.removeAllRanges(); sel.addRange(aft);
      b.t = cleanHtml(ed.innerHTML); touch(b.id);
      chip.classList.add('born'); setTimeout(() => chip.classList.remove('born'), 700);
      return;
    }
  }
  const lines = text.replace(/\r/g, '').split('\n');
  if (lines.length < 2) { TXF.pasteAt = Date.now(); document.execCommand('insertText', false, text); pasteFxAt(ed, caretOffset(ed) - text.length, caretOffset(ed)); return; }
  const [before, after] = splitAtCaret(ed);
  const parsed = lines.map(l => {
    let m;
    if (/^\s*---+\s*$/.test(l)) return newBlock('divider');
    if ((m = l.match(/^###\s+(.*)/))) return newBlock('heading_3', esc(m[1]));
    if ((m = l.match(/^##\s+(.*)/))) return newBlock('heading_2', esc(m[1]));
    if ((m = l.match(/^#\s+(.*)/))) return newBlock('heading_1', esc(m[1]));
    if ((m = l.match(/^(\s*)[-*]\s+\[( |x|X)\]\s*(.*)/))) return newBlock('to_do', mdToHtml(m[3]), { x: /x/i.test(m[2]), d: Math.min(3, Math.floor(m[1].length / 2)) });
    if ((m = l.match(/^(\s*)[-*•]\s+(.*)/))) return newBlock('bulleted_list_item', mdToHtml(m[2]), { d: Math.min(3, Math.floor(m[1].length / 2)) });
    if ((m = l.match(/^(\s*)\d+[.)]\s+(.*)/))) return newBlock('numbered_list_item', mdToHtml(m[2]), { d: Math.min(3, Math.floor(m[1].length / 2)) });
    if ((m = l.match(/^>\s?(.*)/))) return newBlock('quote', mdToHtml(m[1]));
    return newBlock('paragraph', mdToHtml(l));
  }).filter((x, i, a) => !(x.k === 'paragraph' && !x.t && a[i - 1] && a[i - 1].k === 'paragraph' && !a[i - 1].t));
  const first = parsed.shift(), pFrom = plainOf(before).length, pIds = [b.id, ...parsed.map(x => x.id)];
  let last = b;
  if (first.k === 'paragraph' || first.k === b.k) b.t = before + first.t;
  else if (plainOf(before)) { b.t = before; insertAfter(b.id, first); last = first; }
  else { Object.assign(b, { k: first.k, t: first.t, x: first.x, d: first.d || 0 }); }
  touch(b.id);
  parsed.forEach(nb => { insertAfter(last.id, nb); last = nb; });
  const endLen = plainOf(last.t).length; last.t = (last.t || '') + after; touch(last.id);
  renderDoc(); focusBlock(last.id, endLen);
  if (first.k !== 'paragraph' && first.k !== b.k && plainOf(before)) pIds.splice(1, 0, first.id);
  requestAnimationFrame(() => pIds.forEach(id => { const ed1 = document.querySelector(`#obx-doc > .obx-pb[data-b="${CSS.escape(id)}"] .tx`); if (!ed1) return; pasteFxAt(ed1, id === b.id ? pFrom : 0, id === last.id ? endLen : ed1.textContent.length); }));
}

// ---- '/' menu ----------------------------------------------------------------------------------------------
function slashCheck(ed, b) {
  const off = caretOffset(ed), txt = ed.textContent.slice(0, off), m = txt.match(/(?:^|\s)\/([\w ]{0,20})$/);
  if (!m || b.k === 'code') { closeSlash(); return; }
  /* "/todo" finds "To-do list", "/h2" finds "Heading 2": compare letters and digits only; names that start with what you typed come first */
  const nz = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, ''), q = nz(m[1]);
  const rank = s => { const nm = nz(s[1]), words = s[1].toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), al = SLASH_ALIAS[s[0]] || [];
    if (!q) return 1; if (nm.startsWith(q) || al.some(a => a.startsWith(q))) return 3; if (words.some(w => w.startsWith(q))) return 2; if (nm.includes(q) || nz(s[0]).includes(q)) return 1; return 0; };
  const items = SLASH.map((s, i) => [s, rank(s), i]).filter(x => x[1] > 0).sort((x, y) => y[1] - x[1] || x[2] - y[2]).map(x => x[0]);
  if (!items.length) { closeSlash(); return; }
  DOC.slash = { b: b.id, items, i: Math.min(DOC.slash && DOC.slash.b === b.id ? DOC.slash.i : 0, items.length - 1), cut: m[1].length + 1 };
  let menu = byId('obx-slash'); if (!menu) { menu = document.createElement('div'); menu.id = 'obx-slash'; document.body.appendChild(menu); menu.addEventListener('mousedown', ev => { ev.preventDefault(); const it = ev.target.closest('[data-i]'); if (it) { DOC.slash.i = +it.dataset.i; slashPick(); } }); }
  menu.innerHTML = `<div class="h">Blocks</div>` + items.map((s, i) => `<div class="it${i === DOC.slash.i ? ' on' : ''}" data-i="${i}"><span class="ic"><i class="ti ${s[2]}"></i></span><span class="tx"><b>${esc(s[1])}</b><small>${esc(s[3])}</small></span></div>`).join('');
  const sel = window.getSelection(), rr = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : ed.getBoundingClientRect();
  const top = rr.bottom + 6 + 330 > innerHeight ? Math.max(8, rr.top - 6 - menu.offsetHeight) : rr.bottom + 6;
  menu.style.left = Math.min(rr.left, innerWidth - 270) + 'px'; menu.style.top = top + 'px';
  const on = menu.querySelector('.it.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
// ---- @ mentions: type @ and a name, pick a teammate
function closeMention() { DOC.mention = null; const m = byId('obx-mention'); if (m) m.remove(); }
function mentionCheck() {
  const sel = window.getSelection(); if (!sel.rangeCount || !sel.isCollapsed) { closeMention(); return; }
  const n = sel.focusNode, o = sel.focusOffset; if (!n || n.nodeType !== 3 || !edOf(n)) { closeMention(); return; }
  const m = n.data.slice(0, o).match(/(?:^|[\s\u00a0])@([^\s\u00a0@]{0,24})$/); if (!m) { closeMention(); return; }
  const q = m[1].toLowerCase(), seen = new Set();
  const items = st.people.map(p => canonical(p.email)).filter(e => e && !seen.has(e) && seen.add(e))
    .map(e => ({ e, n: nameOf(e) })).filter(x => !q || x.n.toLowerCase().split(/\s+/).some(w => w.startsWith(q)) || x.n.toLowerCase().includes(q) || x.e.startsWith(q)).slice(0, 8);
  if (!items.length) { closeMention(); return; }
  const prev = DOC.mention; DOC.mention = { node: n, start: o - m[1].length - 1, end: o, items, i: prev && prev.node === n ? Math.min(prev.i, items.length - 1) : 0 };
  let menu = byId('obx-mention'); if (!menu) { menu = document.createElement('div'); menu.id = 'obx-mention'; document.body.appendChild(menu); menu.addEventListener('pointerdown', ev => { ev.preventDefault(); const it = ev.target.closest('[data-i]'); if (it) mentionPick(+it.dataset.i); }); }
  menu.innerHTML = items.map((x, i) => `<div class="it${i === DOC.mention.i ? ' on' : ''}" data-i="${i}">${avatarHTML(x.e, 'mav')}<span>${esc(x.n)}</span></div>`).join('');
  const r = document.createRange(); r.setStart(n, DOC.mention.start); r.collapse(true); const rr = r.getClientRects()[0] || n.parentNode.getBoundingClientRect();
  menu.style.left = Math.round(Math.min(rr.left, window.innerWidth - 230)) + 'px'; menu.style.top = Math.round(rr.bottom + 4) + 'px';
  const mh = menu.offsetHeight; if (rr.bottom + 4 + mh > window.innerHeight - 8) menu.style.top = Math.round(rr.top - mh - 4) + 'px';
}
function mentionKey(e) {
  const m = DOC.mention;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); m.i = (m.i + (e.key === 'ArrowDown' ? 1 : -1) + m.items.length) % m.items.length; byId('obx-mention').querySelectorAll('.it').forEach((x, i) => x.classList.toggle('on', i === m.i)); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); mentionPick(m.i); return true; }
  if (e.key === 'Escape') { e.preventDefault(); closeMention(); return true; }
  return false;
}
function mentionPick(i) {
  const m = DOC.mention; if (!m || !m.items[i] || !m.node.isConnected) { closeMention(); return; }
  const ed = edOf(m.node), b = blkOf(ed); if (!ed || !b) { closeMention(); return; }
  const r = document.createRange(); r.setStart(m.node, m.start); r.setEnd(m.node, m.end); r.deleteContents();
  const tmp = document.createElement('span'); tmp.innerHTML = mentionHtml(m.items[i].e, m.items[i].n); const chip = tmp.firstChild, sp = document.createTextNode('\u00a0');
  r.insertNode(sp); r.insertNode(chip);
  const sel = window.getSelection(), c = document.createRange(); c.setStart(sp, 1); c.collapse(true); sel.removeAllRanges(); sel.addRange(c);
  closeMention();
  if (ed.classList.contains('cell')) b.rows[+ed.dataset.r][+ed.dataset.c] = cleanHtml(ed.innerHTML); else b.t = cleanHtml(ed.innerHTML);
  touch(b.id); moveCaretSoon();
}
// pick a task to put inside the page (from / Task page): search by name
function taskPicker(b, mode, range) {
  closeTaskPicker(); DOC.hold = Date.now();
  const m = document.createElement('div'); m.id = 'obx-tpick';
  m.innerHTML = '<div class="tpq"><i class="ti ti-search"></i><input type="text" placeholder="Find a task" enterkeyhint="done"></div><div class="tpl"></div>';
  document.body.appendChild(m);
  const inp = m.querySelector('input'), list = m.querySelector('.tpl'); let items = [], i = 0;
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    items = allTasks().filter(t => t.id !== DOC.id && !t.archived && (!q || String(t.name || '').toLowerCase().includes(q))).slice(0, 30); i = Math.min(i, Math.max(0, items.length - 1));
    list.innerHTML = items.length ? items.map((t, k) => `<div class="it${k === i ? ' on' : ''}" data-i="${k}"><i class="ti ti-file-text"></i><span>${esc(t.name)}</span><small>${esc((SECTIONS.find(x => x.key === bucket(t.status)) || {}).title || '')}</small></div>`).join('') : '<div class="none">No task with that name</div>';
  };
  const pick = k => {
    const t = items[k]; closeTaskPicker(); if (!t || !DOC.data) return;
    if (mode === 'link') {   // the button goes where you were typing, with a space after it
      const ed = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"] .tx`); if (!ed) return;
      let r = range && ed.contains(range.startContainer) ? range : null;
      if (!r) { r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); }
      const tmp = document.createElement('div'); tmp.innerHTML = taskChipHtml(t.id, t.name);
      const chip = tmp.firstChild, sp = document.createTextNode('\u00a0');
      r.deleteContents(); r.insertNode(sp); r.insertNode(chip);
      const blk2 = DOC.data.b[b.id]; if (blk2) { blk2.t = cleanHtml(ed.innerHTML); touch(blk2.id); }
      try { docBox().focus({ preventScroll: true }); } catch (x) {}
      const sel = window.getSelection(), after = document.createRange(); after.setStartAfter(sp); after.collapse(true); sel.removeAllRanges(); sel.addRange(after);
      return;
    }
    let blk = DOC.data.b[b.id];
    const edNow = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"] .tx`);   // what's on screen, not a copy that may still hold the "/task"
    if (blk && edNow && !edNow.textContent.replace(/[\u00a0\u200b\s]/g, '')) blk.t = '';
    if (blk && blk.k === 'paragraph' && !plainOf(blk.t)) { blk.k = 'task'; blk.task = t.id; blk.name = t.name; blk.t = ''; touch(blk.id); }
    else { blk = newBlock('task', '', { task: t.id, name: t.name }); insertAfter(b.id, blk); }
    const nx = DOC.data.b[DOC.data.order[idx(blk.id) + 1]]; let tail = nx && nx.k === 'paragraph' && !plainOf(nx.t) ? nx : null; if (!tail) { tail = newBlock('paragraph'); insertAfter(blk.id, tail); }
    renderDoc(); focusBlock(tail.id, 'start');
  };
  inp.addEventListener('input', () => { i = 0; draw(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(i); } else if (e.key === 'Escape') { e.preventDefault(); closeTaskPicker(); focusBlock(b.id, 'end'); }
  });
  list.addEventListener('pointerdown', e => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); pick(+it.dataset.i); } });
  setTimeout(() => document.addEventListener('pointerdown', _tpOutside, true), 0);
  draw(); inp.focus();
}
function _tpOutside(e) { const m = byId('obx-tpick'); if (m && !m.contains(e.target)) closeTaskPicker(); }
function closeTaskPicker() { const m = byId('obx-tpick'); if (m) m.remove(); setTimeout(() => { DOC.hold = 0; }, 400); document.removeEventListener('pointerdown', _tpOutside, true); }

// ---- phones and tablets ---------------------------------------------------------------------------------
// Narrow screens: a task's page opens full screen (back button or the phone's Back closes it), All tasks slides
// in from the left (it slides away while you drag a task out of it), and while you write a toolbar sits above
// the keyboard with what the shortcuts do on a PC: undo, redo, blocks, @, bold, italic, code, colour, link, indent.
const MQ_SHEET = window.matchMedia('(max-width: 1219px)'), MQ_TREE = window.matchMedia('(max-width: 1579px)'), MQ_TOUCH = window.matchMedia('(pointer: coarse)');
function sheetMode() { return MQ_SHEET.matches; }
function openSheet() {
  const info = byId('obx-info'); if (!info) return;
  if (info.classList.contains('min')) setInfoFold(false);
  if (!info._home) { info._home = document.createComment('obx-info'); info.parentNode.insertBefore(info._home, info); }
  if (info.parentNode !== document.body) document.body.appendChild(info);
  if (!document.body.classList.contains('obx-sheet')) { document.body.classList.add('obx-sheet'); try { history.pushState({ obxSheet: 1 }, ''); } catch (e) {} }
  let x = byId('obx-sheet-x'); if (!x) { x = document.createElement('button'); x.type = 'button'; x.id = 'obx-sheet-x'; x.title = 'Close'; x.innerHTML = '<i class="ti ti-arrow-left"></i>'; x.addEventListener('click', () => closeSheet()); }
  const h = info.querySelector('.obx-info-h'); if (h && x.parentNode !== h) h.insertBefore(x, h.firstChild);
  let ac = byId('obx-sheet-acts');
  if (!ac) { ac = document.createElement('span'); ac.id = 'obx-sheet-acts';
    ac.innerHTML = `<button type="button" data-pages="1" class="${PG.on ? 'on' : ''}" title="A4 pages"><i class="ti ti-file-text"></i></button><button type="button" data-exp="1" title="Export"><i class="ti ti-file-export"></i></button>`;
    ac.addEventListener('click', e => { if (e.target.closest('[data-pages]')) { togglePages(); ac.querySelector('[data-pages]').classList.toggle('on', PG.on); } else if (e.target.closest('[data-exp]')) openExport(); }); }
  if (h && ac.parentNode !== h) h.appendChild(ac);
  paintDecor();
}
function closeSheet(fromPop) {
  const info = byId('obx-info'); if (!document.body.classList.contains('obx-sheet')) return;
  document.body.classList.remove('obx-sheet'); closeMbar();
  try { const a = document.activeElement; if (a && a.blur) a.blur(); } catch (e) {}
  if (info && info._home && info._home.parentNode) info._home.parentNode.insertBefore(info, info._home);
  if (!fromPop) { try { if (history.state && history.state.obxSheet) history.back(); } catch (e) {} }
  placeInfo();
}
function placeTree() {
  const tree = byId('obx-tree'); if (!tree) return;
  if (MQ_TREE.matches) {
    if (!tree._home) { tree._home = document.createComment('obx-tree'); tree.parentNode.insertBefore(tree._home, tree); }
    if (tree.parentNode !== document.body) document.body.appendChild(tree);
    tree.classList.add('obx-drawer'); tree.classList.remove('min');
  } else if (tree._home && tree._home.parentNode) { tree._home.parentNode.insertBefore(tree, tree._home); tree.classList.remove('obx-drawer'); document.body.classList.remove('obx-tree-open'); }
}
function toggleTree(on) {
  const v = on == null ? !document.body.classList.contains('obx-tree-open') : on;
  document.body.classList.toggle('obx-tree-open', v);
  if (v) { if (!st.treeShow) setTreeOpen(true); const t = byId('obx-tree'); if (t) t.classList.remove('min'); _treeSig = ''; renderTree(); }
}
function mbarOn() { return MQ_TOUCH.matches || MQ_SHEET.matches; }
function closeMbar() { const m = byId('obx-mbar'); if (m) m.classList.remove('on'); }
function paintMbar() {
  if (!mbarOn()) return;
  const box = docBox(), on = box && document.activeElement === box && !!curEd();
  let m = byId('obx-mbar');
  if (!m) {
    m = document.createElement('div'); m.id = 'obx-mbar';
    const B = (a, i, t) => `<button type="button" data-a="${a}" title="${t}"><i class="ti ${i}"></i></button>`;
    m.innerHTML = B('undo', 'ti-arrow-back-up', 'Undo') + B('redo', 'ti-arrow-forward-up', 'Redo') + '<i class="sep"></i>' + B('slash', 'ti-plus', 'Add a block') + B('at', 'ti-at', 'Mention someone') + B('task', 'ti-file-text', 'Put a task inside') + B('media', 'ti-photo-plus', 'Add a photo or file') + '<i class="sep"></i>'
      + B('bold', 'ti-bold', 'Bold') + B('italic', 'ti-italic', 'Italic') + B('code', 'ti-code', 'Code') + B('color', 'ti-palette', 'Colour') + B('link', 'ti-link', 'Link') + '<i class="sep"></i>'
      + B('out', 'ti-indent-decrease', 'Move left') + B('in', 'ti-indent-increase', 'Move right') + B('done', 'ti-keyboard-off', 'Done');
    document.body.appendChild(m);
    m.addEventListener('pointerdown', e => e.preventDefault());
    m.addEventListener('click', e => {
      const bt = e.target.closest('[data-a]'); if (!bt) return; const a = bt.dataset.a;
      const key = (k, o) => onDocKey(Object.assign(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, o || {}))));
      if (a === 'undo') docUndo(); else if (a === 'redo') docRedo();
      else if (a === 'slash') { document.execCommand('insertText', false, '/'); onDocInput({}); }
      else if (a === 'at') { document.execCommand('insertText', false, (curEd() && /\S$/.test(textBeforeCaret()) ? ' @' : '@')); onDocInput({}); }
      else if (a === 'task') { const ed = curEd(), b = ed && blkOf(ed); if (b) taskPicker(b); }
      else if (a === 'media') pickMedia();
      else if (a === 'bold') fmtCmd('bold'); else if (a === 'italic') fmtCmd('italic'); else if (a === 'code') fmtCode(); else if (a === 'link') fmtLink();
      else if (a === 'color') { const sel = window.getSelection(); if (sel.isCollapsed) toast('Select some text first, then pick a colour.'); else paintFmt(true); }
      else if (a === 'in') key('Tab'); else if (a === 'out') key('Tab', { shiftKey: true });
      else if (a === 'done') { try { docBox().blur(); } catch (er) {} closeMbar(); }
    });
    const vv = window.visualViewport; if (vv) { const pos = () => { const mm = byId('obx-mbar'); if (mm) mm.style.bottom = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + 'px'; }; vv.addEventListener('resize', pos); vv.addEventListener('scroll', pos); }
  }
  m.classList.toggle('on', !!on);
  if (on && window.visualViewport) { const vv = window.visualViewport; m.style.bottom = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + 'px'; }
}
function textBeforeCaret() { const s = window.getSelection(); if (!s.rangeCount) return ''; const n = s.focusNode; return n && n.nodeType === 3 ? n.data.slice(0, s.focusOffset) : ''; }
// Every live status moves in step: all the Active glows breathe together, all Blocked flicker together, all Done
// shine together. New elements are lined up with the page clock as they appear.
const SYNC_ANIMS = new Set(['obxBlFlow5', 'obxFlicker2', 'obxBlFlow4', 'obxBlFlow3', 'obxFlickerBar', 'obxBreathe', 'obxBreatheDot', 'obxBreatheBar', 'obxBreatheText', 'obxFlicker', 'obxShine', 'obxShineDot']);
let _syncT = 0;
function syncAnims() {
  _syncT = 0;
  try { document.getAnimations().forEach(a => { if (a.animationName && SYNC_ANIMS.has(a.animationName) && a.startTime !== 0) a.startTime = 0; }); } catch (e) {}
}
// only when new elements appear (not on every class/style change: the clock, cursor and island change those many times a second)
new MutationObserver(recs => {
  if (_syncT || document.hidden) return;
  if (!recs.some(r => r.addedNodes.length && [...r.addedNodes].some(n => n.nodeType === 1 && n.id !== 'obx-cur' && !(n.classList && n.classList.contains('obx-trail'))))) return;
  _syncT = setTimeout(() => requestAnimationFrame(syncAnims), 250);
}).observe(document.documentElement, { childList: true, subtree: true });
// Everyone runs the same version: when a newer one is published, a tab in the background reloads itself,
// and a tab you're using shows a small "Update" button.
const MY_V = (() => { try { const s = [...document.scripts].find(x => /tasks-panel\.js\?v=\d+/.test(x.src)); return s ? +s.src.match(/v=(\d+)/)[1] : 0; } catch (e) { return 0; } })();
async function checkVersion() {
  if (!MY_V || !navigator.onLine) return;
  try {
    const html = await fetch(location.pathname + '?vcheck=' + Date.now(), { cache: 'no-store' }).then(r => r.text());
    const m = html.match(/tasks-panel\.js\?v=(\d+)/); const v = m ? +m[1] : 0; if (v <= MY_V) return;
    // read saver: every reload re-reads the live lists, so a device takes a new version by itself at most once every 2 hours
    // (a burst of releases used to reload every open tab each time and ran out the daily free reads). Reloading by hand still works.
    { const last = Number(LS.get('obx_autorl', 0)) || 0; if (Date.now() - last < 2 * 3600000) return; }
    if (document.hidden && Date.now() - (PRES.lastInput || 0) > 60000) { LS.set('obx_autorl', Date.now()); location.reload(); return; }
    // no button: reload by itself once you've stopped typing for a bit, everything is saved and nothing is open
    const safe = () => Date.now() - (PRES.lastInput || 0) > 20000 && !(DOC.dirty && DOC.dirty.size) && !(DOC.del && DOC.del.size) && !DOC.orderDirty && !byId('obx-tpick') && !byId('obx-crop') && !byId('obx-export') && !DOC.hold && !(typeof UPL !== 'undefined' && UPL.size);
    const go = () => { window.__obxUpdating = true; LS.set('obx_autorl', Date.now()); try { if (typeof window.saveDraft === 'function') window.saveDraft(); } catch (e) {} location.reload(); };
    if (safe()) { go(); return; }
    if (!checkVersion._w) checkVersion._w = setInterval(() => { if (safe()) go(); }, 5000);
  } catch (e) {}
}
setInterval(checkVersion, 3 * 60 * 1000); document.addEventListener('visibilitychange', () => { if (document.hidden) checkVersion(); });
function initMobile() {
  if (initMobile.done) return; initMobile.done = true;
  document.body.classList.toggle('obx-touch', MQ_TOUCH.matches);
  MQ_TOUCH.addEventListener && MQ_TOUCH.addEventListener('change', () => document.body.classList.toggle('obx-touch', MQ_TOUCH.matches));
  placeTree(); MQ_TREE.addEventListener && MQ_TREE.addEventListener('change', () => { placeTree(); _treeSig = ''; renderTree(); });
  MQ_SHEET.addEventListener && MQ_SHEET.addEventListener('change', () => { if (!MQ_SHEET.matches) closeSheet(); });
  window.addEventListener('popstate', () => { if (document.body.classList.contains('obx-sheet')) closeSheet(true); });
  // the All tasks drawer: a button on the tasks bar, a dimmed backdrop, swipe or tap outside to close
  const head = document.querySelector('#obx-card .q-actions') || document.querySelector('#obx-card .q-header-block');
  if (head && !byId('obx-treebtn')) { const bt = document.createElement('button'); bt.type = 'button'; bt.id = 'obx-treebtn'; bt.className = 'q-act'; bt.title = 'All tasks'; bt.innerHTML = '<i class="ti ti-list-tree"></i>'; head.insertBefore(bt, head.firstChild); bt.addEventListener('click', () => toggleTree()); }
  if (!byId('obx-tree-bd')) { const bd = document.createElement('div'); bd.id = 'obx-tree-bd'; document.body.appendChild(bd); bd.addEventListener('click', () => toggleTree(false)); }
  const tree = byId('obx-tree');
  if (tree && !byId('obx-tree-x')) { const x = document.createElement('button'); x.type = 'button'; x.id = 'obx-tree-x'; x.title = 'Close'; x.innerHTML = '<i class="ti ti-x"></i>'; x.addEventListener('click', () => toggleTree(false)); const th = tree.querySelector('.obx-tree-h'); if (th) th.appendChild(x); }
  document.addEventListener('selectionchange', () => { if (mbarOn()) requestAnimationFrame(paintMbar); });
  document.addEventListener('focusout', () => setTimeout(paintMbar, 0), true);
}
function closeSlash() { DOC.slash = null; const m = byId('obx-slash'); if (m) m.remove(); }
function slashKey(e) {
  const s = DOC.slash;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); s.i = (s.i + (e.key === 'ArrowDown' ? 1 : -1) + s.items.length) % s.items.length; const ed = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(s.b)}"] .tx`); if (ed) slashCheck(ed, DOC.data.b[s.b]); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); slashPick(); return true; }
  if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return true; }
  return false;
}
function slashPick() {
  const s = DOC.slash; if (!s) return; const b = DOC.data.b[s.b], k = s.items[s.i][0]; closeSlash(); if (!b) return;
  const ed = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"] .tx`);
  if (ed) { const off = caretOffset(ed); deleteRange(ed, off - s.cut, off); b.t = cleanHtml(ed.innerHTML); }
  if (k === 'task') { touch(b.id); taskPicker(b); return; }
  if (k === 'tasklink') { touch(b.id); const sel = window.getSelection(); taskPicker(b, 'link', sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null); return; }
  if (k === 'image' || k === 'file') { touch(b.id); pickMedia(k === 'image' ? 'image/*' : '', b.id); return; }
  if (k === 'poll') {   // a decision in the page: the same poll is posted in the comments, so votes in either place count once
    const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"]`) || byId('obx-doc') || document.body;
    pollForm(el, (pid, q, opts) => { const bb = (DOC.data && DOC.data.b[b.id]) || b; if (DOC.data && !DOC.data.b[b.id]) { DOC.data.b[b.id] = bb; if (!DOC.data.order.includes(b.id)) DOC.data.order.push(b.id); } bb.k = 'callout'; bb.em = '🗳️'; bb.t = esc('Decision: ' + q + ' (' + opts.join(' / ') + ')'); bb.poll = pid; touch(bb.id); renderDoc(); addComment(DOC.id || CM.id, '🗳️ ' + q + '\n' + opts.map(o => '- ' + o).join('\n'), 'comment', { pollId: pid }); });
    return;
  }
  if (k === 'divider' || k === 'table' || k === 'pagebreak') {
    const empty = !plainOf(b.t) && b.k === 'paragraph';
    let target = b;
    if (empty) { b.k = k; b.t = ''; if (k === 'table') { b.rows = [['', ''], ['', ''], ['', '']]; b.hdr = true; } touch(b.id); }
    else { target = newBlock(k, '', k === 'table' ? { rows: [['', ''], ['', ''], ['', '']], hdr: true } : {}); touch(b.id); insertAfter(b.id, target); }
    const nx = DOC.data.b[DOC.data.order[idx(target.id) + 1]];
    let tail = nx && nx.k === 'paragraph' && !plainOf(nx.t) ? nx : null; if (!tail) { tail = newBlock('paragraph'); insertAfter(target.id, tail); }
    renderDoc();
    if (k === 'table') { const c = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(target.id)}"] .cell`); if (c) placeCaret(c, 0); } else focusBlock(tail.id, 'start');
    return;
  }
  if (/^toggle_h/.test(k)) { b.k = 'toggle'; b.lv = +k.slice(-1); } else { b.k = k; if (k === 'toggle') delete b.lv; }
  if (k === 'to_do') b.x = false; if (k === 'callout') b.em = b.em || '💡'; if (k === 'code') b.t = plainOf(b.t);
  touch(b.id); renderBlockAt(b.id); renumber(); focusBlock(b.id, 'end');
}

// ---- text formatting: a small bar over your selection (bold, italic, underline, strike, code, link, colour) --
function fmtSyncSoon() { setTimeout(() => { const els = selBlocks(); const ed = curEd(); if (ed) els.push(ed.closest('.obx-pb')); els.forEach(el => { syncBlockFromDom(el); const b = DOC.data.b[el.dataset.b]; if (b) paintLineColors(el, b); }); paintFmt(); paintDecor(); }, 0); }
function fmtCmd(cmd) { document.execCommand('styleWithCSS', false, false); document.execCommand(cmd); fmtSyncSoon(); }
function wrapSelection(make, unwrapSel) {
  const sel = window.getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0), box = docBox(); if (!box.contains(r.commonAncestorContainer)) return;
  const texts = []; const w = document.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode; if (r.intersectsNode(n) && edOf(n)) texts.push(n); }
  let firstN = null, lastN = null;
  texts.forEach(n => {
    let s = 0, e = n.nodeValue.length;
    if (n === r.startContainer) s = r.startOffset; if (n === r.endContainer) e = r.endOffset;
    if (s >= e) return;
    let t = n; if (e < t.nodeValue.length) t.splitText(e); if (s > 0) t = t.splitText(s);
    if (unwrapSel) { const p = t.parentNode.closest && t.parentNode.closest(unwrapSel); if (p && edOf(p)) { while (p.firstChild) p.parentNode.insertBefore(p.firstChild, p); p.remove(); } }
    const el = make && make(); if (el) { t.parentNode.insertBefore(el, t); el.appendChild(t); }
    firstN = firstN || t; lastN = t;
  });
  if (firstN && lastN) { const nr = document.createRange(); nr.setStart(firstN, 0); nr.setEnd(lastN, lastN.nodeValue.length); sel.removeAllRanges(); sel.addRange(nr); }
  fmtSyncSoon();
}
function fmtCode() { const sel = window.getSelection(); const inCode = sel.anchorNode && sel.anchorNode.parentNode && sel.anchorNode.parentNode.closest && sel.anchorNode.parentNode.closest('#obx-doc .tx code'); if (inCode) wrapSelection(null, 'code'); else wrapSelection(() => document.createElement('code')); }
function fmtColor(c) {
  // text colours and background colours are separate: changing one keeps the other
  const bg = /_background$/.test(c || ''), sel = c === '' ? 'span[data-c]:not([data-c$="_background"])' : bg ? 'span[data-c$="_background"]' : 'span[data-c]:not([data-c$="_background"])';
  wrapSelection(c ? () => { const s = document.createElement('span'); s.dataset.c = c; return s; } : null, sel);
}
function fmtLink() {
  const sel = window.getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const cur = sel.anchorNode && sel.anchorNode.parentNode && sel.anchorNode.parentNode.closest && sel.anchorNode.parentNode.closest('#obx-doc a');
  const bar = byId('obx-fmt'); if (!bar) return;
  const keep = sel.getRangeAt(0).cloneRange();
  bar.innerHTML = `<input type="url" class="lk" placeholder="Paste a link, Enter to add" value="${esc(cur ? cur.getAttribute('href') : '')}"><button type="button" data-f="unlink" title="Remove link"><i class="ti ti-unlink"></i></button>`;
  const inp = bar.querySelector('.lk'); inp.focus();
  const done = url => { const s = window.getSelection(); s.removeAllRanges(); s.addRange(keep); if (url) { const u = /^https?:\/\//.test(url) ? url : 'https://' + url; wrapSelection(() => { const a = document.createElement('a'); a.href = u; return a; }, 'a'); } else wrapSelection(null, 'a'); closeFmt(); };
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); done(inp.value.trim()); } if (ev.key === 'Escape') { ev.preventDefault(); closeFmt(); } });
  bar.querySelector('[data-f="unlink"]').addEventListener('mousedown', ev => { ev.preventDefault(); done(''); });
}
function paintFmt() {
  const sel = window.getSelection(), box = docBox();
  if (!box || !sel.rangeCount || sel.isCollapsed || !box.contains(sel.anchorNode) || !box.contains(sel.focusNode) || (curEd() && curEd().classList.contains('code'))) { closeFmt(); return; }
  let bar = byId('obx-fmt');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'obx-fmt'; document.body.appendChild(bar);
    bar.addEventListener('mousedown', ev => {
      const bt = ev.target.closest('[data-f]'); if (!bt || ev.target.closest('.lk')) return; ev.preventDefault();
      const f = bt.dataset.f;
      if (f === 'b') fmtCmd('bold'); else if (f === 'i') fmtCmd('italic'); else if (f === 'u') fmtCmd('underline'); else if (f === 's') fmtCmd('strikeThrough');
      else if (f === 'code') fmtCode(); else if (f === 'link') fmtLink();
      else if (f === 'col') bar.classList.toggle('cols');
      else if (f === 'c') { fmtColor(bt.dataset.c); bar.classList.remove('cols'); }
    });
  }
  if (bar.querySelector('.lk')) return;
  const q = c => { try { return document.queryCommandState(c); } catch (e) { return false; } };
  bar.innerHTML = `<button type="button" data-f="b" class="${q('bold') ? 'on' : ''}" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-f="i" class="${q('italic') ? 'on' : ''}" title="Italic (Ctrl+I)"><i>i</i></button><button type="button" data-f="u" class="${q('underline') ? 'on' : ''}" title="Underline (Ctrl+U)"><u>U</u></button><button type="button" data-f="s" class="${q('strikeThrough') ? 'on' : ''}" title="Strike (Ctrl+Shift+S)"><s>S</s></button><button type="button" data-f="code" title="Code (Ctrl+E)"><i class="ti ti-code"></i></button><button type="button" data-f="link" title="Link (Ctrl+K)"><i class="ti ti-link"></i></button><span class="sep"></span><button type="button" data-f="col" class="colb" title="Colour">A<i class="ti ti-chevron-down"></i></button>
    <div class="pal"><span class="l">Text</span>${COLORS.map(([c, n]) => `<button type="button" data-f="c" data-c="${c}" title="${n}"><span class="sw nc-${c || 'default'}">A</span></button>`).join('')}<span class="l">Background</span>${COLORS.slice(1).map(([c, n]) => `<button type="button" data-f="c" data-c="${c}_background" title="${n} background"><span class="sw nc-${c}_background">A</span></button>`).join('')}</div>`;
  const rr = sel.getRangeAt(0).getBoundingClientRect();
  const w = bar.offsetWidth || 260;
  const scr = byId('obx-docscroll'), sb = scr ? scr.getBoundingClientRect() : { left: 8, right: innerWidth - 8, top: 8 }, lim = sb.top;   /* the bar stays inside the page, never over the next panel */
  bar.style.left = Math.max(sb.left + 4, Math.min(rr.left + rr.width / 2 - w / 2, sb.right - w - 4)) + 'px';
  bar.style.top = (rr.top - 44 < lim ? rr.bottom + 8 : rr.top - 44) + 'px';
}
function closeFmt() { const b = byId('obx-fmt'); if (b) b.remove(); }

// ---- block handle: drag to move (line between lines, box on an empty line), click for options -------------
function blockDragStart(e, grip) {
  if (e.button !== 0) return;
  const blk = grip.closest('.obx-pb'), id = blk && blk.dataset.b, box = docBox(); if (!id || !box) return;
  e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY; let drag = null, raf = 0, lastY = y0, lastX = x0;
  // a toggle moves with everything inside it
  const list = docList(), i0 = list.findIndex(b => b.id === id), group = [id];
  if (list[i0] && list[i0].k === 'toggle') for (let j = i0 + 1; j < list.length && (list[j].d || 0) > (list[i0].d || 0); j++) group.push(list[j].id);
  const move = ev => {
    lastX = ev.clientX; lastY = ev.clientY;
    if (!drag) {
      if (Math.abs(lastX - x0) + Math.abs(lastY - y0) < 5) return;
      closeSlash(); closeBlockMenu(); closeFmt();
      const r = blk.getBoundingClientRect();
      const ghost = blk.cloneNode(true); ghost.classList.add('obx-pb-ghost'); ghost.removeAttribute('data-b'); ghost.style.width = r.width + 'px';
      if (group.length > 1) ghost.insertAdjacentHTML('beforeend', `<span class="gn">+${group.length - 1}</span>`);
      document.body.appendChild(ghost);
      const line = document.createElement('div'); line.className = 'obx-pb-line'; line.setAttribute('contenteditable', 'false'); box.parentNode.appendChild(line);
      drag = { ghost, line, dx: x0 - r.left, dy: y0 - r.top, at: -1, into: null };
      group.forEach(g => { const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(g)}"]`); if (el) el.classList.add('obx-pb-src'); });
      document.body.classList.add('obx-pb-dragging');
      window.getSelection().removeAllRanges();
    }
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const frame = () => {
    raf = 0; if (!drag) return;
    drag.ghost.style.transform = `translate(${Math.round(lastX - drag.dx)}px, ${Math.round(lastY - drag.dy)}px)`;
    const sc = byId('obx-docscroll'), pr = sc.getBoundingClientRect();
    const els = [...box.querySelectorAll(':scope > .obx-pb:not(.tg-hidden)')].filter(el => !group.includes(el.dataset.b));
    let at = els.length, top = els.length ? els[els.length - 1].getBoundingClientRect().bottom : pr.top, into = null, h = 2;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      const b = DOC.data.b[els[i].dataset.b];
      // an empty line: drop the block onto it (a box shows the whole line)
      if (b && b.k === 'paragraph' && !plainOf(b.t) && lastY >= r.top && lastY < r.bottom) { into = els[i]; at = i; top = r.top; h = r.height; break; }
      if (lastY < r.top + r.height / 2) { at = i; top = r.top; break; }
    }
    drag.at = at; drag.into = into;
    drag.line.classList.toggle('box', !!into);
    drag.line.style.height = (into ? h : 2) + 'px';
    drag.line.style.transform = `translateY(${Math.round(top - pr.top + sc.scrollTop - (into ? 0 : 1))}px)`;
    if (lastY < pr.top + 30) sc.scrollTop -= 12; else if (lastY > pr.bottom - 30) sc.scrollTop += 12;
  };
  const up = () => {
    document.removeEventListener('pointermove', move, true); document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true);
    cancelAnimationFrame(raf);
    if (!drag) { blockMenu(blkOf(grip), grip); return; }
    drag.ghost.remove(); drag.line.remove(); document.body.classList.remove('obx-pb-dragging');
    box.querySelectorAll('.obx-pb-src').forEach(x => x.classList.remove('obx-pb-src'));
    const o = DOC.data.order;
    const els = [...box.querySelectorAll(':scope > .obx-pb:not(.tg-hidden)')].map(x => x.dataset.b).filter(x => !group.includes(x));
    const beforeId = els[drag.at];
    const intoId = drag.into && drag.into.dataset.b;
    const from = o.indexOf(id);
    group.forEach(g => o.splice(o.indexOf(g), 1));
    let ni = beforeId ? o.indexOf(beforeId) : o.length; if (ni < 0) ni = o.length;
    o.splice(ni, 0, ...group);
    if (intoId) removeBlock(intoId);   // it takes the empty line's place
    if (o.indexOf(id) !== from || intoId) {
      // nesting follows the new spot: no deeper than the line above allows
      const nl = docList(), i = nl.findIndex(b => b.id === id), prev = nl[i - 1], b = DOC.data.b[id];
      const maxD = 8;
      if ((b.d || 0) > maxD) { const shift = (b.d || 0) - maxD; group.forEach(g => { const x = DOC.data.b[g]; x.d = Math.max(0, (x.d || 0) - shift); touch(g); }); }
      touchOrder(); renderDoc();
      group.forEach(g => { const m = box.querySelector(`.obx-pb[data-b="${CSS.escape(g)}"]`); if (m) { m.classList.add('obx-pb-landed'); setTimeout(() => m.classList.remove('obx-pb-landed'), 500); } });
    }
  };
  document.addEventListener('pointermove', move, true); document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
}
function blockMenu(b, anchor) {
  if (!b) return; closeBlockMenu();
  const m = document.createElement('div'); m.id = 'obx-bmenu';
  // Notion-style: "Turn into" is the first row; it opens the list of line kinds beside the menu
  const TURN = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle', 'toggle_h1', 'toggle_h2', 'toggle_h3', 'quote', 'callout', 'code'];
  const curK = b.k === 'toggle' && b.lv ? 'toggle_h' + b.lv : b.k, canTurn = DOC_TEXT.has(b.k) || b.k === 'code';
  const kinds = TURN.map(k => SLASH.find(x => x[0] === k)).filter(Boolean), curS = SLASH.find(x => x[0] === curK);
  m.innerHTML = `${canTurn ? `<button type="button" class="turn" data-turn="1"><i class="ti ti-transform"></i>Turn into<em>${esc(curS ? curS[1] : '')}</em><i class="ti ti-chevron-right ch"></i></button>
    <div class="sub">${kinds.map(x => `<button type="button" data-k="${x[0]}"${x[0] === curK ? ' class="on"' : ''}><i class="ti ${x[2]}"></i>${esc(x[1])}${x[0] === curK ? '<i class="ti ti-check ok"></i>' : ''}</button>`).join('')}</div><hr>` : ''}
    ${b.k === 'table' ? `<button type="button" data-a="addrow"><i class="ti ti-row-insert-bottom"></i>Add a row</button><button type="button" data-a="addcol"><i class="ti ti-column-insert-right"></i>Add a column</button><button type="button" data-a="hdr"><i class="ti ti-table-row"></i>${b.hdr ? 'No header row' : 'Header row'}</button><button type="button" data-a="delrow"><i class="ti ti-row-remove"></i>Remove last row</button><button type="button" data-a="delcol"><i class="ti ti-column-remove"></i>Remove last column</button>` : ''}
    ${b.k === 'table' ? '<hr>' : ''}<button type="button" data-a="dup"><i class="ti ti-copy"></i>Duplicate</button><button type="button" data-a="up"><i class="ti ti-arrow-up"></i>Move up</button><button type="button" data-a="down"><i class="ti ti-arrow-down"></i>Move down</button><button type="button" data-a="del" class="danger"><i class="ti ti-trash"></i>Delete</button>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect(); m.style.left = Math.min(r.right + 4, innerWidth - 220) + 'px'; m.style.top = Math.max(8, Math.min(r.top, innerHeight - m.offsetHeight - 8)) + 'px';
  const sub = m.querySelector('.sub'), turnB = m.querySelector('[data-turn]');
  const openSub = on => { if (!sub) return; m.classList.toggle('subon', on); if (!on) return;
    const mr = m.getBoundingClientRect(), tr = turnB.getBoundingClientRect(), narrow = innerWidth < 560;
    if (narrow) { sub.style.left = ''; sub.style.top = ''; return; }   // phones: the list opens right under it
    const w = 220, x = mr.right + 4 + w < innerWidth - 8 ? mr.right + 4 : mr.left - 4 - w; sub.style.left = (x - mr.left) + 'px';
    sub.style.top = Math.max(8 - mr.top, Math.min(tr.top - mr.top - 6, innerHeight - 8 - mr.top - sub.offsetHeight)) + 'px'; };
  if (turnB) { turnB.addEventListener('mouseenter', () => openSub(true)); m.querySelectorAll('button:not([data-turn])').forEach(x => { if (!x.closest('.sub')) x.addEventListener('mouseenter', () => openSub(false)); }); }
  m.addEventListener('click', ev => {
    const bt = ev.target.closest('button'); if (!bt) return;
    if (bt.dataset.turn) { openSub(!m.classList.contains('subon')); return; }
    closeBlockMenu();
    const i = idx(b.id);
    if (bt.dataset.k) { if (/^toggle_h/.test(bt.dataset.k)) { b.lv = +bt.dataset.k.slice(-1); setKind(b, 'toggle'); } else { if (bt.dataset.k === 'toggle') delete b.lv; setKind(b, bt.dataset.k); } focusBlock(b.id, 'end'); return; }
    const a = bt.dataset.a;
    if (a === 'del') { const pv = DOC.data.order[i - 1]; removeBlock(b.id); renderDoc(); if (pv) focusBlock(pv, 'end'); }
    if (a === 'dup') { const c = JSON.parse(JSON.stringify(b)); c.id = bid(); delete c.nid; insertAfter(b.id, c); renderDoc(); }
    if ((a === 'up' && i > 0) || (a === 'down' && i < DOC.data.order.length - 1)) { const o = DOC.data.order, j = a === 'up' ? i - 1 : i + 1; [o[i], o[j]] = [o[j], o[i]]; touchOrder(); renderDoc(); }
    if (a === 'hdr') { b.hdr = !b.hdr; touch(b.id); renderBlockAt(b.id); }
    if (a === 'addrow' || a === 'addcol') { const w = Math.max(...b.rows.map(r => r.length)); if (a === 'addrow') b.rows.push(Array(w).fill('')); else b.rows.forEach(r => { while (r.length < w) r.push(''); r.push(''); }); touch(b.id); renderBlockAt(b.id); }
    if (a === 'delrow' && b.rows.length > 1) { b.rows.pop(); touch(b.id); renderBlockAt(b.id); }
    if (a === 'delcol' && Math.max(...b.rows.map(r => r.length)) > 1) { b.rows.forEach(r => r.pop()); touch(b.id); renderBlockAt(b.id); }
  });
  setTimeout(() => document.addEventListener('pointerdown', _bmOutside, true), 0);
}
function _bmOutside(e) { if (!e.target.closest('#obx-bmenu')) closeBlockMenu(); }
function closeBlockMenu() { const m = byId('obx-bmenu'); if (m) m.remove(); document.removeEventListener('pointerdown', _bmOutside, true); }

// ---- your cursor and your head glide between lines; others' heads show where they write ---------------------
var EDIT_PUB = null, _editT = 0, _caretRaf = 0;
function setEdit(task, block, off) {
  const next = task && block ? { t: task, b: block, o: off == null ? (EDIT_PUB && EDIT_PUB.b === block ? EDIT_PUB.o : null) : off, u: Date.now() } : null;
  if (JSON.stringify(next && [next.t, next.b, next.o]) === JSON.stringify(EDIT_PUB && [EDIT_PUB.t, EDIT_PUB.b, EDIT_PUB.o])) return;
  EDIT_PUB = next; if (next && next.o == null) delete next.o;
  if (_editT) return;
  _editT = setTimeout(() => { _editT = 0; if (st.myConn) update(st.myConn, { edit: EDIT_PUB }).catch(() => {}); }, 150);
}
const PCOL = ['#43D9FF', '#FFDD43', '#48FFA2', '#FF4483', '#A78BFA', '#FFB800'];
function personColor(email) { let h = 0; String(email).split('').forEach(c => { h = (h * 31 + c.charCodeAt(0)) >>> 0; }); return PCOL[h % PCOL.length]; }
function moveCaretSoon() { if (!_caretRaf) _caretRaf = requestAnimationFrame(() => { _caretRaf = 0; paintCaret(); }); }
function paintCaret() {
  const sc = byId('obx-docscroll'), box = docBox(); if (!sc || !box) return;
  let c = byId('obx-caret'); if (!c) { c = document.createElement('div'); c.id = 'obx-caret'; c.className = 'obx-caret'; c.setAttribute('contenteditable', 'false'); sc.appendChild(c); }
  const sel = window.getSelection(), ed = curEd();
  const on = document.activeElement === box && sel.rangeCount && ed;
  const cur = on ? ed.closest('.obx-pb') : null;
  box.querySelectorAll('.obx-pb.cur').forEach(x => { if (x !== cur) x.classList.remove('cur'); }); if (cur) cur.classList.add('cur');
  const id = cur ? cur.dataset.b : '';
  if (DOC.mention && (!sel.rangeCount || sel.focusNode !== DOC.mention.node)) closeMention();
  if (id !== DOC.cur) { const was = DOC.cur; DOC.cur = id; setEdit(DOC.id, id); if (was) setTimeout(() => leftLine(was), 0); }
  if (!on || !sel.isCollapsed) {
    c.classList.add('off');
    // selecting: your head follows the end you're moving
    if (sel.rangeCount && box.contains(sel.focusNode)) { const fr = document.createRange(); try { fr.setStart(sel.focusNode, sel.focusOffset); fr.collapse(true); const rr = fr.getClientRects()[0] || (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentNode).getBoundingClientRect(); const pr = sc.getBoundingClientRect(); DOC.caretY = rr.top - pr.top + sc.scrollTop; const fb = edOf(sel.focusNode); const fe = fb && fb.closest('.obx-pb'); if (fe && fe.dataset.b !== DOC.cur) { DOC.cur = fe.dataset.b; setEdit(DOC.id, DOC.cur); } } catch (e) {} }
    paintDocPeople(); return;
  }
  const r = sel.getRangeAt(0).cloneRange(); let rect = r.getClientRects()[0];
  if (!rect || (!rect.height && !rect.width)) { const er = ed.getBoundingClientRect(), cs = getComputedStyle(ed); rect = { left: er.left + parseFloat(cs.paddingLeft || 0), top: er.top + parseFloat(cs.paddingTop || 0), height: parseFloat(cs.lineHeight) || GRID }; if (ed.textContent && caretAtEnd(ed)) { const rr = document.createRange(); rr.selectNodeContents(ed); const rs = rr.getClientRects(); const lr = rs[rs.length - 1]; if (lr) rect = { left: lr.right, top: lr.top, height: lr.height }; } }
  const pr = sc.getBoundingClientRect(), lh = Math.min(rect.height || GRID, 30);
  const x = rect.left - pr.left + sc.scrollLeft, y = rect.top - pr.top + sc.scrollTop + ((rect.height || lh) - lh) / 2;
  c.classList.remove('off'); c.style.height = lh + 'px'; c.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  c.classList.remove('blink'); void c.offsetWidth; c.classList.add('blink');
  DOC.caretY = rect.top - pr.top + sc.scrollTop;
  paintDocPeople();
}
// heads in the left margin: one per person, sliding to the line they're on
let _pdpRaf = 0;
function paintDocPeople() { if (!_pdpRaf) _pdpRaf = requestAnimationFrame(() => { _pdpRaf = 0; paintDocPeopleNow(); }); }   /* once per frame: opening a page used to run this ~7 times in a row */
function paintDocPeopleNow() {
  try { paintRemoteCarets(); } catch (e) {}
  const sc = byId('obx-docscroll'), box = docBox(); if (!sc || !box || !DOC.id) return;
  const pr = sc.getBoundingClientRect(), want = [];
  const lineTop = el => el.getBoundingClientRect().top - pr.top + sc.scrollTop;
  if (DOC.cur) { const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(DOC.cur)}"]`); if (el) { const top = lineTop(el), y = DOC.caretY != null && DOC.caretY >= top - 2 ? Math.floor((DOC.caretY - top + 2) / GRID) * GRID + top : top; want.push({ e: st.me, y, me: 1 }); } }
  const here = [];
  Object.values(st.presence || {}).forEach(p => {
    if (!p || isMeEmail(p.email) || !p.edit || p.edit.t !== DOC.id) return;
    here.push(p.email);
    const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(p.edit.b)}"]`); if (el) want.push({ e: p.email, y: lineTop(el) });
  });
  box.querySelectorAll('.obx-pb.ed-other').forEach(el => el.classList.remove('ed-other'));
  Object.values(st.presence || {}).forEach(p => { if (p && !isMeEmail(p.email) && p.edit && p.edit.t === DOC.id) { const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(p.edit.b)}"]`); if (el) { el.classList.add('ed-other'); el.style.setProperty('--pc', personColor(canonical(p.email))); } } });
  let layer = byId('obx-heads'); if (!layer) { layer = document.createElement('div'); layer.id = 'obx-heads'; layer.setAttribute('contenteditable', 'false'); sc.appendChild(layer); }
  const seen = new Set(); const same = {};
  want.forEach(w => {
    const k = canonical(w.e); seen.add(k);
    let h = layer.querySelector(`[data-e="${CSS.escape(k)}"]`);
    if (!h) { h = document.createElement('div'); h.className = 'obx-head' + (w.me ? ' me' : ''); h.dataset.e = k; h.innerHTML = avatarHTML(w.e, 'sm'); h.title = nameOf(w.e) + (w.me ? ' (you)' : ' is writing here'); h.style.setProperty('--pc', w.me ? '#43D9FF' : personColor(k)); h.style.transform = `translate(0px, ${Math.round(w.y)}px)`; layer.appendChild(h); void h.offsetWidth; h.classList.add('in'); }
    const n = same[w.y] = (same[w.y] || 0) + 1;
    h.style.transform = `translate(${-(n - 1) * 10}px, ${Math.round(w.y)}px)`;
  });
  layer.querySelectorAll('.obx-head').forEach(h => { if (!seen.has(h.dataset.e)) h.remove(); });
  const hd = byId('obx-doc-who'); if (hd) { const html = here.length ? here.map(e => avatarHTML(e, 'sm')).join('') + `<span>${here.length === 1 ? esc(String(nameOf(here[0])).split(/\s+/)[0]) + ' is here' : here.length + ' people here'}</span>` : ''; if (hd.innerHTML !== html) hd.innerHTML = html; }
}
function initDocEditor() {
  const body = byId('obx-info-body'); if (!body || body._doc) return; body._doc = 1;
  const inDoc = e => e.target.closest && e.target.closest('#obx-doc');
  body.addEventListener('beforeinput', e => { if (inDoc(e)) onDocBeforeInput(e); });
  body.addEventListener('input', e => { if (inDoc(e)) onDocInput(e); });
  body.addEventListener('keydown', e => { if (inDoc(e)) onDocKey(e); });
  body.addEventListener('paste', e => { if (inDoc(e)) onDocPaste(e); });
  body.addEventListener('cut', e => { if (inDoc(e)) onDocCut(e); });
  body.addEventListener('click', e => { if (inDoc(e)) onDocClick(e); });
  body.addEventListener('pointerdown', e => { if (e.target.closest && (e.target.closest('#obx-doc') || e.target.id === 'obx-docscroll')) onDocPointerDown(e); });
  body.addEventListener('focusout', e => { if (inDoc(e)) setTimeout(() => { const ae = document.activeElement; if (ae !== docBox() && !(ae && ae.closest && ae.closest('#obx-fmt'))) { const was = DOC.cur; if (was) setTimeout(() => leftLine(was), 0); DOC.cur = ''; setEdit(DOC.id, ''); paintCaret(); flushDoc(); closeFmt(); } }, 0); });
  { let r = 0; body.addEventListener('scroll', () => { if (!r) r = requestAnimationFrame(() => { r = 0; paintDecor(); }); }, { capture: true, passive: true }); }   // at most once a frame
  window.addEventListener('resize', () => paintDecor());
  body.addEventListener('scroll', () => moveCaretSoon(), true);
  document.addEventListener('selectionchange', () => {
    const box = docBox(); if (!box || !DOC.id) return;
    if (DOC.slash) { const ed = curEd(); if (!ed || !ed.closest('.obx-pb') || ed.closest('.obx-pb').dataset.b !== DOC.slash.b) closeSlash(); }
    moveCaretSoon();
    const sel = window.getSelection();
    if (sel.rangeCount && !sel.isCollapsed && box.contains(sel.anchorNode)) paintFmt(); else if (!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#obx-fmt'))) closeFmt();
  });
  window.addEventListener('beforeunload', () => { flushDoc(); });
  window.addEventListener('resize', () => moveCaretSoon());
}

// ---- layout: drag the line between This week and the right column, and between Today's goals and the page --
function initSplitters() {
  const team = document.querySelector('.obx-c-team'), today = byId('obx-today'), info = byId('obx-info'); if (!team || !today || !info) return;
  if (!byId('obx-col-grip')) { const g = document.createElement('div'); g.id = 'obx-col-grip'; g.className = 'obx-col-grip'; g.title = 'Drag to resize. Double-click to reset.'; team.prepend(g); }
  if (!byId('obx-row-grip')) { const g = document.createElement('div'); g.id = 'obx-row-grip'; g.className = 'obx-row-grip'; g.title = 'Drag to resize. Double-click to reset.'; today.after(g); }
  // every resize line gets a small dotted handle in its middle: easy to find, easy to grab
  // the two up-and-down lines sit exactly on the border between columns: they live in the column row and follow it
  const cols = team.parentNode, tasks = team.previousElementSibling, tgrip = byId('obx-tree-grip'), tree = byId('obx-tree');
  const place = () => {
    const cr = cols.getBoundingClientRect(), cg0 = byId('obx-col-grip');
    if (cg0 && tasks) { if (cg0.parentNode !== cols) cols.appendChild(cg0); const tr = tasks.getBoundingClientRect(); cg0.style.setProperty('left', (tr.right - cr.left - 5).toFixed(1) + 'px', 'important'); cg0.style.top = (tr.top - cr.top) + 'px'; cg0.style.height = tr.height + 'px'; cg0.style.bottom = 'auto'; }
    if (tgrip && tree) {
      const inCols = tree.parentNode === cols && !tree.classList.contains('min') && !tree.classList.contains('obx-drawer');
      if (inCols) { if (tgrip.parentNode !== cols) cols.appendChild(tgrip); const r = tree.getBoundingClientRect(); tgrip.style.display = ''; tgrip.style.setProperty('left', (r.right - cr.left - 5).toFixed(1) + 'px', 'important'); tgrip.style.right = 'auto'; tgrip.style.top = (r.top - cr.top + 46) + 'px'; tgrip.style.height = Math.max(0, r.height - 46) + 'px'; tgrip.style.bottom = 'auto'; }
      else { if (tgrip.parentNode !== tree) tree.appendChild(tgrip); tgrip.style.cssText = ''; }
    }
  };
  if (!cols._gro) { cols._gro = new ResizeObserver(() => requestAnimationFrame(() => { place(); fitDock(); })); [cols, tasks, tree].filter(Boolean).forEach(x => cols._gro.observe(x)); new MutationObserver(() => requestAnimationFrame(place)).observe(tree, { attributes: true, attributeFilter: ['class'] }); }
  requestAnimationFrame(place);
  ['obx-col-grip', 'obx-row-grip', 'obx-tree-grip'].forEach(id => { const g = byId(id); if (g && !g.querySelector('.obx-gh')) { const h = document.createElement('i'); h.className = 'obx-gh'; g.appendChild(h); } });
  const cg = byId('obx-col-grip'), rg = byId('obx-row-grip');
  const setW = w => { if (!w) { team.style.flex = ''; return 0; } const cols = team.parentNode.getBoundingClientRect().width; w = Math.max(280, Math.min(cols - 300, Math.round(w))); team.style.flex = `0 0 ${w}px`; return w; };
  const setH = h => { if (!h) { today.style.flex = ''; today.style.maxHeight = ''; return 0; } const tot = team.getBoundingClientRect().height; h = Math.max(70, Math.min(tot - 90, Math.round(h))); today.style.flex = `0 0 ${h}px`; today.style.maxHeight = 'none'; return h; };
  setW(LS.get('obx_team_w', 0)); setH(LS.get('obx_today_h', 0));
  const drag = (grip, axis, get, set, key) => grip.addEventListener('pointerdown', e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const p0 = axis === 'x' ? e.clientX : e.clientY, v0 = get(); let v = v0;
    document.body.classList.add('obx-resizing', axis === 'x' ? 'obx-rs-x' : 'obx-rs-y'); grip.classList.add('on');
    let raf = 0, want = v0;
    const mv = ev => { want = v0 + (axis === 'x' ? p0 - ev.clientX : ev.clientY - p0); if (!raf) raf = requestAnimationFrame(() => { raf = 0; v = set(want); }); };
    const up = () => { cancelAnimationFrame(raf); v = set(want); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); document.body.classList.remove('obx-resizing', 'obx-rs-x', 'obx-rs-y'); grip.classList.remove('on'); LS.set(key, v); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  drag(cg, 'x', () => team.getBoundingClientRect().width, setW, 'obx_team_w');
  const setIH = h => { if (!h) { info.style.flex = ''; return 0; } const tot = (info.parentNode || team).getBoundingClientRect().height; h = Math.max(120, Math.min(tot - 120, Math.round(h))); info.style.flex = `0 0 ${h}px`; return h; };
  const under = () => rg.parentNode === document.querySelector('.obx-c-tasks');
  setIH(LS.get('obx_info_h', 0));
  const setBH = h => { const tot = document.querySelector('.obx-cols').getBoundingClientRect().height; h = Math.max(140, Math.min(tot - 160, Math.round(h))); LS.set('obx_info_hb', h); fitDock(); return h; };
  rg.addEventListener('pointerdown', e => {
    e.preventDefault(); rg.setPointerCapture(e.pointerId);
    const bot = document.body.classList.contains('obx-dock-bottom'), u = under() || bot, p0 = e.clientY, wasMin = info.classList.contains('min');
    const v0 = u ? (wasMin ? 0 : info.getBoundingClientRect().height) : today.getBoundingClientRect().height; let want = v0, raf = 0;
    document.body.classList.add('obx-resizing', 'obx-rs-y'); rg.classList.add('on');
    const fn0 = bot ? setBH : u ? setIH : setH, key = bot ? 'obx_info_hb' : u ? 'obx_info_h' : 'obx_today_h';
    // under a list, dragging the line all the way down drops task details to the bottom (folded); dragging it up opens it again
    const fn = v => { if (!u) return fn0(v); if (v < 70) { if (!info.classList.contains('min')) setInfoFold(true); return null; } if (info.classList.contains('min')) setInfoFold(false); return fn0(Math.max(140, v)); };
    const mv = ev => { want = u ? v0 - (ev.clientY - p0) : v0 + (ev.clientY - p0); if (!raf) raf = requestAnimationFrame(() => { raf = 0; fn(want); }); };
    const up = () => { cancelAnimationFrame(raf); const v = fn(want); rg.removeEventListener('pointermove', mv); rg.removeEventListener('pointerup', up); rg.removeEventListener('pointercancel', up); document.body.classList.remove('obx-resizing', 'obx-rs-y'); rg.classList.remove('on'); if (v != null) LS.set(key, v); };
    rg.addEventListener('pointermove', mv); rg.addEventListener('pointerup', up); rg.addEventListener('pointercancel', up);
  });
  cg.addEventListener('dblclick', () => { setW(0); LS.set('obx_team_w', 0); });
  rg.addEventListener('dblclick', () => { if (document.body.classList.contains('obx-dock-bottom')) { LS.set('obx_info_hb', 0); fitDock(); } else if (under()) { setIH(0); LS.set('obx_info_h', 0); } else { setH(0); LS.set('obx_today_h', 0); } });
  // the task page can be folded away (open by default)
  const h = info.querySelector('.obx-info-h');
  if (h && !byId('obx-info-fold')) { const b = document.createElement('button'); b.type = 'button'; b.id = 'obx-info-fold'; b.className = 'obx-info-fold'; b.title = 'Fold the task page'; b.innerHTML = '<i class="ti ti-chevron-down"></i>'; h.prepend(b); b.addEventListener('click', () => setInfoFold(!info.classList.contains('min'), true)); }
  setInfoFold(LS.get('obx_info_min', false));
}
// Task details lives under the Backlog in the This week column (drag the line above it to size it).
// The expand icon opens it as a full working page on the right, over the log card; a click on empty space puts it back.
function infoHome() { return !sheetMode() && !!document.querySelector('.obx-c-tasks'); }
function sideBox() {
  let sd = byId('obx-wide'); if (sd) return sd;
  const c = document.querySelector('.container'); if (!c) return null;
  sd = document.createElement('div'); sd.id = 'obx-wide'; sd.innerHTML = '<div id="obx-wide-in"></div>'; c.appendChild(sd); return sd;
}
// Where task details sits, Unity style: under This week, under Today's goals, across the bottom of both, or as a full page.
// Pick a spot from the small layout switch, or drag the Task details header and drop it on a spot.
const DOCKS = [{ k: 'week', t: 'Under This week' }, { k: 'goals', t: 'Small' }, { k: 'bottom', t: 'Small: across the bottom' }, { k: 'wide', t: 'Big: full page on the right' }];
function narrowCols() { return typeof MQ_TREE !== 'undefined' && MQ_TREE.matches; }   // stacked layout: task details stays in its own spot (or full page)
function docksNow() { return DOCKS.filter(d => d.k === (narrowCols() ? 'goals' : 'bottom') || d.k === 'wide'); }   // just two: small and big
function infoPlace() { return narrowCols() ? 'goals' : 'bottom'; }   // small: across the bottom, under every column
function layIcon(k) {
  const f = { week: '<rect x="2" y="8" width="6.5" height="4" rx=".6"/>', goals: '<rect x="9.5" y="8" width="6.5" height="4" rx=".6"/>', bottom: '<rect x="1.5" y="8.5" width="9.5" height="4" rx=".6"/>', wide: '<rect x="12" y="2" width="4" height="10" rx=".6"/>' }[k];
  const cols = k === 'bottom' ? '<rect x="1.5" y="1.5" width="4" height="6" rx=".7" class="o"/><rect x="6.5" y="1.5" width="4.5" height="6" rx=".7" class="o"/><rect x="12" y="1.5" width="4.5" height="11" rx=".7" class="o"/>' : k === 'wide' ? '<rect x="2.5" y="2.5" width="8" height="9" rx=".8" class="o"/>' : '<rect x="2.5" y="2.5" width="6" height="9" rx=".8" class="o"/><rect x="9.5" y="2.5" width="6" height="9" rx=".8" class="o"/>';
  return `<svg viewBox="0 0 18 14" width="18" height="14" aria-hidden="true">${cols}<g class="f">${f}</g></svg>`;
}
function setDock(k) {
  const info = byId('obx-info'); if (!info || !infoHome()) return;
  if (k === 'wide') { openSide(); return; }
  const wasWide = document.body.classList.contains('obx-side-on'), src = wasWide ? byId('obx-wide-in') : info, from = src && src.getBoundingClientRect();
  if (!wasWide && k === infoPlace()) return;
  LS.set('obx_info_place', k);
  if (wasWide) { try { const a = document.activeElement; if (a && byId('obx-wide').contains(a) && a.blur) a.blur(); } catch (e) {} document.body.classList.remove('obx-side-on'); }
  placeInfo(); glideInfo(from, info);
}
// across the bottom: the two columns stop short, task details fills the strip under both
// three columns drawn small, with the one this button stands for filled at the bottom
function colIcon(i) {
  const xs = [1.5, 6.75, 12];
  return `<svg viewBox="0 0 18 14" width="18" height="14" aria-hidden="true">${xs.map((x, j) => `<rect x="${x}" y="1.5" width="4.5" height="11" rx=".8" class="o${j === i ? ' me' : ''}"/>`).join('')}<rect x="${xs[i] + 0.9}" y="8" width="2.7" height="3.6" rx=".4" class="f"/></svg>`;
}
function spanCols() {
  return [['c1', '#obx-tree'], ['c2', '.obx-c-tasks'], ['c3', '.obx-c-team']].map(([k, q]) => { const el = document.querySelector(q); return el && el.parentNode === document.querySelector('.obx-cols') && getComputedStyle(el).display !== 'none' ? { k, el, r: el.getBoundingClientRect() } : null; }).filter(Boolean);
}
function spanOf() { const v = LS.get('obx_info_span', ['c1', 'c2']), o = ['c1', 'c2', 'c3']; return Array.isArray(v) && v.length ? o.filter(x => v.includes(x)) : ['c1', 'c2']; }
function toggleSpan(k) {
  const order = ['c1', 'c2', 'c3']; let sp = spanOf().slice();
  if (sp.includes(k)) {
    if (sp.length === 1) return;   // at least one column stays
    const i = order.indexOf(k), lo = order.indexOf(sp[0]), hi = order.indexOf(sp[sp.length - 1]);
    sp = i === lo ? order.slice(lo + 1, hi + 1) : i === hi ? order.slice(lo, hi) : order.slice(lo, i);   // a middle one cuts the stretch there
  } else { sp.push(k); const idx = sp.map(x => order.indexOf(x)); sp = order.slice(Math.min(...idx), Math.max(...idx) + 1); }   // always one unbroken stretch
  LS.set('obx_info_span', sp);
  const info = byId('obx-info'), from = info && info.getBoundingClientRect(); fitDock(); paintSpan(); glideInfo(from, info);
}
function paintSpan() { const xb = byId('obx-info-wide'); if (!xb) return; const dr = xb.querySelector('[data-drop]'), mn = byId('obx-info') && byId('obx-info').classList.contains('min'); if (dr) { dr.classList.toggle('on', !!mn); dr.title = mn ? 'Bring it back up' : 'Drop it to the bottom'; dr.innerHTML = mn ? '<i class="ti ti-chevrons-up"></i>' : '<i class="ti ti-chevrons-down"></i>'; } const sp = spanOf(), wide = document.body.classList.contains('obx-side-on'); xb.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', !wide && sp.includes(b.dataset.c))); const w = xb.querySelector('[data-lay="wide"]'); if (w) w.classList.toggle('on', wide); }
function fitDock() {
  const cols = document.querySelector('.obx-cols'), info = byId('obx-info'), tasks = document.querySelector('.obx-c-tasks'); if (!cols || !info || !tasks) return;
  if (!document.body.classList.contains('obx-dock-bottom')) { cols.style.removeProperty('--obx-bh'); cols.querySelectorAll(':scope > .obx-under').forEach(c => c.classList.remove('obx-under')); return; }
  const tot = cols.getBoundingClientRect().height, hh = (info.querySelector('.obx-info-h') || info).offsetHeight || 36;
  const h = info.classList.contains('min') ? hh : Math.max(140, Math.min(tot - 160, LS.get('obx_info_hb', 0) || Math.round(tot * 0.4)));
  cols.style.setProperty('--obx-bh', h + 'px');
  // width: the columns you picked with C1 / C2 / C3 (always one unbroken stretch)
  const cr = cols.getBoundingClientRect(), cs = spanCols(), sp = spanOf();
  const on = cs.filter(c => sp.includes(c.k)), l = on.length ? Math.min(...on.map(c => c.r.left)) : cr.left, r = on.length ? Math.max(...on.map(c => c.r.right)) : cr.right;
  cols.style.setProperty('--obx-bl', Math.round(l - cr.left) + 'px'); cols.style.setProperty('--obx-br', Math.round(cr.right - r) + 'px');
  ['c1', 'c2', 'c3'].forEach(k => { const c = cs.find(c => c.k === k); if (c) c.el.classList.toggle('obx-under', !!on.find(o => o.k === k) || (c.r.left >= l - 1 && c.r.right <= r + 1)); });
}
// drag the header: drop tiles appear over each spot, with a preview of where it lands
function dockDrag(h) {
  h.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('a, button, input, .obx-lay') || !infoHome()) return;
    const x0 = e.clientX, y0 = e.clientY; let on = false, hit = null, zones = [], ov = null;
    const build = () => {
      const cols = document.querySelector('.obx-cols'), tasks = document.querySelector('.obx-c-tasks'), team = document.querySelector('.obx-c-team'), c = document.querySelector('.container'), card = byId('obx-card');
      if (!cols || !tasks || !team) return;
      const tr = tasks.getBoundingClientRect(), mr = team.getBoundingClientRect(), cr = cols.getBoundingClientRect();
      const R = (l, t, r, b) => ({ left: l, top: t, width: r - l, height: b - t });
      const allow = docksNow().map(d => d.k);
      zones = [{ k: 'week', p: R(tr.left, tr.top + tr.height * 0.58, tr.right, cr.bottom) }, { k: 'goals', p: R(mr.left, mr.top + mr.height * 0.58, mr.right, cr.bottom) }, { k: 'bottom', p: R(tr.left, cr.bottom - cr.height * 0.36, mr.right, cr.bottom) }];
      if (c && card && getComputedStyle(c).display !== 'none') { const hr = c.querySelector('.header-row'), r = c.getBoundingClientRect(), top = hr ? hr.getBoundingClientRect().bottom + 24 : r.top; zones.push({ k: 'wide', p: R(r.left, Math.max(20, top), r.right, card.getBoundingClientRect().bottom) }); }
      zones = zones.filter(z => allow.includes(z.k));
      const tile = { week: [tr.left + tr.width / 2, tr.top + tr.height * 0.42], goals: [mr.left + mr.width / 2, mr.top + mr.height * 0.42], bottom: [(tr.left + mr.right) / 2, cr.bottom - 70] };
      ov = document.createElement('div'); ov.id = 'obx-dockov';
      ov.innerHTML = '<i class="pv"></i>' + zones.map(z => { const [cx, cy] = tile[z.k] || [z.p.left + z.p.width / 2, z.p.top + z.p.height / 2]; const d = DOCKS.find(d => d.k === z.k); return `<b class="tile" data-k="${z.k}" style="left:${Math.round(cx - 62)}px;top:${Math.round(cy - 30)}px">${layIcon(z.k)}<span>${d.t.replace('Across the bottom of both columns', 'Bottom, both columns')}</span></b>`; }).join('');
      document.body.appendChild(ov);
    };
    const mv = ev => {
      if (!on) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return; on = true; build(); document.body.classList.add('obx-docking'); }
      if (!ov) return;
      const t = document.elementFromPoint(ev.clientX, ev.clientY), tile = t && t.closest && t.closest('#obx-dockov .tile');
      const k = tile ? tile.dataset.k : null; if (k === hit) return; hit = k;
      ov.querySelectorAll('.tile').forEach(x => x.classList.toggle('on', x.dataset.k === k));
      const pv = ov.querySelector('.pv'), z = zones.find(z => z.k === k);
      if (z) { pv.style.cssText = `left:${z.p.left}px;top:${z.p.top}px;width:${z.p.width}px;height:${z.p.height}px`; pv.classList.add('on'); } else pv.classList.remove('on');
    };
    const up = () => {
      document.removeEventListener('pointermove', mv, true); document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true);
      if (ov) ov.remove(); document.body.classList.remove('obx-docking');
      if (on && hit) { const cur = document.body.classList.contains('obx-side-on') ? 'wide' : infoPlace(); if (hit !== cur) setDock(hit); }
      if (on) { h._noClick = Date.now(); }
    };
    document.addEventListener('pointermove', mv, true); document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
  });
}
function placeInfo() {
  const info = byId('obx-info'), rg = byId('obx-row-grip'), today = byId('obx-today'), tasks = document.querySelector('.obx-c-tasks'), list = byId('obx-list'); if (!info) return;
  if (!info._home) { info._home = document.createComment('obx-info'); info.parentNode.insertBefore(info._home, info); }
  if (document.body.classList.contains('obx-sheet')) return;
  const bc = document.body.classList, under = infoHome(), wide = under && bc.contains('obx-side-on'), place = infoPlace(), cols = document.querySelector('.obx-cols');
  document.body.classList.toggle('obx-infounder', under && place === 'week' && !wide);
  document.body.classList.toggle('obx-dock-bottom', under && place === 'bottom' && !wide);
  const keepMin = () => info.classList.toggle('min', !!LS.get('obx_info_min', false));
  if (wide) { sideBox(); const inn = byId('obx-wide-in'); if (inn && info.parentNode !== inn) { info.classList.remove('min'); inn.appendChild(info); } fitSide(); }
  else if (under && place === 'week' && tasks && list) { if (info.parentNode !== tasks) { tasks.appendChild(info); keepMin(); } if (rg && rg.parentNode !== tasks) list.after(rg); }
  else if (under && place === 'bottom' && cols) { if (info.parentNode !== cols) { cols.appendChild(info); keepMin(); } if (rg && rg.nextElementSibling !== info) info.before(rg); }
  else if (info._home.parentNode && info.parentNode !== info._home.parentNode) { info._home.parentNode.insertBefore(info, info._home); keepMin(); if (rg && today) today.after(rg); }
  if (!wide && under && place !== 'goals') info.style.flex = place === 'week' && LS.get('obx_info_h', 0) ? `0 0 ${LS.get('obx_info_h', 0)}px` : '';
  if (!wide && place === 'goals') info.style.flex = '';
  if (rg) rg.hidden = wide || (info.classList.contains('min') && !(under && place !== 'goals'));   // folded under a list, the line stays so you can drag it back up
  if (today) today.classList.toggle('grow', (under && place !== 'goals') || info.classList.contains('min'));
  fitDock();
  const h = info.querySelector('.obx-info-h');
  let xb = byId('obx-info-wide');
  if (h && !xb) {
    xb = document.createElement('div'); xb.id = 'obx-info-wide'; xb.className = 'obx-lay';
    xb.innerHTML = '<button type="button" class="obx-pages' + (PG.on ? ' on' : '') + '" data-pages="1" title="A4 pages: show where each page ends when exported"><i class="ti ti-file-text"></i></button><button type="button" class="obx-exp" data-exp="1" title="Export this page"><i class="ti ti-file-export"></i></button><button type="button" class="obx-drop" data-drop="1" title="Drop it to the bottom"><i class="ti ti-chevrons-down"></i></button><span class="obx-span">' + ['c1', 'c2', 'c3'].map((c, i) => `<button type="button" data-c="${c}" title="Under ${['All tasks', 'This week', "Today's goals"][i]}">${colIcon(i)}</button>`).join('') + '</span><button type="button" data-lay="wide" class="obx-big" title="Big: full page on the right">' + layIcon('wide') + '</button>';
    xb.addEventListener('click', e => { if (e.target.closest('[data-pages]')) { togglePages(); return; } if (e.target.closest('[data-exp]')) { openExport(); return; } if (e.target.closest('[data-drop]')) { if (document.body.classList.contains('obx-side-on')) closeSide(); const i = byId('obx-info'); setInfoFold(!(i && i.classList.contains('min')), true); paintSpan(); const ic = xb.querySelector('[data-drop] i'); if (ic) ic.animate([{ transform: 'translateY(' + (i && i.classList.contains('min') ? '-4px' : '4px') + ')', opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }); return; } const c = e.target.closest('[data-c]'); if (c) { if (document.body.classList.contains('obx-side-on')) { closeSide(); return; } toggleSpan(c.dataset.c); return; } const b = e.target.closest('[data-lay]'); if (b) document.body.classList.contains('obx-side-on') ? closeSide() : openSide(); });
    const op = byId('obx-info-open'); op ? op.before(xb) : h.appendChild(xb);
  }
  if (xb) { xb.hidden = !under; const sp = xb.querySelector('.obx-span'); if (sp) sp.hidden = narrowCols(); paintSpan(); }
  if (info._where !== info.parentNode) { info._where = info.parentNode; const bx = typeof docBox === 'function' && docBox(); if (bx) bx.style.width = ''; if (typeof DOC !== 'undefined') DOC.dsig = ''; }   // moved: measure the page width again
  paintDecor();
}
// the box glides from where it is to where it goes, so you can see it move
function glideInfo(from, el) {
  ['obx-wide-in', 'obx-info'].forEach(i => { const x = byId(i); if (x && x.getAnimations) x.getAnimations().forEach(a => { if (a.effect && a.effect.getKeyframes && String(a.effect.getKeyframes()[0].transform || '').startsWith('translate')) a.cancel(); }); });   // fast toggling: drop the glide still running
  if (!from || !el || !el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = el.getBoundingClientRect(); if (!to.width || !to.height) return;
  el.animate([{ transformOrigin: 'top left', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.6 },
    { transformOrigin: 'top left', transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' }).onfinish = () => { if (typeof DOC !== 'undefined') DOC.dsig = ''; paintDecor(); };   // redraw the page outline at full size once the glide ends
}
// One smooth change of layout: the browser photographs the screen before and after, then the tasks panel and the page
// glide and resize between the two (instead of jumping while their insides reflow). Returns false where it isn't supported.
function morph(update, done, noInfo) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const named = [['obx-col', 'obxcol'], ['obx-info', noInfo ? '' : 'obxinfo']].filter(([i, n]) => n).map(([i, n]) => [byId(i), n]).filter(([e]) => e);
  named.forEach(([e, n]) => { e.style.viewTransitionName = n; });
  document.body.classList.add('obx-vt');   // no see-through glass while the pictures are taken: it would bake a blurred copy of the log into the page
  try { const t = document.startViewTransition(() => { update(); }); t.finished.finally(() => { named.forEach(([e]) => { e.style.viewTransitionName = ''; }); document.body.classList.remove('obx-vt'); if (done) done(); }); }
  catch (e) { named.forEach(([x]) => { x.style.viewTransitionName = ''; }); document.body.classList.remove('obx-vt'); update(); }
  return true;
}
const logsOff = () => document.body.classList.contains('obx-open') && document.body.classList.contains('obx-logs-off');
const relayout = () => { try { window.__obxSyncFull && window.__obxSyncFull(); window.__obxPin && window.__obxPin(); } catch (e) {} placeInfo(); fitSide(); };
function openSide() {
  if (!infoHome() || document.body.classList.contains('obx-side-on')) return;
  if (document.body.classList.contains('obx-open') && !document.body.classList.contains('obx-logs-off') && window.__obxSwap && innerWidth >= 1220) { window.__obxSwap(true); return; }   // the page takes the log's place
  if (logsOff()) {   // tasks filling the screen: the page comes in from the right edge, the way the log does, and the panel makes room
    const slide = () => [[byId('obx-wide-in'), 'obxpage']].filter(([e]) => e);   // the clock row is just uncovered as the panel narrows
    if (morph(() => { document.body.classList.add('obx-side-on'); LS.set('obx_side_on', true); relayout(); slide().forEach(([e, n]) => { e.style.viewTransitionName = n; }); }, () => slide().forEach(([e]) => { e.style.viewTransitionName = ''; }), true)) return;
  }
  const info = byId('obx-info'), from = info && info.getBoundingClientRect();
  document.body.classList.add('obx-side-on'); LS.set('obx_side_on', true); placeInfo(); glideInfo(from, byId('obx-wide-in'));
}
function closeSide() {
  if (!document.body.classList.contains('obx-side-on')) return;
  if (logsOff()) {   // the page leaves to the right edge, the way the log does
    try { const a = document.activeElement; if (a && byId('obx-wide') && byId('obx-wide').contains(a) && a.blur) a.blur(); } catch (e) {}
    const sl = [[byId('obx-wide-in'), 'obxpage']].filter(([e]) => e);
    sl.forEach(([e, n]) => { e.style.viewTransitionName = n; });
    if (morph(() => { sl.forEach(([e]) => { e.style.viewTransitionName = ''; }); document.body.classList.add('obx-keepclock'); document.body.classList.remove('obx-side-on'); LS.set('obx_side_on', false); relayout(); }, () => document.body.classList.remove('obx-keepclock'), true)) return;   // the clock stays put and the growing panel covers it
    sl.forEach(([e]) => { e.style.viewTransitionName = ''; });
  }
  try { const a = document.activeElement; if (a && byId('obx-wide') && byId('obx-wide').contains(a) && a.blur) a.blur(); } catch (e) {}
  const inn = byId('obx-wide-in'), from = inn && inn.getBoundingClientRect();
  document.body.classList.remove('obx-side-on'); LS.set('obx_side_on', false); placeInfo(); glideInfo(from, byId('obx-info'));
}
// the full page starts under the clock row and ends level with the tasks card
// a notification card gets its own room under the page card instead of covering it
function ntfRoom(inn) { return 0; const b = byId('obx-ntf'); if (!b || !inn || !b.querySelector('.ntf:not(.hid)')) return 0; const r = inn.getBoundingClientRect(), bl = innerWidth - b.offsetWidth - (parseFloat(getComputedStyle(b).right) || 20); if (bl > r.right) return 0; return b.offsetHeight + (parseFloat(getComputedStyle(b).bottom) || 20) + 12; }
function fitSide() {
  if (document.documentElement.classList.contains('obx-fixedpage')) { if (document.body.scrollTop) document.body.scrollTop = 0; if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0; }   // a page nudged by a focus or jump made the measure short: put it back first
  const card = byId('obx-card'), sd = byId('obx-wide'), inn = byId('obx-wide-in'), c = document.querySelector('.container'); if (!card || !sd || !inn || !c) return;
  // measured on screen: the clock is pinned, so its offsetTop drifts with scrolling and can't be trusted
  const hr = c.querySelector('.header-row'), cr = c.getBoundingClientRect(), hb = hr ? hr.getBoundingClientRect().bottom - cr.top : 0;
  if (!c.scrollTop || !sd.style.top) sd.style.top = (hr ? Math.round(hb + c.scrollTop + 24) : 20) + 'px';
  if (hr && document.documentElement.classList.contains('obx-fixedpage')) inn.style.top = Math.round(hb + 24) + 'px';
  // tasks panel closed (or still sliding): the page runs to the bottom of the screen instead of shrinking to a closed card
  const kr = card.getBoundingClientRect(), cardOk = document.body.classList.contains('obx-open') && kr.height > 200 && kr.bottom > 300 && kr.right > 0 && kr.left < innerWidth;
  const top0 = sd.getBoundingClientRect().top, bg = botGap(), bottom = Math.min(innerHeight - bg, cardOk ? kr.bottom : innerHeight - bg, innerHeight - ntfRoom(inn)); inn.style.height = Math.max(240, Math.round(bottom - Math.max(parseFloat(inn.style.top) || 20, top0))) + 'px';   // measured from the untransformed holder, so a running glide can't skew it
}
// The page itself never scrolls (on a computer): the log card scrolls on its own and the tasks card stays put,
// so dragging near the bottom can't drag the whole page down. To undo: LS obx_fixed_page = false.
function initFixedPage() {
  const c = document.querySelector('.container'), col = byId('obx-col'); if (!c || !col) return;
  const mq = window.matchMedia('(min-width: 1220px)');
  const on = () => mq.matches && LS.get('obx_fixed_page', true) !== false;
  const pin = () => {
    document.documentElement.classList.toggle('obx-fixedpage', on());
    if (!on() || !document.body.classList.contains('obx-open') || document.body.classList.contains('obx-full')) { col.style.left = col.style.right = col.style.top = col.style.height = ''; return; }   // log hidden: the panel places itself
    const r = c.getBoundingClientRect(), hr = c.querySelector('.header-row'), top = Math.round(hr ? hr.getBoundingClientRect().top : r.top + 20);   // where the clock sits on screen (it is pinned, so scrolling never moves this)   // top edge level with the clock
    // timeline open: the page scrolls and the panel rides inside the page (placed against the page box, not the screen)
    const tl = document.body.classList.contains('obx-tl-on'), ox = tl ? r.left : 0, oy = tl ? r.top : 0, top2 = top - oy;
    col.style.top = top2 + 'px'; col.style.height = Math.max(300, innerHeight - (tl ? top2 : top) - (tl ? 20 : botGap())) + 'px';
    if (document.body.classList.contains('obx-right')) { col.style.right = 'auto'; col.style.left = Math.round(r.right + 24 - ox) + 'px'; }
    else { col.style.left = 'auto'; col.style.right = Math.round((tl ? r.width : innerWidth - r.left) + 24) + 'px'; }
  };
  window.__obxPin = pin;
  let t = 0; const follow = () => { const end = performance.now() + 600; cancelAnimationFrame(t); const step = () => { pin(); if (performance.now() < end) t = requestAnimationFrame(step); }; step(); };   // rides along while the log card slides over
  // everything under the clock scrolls in its own box; the clock row sits above it and never moves
  let ls = byId('obx-logscroll'), hr = c.querySelector(':scope > .header-row');
  if (!ls && hr) { ls = document.createElement('div'); ls.id = 'obx-logscroll'; hr.after(ls); [...c.children].forEach(k => { if (k !== hr && k !== ls && k.id !== 'obx-col' && k.id !== 'obx-wide' && k.tagName !== 'SCRIPT') ls.appendChild(k); }); }
  pin(); if (document.documentElement.classList.contains('obx-fixedpage') && ls) { const y = window.scrollY; if (y) { window.scrollTo(0, 0); ls.scrollTop = y; } }
  window.addEventListener('resize', pin); mq.addEventListener && mq.addEventListener('change', follow);
  new MutationObserver(follow).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  c.addEventListener('transitionend', pin);
}
function initSide() {
  placeInfo();
  if (initSide._on) return; initSide._on = 1;
  window.addEventListener('resize', () => { if (!infoHome()) document.body.classList.remove('obx-side-on'); placeInfo(); });
  { let r = 0; document.addEventListener('scroll', () => { if (!r && document.body.classList.contains('obx-side-on')) r = requestAnimationFrame(() => { r = 0; fitSide(); }); }, { passive: true, capture: true }); }
  initFixedPage();
  // opening or closing the tasks panel, the log or the timeline: the full page measures itself again once things settle
  { let t1 = 0, t2 = 0; let lastK = ''; new MutationObserver(() => { const bc = document.body.classList; if (!bc.contains('obx-side-on')) { lastK = ''; return; } const k = [bc.contains('obx-open'), bc.contains('obx-logs-off')].join(); cancelAnimationFrame(t1); clearTimeout(t2); t1 = requestAnimationFrame(() => { if (k !== lastK) { lastK = k; placeInfo(); } else fitSide(); }); t2 = setTimeout(fitSide, 650); }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); }
  // the full page stays open until you close it yourself (its tab, or its own button); a click on empty space no longer closes it
  if (LS.get('obx_side_on', false)) setTimeout(() => { if (infoHome()) openSide(); }, 300);
}
function setInfoFold(min, anim) { const info = byId('obx-info'), rg = byId('obx-row-grip'), today = byId('obx-today'); if (!info) return; if (document.body.classList.contains('obx-side-on')) min = false;   // the full page never folds const h0 = anim ? info.getBoundingClientRect().height : 0; info.classList.toggle('min', !!min); const lst = document.body.classList.contains('obx-infounder') || document.body.classList.contains('obx-dock-bottom'); if (rg) rg.hidden = !!min && !lst; if (today) today.classList.toggle('grow', !!min || lst); LS.set('obx_info_min', !!min); fitDock(); if (typeof paintSpan === 'function') paintSpan(); const b = byId('obx-info-fold'); if (b) b.title = min ? 'Open the task page' : 'Fold the task page';
  if (anim && h0) { const h1 = info.getBoundingClientRect().height; if (Math.abs(h1 - h0) > 4) {   // drop / bring up: slide the height, the body fades
    const body = byId('obx-info-body'), ease = 'cubic-bezier(.2,.8,.2,1)', ms = 320;
    if (info._foldA) info._foldA.cancel(); info.style.overflow = 'hidden';
    info._foldA = info.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: ms, easing: ease });
    info._foldA.onfinish = info._foldA.oncancel = () => { info.style.overflow = ''; info._foldA = null; fitDock(); };
    if (body && !min) body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: ms, easing: ease });
  } } }


// ---- Blocked always says who unblocks it and what will. Asked wherever a task is set to Blocked. --------
function openBlockForm(t, status, anchor, kindKey) {
  closeBlockForm();
  const id = t.id, me = canonical(st.me), owner = canonical(ownerOf(t) || st.me);
  let who = (t.block && (t.block || {}).by) || '', kind = kindKey || (BLOCK_TYPES[status] ? blockKind(Object.assign({}, t, { status })) : 'waiting');
  const ppl = (st.people || []).filter(p => canonical(p.email) !== me && canonical(p.email) !== owner);   // who it waits on: anyone on the team but you and the task's owner (a task can't wait on the person it blocks)
  const m = document.createElement('div'); m.id = 'obx-bform';
  m.innerHTML = `<div class="h"><i class="ti ti-hand-stop"></i><span>Blocked: ${esc(t.name)}</span></div>
    <div class="l">What kind</div><div class="kinds">${BLOCK_KINDS.map(x => `<button type="button" data-k="${x.k}" title="${esc(x.hint)}"${x.k === kind ? ' class="on"' : ''}><i class="ti ${MENU_IC[x.k]}"></i>${esc(x.label)}</button>`).join('')}</div>
    <div class="l">Who can unblock it</div><div class="ppl">${ppl.map(p => `<button type="button" data-who="${esc(p.email)}" title="${esc(nameOf(p.email))}"${canonical(who) === canonical(p.email) ? ' class="on"' : ''}>${avatarHTML(p.email, 'sm')}<span>${esc(String(nameOf(p.email)).split(/\s+/)[0])}</span></button>`).join('')}</div>
    <div class="l">How to unblock it <em class="req">required</em></div><input type="text" class="why" maxlength="1500" placeholder="e.g. Rakan sends the Q1 numbers" value="${esc((t.block && (t.block || {}).why) || '')}">
    <div class="f"><button type="button" class="x" data-a="cancel">Cancel</button><button type="button" class="go" data-a="save" disabled><i class="ti ti-check"></i>Block it</button></div>`;
  document.body.appendChild(m);
  const a = (anchor && anchor.isConnected ? anchor : st.rows.get(id)) || null, r = a ? a.getBoundingClientRect() : { left: innerWidth / 2 - 150, bottom: innerHeight / 3, top: innerHeight / 3 };
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (r.bottom + 6 + m.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - 6 - m.offsetHeight) : r.bottom + 6) + 'px';
  const inp = m.querySelector('.why'), go = m.querySelector('.go');
  const ok = () => { go.disabled = !(who && canonical(who) !== owner && inp.value.trim().length >= 5); };
  m.addEventListener('click', e => {
    const k = e.target.closest('[data-k]'); if (k) { kind = k.dataset.k; m.querySelectorAll('[data-k]').forEach(x => x.classList.toggle('on', x === k)); return; }
    const p = e.target.closest('[data-who]'); if (p) { who = p.dataset.who; m.querySelectorAll('[data-who]').forEach(x => x.classList.toggle('on', x === p)); ok(); if (!inp.value.trim()) inp.focus(); return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'cancel') { closeBlockForm(); scheduleRender(); return; }
    if (b.dataset.a === 'save' && !go.disabled) save();
  });
  inp.addEventListener('input', ok);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !go.disabled) save(); if (e.key === 'Escape') { closeBlockForm(); scheduleRender(); } });
  const save = () => {
    const tt = find(id); if (!tt) { closeBlockForm(); return; }
    const has = (tt.assigneeEmails || []).some(e => canonical(e) === canonical(who));
    const kd = BLOCK_KINDS.find(x => x.k === kind) || BLOCK_KINDS[4];
    const prev = bucket(tt.status) !== 'blocked' ? tt.status : ((tt.block && tt.block.prev) || 'ACTIVE');   // solving it later puts it back here
    const f = { status: kd.status, open: true, closedDay: '', block: { by: canonical(who), why: inp.value.trim().slice(0, 1500), owner, from: me, day: todayStr(), added: !has, kind: kd.k, prev }, solved: null }, dirty = ['status'];
    if (!has) { const em = [...(tt.assigneeEmails || []), canonical(who)].slice(0, 6); f.assigneeEmails = em; f.assigneeNames = em.map(nameOf); dirty.push('assignee'); }
    closeBlockForm();
    if (typeof haptic === 'function') haptic(12);
    write(id, f, dirty);
    try { tone('block'); } catch (e) {} addComment(id, f.block.why, 'block', { blocker: kd.k === 'waiting' ? 'WAITING' : 'NEEDS ' + kd.label.toUpperCase(), on: nameOf(who), toAlso: [who] });
    if (st.plan && st.plan.blk && st.plan.blk[id]) { st.plan.blk[id] = { who: canonical(who), why: f.block.why }; savePlan(); }
    scheduleRender(); renderToday();
  };
  ok(); setTimeout(() => { (who ? inp : m.querySelector('[data-who]') || inp).focus(); document.addEventListener('pointerdown', _bfOutside, true); }, 0);
}
function _bfOutside(e) { if (!e.target.closest('#obx-bform')) { closeBlockForm(); scheduleRender(); } }
// Solving a blocker: a short note on what fixed it. It goes into the task's comments (and on to Notion), then the task moves on.
// Today: the note under a blocker (how to unblock it) and under a task solved today (how it was solved)
// a solved badge opens the note on how it was solved, under the row; closed by default
const SOLOPEN = new Set();
function solNote(t, k) {
  if (!SOLOPEN.has(t.id) || k === 'unblock' || k === 'blocked' || !(t.solved && t.solved.text && t.solved.day === todayStr())) return '';
  return `<li class="obx-solnote" data-sol="${esc(t.id)}"><span class="tx">${esc(t.solved.text)}</span><em>${esc(String(nameOf(t.solved.by)).split(/\s+/)[0])}</em></li>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#obx-people .obx-solved'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const li = b.closest('li[data-id]'), id = li && li.dataset.id; if (!id) return;
  // open the task's page and jump to the message that solved it
  try { selectTask(id); } catch (x) {}
  let n = 0; const look = () => { n++;
    const list = (typeof CM !== 'undefined' && CM.id === id && Array.isArray(CM.list)) ? CM.list : null;
    if (!list) { if (n < 60) setTimeout(look, 50); return; }
    const c = [...list].reverse().find(x => x.kind === 'unblock' || /^\s*(✅\s*)?solved\b/i.test(String(x.text || '')));
    if (c) cmGo(id, c.id); else if (n < 60) setTimeout(look, 50); };
  look();
}, true);
function blkNote(t, k) {
  if (k === 'unblock' || k === 'blocked' || (t && t.review && bucket(t.status) === 'todo')) return '';   // in review: not solved until the owner approves
  if (t.solved && t.solved.text && t.solved.day === todayStr() && bucket(t.status) !== 'blocked') return `<span class="obx-solved${SOLOPEN.has(t.id) ? ' on' : ''}" title="How it was solved">${avatarHTML(t.solved.by, 'obx-solav')}SOLVED</span>`;   // just the badge; press it to open the note under the row
  return '';
}
const blkSig = ts => ts.map(t => (t.block ? (t.block || {}).why : '') + '/' + (t.solved ? t.solved.text + t.solved.day : '')).join('|');
function openSolveForm(t, status, anchor, also, opt) {
  const rv = !!(opt && opt.review);
  also = (also || []).filter(x => { const o = find(x); return o && hasBlock(o) && bucket(o.status) === 'blocked'; });
  closeBlockForm();
  const id = t.id, kindL = blockLabel(t), byN = nameOf((t.block || {}).by);
  const m = document.createElement('div'); m.id = 'obx-bform'; m.className = 'solve';
  m.innerHTML = rv ? `<div class="h"><i class="ti ti-eye-check"></i><span>Ready for review: ${esc(t.name)}</span></div>
    <div class="was"><b>${esc(kindL)}</b> · ${esc(byN)}${(t.block || {}).why ? ' · ' + esc((t.block || {}).why) : ''}</div>
    <div class="l">What did you do? <em class="req">required</em> <em class="back">goes back to ${esc(nameOf(ownerOf(t)))} to review</em></div><textarea class="why" rows="3" maxlength="1500" placeholder="e.g. Forwarded all 6 Sony mails to the studio inbox"></textarea>
    <div class="f"><button type="button" class="x" data-a="cancel">Cancel</button><button type="button" class="go" data-a="save" disabled><i class="ti ti-eye-check"></i>Ready for review</button></div>` : `<div class="h"><i class="ti ti-circle-check"></i><span>Solve: ${esc(t.name)}${also.length ? ` <em>+${also.length} more with the same ask</em>` : ''}</span></div>
    <div class="was"><b>${esc(kindL)}</b> · ${esc(byN)}${(t.block || {}).why ? ' · ' + esc((t.block || {}).why) : ''}</div>
    <div class="l">How was it solved? <em class="req">required</em> <em class="back">goes back to ${esc(LABEL[bucket(status)] || status)}</em></div><textarea class="why" rows="3" maxlength="1500" placeholder="e.g. Rakan sent the Q1 numbers, all checked"></textarea>
    <div class="f"><button type="button" class="x" data-a="cancel">Cancel</button><button type="button" class="go" data-a="save" disabled><i class="ti ti-check"></i>Solved</button></div>`;
  document.body.appendChild(m);
  const a = (anchor && anchor.isConnected ? anchor : st.rows.get(id)) || null, r = a ? a.getBoundingClientRect() : { left: innerWidth / 2 - 150, bottom: innerHeight / 3, top: innerHeight / 3 };
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (r.bottom + 6 + m.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - 6 - m.offsetHeight) : r.bottom + 6) + 'px';
  const inp = m.querySelector('.why'), go = m.querySelector('.go');
  inp.addEventListener('input', () => { go.disabled = inp.value.trim().length < 5; });
  const save = () => {
    const tt = find(id), note = inp.value.trim(); if (!tt || note.length < 5) return;
    addComment(id, note, 'unblock', { blocker: kindL, on: byN });
    const why = (tt.block && (tt.block || {}).why) || '';
    st._solvedNote = { text: note.slice(0, 600), why, by: canonical(st.me), day: todayStr(), kind: kindL, on: byN };   // shown in Today for the rest of the day
    closeBlockForm(); setStatus(tt, status, el0(), true); st._solvedNote = null;
    if (rv) { write(id, { review: { by: canonical(st.me), day: todayStr(), at: Date.now() } }, [], true); toast('Sent back to ' + nameOf(ownerOf(tt)) + ' for review.'); }
    also.forEach(x => { const o = find(x); if (!o || !hasBlock(o) || bucket(o.status) !== 'blocked') return; addComment(x, note, 'unblock', { blocker: blockLabel(o), on: nameOf((o.block || {}).by) });
      st._solvedNote = { text: note.slice(0, 600), why: (o.block || {}).why || '', by: canonical(st.me), day: todayStr(), kind: blockLabel(o), on: nameOf((o.block || {}).by) };
      setStatus(o, o.block.prev && bucket(o.block.prev) !== 'blocked' ? o.block.prev : 'ACTIVE', null, true); st._solvedNote = null; });
    renderToday();
  };
  const el0 = () => (anchor && anchor.isConnected ? anchor : null);
  m.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; if (b.dataset.a === 'cancel') { closeBlockForm(); scheduleRender(); } else if (!go.disabled) save(); });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !go.disabled) { e.preventDefault(); save(); } if (e.key === 'Escape') { closeBlockForm(); scheduleRender(); } });
  setTimeout(() => { inp.focus(); document.addEventListener('pointerdown', _bfOutside, true); }, 0);
}
// ---------- Comments (live layer first, then Notion) ----------
const CM = { id: '', unsub: null, list: [], pulled: new Map() };
// one place to change a comment (used by undo / redo too): updates the screen first, then the database
// ---- read receipts: one grey tick = sent; two blue ticks = someone else actually had it on their screen ----
const cmKey = e => canonical(e || '').replace(/\./g, ',');
function cmReaders(c) { const me = cmKey(st.me); return Object.keys((c && c.readBy) || {}).filter(k => k !== me && k !== cmKey(c.by)); }
function cmReadTick(c) {
  const r = cmReaders(c); if (!r.length) return '<i class="ti ti-check rd" title="Sent"></i>';
  return `<i class="ti ti-checks rd on" title="Read by ${esc(r.map(k => String(nameOf(k.replace(/,/g, '.')) || k).split(' ')[0]).join(', '))}"></i>`;
}
const CMR = { io: null, q: new Set(), t: 0, seen: new Set() };
function cmWatchRead() {
  const box = byId('obx-cmts'), l = box && box.querySelector('.obx-cmts-l'); if (!l) return;
  if (!CMR.io) CMR.io = new IntersectionObserver(ents => ents.forEach(en => {
    const el = en.target, id = el.dataset.cid; if (!id) return;
    if (en.isIntersecting && en.intersectionRatio >= 0.6) { el._rt = setTimeout(() => { if (document.hidden || box.classList.contains('min')) return; cmMarkRead(id); }, 700); }
    else clearTimeout(el._rt);
  }), { root: l, threshold: [0, 0.6] });
  const me = cmKey(st.me);
  l.querySelectorAll('.obx-cm[data-cid]').forEach(el => { const c = CM.list.find(x => x.id === el.dataset.cid);
    if (!c || c._pending || c.deleted || cmKey(c.by) === me || (c.readBy && c.readBy[me]) || CMR.seen.has(c.id) || el._rw) return;
    el._rw = 1; CMR.io.observe(el); });
}
function cmMarkRead(id) {
  if (CMR.seen.has(id)) return; CMR.seen.add(id); CMR.q.add(id);
  clearTimeout(CMR.t); CMR.t = setTimeout(() => { const me = cmKey(st.me), ids = [...CMR.q]; CMR.q.clear();
    ids.forEach(cid => updateDoc(doc(db, 'comments', cid), { ['readBy.' + me]: serverTimestamp() }).catch(() => { CMR.seen.delete(cid); })); }, 400);   // one small write per message, once per person
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) try { cmWatchRead(); } catch (e) {} });
// ---- links to one message: ?t=<task>&cm=<message> opens the task, its comments, scrolls to the message and highlights it ----
function cmLink(c) { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('t', c.taskId || CM.id); u.searchParams.set('cm', c.id); return u.toString(); }
function cmGo(tid, cid, n = 0) {
  const t = find(tid); if (!t) { if (n < 40) return setTimeout(() => cmGo(tid, cid, n + 1), 400); toast('That message\'s task is not on this page.'); return; }
  if (!document.body.classList.contains('obx-open')) { const tab = byId('obx-tab'); if (tab) tab.click(); }
  selectTask(tid); try { revealInTree(tid, true); } catch (e) {}
  const tok = (window.__hlTok = (window.__hlTok || 0) + 1); window.__hl = { cid, at: 0 };   // the newest jump wins; older ones stop
  const look = k => { if (tok !== window.__hlTok) return; const box = byId('obx-cmts'), el = box && box.querySelector(`.obx-cm[data-cid="${CSS.escape(cid)}"]`);
    if (!el) { if (k < 60) return setTimeout(() => look(k + 1), k < 20 ? 40 : 250); toast('That message was deleted or is not loaded.'); return; }
    if (box.classList.contains('min')) { const f = box.querySelector('.cmfold'); if (f) f.click(); }
    setTimeout(() => { const lst = el.closest('.obx-cmts-l'); if (lst) { const d = el.getBoundingClientRect().top - lst.getBoundingClientRect().top - (lst.clientHeight - el.offsetHeight) / 2; lst.scrollTo({ top: lst.scrollTop + d, behavior: 'smooth' }); } /* scroll only the message list, never the page */ document.querySelectorAll('.obx-cm.cm-hl').forEach(x => x !== el && x.classList.remove('cm-hl')); el.classList.remove('cm-hl'); void el.offsetWidth; el.classList.add('cm-hl'); window.__hl = { cid, at: Date.now() }; setTimeout(() => { if (window.__hl && window.__hl.cid === cid) { const e2 = document.querySelector(`.obx-cm[data-cid="${CSS.escape(cid)}"]`); if (e2) e2.classList.remove('cm-hl'); } }, 2400); }, 0); };
  look(0);
}
(() => { const q = new URLSearchParams(location.search), t = q.get('t'), cid = q.get('cm');
  if (t && cid) { const u = new URL(location.href); u.searchParams.delete('t'); u.searchParams.delete('cm'); history.replaceState(null, '', u.toString()); setTimeout(() => cmGo(t, cid), 1200); } })();
// a message link clicked inside the site opens in place (no reload)
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href], .lchip[data-h]'); if (!a) return;
  let u; try { u = new URL(a.getAttribute('href') || a.dataset.h, location.href); } catch (er) { return; }
  if (u.origin === location.origin && u.pathname === location.pathname && u.searchParams.get('t') && u.searchParams.get('cm')) { e.preventDefault(); e.stopPropagation(); cmGo(u.searchParams.get('t'), u.searchParams.get('cm')); } }, true);
// a comment's text with everyone's checklist ticks applied
function cmEff(c) {
  const t = String((c && c.text) || ''), k = c && c.ticks; if (!k || !Object.keys(k).length) return t;
  return t.split('\n').map((l, i) => (i in k) && /\[( |x|X)\]/.test(l) ? l.replace(/\[( |x|X)\]/, k[i] ? '[x]' : '[ ]') : l).join('\n');
}
function cmWrite(id, fields) {
  const c = CM.list.find(x => x.id === id); if (c) { Object.assign(c, fields.deleted === false ? { deleted: false } : {}, fields.deleted ? { deleted: true } : {}, 'text' in fields ? { text: fields.text } : {}); paintComments(); }
  return updateDoc(doc(db, 'comments', id), fields).catch(err => toast('Not saved: ' + (err.code === 'permission-denied' ? 'not allowed' : (err.code || err.message))));
}
async function addComment(taskId, text, kind, extra) {
  text = String(text || '').trim(); if (!text) return;
  const pw = extra && extra.pollId && POLL.map.get(extra.pollId);   // a new decision tags the people picked to decide
  const also = [...((extra && extra.toAlso) || []), ...((pw && pw.who) || [])]; if (extra) delete extra.toAlso;
  const to = (kind === 'block' || kind === 'unblock') ? blockPair(taskId, also) : cmRecipients(taskId, text, also);
  const d = { taskId, text: text.slice(0, 4000), kind: kind || 'comment', by: canonical(st.me), byName: nameOf(st.me) || '', at: serverTimestamp(), dirty: true, source: 'panel', ...(extra || {}), to, toDay: to.map(e => e + '|' + todayStr()) };
  CM.list.push({ id: 'tmp' + Date.now(), ...d, at: { seconds: Date.now() / 1000 }, _pending: true }); if (CM.id === taskId) paintComments();
  try { const ref = await addDoc(collection(db, 'comments'), d);
    if (!kind || kind === 'comment') { const cid = ref.id, txt = d.text; record({ label: 'Comment sent', undo: () => cmWrite(cid, { deleted: true, text: '', deletedAt: serverTimestamp(), deletedBy: canonical(st.me) }), redo: () => cmWrite(cid, { deleted: false, text: txt }) }); }
  } catch (e) { toast('Comment not saved: ' + (e.code === 'permission-denied' ? 'not allowed' : (e.code || e.message)) + '. Try again.'); CM.list = CM.list.filter(x => !x._pending); paintComments(); }
}
function watchComments(t) {
  if (!t) { if (CM.unsub) CM.unsub(); CM.unsub = null; CM.id = ''; CM.list = []; return; }
  if (CM.id !== t.id) {
    if (CM.unsub) CM.unsub(); CM.id = t.id; CM.list = [];
    try { CM.unsub = onSnapshot(query(collection(db, 'comments'), where('taskId', '==', t.id)), snap => { if (CM.id !== t.id) return; CM.list = snap.docs.map(d => ({ id: d.id, ...d.data() })); paintComments(); }, e => console.warn('comments', e)); } 
    catch (e) {}
    try { if (POLL.unsub) POLL.unsub(); POLL.task = t.id; POLL.map.clear(); POLL.unsub = onSnapshot(query(collection(db, 'polls'), where('taskId', '==', t.id)), snap => { if (POLL.task !== t.id) return; POLL.map.clear(); snap.docs.forEach(d => POLL.map.set(d.id, { id: d.id, ...d.data() })); paintPolls(); }, e => console.warn('polls', e)); } catch (e) { console.warn(e); }
  }
  // comments written in Notion come in when the task is opened (at most once a minute)
  const nid = t.notionId || (/^local_/.test(t.id) ? '' : t.id), last = CM.pulled.get(t.id) || 0;
  if (nid && notionDay() && Date.now() - last > 60000) { CM.pulled.set(t.id, Date.now()); (async () => { try { const idToken = auth.currentUser && auth.currentUser.getIdToken ? await auth.currentUser.getIdToken() : ''; await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'comments', id: nid, taskId: t.id, idToken }) }); } catch (e) {} })(); }
}
const agoShort = s => { if (!s) return 'now'; const d = Math.max(0, Date.now() / 1000 - s); return d < 60 ? 'now' : d < 3600 ? Math.floor(d / 60) + 'm' : d < 86400 ? Math.floor(d / 3600) + 'h' : Math.floor(d / 86400) + 'd'; };
function paintComments() {
  const body = byId('obx-info-body'); if (!body || !CM.id) return;
  let box = byId('obx-cmts');
  if (!box) {
    box = document.createElement('div'); box.id = 'obx-cmts'; box.className = 'obx-cmts' + (LS.get('obx_cmts_min', false) ? ' min' : '');
    box.innerHTML = `<div class="obx-cmts-grip obx-row-grip" title="Drag to resize the comments. Double-click to reset."><i class="obx-gh"></i></div><div class="obx-cmts-h"><button type="button" class="cmfold" title="Fold the comments"><i class="ti ti-chevron-down"></i></button><i class="ti ti-message-circle"></i><span class="obx-ix-lbl">Comments</span><b class="n"></b><button type="button" class="cmx" data-cmx="1" title="Comments full size (hide the page)"><i class="ti ti-arrows-maximize"></i></button><i class="ti ti-chevron-down tog"></i></div><div class="obx-cmts-l"></div>
      ${cmToolsHtml()}<div class="obx-cmts-in">${avatarHTML(st.me, 'sm')}<div class="obx-ce" id="obx-ce" contenteditable="true" spellcheck="true" data-ph="Write a comment… type / for blocks, @ to tag · Ctrl+Enter to send"></div><button type="button" class="send" title="Send"><i class="ti ti-send-2"></i></button></div>`;
    body.appendChild(box);
    const ce = box.querySelector('#obx-ce'), send = () => { const v = ceToMd().trim(); if (CE.edit) { ceEditSave(v); return; } if (!v) return; ceReset(); addComment(CM.id, v, 'comment'); };
    ceInit(ce, send);
    box.querySelector('.send').onclick = send; cmToolsWire(box, ce);
    // The whole comments bar is the handle: drag it up or down to resize; a press (no drag) sends the comments all the way
    // up (under the status row) or, if they are up, all the way down (closed). The arrow on the left folds / unfolds to
    // the height you dragged to.
    const hd = box.querySelector('.obx-cmts-h'), full = () => document.body.classList.contains('obx-cm-full');
    const setFull = on => { document.body.classList.toggle('obx-cm-full', on); LS.set('obx_cm_full', on); cmFullBtn(box); };
    const setMin = on => { box.classList.toggle('min', on); LS.set('obx_cmts_min', on); };
    hd.onclick = e => { const f = e.target.closest('.cmfold'); if (!f) return; e.stopPropagation();
      cmAnim(box, () => { const m = !box.classList.contains('min'); setMin(m); if (full()) setFull(false); }); };
    {
      const apply = h => { cmLayout(); const par = box.parentElement.getBoundingClientRect().height, top = parseFloat(box.style.getPropertyValue('--cmtop')) || 64; if (h && par > 200) h = Math.min(h, par - top); box.style.setProperty('--cmh', h ? h + 'px' : ''); cmLayout(); };
      // on load the page always gets the room: comments open at most at 40% of the panel (drag them up to read more)
      requestAnimationFrame(() => { const par = box.parentElement.getBoundingClientRect().height, h0 = LS.get('obx_cmts_h', 0); apply(h0 && par > 200 ? Math.min(h0, Math.round(par * 0.4)) : h0); });
      hd.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('button')) return; e.preventDefault(); hd.setPointerCapture(e.pointerId);
        const y0 = e.clientY, r0 = box.getBoundingClientRect(), par = box.parentElement.getBoundingClientRect().height, top = parseFloat(box.style.getPropertyValue('--cmtop')) || 64; let moved = false; const pts = [[e.timeStamp, e.clientY]];
        const mv = ev => { const nw = ev.timeStamp; pts.push([nw, ev.clientY]); while (pts.length > 2 && nw - pts[0][0] > 90) pts.shift();
          if (!moved && Math.abs(ev.clientY - y0) < 4) return;
          if (!moved) { moved = true; if (box._cmA) box._cmA.cancel(); if (full()) setFull(false); if (box.classList.contains('min')) setMin(false); document.body.classList.add('obx-resizing'); }
          apply(Math.max(cmMinH(box), Math.min(par - top, r0.height + (y0 - ev.clientY))));   // all the way down to the bar + message box
        };
        const up = ue => { /* the throw speed is read from the event times first, before any page work (that work used to eat the time and kill every throw) */
          const p0 = pts[0], p1 = pts[pts.length - 1], dt = Math.max(1, p1[0] - p0[0]), vUp = (ue && ue.type === 'pointerup' && ue.timeStamp - p1[0] <= 60) ? -(p1[1] - p0[1]) / dt : 0;   /* + = taller */
          hd.removeEventListener('pointermove', mv); hd.removeEventListener('pointerup', up); hd.removeEventListener('pointercancel', up);
          const endRz = () => document.body.classList.remove('obx-resizing');
          if (!(moved && Math.abs(vUp) > 0.05)) endRz();
          if (moved) { const hh = Math.round(box.getBoundingClientRect().height);
            { /* a flick keeps going (momentum with friction) until it slows down or hits an end, like the search bar */
              let v = vUp;
              if (Math.abs(v) > 0.05) { let h = hh, last = performance.now(); const lo = cmMinH(box), hi = par - top, fold = v < -1.1;
                const step = now => { const d = Math.max(0, Math.min(32, now - last)); last = Math.max(last, now); h += v * d; v *= Math.pow(0.9945, d);
                  if (h <= lo) { apply(lo); endRz(); if (fold || v < 0) { const keep = LS.get('obx_cmts_h', 0) || hh; cmAnim(box, () => { box.style.setProperty('--cmh', keep ? keep + 'px' : ''); setMin(true); }); } else LS.set('obx_cmts_h', lo); return; }
                  if (h >= hi) { apply(hi); endRz(); LS.set('obx_cmts_h', Math.round(hi)); return; }
                  apply(h); if (Math.abs(v) > 0.02) requestAnimationFrame(step); else { endRz(); LS.set('obx_cmts_h', Math.round(h)); } };
                requestAnimationFrame(step); return; } }
            if (hh < cmMinH(box) + 40) { const keep = LS.get('obx_cmts_h', 0); cmAnim(box, () => { box.style.setProperty('--cmh', keep ? keep + 'px' : ''); setMin(true); }); return; }   // dragged to the bottom: closed (unfolding brings back the last height)
            LS.set('obx_cmts_h', hh); return; }
          cmAnim(box, () => { if (full()) setFull(false); setMin(!box.classList.contains('min')); const l = box.querySelector('.obx-cmts-l'); if (l && !box.classList.contains('min')) l.scrollTop = l.scrollHeight; });   // a press: fold down / back up to the last height you dragged to
        };
        hd.addEventListener('pointermove', mv); hd.addEventListener('pointerup', up); hd.addEventListener('pointercancel', up);
      });
      if (window.ResizeObserver) new ResizeObserver(() => cmLayout()).observe(box);
      hd.addEventListener('dblclick', e => { if (!e.target.closest('button')) { LS.set('obx_cmts_h', 0); apply(0); } });
    }
    document.body.classList.remove('obx-cm-full'); LS.set('obx_cm_full', false); cmFullBtn(box);   // never start with comments covering the page
    box.querySelector('.obx-cmts-l').addEventListener('click', cmAction);
  } else if (box.parentNode !== body || box.nextElementSibling) body.appendChild(box);
  const list = CM.list.filter(c => !c.deleted).sort((a, b) => ((a.at && a.at.seconds) || 0) - ((b.at && b.at.seconds) || 0));
  const real = list.filter(x => !x._pending); const seen = new Set(real.map(x => x.text + '|' + x.by)); const shown = list.filter(x => !x._pending || !seen.has(x.text + '|' + x.by));
  box.querySelector('.n').textContent = shown.length || '';
  { let rb = box.querySelector('.obx-cmts-ring'); const tt = find(CM.id), h = ''; if (h) { if (!rb) { rb = document.createElement('div'); rb.className = 'obx-cmts-ring'; box.querySelector('.obx-cmts-h').after(rb); rb.addEventListener('click', e => { const b = e.target.closest('.obx-ring'); if (b) { e.stopPropagation(); ringBlocker(find(b.dataset.id), b); } }); } if (rb.dataset.h !== h) { rb.dataset.h = h; rb.innerHTML = h + `<span>Waiting on ${esc(String(nameOf((tt.block || {}).by) || '').split(' ')[0])} · ring to remind them</span>`; } } else if (rb) rb.remove(); }
  if (!box.classList.contains('min')) cmMarkSeen(CM.id);
  const html = shown.length ? shown.map(c => {
    const k = c.kind === 'unblock' ? `<span class="tag ok"><i class="ti ti-circle-check"></i>Blocker solved${c.blocker ? ' · ' + esc(c.blocker) : ''}</span>` : c.kind === 'block' ? `<span class="tag bl"><i class="ti ti-hand-stop"></i>Blocked${c.blocker ? ' · ' + esc(c.blocker) : ''}${c.on ? ' · on ' + esc(String(c.on).split(/\s+/)[0]) : ''}</span>` : '';
    const sync = c._pending || c.dirty ? `<i class="sy" title="${c.syncError ? esc(c.syncError) : 'Saved here, going to Notion'}">${c.syncError ? '!' : ''}</i>` : '';
    const own = !c._pending && c.id && c.by && canonical(c.by) === canonical(st.me);
    const cpB = c.id && !c._pending ? `<button type="button" data-cm="copy" data-id="${esc(c.id)}" title="Copy text"><i class="ti ti-copy"></i></button><button type="button" data-cm="link" data-id="${esc(c.id)}" title="Copy a link to this message"><i class="ti ti-link"></i></button>` : '';
    const acts = own ? `<span class="cma">${cpB}<button type="button" data-cm="edit" data-id="${esc(c.id)}" title="Edit"><i class="ti ti-pencil"></i></button><button type="button" data-cm="del" data-id="${esc(c.id)}" title="Delete"><i class="ti ti-trash"></i></button></span>` : cpB ? `<span class="cma">${cpB}</span>` : '';
    const ed = c.edited ? '<em class="ed">edited</em>' : '';
    const mine = c.by && canonical(c.by) === canonical(st.me), ix = shown.indexOf(c), grp = (a, b) => a && b && !a.pollId && !b.pollId && a.by === b.by && (a.kind || 'comment') === 'comment' && (b.kind || 'comment') === 'comment' && Math.abs(tsMs(a.at) - tsMs(b.at)) < 5 * 60000;
    const cont = grp(shown[ix - 1], c), more = grp(c, shown[ix + 1]);   // same person, a few minutes apart: one group; the photo sits by the last message
    // like Telegram: a date line when the day changes, the name on top of others' first bubble, the time inside the bubble at the bottom right
    const ms = tsMs(c.at) || Date.now(), dayK = new Date(ms + 3 * 3600e3).toISOString().slice(0, 10), pk = ix > 0 ? new Date((tsMs(shown[ix - 1].at) || Date.now()) + 3 * 3600e3).toISOString().slice(0, 10) : '';
    const sep = dayK !== pk ? `<div class="cm-day"><span>${esc(cmDayLabel(ms))}</span></div>` : '';
    const when = new Date(ms), hm = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }), full = when.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' });
    const nm = !mine && !cont ? `<div class="nm" style="--nc:${cmNameColor(c.by)}">${esc(String(c.byName || nameOf(c.by) || 'Someone').split(/\s+/)[0])}</div>` : '';
    const meta = `<span class="meta" title="${esc(full)}">${c.edited ? '<em>edited</em>' : ''}${esc(hm)}${sync}${mine && !c._pending ? cmReadTick(c) : ''}</span>`;
    const body = c.pollId ? pollHTML(c.pollId, c) : `<div class="x">${cmRich(cmEff(c))}${meta}</div>`;
    return `${sep}<div class="obx-cm k-${esc(c.pollId ? 'poll' : (c.kind || 'comment'))}${mine ? ' me' : ''}${cont ? ' cont' : ''}${more ? ' more' : ''}" data-cid="${esc(c.id || '')}">${c.by && c.by !== 'notion' ? avatarHTML(c.by, 'sm') : '<span class="nav"><img src="notion-logo.png" alt=""></span>'}<div class="b">${nm}${k}${body}${c.pollId ? meta : ''}</div>${acts}</div>`;
  }).join('') : '<div class="obx-cmts-e">No comments yet.</div>';
  const l = box.querySelector('.obx-cmts-l');
  if (l.querySelector('textarea.cme')) return;   // someone is editing a comment: don't wipe it (repainted when they finish)
  if (l.dataset.h !== html) { const atEnd = l.scrollHeight - l.scrollTop - l.clientHeight < 30, keep = l.scrollTop; l.dataset.h = html; l.innerHTML = html;
    if (atEnd || !l.dataset.once) { l.scrollTop = l.scrollHeight; l.dataset.once = 1; } else { l.scrollTop = keep; requestAnimationFrame(() => { if (Math.abs(l.scrollTop - keep) > 2) l.scrollTop = keep; }); } }   // a redraw (tick, vote, edit) keeps your place
}
// Your own comments can be edited or deleted, like a chat. Deleting keeps a hidden marker so Notion's copy never comes back.
function cmAction(e) {
  const b = e.target.closest('button[data-cm]'); if (!b) return; e.stopPropagation();
  const id = b.dataset.id, c = CM.list.find(x => x.id === id); if (!c) return;
  if (b.dataset.cm === 'link') { const u = cmLink(c); navigator.clipboard.writeText(u).then(() => { b.innerHTML = '<i class="ti ti-check"></i>'; b.classList.add('ok'); toast('Link to this message copied.'); setTimeout(() => { b.innerHTML = '<i class="ti ti-link"></i>'; b.classList.remove('ok'); }, 1400); }).catch(() => toast('Could not copy')); return; }
  if (b.dataset.cm === 'copy') { navigator.clipboard.writeText(cmEff(c)).then(() => { b.innerHTML = '<i class="ti ti-check"></i>'; b.classList.add('ok'); setTimeout(() => { b.innerHTML = '<i class="ti ti-copy"></i>'; b.classList.remove('ok'); }, 1200); }).catch(() => toast('Could not copy')); return; }
  const row = b.closest('.obx-cm'), x = row && row.querySelector('.x'); if (!row || !x) return;
  if (b.dataset.cm === 'del') {
    if (row.querySelector('.cmq')) return;
    const q = document.createElement('div'); q.className = 'cmq'; q.innerHTML = '<span>Delete this comment?</span><button type="button" class="y">Delete</button><button type="button" class="n">Cancel</button>';
    x.after(q);
    q.querySelector('.n').onclick = ev => { ev.stopPropagation(); q.remove(); };
    q.querySelector('.y').onclick = async ev => { ev.stopPropagation(); q.remove(); c.deleted = true; paintComments();
      const oldT = c.text || '';
      try { await updateDoc(doc(db, 'comments', id), { deleted: true, text: '', deletedAt: serverTimestamp(), deletedBy: canonical(st.me) }); toast('Comment deleted (Ctrl+Z brings it back).');
        record({ label: 'Comment deleted', undo: () => cmWrite(id, { deleted: false, text: oldT }), redo: () => cmWrite(id, { deleted: true, text: '', deletedAt: serverTimestamp(), deletedBy: canonical(st.me) }) }); }
      catch (err) { c.deleted = false; paintComments(); toast('Not deleted: ' + (err.code === 'permission-denied' ? 'not allowed' : (err.code || err.message))); } };
    return;
  }
  // edit like Telegram: the message opens in the same page-style message box (chips, tables, callouts all drawn), with an
  // "Editing" bar above it; Ctrl+Enter saves, Esc or the x cancels
  ceEditStart(id, c, row);
}
function closeBlockForm() { const m = byId('obx-bform'); if (m) m.remove(); document.removeEventListener('pointerdown', _bfOutside, true); }


// ---- images and attachments inside a page ---------------------------------------------------------------
// Images: shrunk here, kept in the live layer (images/<id>), shown on the dotted grid, pushed to Notion as images.
// Files: any type and size, sent from this browser straight into the studio Google Drive; the page keeps a card.
const IMGC = new Map(), UPL = new Map();
function mediaOfNid(nid) { const n = String(nid || '').replace(/-/g, ''), m = (DOC.data && DOC.data.nids) || {}; return Object.keys(m).find(k => String(m[k]).replace(/-/g, '') === n) || ''; }
function imgData(id) {
  if (!IMGC.has(id)) IMGC.set(id, getDoc(doc(db, 'images', id)).then(sn => { const d = sn.exists() ? sn.data() : null; return d ? { src: d.data || '', iw: d.iw || 4, ih: d.ih || 3 } : null; }).catch(() => { IMGC.delete(id); return null; }));
  return IMGC.get(id);
}
// height lands on the grid lines; width follows the picture, never wider than the page
function layoutMedia(root) {
  (root || document).querySelectorAll('#obx-doc .imgw img[data-img]').forEach(async im => {
    const w = im.closest('.imgw'), d = await imgData(im.dataset.img); if (!d || !im.isConnected || !w) return;
    if (im.getAttribute('src') !== d.src) im.src = d.src;
    const blk = DOC.data && DOC.data.b[(w.closest('.obx-pb') || {}).dataset && w.closest('.obx-pb').dataset.b], sz = blk && blk.sz ? Math.max(0.15, Math.min(1, blk.sz)) : 1;
    if (blk && blk.cols) {   // sized by hand, in whole grid squares
      const maxC = Math.max(4, Math.floor(w.clientWidth / GRID)), cols = Math.min(blk.cols, maxC), r0 = d.ih / d.iw;
      const rows = blk.rows || Math.max(2, Math.round(cols * GRID * r0 / GRID));
      im.style.width = cols * GRID + 'px'; im.style.height = rows * GRID + 'px'; im.style.objectFit = 'cover'; return;
    }
    im.style.objectFit = '';
    const avail = Math.max(GRID * 4, w.clientWidth * sz), r = d.ih / d.iw;
    let rows = Math.max(2, Math.round(Math.min(avail * r, GRID * (sz < 1 ? 40 : 18)) / GRID)), h = rows * GRID, wd = h / r;
    while (wd > avail && rows > 2) { rows--; h = rows * GRID; wd = h / r; }
    im.style.height = h + 'px'; im.style.width = Math.round(Math.min(wd, avail)) + 'px';
  });
  (root || document).querySelectorAll('#obx-doc .filew[data-up]').forEach(f => { const p = UPL.get(f.closest('.obx-pb') && f.closest('.obx-pb').dataset.b); if (p != null) f.style.setProperty('--p', p); });
}
const FILE_IC = [[/pdf/, 'ti-file-type-pdf'], [/^image\//, 'ti-photo'], [/^video\//, 'ti-movie'], [/^audio\//, 'ti-music'], [/zip|rar|7z|tar|gzip/, 'ti-file-zip'], [/sheet|excel|csv/, 'ti-file-spreadsheet'], [/presentation|powerpoint/, 'ti-presentation'], [/word|document|text/, 'ti-file-text']];
function fileSize(n) { n = Number(n) || 0; return !n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB' : (n / 1073741824).toFixed(1) + ' GB'; }
function fileHTML(b) {
  const ic = (FILE_IC.find(([re]) => re.test(b.mime || '') || re.test(String(b.name || '').split('.').pop())) || [0, 'ti-file'])[1];
  const up = !b.url, p = UPL.get(b.id);
  const sub = up ? (p != null ? `Uploading ${Math.round(p * 100)}%` : b.err ? 'Upload failed' : 'Uploading…') : [fileSize(b.size), 'Google Drive'].filter(Boolean).join(' · ');
  const inner = `<i class="ti ${ic} fic"></i><span class="fn">${esc(b.name || 'File')}</span><span class="fs">${esc(sub)}</span>`;
  return `<div class="filew${up ? ' up' : ''}${b.err ? ' err' : ''}"${up ? ' data-up="1"' : ''} style="--p:${p || 0}" ${NE}>${up ? `<span class="fl">${inner}</span>` : `<a class="fl" href="${esc(b.url)}" target="_blank" rel="noopener">${inner}<i class="ti ti-external-link fo"></i></a>`}</div>`;
}
async function shrinkImage(f) {
  const bmp = await createImageBitmap(f), iw = bmp.width, ih = bmp.height, alpha = /png|webp|gif/.test(f.type);
  let side = 1800;
  for (let k = 0; k < 6; k++) {
    const s = Math.min(1, side / Math.max(iw, ih)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * s)); c.height = Math.max(1, Math.round(ih * s));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.86, 0.76, 0.66]) {
      let data = c.toDataURL('image/webp', q); if (!/^data:image\/webp/.test(data)) data = alpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', q);   // transparency is kept
      if (data.length < 900000) return { data, iw: c.width, ih: c.height };
    }
    side = Math.round(side * 0.75);
  }
  throw new Error('image too large');
}
async function addMedia(files, afterId) {
  if (!DOC.id || !DOC.data) return;
  const pageId = DOC.id;
  let after = afterId || (DOC.data.order[DOC.data.order.length - 1]);
  const a0 = DOC.data.b[after]; let replace = a0 && a0.k === 'paragraph' && !plainOf(a0.t) ? after : '';
  for (const f of files) {
    const isImg = /^image\/(png|jpe?g|webp|bmp)$/.test(f.type) || (f.type === 'image/gif' && f.size < 600000);
    const nb = isImg ? newBlock('image', '', { img: 'i' + bid().slice(1) }) : newBlock('file', '', { name: f.name || 'file', size: f.size, mime: f.type || '' });
    if (replace) { const i = idx(replace); DOC.data.order.splice(i, 1, nb.id); delete DOC.data.b[replace]; DOC.del.add(replace); DOC.data.b[nb.id] = nb; touch(nb.id); touchOrder(); replace = ''; }
    else insertAfter(after, nb);
    after = nb.id; renderDoc();
    if (isImg) {
      try {
        { const u = URL.createObjectURL(f), bm = await createImageBitmap(f); IMGC.set(nb.img, Promise.resolve({ src: u, iw: bm.width, ih: bm.height })); }   // on the page right away
        layoutMedia(); popMedia(nb.id, true);
        const sh = await shrinkImage(f); IMGC.set(nb.img, Promise.resolve({ src: sh.data, iw: sh.iw, ih: sh.ih }));
        await setDoc(doc(db, 'images', nb.img), { data: sh.data, iw: sh.iw, ih: sh.ih, page: pageId, name: String(f.name || 'image').slice(0, 200), by: canonical(st.me), at: serverTimestamp() });
        if (DOC.id === pageId) { touch(nb.id); docState('Image saved', 'ok'); popMedia(nb.id, false); }
      } catch (e) { console.warn('[OBX] image', e.code || e); toast('Could not save that image (' + (e.code || e.message || e) + ')'); if (DOC.id === pageId) { removeBlock(nb.id); renderDoc(); } }
    } else uploadFile(f, nb, pageId);
  }
  // keep writing under what you added
  if (DOC.id === pageId && DOC.data && after) {
    const nx = DOC.data.b[DOC.data.order[idx(after) + 1]]; let tail = nx && nx.k === 'paragraph' && !plainOf(nx.t) ? nx : null;
    if (!tail) { tail = newBlock('paragraph'); insertAfter(after, tail); renderDoc(); }
    setTimeout(() => focusBlock(tail.id, 'start'), 0);
  }
}
async function uploadFile(f, nb, pageId) {
  const paint = () => { const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(nb.id)}"] .filew`); if (el) el.outerHTML = fileHTML(nb); };
  UPL.set(nb.id, 0); paint(); popMedia(nb.id, true);
  try {
    const idToken = await auth.currentUser.getIdToken(), t = find(pageId);
    const r = await fetch(AGENT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'driveStart', idToken, name: f.name || 'file', mime: f.type || 'application/octet-stream', size: f.size, title: t ? t.name : '', origin: location.origin }) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'drive');
    const CH = 8 * 1024 * 1024; let pos = 0, out = null;
    do {
      const end = Math.min(f.size, pos + CH);
      const res = await fetch(j.url, { method: 'PUT', headers: { 'Content-Range': f.size ? `bytes ${pos}-${end - 1}/${f.size}` : 'bytes */0' }, body: f.slice(pos, end) });
      if (res.status === 200 || res.status === 201) { out = await res.json(); break; }
      if (res.status !== 308) throw new Error('upload ' + res.status);
      pos = end; UPL.set(nb.id, f.size ? pos / f.size : 1); paint();
    } while (pos < f.size);
    if (!out || !out.id) throw new Error('no file id');
    UPL.delete(nb.id);
    Object.assign(nb, { fid: out.id, url: out.webViewLink || `https://drive.google.com/file/d/${out.id}/view`, mime: out.mimeType || nb.mime, size: Number(out.size) || nb.size }); delete nb.err;
    if (DOC.id === pageId && DOC.data && DOC.data.b[nb.id]) { DOC.data.b[nb.id] = nb; touch(nb.id); paint(); docState('File attached', 'ok'); }
    else { try { await updateDoc(docRef(pageId), { ['b.' + nb.id]: storeB(nb), updatedAt: serverTimestamp(), updatedBy: st.me }); } catch (e) {} }
  } catch (e) {
    console.warn('[OBX] upload', e); UPL.delete(nb.id); nb.err = 1; paint(); toast('Upload failed: ' + (e.message || e));
  }
}
function initMediaDrop() {
  const box = byId('obx-doc'); if (!box || box._mdrop) return; box._mdrop = 1;
  const has = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  const target = e => { const pb = document.elementFromPoint(e.clientX, e.clientY); const el = pb && pb.closest && pb.closest('#obx-doc .obx-pb'); return el ? el.dataset.b : ''; };
  box.addEventListener('dragover', e => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; box.classList.add('obx-fdrop'); document.querySelectorAll('#obx-doc .obx-pb.dropat').forEach(x => x.classList.remove('dropat')); const id = target(e); if (id) { const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(id)}"]`); if (el) el.classList.add('dropat'); } });
  const off = () => { box.classList.remove('obx-fdrop'); document.querySelectorAll('#obx-doc .obx-pb.dropat').forEach(x => x.classList.remove('dropat')); };
  box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) off(); });
  box.addEventListener('drop', e => { if (!has(e)) return; e.preventDefault(); const id = target(e); off(); addMedia([...e.dataTransfer.files], id); });
}

// paste / drop feedback: the picture opens from the top with a light sweep, then settles; a shimmer runs until it is saved
function popMedia(id, start) {
  requestAnimationFrame(() => {
    const el = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(id)}"] :is(.imgw img, .filew .fl)`); if (!el) return;
    if (start) {
      el.classList.add('saving');
      el.animate([{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(-6px)', filter: 'brightness(1.8)' }, { clipPath: 'inset(0 0 0 0)', transform: 'none', filter: 'brightness(1.15)', offset: 0.7 }, { clipPath: 'inset(0 0 0 0)', transform: 'none', filter: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      el.animate([{ outlineColor: 'rgba(255,255,255,0)' }, { outlineColor: '#fff', offset: 0.5 }, { outlineColor: 'rgba(255,255,255,0.9)' }], { duration: 600 });
    } else {
      el.classList.remove('saving');
      el.animate([{ filter: 'brightness(1.35)' }, { filter: 'none' }], { duration: 380, easing: 'ease-out' });
    }
  });
}


// ---- EXPORT: a branded OFF BOX document from the open task (PDF, Word, web page, Markdown) -----------------
// White paper, B&W logo top left, the colour bars, near-black headings, Arial body (brand guidelines v1.0).
const EXP = { fmt: 'pdf', cm: false, meta: true };
const BAR5 = ['#FF518F', '#00FF9E', '#FFBF25', '#43D9FF', '#9B5DE5'];
const BAR5D = ['#D63A72', '#13B877', '#D89A12', '#1FA7CC', '#7E45C4'];   // the brand accents, darkened for paper (brand guidelines 6.1)
// Company identity for documents that leave the studio (source: Notion "OFF BOX - Full Info"). Public registration details only.
const CO = { legal: 'OFF BOX Studios', legalAr: 'شركة أوف بوكس لتطوير الألعاب الإلكترونية', cr: '7051517493', vat: '314200648200003', address: '2962 Abi Muhammad Al Khazraji St, Tuwaiq Dist, Riyadh 14927, Saudi Arabia', email: 'offbox.team@gmail.com' };
function expEsc(s) { return esc(String(s == null ? '' : s)); }
async function expBlocksHTML(list) {
  const nums = numbers(list); let out = '', open = '';
  const close = () => { if (open) { out += `</${open}>`; open = ''; } };
  for (const b of list) {
    const pad = ` data-b="${b.id}"` + (b.d ? ` style="margin-left:${(b.d || 0) * 22}px"` : '');
    const lk = b.k === 'bulleted_list_item' ? 'ul' : b.k === 'numbered_list_item' ? 'ol' : '';
    if (lk !== open) { close(); if (lk) { out += lk === 'ol' ? `<ol start="${nums[b.id] || 1}">` : '<ul>'; open = lk; } }
    const t = b.t || '';
    switch (b.k) {
      case 'heading_1': out += `<h2${pad}>${t}</h2>`; break;
      case 'heading_2': out += `<h3${pad}>${t}</h3>`; break;
      case 'heading_3': out += `<h4${pad}>${t}</h4>`; break;
      case 'bulleted_list_item': case 'numbered_list_item': out += `<li${pad}>${t}</li>`; break;
      case 'to_do': out += `<div class="todo${b.x ? ' done' : ''}"${pad}><span class="box">${b.x ? '✓' : ''}</span><span>${t}</span></div>`; break;
      case 'quote': out += `<blockquote${pad}>${t}</blockquote>`; break;
      case 'callout': out += `<div class="callout"${pad}><span class="em">${expEsc(b.em || '💡')}</span><div>${t}</div></div>`; break;
      case 'toggle': out += `<div class="tgl lv${b.lv || 0}"${pad}>${t}</div>`; break;
      case 'code': out += `<pre${pad}>${expEsc(b.t)}</pre>`; break;
      case 'divider': out += `<hr${pad}>`; break;
      case 'pagebreak': out += `<div class="pb"${pad}></div>`; break;
      case 'table': { const rows = b.rows || []; out += `<table${pad}>${rows.map((r, ri) => `<tr>${r.map(c => ri === 0 && b.hdr ? `<th>${c || ''}</th>` : `<td>${c || ''}</td>`).join('')}</tr>`).join('')}</table>`; break; }
      case 'task': { const tk = find(b.task); out += `<div class="sub"${pad}><span class="st">${expEsc(tk ? bucket(tk.status).toUpperCase() : 'TASK')}</span>${expEsc(tk ? tk.name : b.name || 'Task')}</div>`; break; }
      case 'image': { const d = b.img ? await imgData(b.img) : null; let src = d && d.src; if (src && src.startsWith('blob:')) src = await blobToData(src); if (src) out += `<figure${pad}><img src="${src}" alt="" style="${b.sz ? `width:${Math.round(b.sz * 100)}%;` : ''}${b.cols && b.rows ? `aspect-ratio:${b.cols}/${b.rows};object-fit:cover;` : ''}"></figure>`; break; }
      case 'file': out += `<div class="file"${pad}><span class="fi">FILE</span><a href="${expEsc(b.url || '#')}">${expEsc(b.name || 'File')}</a><span class="fsz">${expEsc([fileSize(b.size), b.url ? 'Google Drive' : 'uploading'].filter(Boolean).join(' · '))}</span></div>`; break;
      case 'raw': out += `<div class="raw"${pad}>${b.html || ''}</div>`; break;
      default: out += plainOf(t) ? `<p${pad}>${t}</p>` : '<p class="sp">&nbsp;</p>';
    }
  }
  close();
  return out.replace(/<span class="gap"[^>]*><\/span>/g, ' ').replace(/ contenteditable="false"/g, '');
}
function blobToData(u) { return fetch(u).then(r => r.blob()).then(b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); })).catch(() => ''); }
function expMeta(t) {
  const { pillar, list } = crumbsOf(t), as = t.assigneeEmails || [];
  const due = t.deadline || t.due || '';
  const dueTxt = due ? new Date(String(due).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
  return [['Status', bucket(t.status) === 'blocked' ? 'Blocked' : (t.status || '').replace(/^TODO$/, 'To do')], ['Owner', as[0] ? nameOf(as[0]) : 'Nobody yet'], ['Helpers', as.slice(1).map(nameOf).join(', ') || '—'], ['Due', dueTxt], ['Pillar', pillar || '—'], ['Under', list.map(x => String(x).replace(/^\s*OBJ\s*[:\-]\s*/i, '')).join(' › ') || '—']];
}
async function exportDocHTML(t, opt) {
  const list = trimBlocks(DOC.id === t.id ? docList() : []);
  const body = await expBlocksHTML(list);
  const logo = EXP._logo || (EXP._logo = await blobToData(new URL('brand/offbox-logo.png?v=2', import.meta.url).href));
  const when = new Date(), whenTxt = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const cms = opt.cm && CM.id === t.id ? CM.list.filter(c => !c._pending).slice().sort((a, b) => ((a.at && a.at.seconds) || 0) - ((b.at && b.at.seconds) || 0)) : [];
  const cmHTML = cms.length ? `<section class="log"><h5>Notes &amp; log</h5>${cms.map(c => `<div class="cm"><div class="cmh"><b>${expEsc(c.byName || nameOf(c.by))}</b>${c.kind === 'unblock' ? '<span class="tag g">SOLVED</span>' : c.kind === 'block' ? '<span class="tag y">BLOCKED</span>' : ''}<span class="cmt">${expEsc(c.at && c.at.seconds ? new Date(c.at.seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '')}</span></div><div>${expEsc(c.text)}</div></div>`).join('')}</section>` : '';
  const meta = opt.meta ? `<table class="meta">${expMeta(t).map(([k, v]) => `<tr><th>${k}</th><td>${expEsc(v)}</td></tr>`).join('')}</table>` : '';
  const title = String(t.name || 'Untitled').replace(/^\s*OBJ\s*[:\-]\s*/i, '');
  const ref = 'OBX-' + when.toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(t.id || '').replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase();
  const dateTxt = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const m = expMeta(t), mv = k => (m.find(x => x[0] === k) || [])[1] || '—';
  const strip = `<div class="strip">${[['Reference', ref], ['Date', dateTxt], ...(opt.meta ? [['Point of contact', mv('Owner')]] : []), ['Classification', 'Confidential']].map(([k, v]) => `<div><span>${k}</span><b>${expEsc(v)}</b></div>`).join('')}</div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${expEsc(title)} · OFF BOX Studios</title><style>
@page { size: A4; margin: 16mm 18mm 18mm; @bottom-left { content: "${CO.legal} · CR ${CO.cr} · VAT ${CO.vat}"; font: 6.5pt Arial, sans-serif; color: #999; } @bottom-right { content: "${ref}   " counter(page) " / " counter(pages); font: 6.5pt "Courier New", monospace; color: #999; } }
* { box-sizing: border-box; } html { background: #FCFCFC; }
body { margin: 0 auto; max-width: 780px; padding: 36px 48px 56px; font: 10pt/1.6 Arial, Helvetica, sans-serif; color: #444; background: #FCFCFC; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media print { body { padding: 0; max-width: none; background: #fff; } html { background: #fff; } }
/* letterhead: logo left, legal identity right, one hairline */
.lh { display: grid; grid-template-columns: auto 1fr; align-items: stretch; gap: 32px; padding-bottom: 12px; border-bottom: 0.75pt solid #191919; position: relative; }
.lh img { height: 58px; width: auto; display: block; }
.lh .id { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; height: 58px; text-align: right; font: 6.6pt/1 Arial, sans-serif; color: #777; padding: 1px 0; }
.lh .id b { font: 700 8.5pt/1 Arial, sans-serif; color: #191919; letter-spacing: .04em; } .lh .id .ar { font: 7pt/1 Tahoma, Arial, sans-serif; color: #555; direction: rtl; unicode-bidi: isolate; }
.lh::after { content: ''; position: absolute; left: 0; bottom: -0.75pt; width: 60px; height: 2pt; background: linear-gradient(90deg, ${BAR5D.map((c, i) => `${c} ${i * 20}% ${(i + 1) * 20}%`).join(', ')}); }
/* document line: type, reference, date, classification */
.dl { display: flex; justify-content: space-between; font: 6.8pt/1 "Courier New", monospace; letter-spacing: .08em; text-transform: uppercase; color: #999; padding: 7px 0 0; }
.dl b { color: #191919; font-weight: 700; }
.kicker { font: 700 6.8pt "Courier New", monospace; letter-spacing: .12em; text-transform: uppercase; color: #999; margin: 30px 0 5px; }
h1 { font: 700 19pt/1.2 Arial, sans-serif; letter-spacing: .01em; color: #191919; margin: 0 0 12px; }
.strip { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; border-top: 0.5pt solid #DDD; border-bottom: 0.5pt solid #DDD; margin: 0 0 24px; }
.strip div { padding: 7px 12px; border-left: 0.5pt solid #E6E6E6; } .strip div:first-child { padding-left: 0; border-left: 0; } .strip div:last-child { text-align: right; padding-right: 0; }
.strip span { display: block; font: 6.5pt "Courier New", monospace; letter-spacing: .1em; text-transform: uppercase; color: #999; } .strip b { font-size: 8.8pt; color: #191919; font-weight: 600; }
main h2 { font: 700 13.5pt/1.3 Arial; color: #191919; margin: 20px 0 6px; } main h3 { font: 700 11.5pt/1.35 Arial; color: #191919; margin: 16px 0 4px; } main h4 { font: 700 10pt/1.4 Arial; color: #191919; margin: 12px 0 3px; }
main p { margin: 0 0 7px; } main p.sp { margin: 0; line-height: .7; } main ul, main ol { margin: 0 0 7px; padding-left: 20px; } main li { margin: 1px 0; }
main a { color: #0E6F8C; } main code { font: 8.5pt "Courier New", monospace; background: #F1F1F1; padding: 1px 4px; }
main pre { font: 8.5pt/1.5 "Courier New", monospace; background: #F4F4F4; border-left: 2pt solid #191919; padding: 9px 11px; white-space: pre-wrap; margin: 0 0 9px; }
main blockquote { margin: 0 0 9px; padding: 1px 0 1px 12px; border-left: 2pt solid #191919; color: #333; }
main .callout { display: flex; gap: 9px; background: #F5F5F5; border-left: 2pt solid #B88A12; padding: 9px 11px; margin: 0 0 9px; }
main .todo { display: flex; gap: 7px; align-items: baseline; margin: 1px 0; } main .todo .box { width: 9pt; height: 9pt; border: 1pt solid #191919; display: inline-flex; align-items: center; justify-content: center; font-size: 7pt; flex: none; transform: translateY(1px); } main .todo.done > span:last-child { color: #AAA; text-decoration: line-through; }
main .tgl { font-weight: 700; color: #191919; margin: 10px 0 3px; } main .tgl.lv1 { font-size: 13.5pt; } main .tgl.lv2 { font-size: 11.5pt; }
main hr { border: 0; border-top: 0.5pt solid #CCC; margin: 14px 0; }
main table { border-collapse: collapse; margin: 0 0 10px; font-size: 8.8pt; } main th, main td { border: 0.5pt solid #D5D5D5; padding: 4px 7px; text-align: left; vertical-align: top; } main th { background: #F4F4F4; color: #191919; }
main figure { margin: 4px 0 12px; } main figure img { max-width: 100%; max-height: 480px; display: block; border: 0.5pt solid #DDD; }
main .raw img { max-width: 100%; } main .raw { margin: 0 0 9px; }
main .lchip { display: inline-flex; align-items: center; gap: 4px; border: 0.5pt solid #BBB; padding: 0 5px; color: #191919; font-weight: 600; font-size: .95em; } main .lchip .lic { width: 11px; height: 11px; } main .lchip .lnm::before { content: attr(data-n); } main .lchip .lcp { display: none; } main .tlink { display: inline-block; border: 0.75pt solid #191919; padding: 0 5px; font-weight: 700; color: #191919; font-size: .95em; } main .tlink i { display: none; }
main .file { display: flex; align-items: center; gap: 9px; border: 0.5pt solid #CCC; padding: 7px 11px; margin: 0 0 9px; break-inside: avoid; } main .file .fi { font: 700 6.5pt "Courier New", monospace; letter-spacing: .1em; background: #191919; color: #fff; padding: 2px 5px; } main .file a { color: #191919; font-weight: 700; text-decoration: none; flex: 1; } main .file .fsz { font: 7.5pt "Courier New", monospace; color: #777; }
main .sub { display: flex; gap: 10px; align-items: baseline; border-bottom: 0.5pt solid #EEE; padding: 4px 0; color: #191919; } main .sub .st { font: 700 6.5pt "Courier New", monospace; letter-spacing: .08em; color: #888; min-width: 60px; }
section.log { margin-top: 28px; border-top: 0.75pt solid #191919; padding-top: 10px; } section.log h5 { font: 700 6.8pt "Courier New", monospace; letter-spacing: .12em; text-transform: uppercase; color: #999; margin: 0 0 8px; }
.cm { padding: 6px 0; border-bottom: 0.5pt solid #EEE; font-size: 9pt; break-inside: avoid; } .cmh { display: flex; gap: 8px; align-items: baseline; margin-bottom: 2px; } .cmh b { color: #191919; } .cmt { margin-left: auto; font: 7.5pt "Courier New", monospace; color: #AAA; }
.tag { font: 700 6.5pt "Courier New", monospace; letter-spacing: .08em; padding: 1px 4px; border: 0.75pt solid currentColor; } .tag.g { color: #0E7A4E; } .tag.y { color: #A2760A; }
main [data-b] { break-inside: avoid; } main .pb { height: 0; margin: 0; }
${(opt.breaks || []).map(id => `main [data-b="${id}"]`).join(', ')}${(opt.breaks || []).length ? ' { break-before: page; }' : ''}
footer.end { margin-top: 36px; padding-top: 8px; border-top: 0.5pt solid #DDD; display: flex; justify-content: space-between; gap: 16px; font: 6.5pt/1.5 Arial, sans-serif; color: #999; } @media print { footer.end { display: none; } }
</style></head><body>
<header class="lh"><img src="${logo}" alt="OFF BOX Studios"><div class="id"><b>${CO.legal}</b><span class="ar">${CO.legalAr}</span><span>CR ${CO.cr}&nbsp;&nbsp;·&nbsp;&nbsp;VAT ${CO.vat}</span><span>${CO.address}</span><span>${CO.email}</span></div></header>
<div class="kicker">${expEsc(crumbsOf(t).pillar || 'OFF BOX Studios')}</div>
<h1>${expEsc(title)}</h1>
${strip}
<main>${body || '<p style="color:#AAA">Nothing written on this page yet.</p>'}</main>
${cmHTML}
<footer class="end"><span>${CO.legal} · CR ${CO.cr} · VAT ${CO.vat}<br>${CO.address}</span><span style="text-align:right">${ref}<br>Prepared by ${expEsc(nameOf(st.me))}, ${expEsc(whenTxt)}</span></footer>
</body></html>`;
}
function exportMd(t, opt) {
  const list = trimBlocks(DOC.id === t.id ? docList() : []), lines = [`# ${String(t.name || '').replace(/^\s*OBJ\s*[:\-]\s*/i, '')}`, ''];
  if (opt.meta) { expMeta(t).forEach(([k, v]) => lines.push(`- **${k}:** ${v}`)); lines.push(''); }
  lines.push(blocksToMd(list.filter(b => b.k !== 'image' && b.k !== 'file').map(b => Object.assign({}, b, { r: b.k === 'code' ? [{ t: b.t }] : htmlToRich(b.t || '') }))));
  list.filter(b => b.k === 'file' && b.url).forEach(b => lines.push(`- 📎 [${b.name}](${b.url})`));
  if (opt.cm && CM.id === t.id && CM.list.length) { lines.push('', '## Notes & log', ''); CM.list.filter(c => !c._pending).forEach(c => lines.push(`- **${c.byName || nameOf(c.by)}**${c.kind === 'unblock' ? ' (solved)' : c.kind === 'block' ? ' (blocked)' : ''}: ${c.text}`)); }
  return lines.join('\n') + '\n';
}
function expFileName(t, ext) { return ('OFFBOX - ' + String(t.name || 'Task').replace(/^\s*OBJ\s*[:\-]\s*/i, '')).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) + '.' + ext; }
function expDownload(name, data, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
async function openExport() {
  const t = find(st.sel); if (!t) { toast('Open a task first'); return; }
  closeExport();
  const m = document.createElement('div'); m.id = 'obx-export';
  m.innerHTML = `<div class="ex-card" role="dialog" aria-label="Export">
    <div class="ex-prev"><div class="ex-paper"><iframe title="Preview"></iframe></div><div class="ex-load"><i></i><i></i><i></i></div></div>
    <div class="ex-side">
      <div class="ex-h"><span>EXPORT</span><button type="button" class="ex-x" title="Close"><i class="ti ti-x"></i></button></div>
      <div class="ex-t">${esc(String(t.name || '').replace(/^\s*OBJ\s*[:\-]\s*/i, ''))}</div>
      <div class="ex-pc">A4</div>
      <div class="ex-l">Format</div>
      <div class="ex-fmts">${[['pdf', 'ti-file-type-pdf', 'PDF', 'Print-ready, A4'], ['doc', 'ti-file-type-doc', 'Word', 'Opens in Word or Google Docs'], ['html', 'ti-world-www', 'Web page', 'One file, opens anywhere'], ['md', 'ti-markdown', 'Markdown', 'Plain text, no styling']].map(([k, ic, n, d]) => `<button type="button" data-f="${k}" class="${EXP.fmt === k ? 'on' : ''}"><i class="ti ${ic}"></i><b>${n}</b><span>${d}</span></button>`).join('')}</div>
      <div class="ex-l">Include</div>
      <label class="ex-sw"><input type="checkbox" data-o="meta" ${EXP.meta ? 'checked' : ''}><span></span>Point of contact</label>
      <label class="ex-sw"><input type="checkbox" data-o="cm" ${EXP.cm ? 'checked' : ''}><span></span>Notes &amp; log (internal comments)</label>
      <div class="ex-bars">${BAR5.map(c => `<i style="background:${c}"></i>`).join('')}</div>
      <button type="button" class="ex-go"><i class="ti ti-download"></i><span>Export</span></button>
    </div></div>`;
  document.body.appendChild(m);
  requestAnimationFrame(() => m.classList.add('on'));
  const fr = m.querySelector('iframe'), ld = m.querySelector('.ex-load');
  let html = '', seq = 0;
  const preview = async () => { const my = ++seq; ld.hidden = false; const pg = await paginate(t, EXP).catch(() => ({ breaks: [] })); html = await exportDocHTML(t, Object.assign({}, EXP, { breaks: pg.breaks })); if (my === seq) { const pc = m.querySelector('.ex-pc'); if (pc) pc.textContent = `A4 · ${pg.pages || 1} ${pg.pages === 1 ? 'page' : 'pages'}`; } if (my !== seq || !m.isConnected) return; fr.srcdoc = html; fr.onload = () => { ld.hidden = true; fit(); }; };
  const fit = () => { const pv = m.querySelector('.ex-prev'), pp = m.querySelector('.ex-paper'), d = fr.contentDocument; const sc = Math.min(1, (pv.clientWidth - 56) / 794), h = Math.max(1123, d && d.documentElement ? d.documentElement.scrollHeight : 1123); fr.style.height = h + 'px'; fr.style.transform = `scale(${sc})`; pp.style.width = Math.round(794 * sc) + 'px'; pp.style.height = Math.round(h * sc) + 'px'; };
  window.addEventListener('resize', EXP._rs = fit);
  preview();
  m.addEventListener('click', async e => {
    if (e.target === m || e.target.closest('.ex-x')) { closeExport(); return; }
    const f = e.target.closest('[data-f]'); if (f) { EXP.fmt = f.dataset.f; m.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === f)); return; }
    if (e.target.closest('.ex-go')) {
      const go = m.querySelector('.ex-go'); go.classList.add('busy');
      if (!html) { const pg = await paginate(t, EXP).catch(() => ({ breaks: [] })); html = await exportDocHTML(t, Object.assign({}, EXP, { breaks: pg.breaks })); }
      if (EXP.fmt === 'pdf') { fr.contentWindow.focus(); fr.contentWindow.print(); }
      else if (EXP.fmt === 'html') expDownload(expFileName(t, 'html'), html, 'text/html');
      else if (EXP.fmt === 'doc') expDownload(expFileName(t, 'doc'), html.replace('<html lang="en">', '<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">'), 'application/msword');
      else expDownload(expFileName(t, 'md'), exportMd(t, EXP), 'text/markdown');
      go.classList.remove('busy'); go.classList.add('done'); setTimeout(() => go.classList.remove('done'), 1400);
      emitOnce('exp:' + t.id, 20000, { tk: 1, i: 'ti-file-export', c: '#43D9FF', v: 'exported', o: t.name, to: EXP.fmt.toUpperCase() });
    }
  });
  m.addEventListener('change', e => { const o = e.target.dataset.o; if (o) { EXP[o] = e.target.checked; html = ''; preview(); } });
  document.addEventListener('keydown', EXP._esc = ev => { if (ev.key === 'Escape') closeExport(); });
}
function closeExport() { const m = byId('obx-export'); if (m) m.remove(); if (EXP._rs) window.removeEventListener('resize', EXP._rs); if (EXP._esc) document.removeEventListener('keydown', EXP._esc); }


// ---- A4 PAGES: lay the export out on a real A4 sheet, measure every block, break only between blocks ------
// The same breaks are drawn in the editor (Pages on) and forced in the export, so what you see is what prints.
const A4 = { w: 657.6, h: 994 - 6 };   // 210mm - 2*18mm wide, 297mm - 16mm - 18mm tall (96 dpi), a little slack
const PG = { on: (() => { try { return localStorage.getItem('obx_pages') === '1'; } catch (e) { return false; } })(), breaks: [], pages: 1, t: 0, seq: 0, sig: '' };
async function paginate(t, opt) {
  const html = await exportDocHTML(t, Object.assign({}, opt || EXP, { breaks: [] }));
  const fr = document.createElement('iframe'); fr.setAttribute('aria-hidden', 'true');
  fr.style.cssText = `position:fixed;left:-10000px;top:0;width:${Math.ceil(A4.w)}px;height:2000px;border:0;visibility:hidden;`;
  document.body.appendChild(fr);
  try {
    await new Promise(res => { fr.onload = res; fr.srcdoc = html.replace('</style>', 'html,body{background:#fff!important}body{padding:0!important;max-width:none!important;width:' + A4.w + 'px}footer.end{display:none!important}</style>'); });
    const d = fr.contentDocument; await Promise.all([...d.images].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; })));
    if (d.fonts && d.fonts.ready) await d.fonts.ready;
    const top0 = d.body.getBoundingClientRect().top, els = [...d.querySelectorAll('main [data-b]')];
    const breaks = []; let start = 0;
    const isHead = el => el && /^(H2|H3|H4)$/.test(el.tagName) || (el && el.classList.contains('tgl'));
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect(), cs = d.defaultView.getComputedStyle(el), mt = parseFloat(cs.marginTop) || 0;
      const top = r.top - top0, bot = r.bottom - top0;
      if (el.classList.contains('pb')) { breaks.push(el.dataset.b); start = top; return; }
      if (bot - start > A4.h && top - mt > start + 1) {
        let at = el, k = i;   // never leave a heading alone at the bottom of a page: it goes over with its text
        while (k > 0 && isHead(els[k - 1]) && (els[k - 1].getBoundingClientRect().top - top0) > start + 1) { k--; at = els[k]; }
        const at0 = at.getBoundingClientRect().top - top0 - (parseFloat(d.defaultView.getComputedStyle(at).marginTop) || 0);
        breaks.push(at.dataset.b); start = at0;
      }
    });
    // a forced break block itself is zero-height: the break goes on the block after it
    const ids = els.map(e => e.dataset.b), fixed = breaks.map(id => { const el = d.querySelector(`main [data-b="${CSS.escape(id)}"]`); return el && el.classList.contains('pb') ? (ids[ids.indexOf(id) + 1] || '') : id; }).filter(Boolean);
    return { breaks: [...new Set(fixed)], pages: fixed.length + 1 };
  } finally { fr.remove(); }
}
function schedulePages() {
  clearTimeout(PG.t);
  if (!PG.on) { clearPageMarks(); return; }
  PG.t = setTimeout(async () => {
    const t = find(DOC.id); if (!t || !DOC.data) return;
    const my = ++PG.seq, sig = DOC.id + ':' + docSig(docList()) + ':' + EXP.meta + EXP.cm;
    if (sig === PG.sig) { drawPageMarks(); return; }
    try { const r = await paginate(t); if (my !== PG.seq) return; PG.breaks = r.breaks; PG.pages = r.pages; PG.sig = sig; drawPageMarks(); } catch (e) { console.warn('[OBX] pages', e); }
  }, 450);
}
function clearPageMarks() { document.querySelectorAll('#obx-doc .obx-pgline').forEach(x => x.remove()); const c = byId('obx-pgcount'); if (c) c.remove(); }
function drawPageMarks() {
  const box = byId('obx-doc'); if (!box) return; clearPageMarks(); if (!PG.on) return;
  if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
  PG.breaks.forEach((id, i) => {
    const el = box.querySelector(`.obx-pb[data-b="${CSS.escape(id)}"]`); if (!el) return;
    const ln = document.createElement('div'); ln.className = 'obx-pgline'; ln.style.top = (el.offsetTop - 1) + 'px';
    ln.innerHTML = `<span>PAGE ${i + 2}</span>`; box.appendChild(ln);
  });
  const c = document.createElement('div'); c.id = 'obx-pgcount'; c.textContent = `A4 · ${PG.pages} ${PG.pages === 1 ? 'page' : 'pages'}`; box.appendChild(c);
}
function togglePages() {
  PG.on = !PG.on; try { localStorage.setItem('obx_pages', PG.on ? '1' : '0'); } catch (e) {}
  const b = document.querySelector('#obx-info-wide [data-pages]'); if (b) b.classList.toggle('on', PG.on);
  PG.sig = ''; schedulePages();
}


// ---- photos and files from a phone, and image sizes --------------------------------------------------------
function pickMedia(accept, afterId) {
  const ed = curEd(), b0 = ed && blkOf(ed), after = afterId || (b0 ? b0.id : '') || (DOC.lastB && DOC.data && DOC.data.b[DOC.lastB] ? DOC.lastB : '');
  DOC.hold = Date.now();
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; if (accept) inp.accept = accept;
  inp.style.display = 'none'; document.body.appendChild(inp);
  inp.addEventListener('change', () => { const fl = [...(inp.files || [])]; inp.remove(); if (fl.length) addMedia(fl, after); setTimeout(() => { DOC.hold = 0; }, 1500); });
  inp.addEventListener('cancel', () => { DOC.hold = 0; inp.remove(); });
  inp.click();
}
// tap an image: a small bar with sizes (S M L Full) and delete; on a computer the corner handle drags the size
const IMG_SZ = [['S', 0.33], ['M', 0.5], ['L', 0.75], ['Full', 1]];
function selectImg(pb) {
  document.querySelectorAll('#obx-doc .obx-pb.imgsel').forEach(x => { if (x !== pb) { x.classList.remove('imgsel'); const bar = x.querySelector('.imgbar'); if (bar) bar.remove(); } });
  if (!pb || pb.classList.contains('imgsel')) return;
  const b = DOC.data && DOC.data.b[pb.dataset.b]; if (!b) return;
  pb.classList.add('imgsel');
  const bar = document.createElement('div'); bar.className = 'imgbar'; bar.setAttribute('contenteditable', 'false');
  const cur = b.sz || 1;
  bar.innerHTML = '<button type="button" data-crop="1" title="Crop and flip"><i class="ti ti-crop"></i></button><button type="button" data-fh="1" title="Flip horizontal"><i class="ti ti-flip-vertical"></i></button><button type="button" data-fv="1" title="Flip vertical"><i class="ti ti-flip-horizontal"></i></button><i class="sep"></i><button type="button" data-del="1" title="Delete image"><i class="ti ti-trash"></i></button>';
  bar.addEventListener('pointerdown', e => e.preventDefault());
  bar.addEventListener('click', e => {
    e.stopPropagation();
    const z = e.target.closest('[data-sz]'), d = e.target.closest('[data-del]');
    if (z) { setImgSize(b, +z.dataset.sz); bar.querySelectorAll('[data-sz]').forEach(x => x.classList.toggle('on', x === z)); }
    if (d) { removeBlock(b.id); renderDoc(); }
    if (e.target.closest('[data-crop]')) openCrop(b);
    if (e.target.closest('[data-fh]')) editImage(b, { fh: true });
    if (e.target.closest('[data-fv]')) editImage(b, { fv: true });
  });
  pb.querySelector('.imgw').appendChild(bar);
}
function setImgSize(b, v) { b.sz = v >= 0.99 ? undefined : Math.round(v * 100) / 100; if (!b.sz) delete b.sz; touch(b.id); layoutMedia(); if (PG.on) { PG.sig = ''; schedulePages(); } }
document.addEventListener('click', e => {
  const im = e.target.closest && e.target.closest('#obx-doc .imgw');
  if (im) { const pb = im.closest('.obx-pb'); if (!e.target.closest('.imgbar')) selectImg(pb); return; }
  if (!(e.target.closest && e.target.closest('.imgbar'))) selectImg(null);
}, true);
document.addEventListener('pointerdown', e => {
  const h = e.target.closest && e.target.closest('#obx-doc .imgrs'); if (!h) return;
  e.preventDefault(); e.stopPropagation();
  const pb = h.closest('.obx-pb'), w = pb.querySelector('.imgw'), im = pb.querySelector('img'), b = DOC.data.b[pb.dataset.b]; if (!b || !im) return;
  const edge = h.dataset.e || 'c', maxC = Math.max(4, Math.floor(w.clientWidth / GRID)), r0 = (im.naturalHeight || 3) / (im.naturalWidth || 4);
  const rc = im.getBoundingClientRect(), c0 = Math.max(2, Math.round(rc.width / GRID)), w0 = c0 * GRID, h0 = Math.max(2, Math.round(rc.height / GRID)) * GRID, x0 = e.clientX, y0 = e.clientY;
  let cols = c0, rows = Math.round(h0 / GRID), keepRows = edge === 'b' || (edge === 'r' && !!b.rows);
  pb.classList.add('imgsizing'); try { h.setPointerCapture(e.pointerId); } catch (x) {}
  const tip = document.createElement('span'); tip.className = 'imgtip'; w.appendChild(tip);
  const mv = ev => {
    if (edge !== 'b') cols = Math.max(2, Math.min(maxC, Math.round((w0 + ev.clientX - x0) / GRID)));
    if (edge === 'b') rows = Math.max(2, Math.min(40, Math.round((h0 + ev.clientY - y0) / GRID)));
    else if (!keepRows) rows = Math.max(2, Math.round(cols * GRID * r0 / GRID));
    im.style.width = cols * GRID + 'px'; im.style.height = rows * GRID + 'px'; im.style.objectFit = 'cover';
    tip.textContent = cols + ' × ' + rows;
  };
  const up = () => {
    h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); tip.remove(); pb.classList.remove('imgsizing');
    b.cols = cols; if (keepRows) b.rows = rows; else delete b.rows;
    b.sz = Math.min(1, cols * GRID / Math.max(GRID, w.clientWidth)); touch(b.id); layoutMedia(); if (PG.on) { PG.sig = ''; schedulePages(); }
  };
  h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}, true);

// phone: while writing, the comments step aside so the page gets the screen; they come back when you're done
document.addEventListener('focusin', e => { if (e.target.closest && e.target.closest('#obx-doc') && mbarOn()) document.body.classList.add('obx-writing'); });
document.addEventListener('focusout', e => { if (e.target.closest && e.target.closest('#obx-doc')) setTimeout(() => { const a = document.activeElement; if (!(a && a.closest && a.closest('#obx-doc'))) document.body.classList.remove('obx-writing'); }, 120); });

// phone keyboard: the page fits the space above the keyboard and its toolbar, and the line you're typing stays in view
(function keepCaretVisible() {
  const vv = window.visualViewport; if (!vv) return;
  const scrollParent = el => { for (let n = el; n && n !== document.body; n = n.parentElement) { const cs = getComputedStyle(n); if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) return n; } return document.scrollingElement; };
  const caretRect = () => { const sel = window.getSelection(); if (!sel || !sel.rangeCount) return null; const r = sel.getRangeAt(0).cloneRange(); r.collapse(false); let rc = r.getClientRects()[0] || r.getBoundingClientRect(); if ((!rc || !rc.height) && sel.focusNode) { const el = sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement; rc = el && el.getBoundingClientRect(); } return rc && rc.height ? rc : null; };
  let raf = 0;
  const fit = () => {
    raf = 0;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty('--obx-vvh', Math.round(vv.height) + 'px');
    document.body.classList.toggle('obx-kb', kb > 80 && mbarOn());
    document.body.classList.toggle('obx-tight', mbarOn() && vv.height < 620);   // keyboard up on a phone: the status row tucks away while writing
    if (!mbarOn()) return;
    const a = document.activeElement; if (!(a && a.closest && a.closest('#obx-doc'))) return;
    const rc = caretRect(); if (!rc) return;
    const bar = byId('obx-mbar'), barH = bar && bar.classList.contains('on') ? bar.getBoundingClientRect().height : 0;
    const bottom = vv.offsetTop + vv.height - barH - 28, top = vv.offsetTop + 96;
    const sp = scrollParent(a);
    if (rc.bottom > bottom) sp.scrollTop += rc.bottom - bottom;
    else if (rc.top < top) sp.scrollTop -= top - rc.top;
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(fit); };
  let busy = 0; const hands = () => { busy = Date.now(); };
  ['touchstart', 'touchmove', 'wheel', 'pointerdown'].forEach(ev => document.addEventListener(ev, hands, { passive: true, capture: true }));
  const _later = later; const laterIdle = () => { if (Date.now() - busy > 900) _later(); };
  vv.addEventListener('resize', () => { _later(); setTimeout(laterIdle, 250); });
  document.addEventListener('input', e => { if (e.target.closest && e.target.closest('#obx-doc')) _later(); });
  document.addEventListener('focusin', e => { if (e.target.closest && e.target.closest('#obx-doc')) { setTimeout(later, 60); setTimeout(later, 350); setTimeout(later, 700); } });
})();

// link buttons: press to open, the copy button copies the address, double-click the name to rename it
document.addEventListener('click', e => {
  const c = e.target.closest && e.target.closest('.lchip'); if (!c) return;
  e.preventDefault(); e.stopPropagation();
  const url = c.dataset.h || ''; if (!url) return;
  if (e.target.closest('.lcp')) {
    const done = () => { c.classList.remove('copied'); void c.offsetWidth; c.classList.add('copied'); const i = c.querySelector('.lcp i'); if (i) { i.className = 'ti ti-check'; clearTimeout(c._ct); c._ct = setTimeout(() => { i.className = 'ti ti-copy'; c.classList.remove('copied'); }, 1300); } };
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(done, () => { const t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (x) {} t.remove(); });
    return;
  }
  if (c.closest('.renaming')) return;
  { let u; try { u = new URL(url, location.href); } catch (er) {} if (u && u.origin === location.origin && u.searchParams.get('t') && u.searchParams.get('cm')) { clearTimeout(c._ot); c._ot = setTimeout(() => cmGo(u.searchParams.get('t'), u.searchParams.get('cm')), 200); return; } }   // a message on this site: jump to it right here
  clearTimeout(c._ot); c._ot = setTimeout(() => window.open(url, '_blank', 'noopener'), 260);   // wait a moment: a double-click renames instead
}, true);
document.addEventListener('dblclick', e => {
  const c = e.target.closest && e.target.closest('#obx-doc .lchip'); if (!c || e.target.closest('.lcp')) return;
  e.preventDefault(); e.stopPropagation(); clearTimeout(c._ot);
  const nm = c.querySelector('.lnm'), ed = c.closest('.tx'); if (!nm || !ed) return;
  const inp = document.createElement('input'); inp.className = 'lren'; inp.value = nm.dataset.n || ''; inp.size = Math.max(6, inp.value.length);
  c.classList.add('renaming'); nm.replaceWith(inp); inp.focus(); inp.select();
  let over = false;
  const fin = keep => { if (over || !inp.isConnected) return; over = true; const v = inp.value.trim(); const sp = document.createElement('span'); sp.className = 'lnm'; sp.dataset.n = keep && v ? v : (nm.dataset.n || ''); inp.replaceWith(sp); c.classList.remove('renaming');
    const b = blkOf(ed); if (b) { b.t = cleanHtml(ed.innerHTML); touch(b.id); } };
  inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); fin(true); } if (ev.key === 'Escape') { ev.preventDefault(); fin(false); } });
  inp.addEventListener('input', ev => { ev.stopPropagation(); inp.size = Math.max(6, inp.value.length); });
  inp.addEventListener('blur', () => fin(true));
  ['beforeinput', 'paste', 'keyup'].forEach(t => inp.addEventListener(t, ev => ev.stopPropagation()));
}, true);

// press a task button: open that task
document.addEventListener('click', e => {
  const c = e.target.closest && e.target.closest('#obx-doc .tlink, .obx-info .tlink'); if (!c) return;
  e.preventDefault(); e.stopPropagation();
  const id = c.dataset.tk; if (id && find(id)) selectTask(id); else toast('That task is not in the list any more');
}, true);

// the line you were last on, kept even when a picker or the phone's file chooser takes the focus away
document.addEventListener('selectionchange', () => { const ed = curEd(), b = ed && blkOf(ed); if (b) DOC.lastB = b.id; });

// ---- crop and flip: a new picture is made from the current one, so Notion gets exactly what you see ------------
// The very first picture is kept (b.orig) so Reset brings it back.
function loadImg(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
async function editImage(b, op) {
  const d = await imgData(b.img); if (!d) return;
  const im = await loadImg(d.src), W = im.naturalWidth, H = im.naturalHeight;
  const cr = op.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.round(cr.x * W), sy = Math.round(cr.y * H), sw = Math.max(8, Math.round(cr.w * W)), sh = Math.max(8, Math.round(cr.h * H));
  const c = document.createElement('canvas'); c.width = sw; c.height = sh; const x = c.getContext('2d');
  x.translate(op.fh ? sw : 0, op.fv ? sh : 0); x.scale(op.fh ? -1 : 1, op.fv ? -1 : 1);
  x.drawImage(im, sx, sy, sw, sh, 0, 0, sw, sh);
  let data = c.toDataURL('image/webp', 0.86); if (!/^data:image\/webp/.test(data)) data = c.toDataURL('image/png');
  if (data.length > 900000) data = c.toDataURL('image/webp', 0.7);
  await saveImgVersion(b, data, sw, sh);
}
async function saveImgVersion(b, data, iw, ih) {
  const pageId = DOC.id, id = 'i' + bid().slice(1);
  IMGC.set(id, Promise.resolve({ src: data, iw, ih }));
  if (!b.orig) b.orig = b.img;
  b.img = id; touch(b.id); renderDoc();
  const pb = document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(b.id)}"]`); if (pb) { popMedia(b.id, true); selectImg(pb); }
  try { await setDoc(doc(db, 'images', id), { data, iw, ih, page: pageId, name: 'edited', by: canonical(st.me), at: serverTimestamp() }); popMedia(b.id, false); docState('Image saved', 'ok'); }
  catch (e) { toast('Could not save the edited image (' + (e.code || e.message) + ')'); }
}
function closeCrop() { const m = byId('obx-crop'); if (m) m.remove(); }
async function openCrop(b) {
  const d = await imgData(b.img); if (!d) return; closeCrop();
  const m = document.createElement('div'); m.id = 'obx-crop';
  m.innerHTML = `<div class="cr-stage"><div class="cr-wrap"><img alt=""><div class="cr-box"><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i><b class="g1"></b><b class="g2"></b></div></div></div>
    <div class="cr-bar"><button type="button" data-a="fh" title="Flip horizontal"><i class="ti ti-flip-vertical"></i></button><button type="button" data-a="fv" title="Flip vertical"><i class="ti ti-flip-horizontal"></i></button>${b.orig ? '<button type="button" data-a="reset" title="Back to the original picture"><i class="ti ti-restore"></i></button>' : ''}<span class="sp"></span><button type="button" data-a="cancel">Cancel</button><button type="button" data-a="done" class="go">Done</button></div>`;
  document.body.appendChild(m); requestAnimationFrame(() => m.classList.add('on'));
  const img = m.querySelector('img'), wrap = m.querySelector('.cr-wrap'), box = m.querySelector('.cr-box');
  let fh = false, fv = false, r = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
  img.src = d.src;
  const paint = () => { box.style.left = r.x * 100 + '%'; box.style.top = r.y * 100 + '%'; box.style.width = r.w * 100 + '%'; box.style.height = r.h * 100 + '%'; img.style.transform = `scale(${fh ? -1 : 1},${fv ? -1 : 1})`; };
  paint();
  box.addEventListener('pointerdown', e => {
    e.preventDefault(); const h = e.target.dataset && e.target.dataset.h, wr = wrap.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, r0 = Object.assign({}, r);
    box.setPointerCapture(e.pointerId);
    const mv = ev => {
      const dx = (ev.clientX - x0) / wr.width, dy = (ev.clientY - y0) / wr.height, min = 0.06;
      if (!h) { r.x = Math.min(1 - r0.w, Math.max(0, r0.x + dx)); r.y = Math.min(1 - r0.h, Math.max(0, r0.y + dy)); }
      else {
        if (h.includes('w')) { const nx = Math.min(r0.x + r0.w - min, Math.max(0, r0.x + dx)); r.w = r0.w + (r0.x - nx); r.x = nx; }
        if (h.includes('e')) r.w = Math.min(1 - r0.x, Math.max(min, r0.w + dx));
        if (h.includes('n')) { const ny = Math.min(r0.y + r0.h - min, Math.max(0, r0.y + dy)); r.h = r0.h + (r0.y - ny); r.y = ny; }
        if (h.includes('s')) r.h = Math.min(1 - r0.y, Math.max(min, r0.h + dy));
      }
      paint();
    };
    const up = () => { box.removeEventListener('pointermove', mv); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); };
    box.addEventListener('pointermove', mv); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  });
  m.addEventListener('click', async e => {
    const a = e.target.closest('[data-a]') && e.target.closest('[data-a]').dataset.a; if (!a) return;
    if (a === 'fh') { fh = !fh; paint(); } else if (a === 'fv') { fv = !fv; paint(); }
    else if (a === 'cancel') closeCrop();
    else if (a === 'reset') { closeCrop(); b.img = b.orig; delete b.orig; touch(b.id); renderDoc(); }
    else if (a === 'done') {
      closeCrop();
      // the box is drawn over the flipped picture: map it back to the original before cutting
      const cr = { x: fh ? 1 - r.x - r.w : r.x, y: fv ? 1 - r.y - r.h : r.y, w: r.w, h: r.h };
      const full = cr.w > 0.995 && cr.h > 0.995;
      if (full && !fh && !fv) return;
      editImage(b, { crop: full ? null : cr, fh, fv });
    }
  });
}


// ---- writing inside a task toggle: edits go straight to that task's own page (and on to its Notion page) ----------
const INNER_K = new Set(['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'quote', 'toggle', 'callout']);
const INNER = { t: new Map(), push: new Map() };
function innerCtx(el) { const tx = el && el.closest && el.closest('.tlbody .tx[contenteditable="true"]'); if (!tx) return null; const body = tx.closest('.tlbody'), pb = tx.closest('.obx-pb'); return body && pb ? { tx, body, pb, doc: body.dataset.doc, bid: pb.dataset.b } : null; }
function innerData(docId) { const c = TLCACHE.get(docId); return c && c.data; }
function innerSave(docId, fields) {
  const f = Object.assign({ updatedAt: serverTimestamp(), updatedBy: st.me }, fields);
  updateDoc(docRef(docId), f).then(() => docState('Saved', 'ok')).catch(e => { console.warn('[OBX] inner save', e.code || e); docState('Not saved', 'err'); });
  clearTimeout(INNER.push.get(docId)); INNER.push.set(docId, setTimeout(() => pushNotion(docId), 3500));
}
function innerText(c) {
  const data = innerData(c.doc); const b = data && data.b[c.bid]; if (!b) return;
  b.t = cleanHtml(c.tx.innerHTML); const c2 = TLCACHE.get(c.doc); if (c2) c2.at = Date.now();
  const fresh = c.body.dataset.fresh === c.bid;
  clearTimeout(INNER.t.get(c.doc + c.bid)); INNER.t.set(c.doc + c.bid, setTimeout(() => { if (fresh) { delete c.body.dataset.fresh; setDoc(docRef(c.doc), { order: data.order, b: { [c.bid]: storeB(b) }, task: c.doc, updatedAt: serverTimestamp(), updatedBy: st.me }, { merge: true }).then(() => docState('Saved', 'ok')).catch(e => docState('Not saved', 'err')); clearTimeout(INNER.push.get(c.doc)); INNER.push.set(c.doc, setTimeout(() => pushNotion(c.doc), 3500)); } else innerSave(c.doc, { ['b.' + c.bid]: storeB(b) }); }, 500));
}
['input', 'beforeinput', 'paste', 'keyup'].forEach(ev => document.addEventListener(ev, e => { const c = innerCtx(e.target); if (!c) return; e.stopPropagation(); if (ev === 'input') innerText(c); }, true));
document.addEventListener('keydown', e => {
  const c = innerCtx(e.target); if (!c) return;
  e.stopPropagation();   // the page around it must not treat these keys as its own
  const data = innerData(c.doc); if (!data) return;
  const i = data.order.indexOf(c.bid);
  if (e.key === 'Enter' && !e.shiftKey) {   // a new line under this one, in that task's page
    e.preventDefault(); const cur = data.b[c.bid];
    const nb = { id: bid(), k: /list_item|to_do/.test(cur.k) ? cur.k : 'paragraph', t: '', d: cur.d || 0 }; if (nb.k === 'to_do') nb.x = false;
    data.b[nb.id] = nb; data.order.splice(i + 1, 0, nb.id);
    innerSave(c.doc, { order: data.order, ['b.' + nb.id]: storeB(nb) });
    const el = document.createElement('div'); el.innerHTML = blockHTML(nb, 0, false).replace(' cur"', '"'); const pbn = el.firstElementChild; c.pb.after(pbn);
    const tx = pbn.querySelector('.tx'); if (tx) { tx.setAttribute('contenteditable', 'true'); tx.focus(); }
  } else if (e.key === 'Backspace' && !c.tx.textContent.length && data.order.length > 1) {   // an empty line goes away
    e.preventDefault(); const prev = c.pb.previousElementSibling;
    data.order.splice(i, 1); delete data.b[c.bid]; innerSave(c.doc, { order: data.order, ['b.' + c.bid]: deleteField() });
    c.pb.remove(); const ptx = prev && prev.querySelector('.tx[contenteditable="true"]');
    if (ptx) { ptx.focus(); const r = document.createRange(); r.selectNodeContents(ptx); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
  }
}, true);

// breadcrumbs: full names whenever they fit; parents shrink to boxes one by one only when the line is too short
function fitCrumb(c) {
  const ps = [...c.querySelectorAll('.lv i')]; if (!ps.length) return;
  ps.forEach(i => i.classList.remove('sq'));
  const obj = c.querySelector(':scope > span');
  const tight = () => c.scrollWidth > c.clientWidth + 1 || (obj && obj.scrollWidth > obj.clientWidth + 1);
  for (let k = ps.length - 1; k >= 0 && tight(); k--) ps[k].classList.add('sq');
}
let _crT = 0;
/* new crumbs are fitted on their own; only a resize refits every crumb on the page (opening a task used to refit ~100) */
let _crNew = new Set(), _crAll = false;
function fitCrumbs() { _crT = 0; const all = _crAll; _crAll = false; const list = all ? document.querySelectorAll('.obx-crumb') : [..._crNew].filter(c => c.isConnected); _crNew = new Set(); list.forEach(c => { if (c.offsetParent) fitCrumb(c); }); }
const fitCrumbsSoon = () => { _crAll = true; if (!_crT) _crT = setTimeout(() => requestAnimationFrame(fitCrumbs), 80); };
const fitNewSoon = () => { if (!_crT) _crT = setTimeout(() => requestAnimationFrame(fitCrumbs), 80); };
new MutationObserver(ms => { let any = false; ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; if (n.classList.contains('obx-crumb')) { _crNew.add(n); any = true; } else if (n.querySelector) n.querySelectorAll('.obx-crumb').forEach(c => { _crNew.add(c); any = true; }); })); if (any) fitNewSoon(); }).observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('resize', fitCrumbsSoon);
try { new ResizeObserver(fitCrumbsSoon).observe(document.body); } catch (e) {}


// ---- the cursor: drawn by the page so it can say where you are and what you're doing ------------------------------
// Glides between spots, breathes when idle, glows while you type, flashes pink when you delete. Bold makes it thicker,
// italic slants it, code turns it green, links blue; headings make it taller. Entering a new kind of line shows a
// small tag (HEADING 1, LIST, CODE…). Selections across lines light up each line in the gutter.
const CUR = { el: null, tag: null, kind: '', t: 0, raf: 0, tagT: 0 };
const CUR_KIND = { heading_1: 'HEADING 1', heading_2: 'HEADING 2', heading_3: 'HEADING 3', bulleted_list_item: 'LIST', numbered_list_item: 'NUMBERED', to_do: 'TO-DO', quote: 'QUOTE', callout: 'CALLOUT', code: 'CODE', toggle: 'TOGGLE', paragraph: 'TEXT' };
function curEls() {
  if (!CUR.el) { CUR.el = document.createElement('div'); CUR.el.id = 'obx-cur'; CUR.el.innerHTML = '<i></i>'; document.body.appendChild(CUR.el); }
  if (!CUR.tag) { CUR.tag = document.createElement('div'); CUR.tag.id = 'obx-curtag'; document.body.appendChild(CUR.tag); }
  return CUR.el;
}
function caretBox() {
  const sel = window.getSelection(); if (!sel || !sel.rangeCount) return null;
  const n = sel.focusNode, el = n && (n.nodeType === 1 ? n : n.parentElement);
  const ed = el && el.closest && el.closest('#obx-doc .tx[contenteditable="true"], #obx-doc .tx, #obx-doc .cell');
  if (!ed || !ed.isContentEditable) return null;
  const r = document.createRange(); try { r.setStart(sel.focusNode, sel.focusOffset); } catch (e) { return null; } r.collapse(true);
  let rc = [...r.getClientRects()].pop();
  const cs = getComputedStyle(ed), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 24, fs = parseFloat(cs.fontSize) || 15;
  if (!rc || (!rc.height && !rc.width && !rc.left)) {   // empty line: sit at its start
    const er = ed.getBoundingClientRect(); rc = { left: er.left + (parseFloat(cs.paddingLeft) || 0), top: er.top + (parseFloat(cs.paddingTop) || 0), height: lh };
  }
  const h = Math.min(lh, Math.max(fs * 1.25, rc.height || lh));
  return { x: rc.left, y: rc.top + ((rc.height || lh) - h) / 2, h, ed, el, sel };
}
function paintCur() {
  CUR.raf = 0;
  const c = curEls(), a = document.activeElement, inDoc = a && a.closest && a.closest('#obx-doc');
  const sel = window.getSelection();
  // lines inside a selection that spans several of them
  document.querySelectorAll('#obx-doc .obx-pb.xsel').forEach(x => x.classList.remove('xsel'));
  if (inDoc && sel && sel.rangeCount && !sel.isCollapsed) {
    const rg = sel.getRangeAt(0); const pbs = [...document.querySelectorAll('#obx-doc > .obx-pb')].filter(pb => rg.intersectsNode(pb));
    if (pbs.length > 1) pbs.forEach(pb => pb.classList.add('xsel'));
  }
  if (DOC.mediaSel && inDoc) {   // a picture (or other block) is selected: the cursor frames it
    const pb = document.querySelector(`#obx-doc > .obx-pb[data-b="${CSS.escape(DOC.mediaSel)}"]`), tgt = pb && (pb.querySelector('.imgw img, .filew .fl, .tl, .hr, .pgb, .raw') || pb);
    if (tgt) { const r = tgt.getBoundingClientRect(); c.className = 'on media' + (tgt.tagName === 'IMG' ? ' img' : ''); c.style.transitionDuration = '0ms'; c.style.transform = `translate(${Math.round(r.left - 3)}px, ${Math.round(r.top - 3)}px)`; c.style.height = Math.round(r.height + 6) + 'px'; c.style.width = Math.round(r.width + 6) + 'px';
      if (CUR.pos) curTrail(CUR.pos, [Math.round(r.left), Math.round(r.top)], Math.min(40, Math.round(r.height)), 'mv', null); CUR.pos = [Math.round(r.left), Math.round(r.top)]; document.body.classList.add('obx-owncur'); return; }
  }
  c.style.width = '';
  const box = inDoc && sel && sel.isCollapsed ? caretBox() : null;
  if (box) document.body.classList.add('obx-owncur');
  if (!box) {   // lost the caret: wait a moment (a line being redrawn, focus hopping to the new line) before hiding, so it never blinks out
    if (c.dataset.on === '1' && !CUR.hideT && inDoc !== false) { CUR.hideT = setTimeout(() => { CUR.hideT = 0; if (!caretBox() || !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#obx-doc'))) { c.classList.remove('on'); c.dataset.on = ''; document.body.classList.remove('obx-owncur'); if (CUR.tag) CUR.tag.className = ''; CUR.kind = ''; } else curSoon(); }, 220); document.body.classList.add('obx-owncur'); return; }
    if (CUR.hideT) { document.body.classList.add('obx-owncur'); return; }
    c.classList.remove('on'); c.dataset.on = ''; if (CUR.tag) CUR.tag.className = ''; CUR.kind = ''; return; }
  clearTimeout(CUR.hideT); CUR.hideT = 0;
  const pb = box.ed.closest('.obx-pb'), b = pb && DOC.data && DOC.data.b[pb.dataset.b];
  let kind = b ? b.k : 'paragraph';
  const inA = box.el.closest('a'), inCode = box.el.closest('code') || kind === 'code';
  let bold = false, ital = false; try { bold = document.queryCommandState('bold'); ital = document.queryCommandState('italic'); } catch (e) {}
  c.className = 'on' + (c.classList.contains('fly') ? ' fly' : '') + (bold ? ' b' : '') + (ital ? ' i' : '') + (inCode ? ' code' : '') + (inA ? ' link' : '') + (/^heading/.test(kind) ? ' hd' : '') + (c.classList.contains('typ') ? ' typ' : '') + (c.classList.contains('del') ? ' del' : '');
  const nx = Math.round(box.x), ny = Math.round(box.y), was = CUR.pos, wasOn = c.dataset.on === '1';
  const dist = was ? Math.hypot(nx - was[0], ny - was[1]) : 0;
  // travel time grows with distance: a letter is a quick hop, a jump across the page is a visible flight
  const lineMove = was && wasOn && Math.abs(ny - was[1]) > 3 && dist < 600;
  c.style.transitionDuration = (lineMove ? Math.round(Math.min(150, 70 + dist * 0.25)) : 0) + 'ms, 120ms, 120ms';   // along a line: instant; to another line: a short glide, trail behind it
  if (wasOn && was && dist > 36) {   // a fading ghost where it left from
    const g = document.createElement('div'); g.className = 'obx-curghost'; g.style.transform = `translate(${was[0]}px, ${was[1]}px)`; g.style.height = (CUR.h || box.h) + 'px';
    document.body.appendChild(g); setTimeout(() => g.remove(), 420);
    c.classList.add('fly'); clearTimeout(CUR.flyT); CUR.flyT = setTimeout(() => c.classList.remove('fly'), Math.min(340, 90 + dist * 0.45));
  }
  const typing = was && CUR.actAt && Date.now() - CUR.actAt < 160;
  if (typing && Math.abs(ny - was[1]) > 3) curTrail(was, [nx, ny], Math.round(box.h), CUR.act === 'del' ? 'del' : 'mv', null);   // typing onto a new line still sweeps
  c.style.transform = `translate(${nx}px, ${ny}px)`; c.style.height = Math.round(box.h) + 'px';
  if (was && !(CUR.actAt && Date.now() - CUR.actAt < 160) && dist > 3) curTrail(was, [nx, ny], Math.round(box.h), 'mv', null);
  CUR.pos = [nx, ny]; CUR.h = Math.round(box.h); c.dataset.on = '1';
  if (pb && pb.closest('#obx-doc') === byId('obx-doc') && DOC.id && b) { try { setEdit(DOC.id, b.id, caretOffset(box.ed)); } catch (e) {} }
  // a new kind of line: say which
  const label = inCode ? 'CODE' : inA ? 'LINK' : (CUR_KIND[kind] || '');
  if (label === 'TEXT') CUR.kind = 'TEXT';   // ordinary lines need no tag
  else if (label && label !== CUR.kind) {
    CUR.kind = label; const tg = CUR.tag; tg.textContent = label; tg.style.transform = `translate(${Math.round(box.x + 8)}px, ${Math.round(box.y - 18)}px)`;
    tg.className = 'on' + (inCode ? ' code' : inA ? ' link' : ''); clearTimeout(CUR.tagT); CUR.tagT = setTimeout(() => { tg.className = ''; }, 900);
  }
  // moved: start breathing again from full
  c.classList.remove('idle'); void c.offsetWidth; clearTimeout(CUR.t); CUR.t = setTimeout(() => c.classList.add('idle'), 600);
}
const curSoon = () => { if (!CUR.raf) CUR.raf = requestAnimationFrame(() => { paintCur(); try { paintRemoteCarets(); } catch (e) {} }); };
document.addEventListener('selectionchange', curSoon);
document.addEventListener('scroll', curSoon, true);
window.addEventListener('resize', curSoon);
document.addEventListener('focusin', curSoon); document.addEventListener('focusout', () => setTimeout(curSoon, 0));
document.addEventListener('beforeinput', e => {
  if (!(e.target.closest && e.target.closest('#obx-doc'))) return;
  const c = curEls(), del = /^delete/.test(e.inputType || '');
  c.classList.remove('typ', 'del'); void c.offsetWidth; c.classList.add(del ? 'del' : 'typ'); CUR.act = del ? 'del' : 'typ'; CUR.actAt = Date.now(); CUR.data = del ? '' : String(e.data || '');
  clearTimeout(CUR.fx); CUR.fx = setTimeout(() => c.classList.remove('typ', 'del'), del ? 260 : 180);
}, true);
document.addEventListener('input', e => { if (e.target.closest && e.target.closest('#obx-doc')) curSoon(); }, true);

// phones: the move handle sits at the page box's left edge (measured), whatever margins the page has
function fitGrips() {
  const box = byId('obx-doc'), sc = box && box.closest('#obx-docscroll'); if (!box || !sc) return;
  const edge = Math.round(sc.getBoundingClientRect().left + (parseFloat(getComputedStyle(sc).borderLeftWidth) || 0) - box.getBoundingClientRect().left - (parseFloat(getComputedStyle(box).paddingLeft) || 0));
  box.style.setProperty('--obx-edge', edge + 'px');
}
window.addEventListener('resize', () => requestAnimationFrame(fitGrips));


// ---- cursor trails, and everyone's cursors -------------------------------------------------------------------
// A move leaves a fading streak from where the cursor was to where it went (blue; red while deleting).
// Teammates in the same page see your cursor live in your colour with your name, trail included, and you see theirs.
// one swept shape: the cursor's height, stretched from where it was to where it is, solid at the new end
function curTrail(a, b, h, kind, color) {
  const dx = b[0] - a[0], dy = b[1] - a[1]; if (Math.hypot(dx, dy) < 2) return;
  const now = performance.now(); if (!color && now - (CUR.trT || 0) < 14) return; if (!color) CUR.trT = now;
  if (document.querySelectorAll('svg.obx-trail').length > 24) return;
  const col = color || (kind === 'del' ? '#FF518F' : '#43D9FF'), pad = 8, wv = Math.abs(dx) < 6 ? 5 : 2;   // up/down: a wider band so the move reads
  const L = Math.min(a[0], b[0]) - pad, T = Math.min(a[1], b[1]) - pad, W = Math.abs(dx) + pad * 2 + 3, H = Math.abs(dy) + h + pad * 2;
  const ax = a[0] - L, ay = a[1] - T, bx = b[0] - L, by = b[1] - T, id = 'g' + Math.random().toString(36).slice(2, 8);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'obx-trail sw'); svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.style.left = L + 'px'; svg.style.top = T + 'px';
  svg.innerHTML = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${ax}" y1="${ay + h / 2}" x2="${bx}" y2="${by + h / 2}"><stop offset="0" stop-color="${col}" stop-opacity="0"/><stop offset="1" stop-color="${col}" stop-opacity="0.85"/></linearGradient></defs>`
    + `<polygon points="${ax - (wv > 2 ? 1 : 0)},${ay} ${bx - (wv > 2 ? 1.5 : 0)},${by} ${bx + wv},${by} ${bx + wv},${by + h} ${bx - (wv > 2 ? 1.5 : 0)},${by + h} ${ax - (wv > 2 ? 1 : 0)},${ay + h}" fill="url(#${id})"/>`;
  document.body.appendChild(svg); setTimeout(() => svg.remove(), 480);
}
// a letter just written: a flat box behind it and the letter itself in blue, both fading to nothing over a second
function letterFx(box) {
  const sel = window.getSelection(), n = sel && sel.focusNode, off = sel && sel.focusOffset; if (!n || n.nodeType !== 3) return;
  const k = Math.max(1, Math.min((CUR.data || ' ').length || 1, off)); if (off < 1) return;
  const r = document.createRange(); try { r.setStart(n, off - k); r.setEnd(n, off); } catch (e) { return; }
  const txt = r.toString(); if (!txt.trim()) return;
  const rc = r.getBoundingClientRect(); if (!rc.width) return;
  const cs = getComputedStyle(n.parentElement);
  const bx = document.createElement('div'); bx.className = 'obx-trail chr typ';
  const x0 = Math.round(rc.left), x1 = Math.round(rc.right);   // whole pixels: neighbouring letters' boxes meet without a seam
  bx.style.left = x0 + 'px'; bx.style.top = Math.round(rc.top) + 'px'; bx.style.width = Math.max(1, x1 - x0) + 'px'; bx.style.height = Math.round(rc.height) + 'px';
  const gl = document.createElement('div'); gl.className = 'obx-trail glyph'; gl.textContent = txt;
  gl.style.left = rc.left + 'px'; gl.style.top = rc.top + 'px'; gl.style.height = rc.height + 'px'; gl.style.lineHeight = rc.height + 'px';
  gl.style.font = cs.font; gl.style.letterSpacing = cs.letterSpacing; gl.style.fontStyle = cs.fontStyle; gl.style.fontWeight = cs.fontWeight;
  document.body.appendChild(bx); document.body.appendChild(gl);
  setTimeout(() => { bx.remove(); gl.remove(); }, 1050);
}
function delFx(x, y, w, h) {
  const bx = document.createElement('div'); bx.className = 'obx-trail chr del';
  bx.style.left = x + 'px'; bx.style.top = y + 'px'; bx.style.width = Math.max(3, w) + 'px'; bx.style.height = h + 'px';
  document.body.appendChild(bx); setTimeout(() => bx.remove(), 820);
}
function rangeAt(ed, off) {
  let left = off, node = null, o = 0; const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode; if (left <= n.nodeValue.length) { node = n; o = left; break; } left -= n.nodeValue.length; }
  const r = document.createRange(); if (node) { r.setStart(node, o); r.collapse(true); } else { r.selectNodeContents(ed); r.collapse(false); } return r;
}
const RCAR = new Map();   // email -> { el, pos }
function paintRemoteCarets() {
  const box = docBox(), seen = new Set();
  if (box && DOC.id) Object.values(st.presence || {}).forEach(p => {
    if (!p || isMeEmail(p.email) || !p.edit || p.edit.t !== DOC.id || p.edit.o == null) return;
    if (Date.now() - (Number(p.edit.u) || 0) > 10 * 60 * 1000) return;
    const pb = box.querySelector(`.obx-pb[data-b="${CSS.escape(p.edit.b)}"]`), ed = pb && pb.querySelector('.tx'); if (!ed) return;
    const k = canonical(p.email); seen.add(k);
    let r = [...rangeAt(ed, Math.max(0, +p.edit.o || 0)).getClientRects()].pop();
    const cs = getComputedStyle(ed), lh = parseFloat(cs.lineHeight) || 24;
    if (!r || (!r.height && !r.left)) { const er = ed.getBoundingClientRect(); r = { left: er.left, top: er.top, height: lh }; }
    const col = personColor(k), x = Math.round(r.left), y = Math.round(r.top), h = Math.round(Math.min(lh, Math.max(16, r.height || lh)));
    let rc = RCAR.get(k);
    if (!rc) { const el = document.createElement('div'); el.className = 'obx-rcar'; el.innerHTML = `<i></i><span>${esc(String(nameOf(k)).split(/\s+/)[0])}</span>`; document.body.appendChild(el); rc = { el, pos: null }; RCAR.set(k, rc); }
    rc.el.style.setProperty('--pc', col); rc.el.style.height = h + 'px';
    if (rc.pos && (rc.pos[0] !== x || rc.pos[1] !== y)) { curTrail(rc.pos, [x, y], h, 'rm', col); rc.el.classList.remove('moved'); void rc.el.offsetWidth; rc.el.classList.add('moved'); }
    rc.el.style.transform = `translate(${x}px, ${y}px)`; rc.pos = [x, y];
    const vis = y > 0 && y < innerHeight; rc.el.style.opacity = vis ? '' : '0';
  });
  RCAR.forEach((rc, k) => { if (!seen.has(k)) { rc.el.remove(); RCAR.delete(k); } });
}


// ---- arrows walk through pictures like through a letter ---------------------------------------------------
// Reaching an image (or a file, divider, page break, task toggle) with the arrows selects it: the cursor becomes a
// frame around it. The next arrow moves on. Backspace/Delete removes it, Enter adds a line under it, Esc steps out.
const MEDIA_K = new Set(['image', 'file', 'divider', 'pagebreak', 'raw', 'task']);
function visibleIds() { return docList().filter(b => { const el = document.querySelector(`#obx-doc > .obx-pb[data-b="${CSS.escape(b.id)}"]`); return el && el.offsetParent; }).map(b => b.id); }
function selectMedia(id) {
  DOC.mediaSel = id; { const sl = getSelection(); DOC.mediaCaret = sl.rangeCount ? [sl.focusNode, sl.focusOffset] : null; } const pb = document.querySelector(`#obx-doc > .obx-pb[data-b="${CSS.escape(id)}"]`);
  document.querySelectorAll('#obx-doc .obx-pb.msel').forEach(x => x.classList.remove('msel'));
  if (pb) { pb.classList.add('msel'); pb.scrollIntoView({ block: 'nearest' }); if (DOC.data.b[id] && DOC.data.b[id].k === 'image') selectImg(pb); }
  curSoon();
}
function clearMedia() { if (!DOC.mediaSel) return; DOC.mediaSel = ''; document.querySelectorAll('#obx-doc .obx-pb.msel').forEach(x => x.classList.remove('msel')); selectImg(null); curSoon(); }
function stepFrom(id, dir) {   // land on the next/previous block: text gets the caret, anything else gets selected
  const ids = visibleIds(), i = ids.indexOf(id), nid = ids[i + dir]; if (!nid) return false;
  const nb = DOC.data.b[nid]; if (!nb) return false;
  if (MEDIA_K.has(nb.k)) { selectMedia(nid); return true; }
  clearMedia(); focusBlock(nid, dir > 0 ? 'start' : 'end'); return true;
}
function caretAtEdge(ed, dir) {   // on the first/last line (up/down) of this block?
  const sel = window.getSelection(); if (!sel.rangeCount) return false;
  const r = sel.getRangeAt(0).cloneRange(); r.collapse(dir < 0);
  const rc = [...r.getClientRects()].pop(), er = ed.getBoundingClientRect(), lh = parseFloat(getComputedStyle(ed).lineHeight) || 24;
  if (!rc || !rc.height) return true;
  return dir > 0 ? rc.bottom > er.bottom - lh * 0.75 : rc.top < er.top + lh * 0.75;
}
document.addEventListener('keydown', e => {
  if (!(e.target.closest && e.target.closest('#obx-doc')) || e.target.closest('.tlbody') || !DOC.data || e.metaKey || e.ctrlKey || e.altKey) return;
  if (DOC.slash || byId('obx-tpick') || byId('obx-mention')) return;
  const k = e.key;
  if (DOC.mediaSel) {
    const id = DOC.mediaSel; if (!DOC.data.b[id]) { clearMedia(); return; }
    if (k === 'ArrowDown' || k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (!stepFrom(id, 1)) { const nb = newBlock('paragraph'); insertAfter(id, nb); clearMedia(); renderDoc(); focusBlock(nb.id, 'start'); } return; }
    if (k === 'ArrowUp' || k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepFrom(id, -1); return; }
    if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); e.stopPropagation(); const ids = visibleIds(), i = ids.indexOf(id), back = ids[i - 1], fwd = ids[i + 1]; clearMedia(); removeBlock(id); renderDoc(); const to = k === 'Delete' ? (fwd || back) : (back || fwd); if (to && DOC.data.b[to]) { if (MEDIA_K.has(DOC.data.b[to].k)) selectMedia(to); else focusBlock(to, k === 'Delete' && to === fwd ? 'start' : 'end'); } return; }
    if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); const nb = newBlock('paragraph'); insertAfter(id, nb); clearMedia(); renderDoc(); focusBlock(nb.id, 'start'); return; }
    if (k === 'Escape' || k === 'Tab') { e.preventDefault(); e.stopPropagation(); clearMedia(); stepFrom(id, 1) || stepFrom(id, -1); return; }
    if (k.length === 1) { e.preventDefault(); e.stopPropagation(); const nb = newBlock('paragraph', esc(k)); insertAfter(id, nb); clearMedia(); renderDoc(); focusBlock(nb.id, 'end'); return; }   // typing starts a new line under it
    return;
  }
  if (!/^Arrow(Up|Down|Left|Right)$/.test(k) || e.shiftKey) return;
  const ed = curEd(), b = ed && blkOf(ed); if (!b) return;
  const dir = k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1;
  const ids = visibleIds(), nid = ids[ids.indexOf(b.id) + dir], nb = nid && DOC.data.b[nid];
  if (!nid && k === 'ArrowDown' && caretAtEdge(ed, 1)) {   // Down on the last line: a fresh line below (unless this one is already empty)
    if (!ed.textContent.trim() && b.k === 'paragraph') return;
    e.preventDefault(); e.stopPropagation(); flushDels(); const nn = newBlock('paragraph'); insertAfter(b.id, nn); renderDoc(); focusBlock(nn.id, 'start'); return; }
  if (!nb || !MEDIA_K.has(nb.k)) return;
  const atEdge = (k === 'ArrowRight') ? caretOffset(ed) >= ed.textContent.length : (k === 'ArrowLeft') ? caretOffset(ed) <= 0 : caretAtEdge(ed, dir);
  if (!atEdge) return;
  e.preventDefault(); e.stopPropagation(); selectMedia(nid);
}, true);
document.addEventListener('pointerdown', e => { if (DOC.mediaSel && !(e.target.closest && e.target.closest('.obx-pb.msel'))) clearMedia(); }, true);


// ---- letters change colour on the real text (CSS highlights: no layers, nothing saved) ----------------------
// Typed letters start blue and turn white over a second. Backspace turns the letter red and fades it out, then
// removes it; the cursor moves left at once, so typing and deleting stay instant.
const TXF = { on: !!(window.CSS && CSS.highlights && window.Highlight), typed: [], dels: [], pasted: [], raf: 0, steps: 10, dsteps: 5 };
(function txfStyles() {
  if (!TXF.on) return;
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const blue = [67, 217, 255], white = [230, 230, 230], red = [255, 81, 143];
  let css = '';
  for (let i = 0; i < TXF.steps; i++) { const c = mix(blue, white, i / (TXF.steps - 1)); css += `#obx-doc ::highlight(obxT${i}) { color: rgb(${c}); }\n`; }
  const violet = [183, 139, 255];
  for (let i = 0; i < TXF.steps; i++) { const c = mix(violet, white, i / (TXF.steps - 1)), a = 0.18 * (1 - i / (TXF.steps - 1)); css += `#obx-doc ::highlight(obxP${i}) { color: rgb(${c}); background-color: rgba(${violet}, ${a.toFixed(3)}); }\n`; }
  for (let i = 0; i < TXF.dsteps; i++) { const a = 1 - i / TXF.dsteps; css += `#obx-doc ::highlight(obxD${i}) { color: rgba(${red}, ${a.toFixed(2)}); background-color: rgba(${red}, ${(0.16 * a).toFixed(2)}); }\n`; }
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
})();
function txfTick() {
  TXF.raf = 0; const now = Date.now();
  TXF.typed = TXF.typed.filter(x => now - x.t < 1000 && !x.r.collapsed && x.r.startContainer.isConnected);
  TXF.dels = TXF.dels.filter(x => !x.done);
  TXF.pasted = TXF.pasted.filter(x => now - x.t < 1400 && !x.r.collapsed && x.r.startContainer.isConnected);
  const pb2 = Array.from({ length: TXF.steps }, () => []); TXF.pasted.forEach(x => pb2[Math.min(TXF.steps - 1, Math.floor((now - x.t) / 1400 * TXF.steps))].push(x.r));
  pb2.forEach((rs, i) => CSS.highlights.set('obxP' + i, new Highlight(...rs)));
  const buckets = Array.from({ length: TXF.steps }, () => []), db = Array.from({ length: TXF.dsteps }, () => []);
  TXF.typed.forEach(x => buckets[Math.min(TXF.steps - 1, Math.floor((now - x.t) / 1000 * TXF.steps))].push(x.r));
  TXF.dels.forEach(x => db[Math.min(TXF.dsteps - 1, Math.floor((now - x.t) / 400 * TXF.dsteps))].push(x.r));
  buckets.forEach((rs, i) => CSS.highlights.set('obxT' + i, new Highlight(...rs)));
  db.forEach((rs, i) => { const h = new Highlight(...rs); h.priority = 100; CSS.highlights.set('obxD' + i, h); });   // red always wins over blue
  if (TXF.typed.length || TXF.dels.length || TXF.pasted.length) TXF.raf = requestAnimationFrame(txfTick);
}
const txfSoon = () => { if (!TXF.raf) TXF.raf = requestAnimationFrame(txfTick); };
// what counts as typed: the line really got longer (a phone keyboard re-sends its word when you delete: not typing)
// each line's length is tracked; whatever input makes it longer is 'typed' (works with phone keyboards' word mode)
const TXLEN = new WeakMap();
document.addEventListener('selectionchange', () => { const ed = curEd(); if (ed && !TXLEN.has(ed)) TXLEN.set(ed, ed.textContent.length); });
document.addEventListener('focusin', () => { const ed = curEd(); if (ed) TXLEN.set(ed, ed.textContent.length); });
document.addEventListener('input', e => {
  if (!TXF.on || !(e.target.closest && e.target.closest('#obx-doc'))) return;
  const edNow = curEd(); if (!edNow) return;
  const len = edNow.textContent.length, prev = TXLEN.has(edNow) ? TXLEN.get(edNow) : len; TXLEN.set(edNow, len);
  const grew = len - prev; if (grew <= 0 || grew > 4 || /^delete/.test(e.inputType || '') || /Paste|Drop/.test(e.inputType || '') || Date.now() - (TXF.pasteAt || 0) < 60) return;
  const sel = getSelection(), n = sel.focusNode, off = sel.focusOffset; if (!n || n.nodeType !== 3 || off < 1) return;
  const k = Math.max(1, Math.min(grew, off));
  const r = document.createRange(); try { r.setStart(n, off - k); r.setEnd(n, off); } catch (x) { return; }
  if (!r.toString().trim()) return;
  TXF.typed.push({ r, t: Date.now() }); txfSoon();
}, true);
// a phone keyboard in word mode won't let the delete wait: copy the letter in red at its spot, then it fades there
function redGhost(n, off, k) {
  try {
    const r = document.createRange(); r.setStart(n, off - k); r.setEnd(n, off); const ch = r.toString(), rc = r.getBoundingClientRect(); if (!ch.trim() || !rc.width) return;
    const cs = getComputedStyle(n.parentElement), g = document.createElement('div'); g.className = 'obx-trail glyph del'; g.textContent = ch;
    g.style.left = rc.left + 'px'; g.style.top = rc.top + 'px'; g.style.height = rc.height + 'px'; g.style.lineHeight = rc.height + 'px'; g.style.font = cs.font; g.style.letterSpacing = cs.letterSpacing;
    document.body.appendChild(g); setTimeout(() => g.remove(), 460);
  } catch (er) {}
}
document.addEventListener('beforeinput', e => {
  if (!TXF.on || e.inputType !== 'deleteContentBackward') return;
  if (!e.cancelable || e.isComposing) {
    const ed0 = e.target.closest && e.target.closest('#obx-doc'); const sel0 = getSelection();
    if (ed0 && sel0.isCollapsed && sel0.focusNode && sel0.focusNode.nodeType === 3 && sel0.focusOffset > 0) {
      TXF.typed = TXF.typed.filter(x => !(x.r.startContainer === sel0.focusNode && x.r.endOffset >= sel0.focusOffset));
      redGhost(sel0.focusNode, sel0.focusOffset, 1);
    }
    return;
  }
  const ed = e.target.closest && e.target.closest('#obx-doc'); if (!ed || (e.target.closest('.tlbody'))) return;
  const sel = getSelection(); if (!sel.isCollapsed) return;
  const n = sel.focusNode, off = sel.focusOffset; if (!n || n.nodeType !== 3 || off < 1) return;
  if (!(n.parentElement && n.parentElement.closest('#obx-doc .tx'))) return;
  let k = 1; const code = n.nodeValue.charCodeAt(off - 1); if (code >= 0xDC00 && code <= 0xDFFF && off > 1) k = 2;   // emoji: both halves
  const r = document.createRange(); r.setStart(n, off - k); r.setEnd(n, off);
  const tx0 = n.parentElement.closest('.tx'), pb0 = tx0 && tx0.closest('.obx-pb'), bidDel = pb0 && pb0.dataset.b;
  // remember the letter and what's around it, so it can be found again if the line is redrawn meanwhile
  const pre = document.createRange(); pre.selectNodeContents(tx0); pre.setEnd(n, off - k);
  const full = tx0.textContent, at = pre.toString().length, ch = r.toString();
  const ctx = { before: full.slice(Math.max(0, at - 16), at), after: full.slice(at + ch.length, at + ch.length + 16) };
  e.preventDefault();
  sel.collapse(n, off - k);   // the cursor moves on at once
  // a letter being deleted is no longer 'new': drop its blue at once
  TXF.typed = TXF.typed.filter(x => { try { return !(x.r.compareBoundaryPoints(Range.END_TO_START, r) < 0 && x.r.compareBoundaryPoints(Range.START_TO_END, r) > 0); } catch (er) { return true; } });
  TXF.typed = [];   // deleting cancels the writing glow
  const item = { r, t: Date.now() }; TXF.dels.push(item); txfSoon();
  item.fin = () => {   // then the letter really goes (or right now, if you start typing again)
    if (item.done) return; item.done = true; clearTimeout(item.tm);
    let tx = null;
    if (!r.collapsed && r.startContainer.isConnected && r.toString() === ch) { tx = r.startContainer.parentElement && r.startContainer.parentElement.closest('.tx'); r.deleteContents(); }
    else {   // redrawn: find the same letter by its surroundings; only if that spot is unique
      const pbN = bidDel && document.querySelector(`#obx-doc .obx-pb[data-b="${CSS.escape(bidDel)}"]`), edN = pbN && pbN.querySelector('.tx');
      if (edN) { const t = edN.textContent, key = ctx.before + ch + ctx.after, i = t.indexOf(key);
        if (i >= 0 && t.indexOf(key, i + 1) < 0) { const s0 = i + ctx.before.length, a = rangeAt(edN, s0), b = rangeAt(edN, s0 + ch.length), rr = document.createRange(); rr.setStart(a.startContainer, a.startOffset); rr.setEnd(b.startContainer, b.startOffset); if (rr.toString() === ch) { rr.deleteContents(); tx = edN; } } }
    }
    if (tx) tx.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    txfSoon();
  };
  item.tm = setTimeout(item.fin, 380);
}, true);
function flushDels() { const p = TXF.dels.filter(x => !x.done && x.fin); if (!p.length) return; const sel = getSelection(), n = sel.rangeCount && sel.focusNode, o = sel.focusOffset; p.forEach(x => x.fin()); try { if (n && n.isConnected) sel.collapse(n, Math.min(o, n.nodeType === 3 ? n.nodeValue.length : n.childNodes.length)); } catch (e) {} TXF.dels = TXF.dels.filter(x => !x.done); txfSoon(); }
// runs before anything else: a new letter, space, Enter or arrow ends the red fade at once
window.addEventListener('beforeinput', e => { if (!/^delete/.test(e.inputType || '') && e.target.closest && e.target.closest('#obx-doc')) flushDels(); }, true);
window.addEventListener('keydown', e => { if (e.key !== 'Backspace' && e.key.length > 1 && !/^(Shift|Control|Alt|Meta|CapsLock)$/.test(e.key) && e.target.closest && e.target.closest('#obx-doc')) flushDels(); }, true);
// pasted text: violet, fading to white (a different colour from typing)
function pasteFxAt(ed, from, to) {
  if (!TXF.on || !ed || to <= from) return;
  const a = rangeAt(ed, Math.max(0, from)), b = rangeAt(ed, to), r = document.createRange();
  try { r.setStart(a.startContainer, a.startOffset); r.setEnd(b.startContainer, b.startOffset); } catch (e) { return; }
  if (!r.toString().trim()) return; TXF.pasted.push({ r, t: Date.now() }); txfSoon();
}
// deleting (or typing over) a selection: each line of it flashes red and shrinks away
function selDelFx() {
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0), host = r.commonAncestorContainer; const el = host.nodeType === 1 ? host : host.parentElement; if (!(el && el.closest && el.closest('#obx-doc'))) return;
  if (Date.now() - (TXF.selAt || 0) < 80) return; TXF.selAt = Date.now();
  const lines = []; [...r.getClientRects()].forEach(q => { if (q.width < 1 || q.height < 4) return; const L = lines.find(l => Math.abs(l.top - q.top) < 3); if (L) { L.left = Math.min(L.left, q.left); L.right = Math.max(L.right, q.right); L.h = Math.max(L.h, q.height); } else lines.push({ top: q.top, left: q.left, right: q.right, h: q.height }); });
  lines.slice(0, 60).forEach((l, i) => { const bx = document.createElement('div'); bx.className = 'obx-trail seldel'; bx.style.left = Math.round(l.left) + 'px'; bx.style.top = Math.round(l.top) + 'px'; bx.style.width = Math.max(3, Math.round(l.right - l.left)) + 'px'; bx.style.height = Math.round(l.h) + 'px'; bx.style.animationDelay = Math.min(i * 18, 180) + 'ms'; document.body.appendChild(bx); setTimeout(() => bx.remove(), 700); });
  TXF.typed = [];
}
window.addEventListener('beforeinput', e => { if (/^delete|^insert/.test(e.inputType || '') && !/Paste/.test(e.inputType || '')) selDelFx(); }, true);
window.addEventListener('keydown', e => { if ((e.key === 'Backspace' || e.key === 'Delete' || ((e.ctrlKey || e.metaKey) && /^[xX]$/.test(e.key))) && e.target.closest && e.target.closest('#obx-doc')) selDelFx(); }, true);
window.addEventListener('paste', e => { if (e.target.closest && e.target.closest('#obx-doc')) selDelFx(); }, true);
// a picture was selected but the caret is now in text (clicked, or moved by the keyboard elsewhere): let go of the picture
document.addEventListener('selectionchange', () => { if (!DOC.mediaSel) return; const sel = getSelection(); if (!sel.rangeCount) return; const n = sel.focusNode, el = n && (n.nodeType === 1 ? n : n.parentElement), tx = el && el.closest && el.closest('#obx-doc .tx'); const mc = DOC.mediaCaret; if (mc && mc[0] === n && mc[1] === sel.focusOffset) return; if (tx && !tx.closest('.obx-pb.msel') && document.activeElement && document.activeElement.closest && document.activeElement.closest('#obx-doc')) clearMedia(); });


// ---- the day starter: from 6 AM Riyadh, the first thing each day is Log In (goal, energy, difficulty) --------------
// Until it's sent, the system stays locked. After that, the Log In tab is a simple log: a note, an update, an announcement.
const DAY = {
  key: () => FMT_DAY.format(new Date(Date.now() - 6 * 3600e3)),   // the day starts at 6:00 Riyadh
  started() {
    const k = DAY.key(); if (LS.get('obx_daystart', '') === k) return true;
    const t = st.today; if (!t || !t.people) return false;
    const mine = (st.myEmails || [st.me]).map(canonical);
    return Object.keys(t.people).some(e => mine.includes(canonical(e)) && t.people[e].loginAt && (t.day === k || t.day === FMT_DAY.format(new Date())));
  },
  due() { const n = riyadhNow(); return !!st.user && WORK.days.includes(n.day) && n.min >= 6 * 60 && !DAY.started(); }   // workdays only (Sun-Thu); Fri and Sat never ask
};
function paintDay() {
  if (typeof mode === 'undefined' || typeof setMode !== 'function') return;
  const gate = DAY.due(), wasGate = document.body.classList.contains('obx-daygate');
  document.body.classList.toggle('obx-daygate', gate);
  if (gate) document.body.classList.remove('obx-open', 'obx-closing');   // the form is the whole page until the day starts
  else if (wasGate && LS.get('obx_open', false)) setOpen(true, true);
  if (gate) {
    if (mode !== 'in') setMode('in');
    let b = byId('obx-daybar');
    if (!b) { b = document.createElement('div'); b.id = 'obx-daybar'; b.innerHTML = '<i class="ti ti-sunrise"></i><div><b>Start your day</b><span>Write today\'s goal, your energy and how hard you expect it to be. The system opens right after.</span></div>'; const gEl = byId('questions-grid'); if (gEl) gEl.parentNode.insertBefore(b, gEl); }
  }
  const logface = !gate && mode === 'in';
  document.body.classList.toggle('obx-logface', logface);
  const nt = byId('notes-title'), ni = byId('notes-input'), ns = document.querySelector('#notes-section .notes-sub');
  if (nt) { const want = logface ? 'Log' : (mode === 'in' ? 'Optional Log In Notes' : nt.textContent); if (nt.textContent !== want) nt.textContent = want; }
  if (ns) ns.textContent = logface ? 'An update, an announcement, a meeting note' : 'Literally anything';
  if (ni) { if (logface && !ni.dataset.ph0) { ni.dataset.ph0 = ni.placeholder; } ni.placeholder = logface ? 'Write a log for the team: what changed, a heads-up, a meeting, anything worth sharing.' : (ni.dataset.ph0 || ni.placeholder); }
  const gs = byId('greeting-sub'); if (gs && mode === 'in') gs.textContent = gate ? 'Start your day: three quick answers.' : 'Post a log for the team.';
  if (wasGate !== gate || logface !== DAY._lf) { DAY._lf = logface; try { window.updateSubmitState(); } catch (e) {} }
}
// the submit button: in the log view it posts the note; otherwise the usual flow
(function hookDay() {
  if (typeof window.updateSubmitState !== 'function' || window.updateSubmitState._day) { setTimeout(hookDay, 500); return; }
  const usu = window.updateSubmitState;
  window.updateSubmitState = function () {
    if (!document.body.classList.contains('obx-logface')) return usu.apply(this, arguments);
    const btn = byId('submit-btn'), has = !!String((typeof state !== 'undefined' && state.notes) || '').trim();
    if (btn) btn.className = 'submit-btn' + (has ? ' ready mode-in-ready' : '');
    if (typeof setSubmitLabel === 'function') setSubmitLabel(has ? 'Post log' : 'Write a log to post', has ? 'ti-send' : 'ti-pencil');
  };
  window.updateSubmitState._day = true;
  const sub = window.submit;
  window.submit = function (forYesterday) {
    if (!document.body.classList.contains('obx-logface')) return sub.apply(this, arguments);
    const text = String(state.notes || '').trim(); if (!text || isSubmitting) return;
    if (typeof authState === 'undefined' || !authState || !authState.token) { try { showAuthGate('Sign in to post.'); } catch (e) {} return; }
    isSubmitting = true; try { lockSubmitButtons(); } catch (e) {}
    const now = new Date(), fd = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const params = { mode: 'note', name: (byId('name-input') || {}).value || '', notes: text, ts: String(Date.now()), submission_id: 'offbox_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10), for_day: fd, id_token: authState.token };
    if (/[?&]dry=1\b/.test(location.search)) params.dry_run = '1';
    sendSubmission(params);
  };
  window.submit._obx = sub._obx;
  // Log In sent: the day has started
  const ss = window.showSuccess;
  window.showSuccess = function () {
    try { if (typeof mode !== 'undefined' && mode === 'in' && document.body.classList.contains('obx-daygate')) { LS.set('obx_daystart', DAY.key()); setTimeout(paintDay, 50); } } catch (e) {}
    return ss.apply(this, arguments);
  };
  const sm = window.setMode;
  window.setMode = function (m) { if (document.body.classList.contains('obx-daygate') && m !== 'in') return; const r = sm.apply(this, arguments); setTimeout(paintDay, 0); return r; };
  document.addEventListener('input', e => { if (e.target && e.target.id === 'notes-input' && document.body.classList.contains('obx-logface')) setTimeout(() => window.updateSubmitState(), 0); }, true);
  paintDay(); setInterval(paintDay, 20000);
})();

// ================== WEEKEND ARCADE ==================
// The "Enjoy your weekend" banner keeps its exact size. Tap it (or Space) and the banner itself becomes the game:
// the text dims, the game plays across the whole strip, then the banner comes back. The subtitle line ticks between
// the original message and the team leaderboard. One game per weekend, rotating: Fling Up, Stack, Tap Rush.
// Shown only while the weekend banner is up (Thu 5 PM to Sat). Nothing draws unless someone is playing.
const WG = {
  GAMES: [
    { id: 'fling', name: 'FLING UP', unit: 'gaps' },
    { id: 'stack', name: 'STACK', unit: 'floors' },
    { id: 'rush', name: 'TAP RUSH', unit: 'hits' }
  ],
  scores: [], built: false, unsub: null, raf: 0, mode: 'idle', fx: { parts: [], pops: [], shake: 0, flash: 0, stop: 0, bump: 0 }
};
if (/[?&]test=1/.test(location.search)) window.__wg = WG;
const WGC = { bg: 'rgba(15,15,15,0.9)', ink: '#F2F2F2', dim: 'rgba(230,230,230,0.55)', cyan: '#43D9FF', yel: '#FFB800', pink: '#FF6B9D', grn: '#39D98A', vio: '#A78BFA', red: '#FF5C5C' };
const WG_PAL = [WGC.cyan, WGC.yel, WGC.pink, WGC.grn, WGC.vio];
function wgWeekKey() {
  const n = riyadhNow(), d = new Date(Date.now() + 3 * 3600e3);
  const back = n.day === 'Sat' ? 1 : n.day === 'Thu' ? -1 : 0;
  d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10);
}
function wgPick(wk) {
  const f = new URLSearchParams(location.search).get('arcade'), fg = f && WG.GAMES.find(x => x.id === f); if (fg) return fg;
  return WG.GAMES[Math.floor(Math.floor(Date.parse(wk + 'T00:00:00Z') / 864e5) / 7) % WG.GAMES.length];
}
// ---- sound: tiny synth blips, off with the speaker in the corner ----
const WGS = {
  on: LS.get('obx_wg_sound', true) !== false, ctx: null,
  beep(f, d = 0.07, type = 'square', vol = 0.05, slide = 0) {
    if (!this.on) return;
    try {
      const a = this.ctx || (this.ctx = new (window.AudioContext || window.webkitAudioContext)()), t = a.currentTime;
      const o = a.createOscillator(), g = a.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + d);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
    } catch (e) {}
  }
};
function wgBuild(b) {
  const wk = wgWeekKey(); WG.wk = wk; WG.g = wgPick(wk); WG.built = true; WG.b = b;
  b.classList.add('wg-on'); b.tabIndex = 0; b.setAttribute('aria-label', 'Weekend arcade: ' + WG.g.name + '. Press Space to play');
  const c = document.createElement('canvas'); c.className = 'wg-cv'; c.id = 'wg-c'; b.prepend(c); WG.c = c; WG.ctx = c.getContext('2d');
  const sp = b.querySelector('.weekend-banner-content span'); WG.sp = sp; WG.orig = sp ? sp.textContent : '';
  const fit = () => { const r = b.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); if (!r.width) return; c.width = Math.round(r.width * k); c.height = Math.round(r.height * k); WG.k = k; WG.W = r.width; WG.H = r.height; if (WG.mode !== 'idle' && !WG.raf) wgDraw(); };
  WG.ro = new ResizeObserver(fit); WG.ro.observe(b); fit();
  WG.onDown = e => {
    if (e.button > 0) return;
    const r = b.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (WG.mode !== 'idle' && x > WG.W - 30 && y < 26) { WGS.on = !WGS.on; LS.set('obx_wg_sound', WGS.on); if (!WG.raf) wgDraw(); return; }
    e.preventDefault(); wgInput(x, y);
  };
  WG.onKey = e => {
    if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); wgInput(null, null); }
    else if (e.key === 'Escape' && WG.mode !== 'idle') wgExit();
  };
  b.addEventListener('pointerdown', WG.onDown); b.addEventListener('keydown', WG.onKey);
  if (WG.unsub) WG.unsub();
  WG.unsub = onSnapshot(query(collection(db, 'games'), where('wk', '==', wk)), snap => { WG.scores = snap.docs.map(d => d.data()).filter(x => x.game === WG.g.id); wgTick(true); }, () => {});
  WG.tickN = 0; wgTick(true); WG.tickT = setInterval(() => wgTick(false), 4500);
}
function wgTeardown() {
  const b = WG.b; if (!b) return;
  if (WG.c) WG.c.remove(); if (WG.ro) WG.ro.disconnect(); clearInterval(WG.tickT); cancelAnimationFrame(WG.raf); WG.raf = 0;
  b.removeEventListener('pointerdown', WG.onDown); b.removeEventListener('keydown', WG.onKey);
  b.classList.remove('wg-on', 'wg-play'); b.removeAttribute('tabindex');
  if (WG.sp) { WG.sp.textContent = WG.orig; WG.sp.classList.remove('wg-tk'); }
  if (WG.unsub) { WG.unsub(); WG.unsub = null; } WG.built = false; WG.mode = 'idle';
}
function wgRanked() { return [...WG.scores].sort((a, b) => b.best - a.best || (a.at || 0) - (b.at || 0)); }
const wgFirst = r => esc(String(nameOf(r.email) || r.name || '').split(/\s+/)[0] || '?');
// The subtitle line alternates: the original message, then the leaderboard
function wgTick(now) {
  const sp = WG.sp; if (!sp || WG.mode !== 'idle') return;
  if (!now) WG.tickN++;
  const rows = wgRanked(), me = canonical(st.me || ''), mine = rows.findIndex(r => canonical(r.email) === me);
  let html;
  if (WG.tickN % 2 === 0) html = esc(WG.orig) + ' <b class="wg-cta">▶ TAP TO PLAY ' + esc(WG.g.name) + '</b>';
  else if (!rows.length) html = '<b class="wg-cta">' + esc(WG.g.name) + '</b> · No scores yet. Tap the banner and take #1';
  else html = '<b class="wg-cta">' + esc(WG.g.name) + '</b> ' + rows.slice(0, 3).map((r, i) => `<i class="wg-r${i}">${['🥇', '🥈', '🥉'][i]} ${wgFirst(r)} ${r.best}</i>`).join(' ')
    + (mine >= 3 ? ` <i class="wg-you">YOU #${mine + 1} · ${rows[mine].best}</i>` : mine < 0 ? ' <i class="wg-you">YOU · not played</i>' : '');
  sp.classList.add('wg-tk'); sp.classList.remove('wg-in'); void sp.offsetWidth; sp.innerHTML = html; sp.classList.add('wg-in');
}
async function wgSave(score) {
  if (!st.user || !(score > 0)) return;
  const me = canonical(st.me), cur = WG.scores.find(r => canonical(r.email) === me);
  if (cur && cur.best >= score) return;
  const row = { wk: WG.wk, game: WG.g.id, email: me, name: nameOf(me) || '', best: score, at: Date.now() };
  WG.scores = WG.scores.filter(r => canonical(r.email) !== me).concat(row);
  try { await setDoc(doc(db, 'games', WG.wk + '_' + me), row); } catch (e) { console.warn('[arcade] score not saved', e); }
}
// ---- juice helpers ----
function wgBurst(x, y, c, n = 14, sp = 3.2, life = 34) {
  const P = WG.fx.parts; for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = sp * (0.35 + Math.random()); P.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.6, g: 0.12, s: 2 + Math.random() * 3, c, l: life * (0.6 + Math.random() * 0.6), t: 0 }); }
  if (P.length > 260) P.splice(0, P.length - 260);
}
function wgPop(x, y, txt, c, big) { WG.fx.pops.push({ x, y, txt, c, t: 0, big: !!big }); }
function wgShake(n) { WG.fx.shake = Math.max(WG.fx.shake, n); }
// ---- game flow ----
function wgReset() {
  const g = WG.g.id, H = WG.H || 80; WG.fx.parts = []; WG.fx.pops = []; WG.fx.shake = 0; WG.fx.flash = 0; WG.fx.stop = 0;
  WG.s = { score: 0, t: 0, newBest: false };
  if (g === 'fling') Object.assign(WG.s, { y: H * 0.45, vy: 0, rot: 0, sq: 1, pipes: [], next: 30, trail: [] });
  if (g === 'stack') { const w = Math.min(150, WG.W * 0.3); Object.assign(WG.s, { blocks: [{ x: (WG.W - w) / 2, w, c: WG_PAL[0], sq: 0 }], cur: null, cam: 0, chips: [], perfect: 0 }); }
  if (g === 'rush') Object.assign(WG.s, { targets: [], left: 20000, spawn: 0, combo: 0, lastHit: 0, misses: [] });
}
function wgStart() {
  wgReset(); WG.mode = 'play'; WG.b.classList.add('wg-play'); WG.last = performance.now();
  if (WG.g.id === 'stack') wgNextBlock();
  WGS.beep(520, 0.06, 'square', 0.04, 260);
  wgKick();
}
function wgKick() { if (!WG.raf) WG.raf = requestAnimationFrame(wgLoop); }
function wgNextBlock() {
  const S = WG.s, top = S.blocks[S.blocks.length - 1], L = S.blocks.length % 2 === 0;
  S.cur = { x: L ? -top.w * 0.5 : WG.W - top.w * 0.5, w: top.w, dir: L ? 1 : -1, sp: Math.min(9, 2.6 + S.blocks.length * 0.16) * Math.max(0.8, WG.W / 760), c: WG_PAL[S.blocks.length % WG_PAL.length] };
}
function wgOver() {
  const S = WG.s; if (WG.mode !== 'play') return;
  WG.mode = 'over'; S.overAt = performance.now(); WG.fx.stop = 7; wgShake(9); WG.fx.flash = 1;
  const me = canonical(st.me || ''), prev = (WG.scores.find(r => canonical(r.email) === me) || {}).best || 0;
  S.newBest = S.score > prev && S.score > 0;
  WGS.beep(220, 0.32, 'sawtooth', 0.05, -160);
  wgSave(S.score).then(() => { const rows = wgRanked(); S.rank = rows.findIndex(r => canonical(r.email) === me) + 1; S.of = rows.length; });
  if (S.newBest) setTimeout(() => { for (let i = 0; i < 5; i++) wgBurst(WG.W * (0.2 + i * 0.15), WG.H * 0.5, WG_PAL[i], 12, 3.5, 44); WGS.beep(660, 0.09); setTimeout(() => WGS.beep(990, 0.14), 90); wgKick(); }, 260);
  clearTimeout(WG.exitT); WG.exitT = setTimeout(() => { if (WG.mode === 'over') wgExit(); }, 4200);
}
function wgExit() {
  WG.mode = 'idle'; WG.b.classList.remove('wg-play'); clearTimeout(WG.exitT);
  setTimeout(() => { if (WG.mode === 'idle' && WG.ctx) WG.ctx.clearRect(0, 0, WG.c.width, WG.c.height); }, 300);
  WG.tickN = 1; wgTick(true);
}
function wgInput(x, y) {
  const S = WG.s, g = WG.g.id;
  if (WG.mode === 'idle') { wgStart(); return; }
  if (WG.mode === 'over') { if (performance.now() - S.overAt < 500) return; wgStart(); return; }
  if (WG.fx.stop > 0) return;
  if (g === 'fling') {
    S.vy = -Math.max(2.8, WG.H * 0.036); S.sq = 0.55; WGS.beep(380 + Math.min(300, S.score * 12), 0.05, 'square', 0.035, 140);
    wgBurst(WG.W * 0.14 - 4, S.y + 6, 'rgba(67,217,255,0.7)', 4, 1.4, 16);
  }
  if (g === 'stack' && S.cur) wgDrop();
  if (g === 'rush') {
    if (x == null) return;   // Rush needs aiming
    const hit = S.targets.slice().reverse().find(t => Math.abs(x - t.x) < t.r + 7 && Math.abs(y - t.y) < t.r + 7);
    const now = performance.now();
    if (hit) {
      S.targets = S.targets.filter(t => t !== hit);
      S.combo = now - S.lastHit < 900 ? S.combo + 1 : 1; S.lastHit = now;
      const pts = 1 + Math.floor(S.combo / 5); S.score += pts; WG.fx.bump = 1;
      wgBurst(hit.x, hit.y, hit.c, 16, 3.6); wgPop(hit.x, hit.y - 10, pts > 1 ? '+' + pts + ' x' + S.combo : '+1', hit.c, pts > 1);
      wgShake(2); WGS.beep(600 + Math.min(700, S.combo * 45), 0.06, 'triangle', 0.06);
    } else { S.combo = 0; S.misses.push({ x, y, t: 0 }); wgShake(3); WGS.beep(140, 0.08, 'square', 0.03); }
  }
  wgKick();
}
function wgDrop() {
  const S = WG.s, top = S.blocks[S.blocks.length - 1], c = S.cur, by = wgStackY(S.blocks.length);
  const l = Math.max(top.x, c.x), r = Math.min(top.x + top.w, c.x + c.w);
  if (r - l < 2) { S.chips.push({ x: c.x, y: by, w: c.w, vy: 0, vx: c.dir * 1.5, rot: 0, c: c.c }); S.cur = null; wgOver(); return; }
  const off = Math.abs(c.x - top.x);
  if (off < 3) {   // perfect: no trim, the stack can grow back
    S.perfect++; const w = Math.min(top.w + (S.perfect >= 3 ? 6 : 0), WG.W * 0.4);
    S.blocks.push({ x: top.x - (w - top.w) / 2, w, c: c.c, sq: 1 }); S.score += 1 + (S.perfect >= 2 ? 1 : 0);
    wgPop(top.x + top.w / 2, by - 6, S.perfect >= 2 ? 'PERFECT x' + S.perfect : 'PERFECT', WGC.yel, true);
    wgBurst(top.x + top.w / 2, by, WGC.yel, 18, 3); WG.fx.ring = { x: top.x + top.w / 2, y: by + 3, w: w, t: 0 };
    WGS.beep(700 + S.perfect * 90, 0.1, 'triangle', 0.06); wgShake(2);
  } else {
    S.perfect = 0;
    const cutL = c.x < l ? { x: c.x, w: l - c.x } : null, cutR = c.x + c.w > r ? { x: r, w: c.x + c.w - r } : null;
    [cutL, cutR].forEach(k => k && S.chips.push({ x: k.x, y: by, w: k.w, vy: -0.6, vx: (k === cutL ? -1 : 1) * 1.2, rot: 0, c: c.c }));
    S.blocks.push({ x: l, w: r - l, c: c.c, sq: 1 }); S.score++;
    wgPop(l + (r - l) / 2, by - 6, '+1', c.c); wgBurst(l + (r - l) / 2, by + 3, c.c, 6, 1.6, 20);
    WGS.beep(300 + Math.min(500, S.score * 18), 0.06, 'square', 0.04); wgShake(1.5);
  }
  WG.fx.bump = 1; wgNextBlock();
}
const WG_ROW = 8;
function wgStackY(i) { return WG.H - 6 - (i + 1) * WG_ROW + WG.s.cam; }
function wgLoop(now) {
  WG.raf = 0; if (!WG.c || !WG.c.isConnected || WG.mode === 'idle') return;
  const dt = Math.min(2.5, (now - (WG.last || now)) / 16.67); WG.last = now;
  const S = WG.s, W = WG.W, H = WG.H, g = WG.g.id, F = WG.fx;
  if (F.stop > 0) F.stop -= dt;
  else if (WG.mode === 'play') {
    S.t += dt;
    if (g === 'fling') {
      const px = W * 0.14;
      S.vy += Math.max(0.16, H * 0.0021) * dt; S.y += S.vy * dt; S.rot = Math.max(-0.5, Math.min(0.9, S.vy * 0.12)); S.sq += (1 - S.sq) * 0.2 * dt;
      S.trail.push({ x: px + 5, y: S.y + 5 }); if (S.trail.length > 10) S.trail.shift();
      const sp = (2.4 + Math.min(2.4, S.score * 0.08)) * Math.max(0.85, W / 760); S.next -= sp * dt;
      if (S.next <= 0) { const gap = Math.max(H * 0.36, H * 0.5 - S.score * 0.6); S.pipes.push({ x: W + 10, gy: 6 + Math.random() * (H - 12 - gap), gap, passed: false, c: WG_PAL[S.pipes.length % 5] }); S.next = Math.max(120, 190 - S.score * 2); }
      S.pipes.forEach(p => { p.x -= sp * dt; if (!p.passed && p.x + 14 < px) { p.passed = true; S.score++; F.bump = 1; p.flash = 1; wgPop(px + 4, S.y - 6, '+1', p.c); WGS.beep(760, 0.05, 'triangle', 0.05); } if (p.flash) p.flash = Math.max(0, p.flash - 0.06 * dt); });
      S.pipes = S.pipes.filter(p => p.x > -30);
      const hit = S.y < -2 || S.y + 10 > H + 2 || S.pipes.some(p => px + 9 > p.x && px + 1 < p.x + 14 && (S.y + 1 < p.gy || S.y + 9 > p.gy + p.gap));
      if (hit) { wgBurst(px + 5, S.y + 5, WGC.cyan, 26, 4); wgOver(); }
    }
    if (g === 'stack') {
      if (S.cur) { S.cur.x += S.cur.dir * S.cur.sp * dt; const mx = W - S.cur.w * 0.5; if (S.cur.x > mx) { S.cur.x = mx; S.cur.dir = -1; } if (S.cur.x < -S.cur.w * 0.5) { S.cur.x = -S.cur.w * 0.5; S.cur.dir = 1; } }
      const want = Math.max(0, (S.blocks.length + 1) * WG_ROW - H * 0.55); S.cam += (want - S.cam) * 0.12 * dt;
      S.blocks.forEach(b => { if (b.sq) b.sq = Math.max(0, b.sq - 0.08 * dt); });
    }
    if (g === 'rush') {
      S.left -= dt * 16.67; S.spawn -= dt;
      if (S.spawn <= 0) { const r = Math.min(14, H * 0.17); S.targets.push({ x: 22 + Math.random() * (W - 70), y: r + 4 + Math.random() * (H - r * 2 - 10), r, r0: r, life: 0, c: WG_PAL[Math.floor(Math.random() * 5)], born: 0 }); S.spawn = Math.max(12, 34 - S.score * 0.45); }
      const span = Math.max(48, 80 - S.score * 0.6);
      S.targets.forEach(t => { t.life += dt / span; t.born = Math.min(1, t.born + 0.15 * dt); t.r = t.r0 * (1 - t.life * 0.85); });
      const gone = S.targets.filter(t => t.life >= 1); if (gone.length) { S.combo = 0; gone.forEach(t => wgBurst(t.x, t.y, 'rgba(255,92,92,0.6)', 4, 1, 14)); }
      S.targets = S.targets.filter(t => t.life < 1);
      S.misses.forEach(m => m.t += dt / 20); S.misses = S.misses.filter(m => m.t < 1);
      if (S.left <= 0) { S.left = 0; wgOver(); }
      else if (S.left < 5000 && Math.floor(S.left / 1000) !== Math.floor((S.left + dt * 16.67) / 1000)) WGS.beep(880, 0.04, 'square', 0.03);
    }
  }
  if (g === 'stack') S.chips.forEach(k => { k.vy += 0.25 * dt; k.y += k.vy * dt; k.x += k.vx * dt; k.rot += k.vx * 0.03 * dt; });
  if (g === 'stack') S.chips = S.chips.filter(k => k.y < H + 40);
  F.parts.forEach(p => { p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.985; p.t += dt; }); F.parts = F.parts.filter(p => p.t < p.l);
  F.pops.forEach(p => p.t += dt / 40); F.pops = F.pops.filter(p => p.t < 1);
  F.shake = Math.max(0, F.shake - 0.6 * dt); F.flash = Math.max(0, F.flash - 0.08 * dt); F.bump = Math.max(0, F.bump - 0.09 * dt);
  if (F.ring) { F.ring.t += dt / 22; if (F.ring.t >= 1) F.ring = null; }
  wgDraw();
  const busy = WG.mode === 'play' || F.parts.length || F.pops.length || F.shake > 0 || F.flash > 0 || (S.chips && S.chips.length) || F.stop > 0;
  if (busy && !document.hidden) WG.raf = requestAnimationFrame(wgLoop);
}
function wgCut(x, px, py, w, h, c, k) { k = Math.min(k, h, w); x.fillStyle = c; x.beginPath(); x.moveTo(px, py); x.lineTo(px + w, py); x.lineTo(px + w, py + h); x.lineTo(px + k, py + h); x.lineTo(px, py + h - k); x.closePath(); x.fill(); }
function wgDraw() {
  const x = WG.ctx, S = WG.s, F = WG.fx; if (!x || !WG.W || !S) return;
  const W = WG.W, H = WG.H, g = WG.g.id;
  x.setTransform(WG.k, 0, 0, WG.k, 0, 0); x.clearRect(0, 0, W, H);
  x.fillStyle = WGC.bg; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,0.045)'; for (let i = 10; i < W; i += 14) for (let j = 8; j < H; j += 14) x.fillRect(i, j, 1, 1);
  x.save();
  if (F.shake > 0) x.translate((Math.random() - 0.5) * F.shake, (Math.random() - 0.5) * F.shake);
  if (g === 'fling') {
    const px = W * 0.14;
    S.pipes.forEach(p => {
      x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(p.x, 0, 14, p.gy); x.fillRect(p.x, p.gy + p.gap, 14, H - p.gy - p.gap);
      x.fillStyle = p.c; x.globalAlpha = 0.85 + (p.flash || 0) * 0.15; x.fillRect(p.x - 2, p.gy - 3, 18, 3); x.fillRect(p.x - 2, p.gy + p.gap, 18, 3); x.globalAlpha = 1;
      if (p.flash) { x.fillStyle = 'rgba(255,255,255,' + p.flash * 0.25 + ')'; x.fillRect(p.x, p.gy, 14, p.gap); }
    });
    S.trail.forEach((t, i) => { x.fillStyle = 'rgba(67,217,255,' + (i / S.trail.length) * 0.35 + ')'; const s = 2 + i * 0.5; x.fillRect(t.x - s / 2 - (S.trail.length - i) * 2.4, t.y - s / 2, s, s); });
    if (WG.mode === 'play' || F.stop > 0) {
      x.save(); x.translate(px + 5, S.y + 5); x.rotate(S.rot); x.scale(1 / Math.sqrt(S.sq), S.sq);
      wgCut(x, -5, -5, 10, 10, WGC.cyan, 4); x.fillStyle = '#0F0F0F'; x.fillRect(1, -2, 2, 2); x.restore();
    }
  }
  if (g === 'stack') {
    S.blocks.forEach((b, i) => { const y = wgStackY(i); if (y > H + 10) return; const e = (b.sq || 0) * 2; wgCut(x, b.x - e, y - e * 0.3, b.w + e * 2, WG_ROW - 1, b.c, 3); });
    if (S.cur && WG.mode === 'play') { const y = wgStackY(S.blocks.length); wgCut(x, S.cur.x, y, S.cur.w, WG_ROW - 1, S.cur.c, 3); x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(S.cur.x, y + WG_ROW - 1, S.cur.w, 1); }
    S.chips.forEach(k => { x.save(); x.translate(k.x + k.w / 2, k.y + 3); x.rotate(k.rot); x.globalAlpha = 0.85; wgCut(x, -k.w / 2, -3, k.w, WG_ROW - 1, k.c, 2); x.restore(); });
    if (F.ring) { x.strokeStyle = 'rgba(255,184,0,' + (1 - F.ring.t) + ')'; x.lineWidth = 2; const e = F.ring.t * 14; x.strokeRect(F.ring.x - F.ring.w / 2 - e, F.ring.y - 4 - e * 0.4, F.ring.w + e * 2, WG_ROW + e * 0.8); }
  }
  if (g === 'rush') {
    S.targets.forEach(t => {
      const r = t.r * (0.6 + 0.4 * t.born); x.fillStyle = t.c; x.globalAlpha = 0.25; x.fillRect(t.x - t.r0, t.y - t.r0, t.r0 * 2, t.r0 * 2 * 0.02 + 1); x.globalAlpha = 1;
      wgCut(x, t.x - r, t.y - r, r * 2, r * 2, t.c, Math.max(2, r * 0.45));
      x.strokeStyle = 'rgba(255,255,255,' + (0.5 * (1 - t.life)) + ')'; x.lineWidth = 1; x.strokeRect(t.x - t.r0 - 2, t.y - t.r0 - 2, t.r0 * 2 + 4, t.r0 * 2 + 4);
    });
    S.misses.forEach(m => { x.strokeStyle = 'rgba(255,92,92,' + (1 - m.t) + ')'; x.lineWidth = 2; const s = 4 + m.t * 3; x.beginPath(); x.moveTo(m.x - s, m.y - s); x.lineTo(m.x + s, m.y + s); x.moveTo(m.x + s, m.y - s); x.lineTo(m.x - s, m.y + s); x.stroke(); });
    const f = S.left / 20000; x.fillStyle = S.left < 5000 ? (Math.floor(S.left / 250) % 2 ? WGC.red : '#FFC2C2') : WGC.cyan; x.fillRect(0, H - 3, W * f, 3);
    if (S.combo >= 3 && WG.mode === 'play') { x.fillStyle = WGC.yel; x.font = '800 11px "JetBrains Mono", monospace'; x.textAlign = 'left'; x.fillText('COMBO x' + S.combo, 46, 19); }
  }
  F.parts.forEach(p => { x.globalAlpha = Math.max(0, 1 - p.t / p.l); x.fillStyle = p.c; x.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s); }); x.globalAlpha = 1;
  F.pops.forEach(p => { x.globalAlpha = 1 - p.t; x.fillStyle = p.c; x.font = `800 ${p.big ? 12 : 11}px "JetBrains Mono", monospace`; x.textAlign = 'center'; x.fillText(p.txt, p.x, p.y - p.t * 16); }); x.globalAlpha = 1;
  x.restore();
  // HUD: score with a pop, the game name, the speaker
  const sc = 1 + F.bump * 0.35; x.save(); x.translate(14, 21); x.scale(sc, sc); x.fillStyle = F.bump > 0.3 ? WGC.yel : WGC.ink; x.font = '800 17px "JetBrains Mono", monospace'; x.textAlign = 'left'; x.fillText(String(S.score), 0, 0); x.restore();
  x.fillStyle = WGC.dim; x.font = '700 9px "JetBrains Mono", monospace'; x.textAlign = 'right';
  x.fillText(WG.g.name + (g === 'rush' ? ' · ' + (S.left / 1000).toFixed(1) + 's' : ''), W - 32, 15);
  x.fillStyle = WGS.on ? 'rgba(230,230,230,0.7)' : 'rgba(230,230,230,0.3)'; x.fillRect(W - 23, 8, 3, 6); x.beginPath(); x.moveTo(W - 20, 8); x.lineTo(W - 15, 4); x.lineTo(W - 15, 18); x.lineTo(W - 20, 14); x.fill();
  if (WGS.on) { x.fillRect(W - 12, 8, 1.5, 6); } else { x.strokeStyle = WGC.red; x.lineWidth = 1.5; x.beginPath(); x.moveTo(W - 25, 4); x.lineTo(W - 11, 18); x.stroke(); }
  if (F.flash > 0) { x.fillStyle = 'rgba(255,255,255,' + F.flash * 0.35 + ')'; x.fillRect(0, 0, W, H); }
  if (WG.mode === 'over' && F.stop <= 0) {
    const t = Math.min(1, (performance.now() - S.overAt) / 260); x.fillStyle = 'rgba(15,15,15,' + 0.55 * t + ')'; x.fillRect(0, 0, W, H);
    x.textAlign = 'center'; x.globalAlpha = t;
    x.fillStyle = S.newBest ? WGC.yel : WGC.pink; x.font = '800 15px "JetBrains Mono", monospace';
    x.fillText(S.newBest ? 'NEW BEST! ' + S.score + ' ' + WG.g.unit.toUpperCase() : 'GAME OVER · ' + S.score + ' ' + WG.g.unit.toUpperCase(), W / 2, H / 2 - 2);
    x.fillStyle = WGC.dim; x.font = '700 10px "JetBrains Mono", monospace';
    x.fillText((S.rank ? '#' + S.rank + ' OF ' + S.of + ' THIS WEEKEND · ' : '') + 'TAP TO PLAY AGAIN', W / 2, H / 2 + 15); x.globalAlpha = 1;
  }
}
// show it only while the weekend banner is up
setInterval(() => {
  const b = byId('weekend-banner'); if (!b) return;
  const on = b.classList.contains('show') && !!st.user;
  if (on && !WG.built) wgBuild(b);
  else if (!on && WG.built) wgTeardown();
  else if (on && WG.built && WG.wk !== wgWeekKey() && WG.mode === 'idle') { wgTeardown(); }
}, 2000);

// ================== SHIFT BAR (hours, inside Goal Check) ==================
// Goal Check shows your shift as one timeline, Log In to now, split into today's Goal Check tasks in order.
// It comes pre-split by what you actually worked on (time a task was open while you were active, plus edits).
// To fix it, drag the lines between tasks: it snaps to 15 minutes and shows the clock time while you drag.
// The grey end block is breaks and meetings. Log Out saves the hours per task (and Notion "Hours Logged");
// logging out again the same day corrects the numbers, never doubles them.
const SH = { STEP: 15, last: Date.now(), min: null, ids: [], from: null, total: 0, touched: false, sig: '' };
const SH_PAL = ['#43D9FF', '#FFB800', '#FF6B9D', '#39D98A', '#A78BFA', '#FF9A3C', '#5CE1E6', '#F472B6'];
function shAct() { const d = todayStr(), a = LS.get('obx_hrs_act', null); return a && a.day === d ? a : { day: d, sec: {}, first: 0 }; }
function shBump(id, sec) { if (!id || String(id).startsWith('tree') || !st.user) return; const a = shAct(); a.sec[id] = (a.sec[id] || 0) + sec; if (!a.first) a.first = Date.now(); LS.set('obx_hrs_act', a); }
['pointerdown', 'keydown', 'wheel'].forEach(ev => addEventListener(ev, () => { SH.last = Date.now(); }, { passive: true, capture: true }));
setInterval(() => {
  if (document.visibilityState !== 'visible' || Date.now() - SH.last > 120000 || !st.sel) return;
  const t = find(st.sel); if (t && (t.assigneeEmails || []).some(e => isMeEmail(e) || canonical(e) === canonical(st.me))) shBump(t.id, 15);
}, 15000);
{ const w0 = write; write = function (id, fields) { if (!('hours' in (fields || {}))) shBump(id, 60); return w0.apply(this, arguments); }; }
const shHM = m => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`; };
const shClock = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; let h = Math.floor(m / 60); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${String(m % 60).padStart(2, '0')} ${ap}`; };
function shDay() {
  const me = Object.entries((st.today && st.today.day === todayStr() && st.today.people) || {}).find(([e]) => isMeEmail(e) || canonical(e) === canonical(st.me));
  const mm = me && String(me[1].loginAt || '').match(/(\d{1,2}):(\d{2})/);
  let from = mm ? Number(mm[1]) * 60 + Number(mm[2]) : null; const a = shAct();
  if (from == null && a.first) { const d = new Date(a.first + 3 * 3600e3); from = d.getUTCHours() * 60 + d.getUTCMinutes(); }
  const now = riyadhNow().min; return { from, total: from == null ? 0 : Math.max(0, Math.round((now - from) / 15) * 15) };
}
function shSplit(ids, total) {   // minutes per task by what you worked on, in 15 minute pieces; nothing left over
  const a = shAct(), U = SH.STEP, w = ids.map(id => (a.sec[id] || 0) + 300), W = w.reduce((x, y) => x + y, 0) || 1, n = total / U;
  const al = w.map(x => Math.floor(n * x / W)); let left = n - al.reduce((x, y) => x + y, 0);
  w.map((x, i) => [i, n * x / W - al[i]]).sort((p, q) => q[1] - p[1]).forEach(([i]) => { if (left > 0) { al[i]++; left--; } });
  return al.map(x => x * U);
}
function shLogin() { const me = Object.entries((st.today && st.today.day === todayStr() && st.today.people) || {}).find(([e]) => isMeEmail(e) || canonical(e) === canonical(st.me)); const mm = me && String(me[1].loginAt || '').match(/(\d{1,2}):(\d{2})/); return mm ? Number(mm[1]) * 60 + Number(mm[2]) : null; }
function shOT() { const o = LS.get('obx_shift_ot', null); return !!o && o === todayStr(); }
function shSched() { const b = shSchedBase(); if (!shOT()) return b; return { workStart: b.workStart, workEnd: 24, segments: [...(b.segments || []), { name: 'OVERTIME', start: b.workEnd, end: 24, color: 'rgba(167,139,250,0.9)' }] }; }
function shSchedBase() { try { return WORK_SCHEDULE; } catch (e) { return { workStart: 9, workEnd: 17, segments: [{ name: '1ST SHIFT', start: 9, end: 13 }, { name: 'BREAK', start: 13, end: 14 }, { name: '2ND SHIFT', start: 14, end: 17 }] }; } }
function shSync() {
  // The bar is your day (two shifts by default, stretch to 12 AM with the OT tab). Tasks are blocks you move and resize;
  // a task can have more than one block (before and after the break). Blocks never sit on the break or on time off,
  // and never on each other. Gaps are time not on tasks.
  const W = shSched(), f = W.workStart * 60, n = (W.workEnd - W.workStart) * 60 / SH.STEP, ids = planTasks().map(t => t.id), now = riyadhNow().min;
  const lg = shLogin(), inAt = lg == null ? f : Math.max(f, Math.floor(lg / 15) * 15), endAt = lg == null ? W.workEnd * 60 : Math.min(W.workEnd * 60, Math.ceil(now / 15) * 15);
  const isBreak = q => { const m = f + q * SH.STEP; return (W.segments || []).some(g => /break/i.test(g.name) && m >= g.start * 60 && m < g.end * 60); };
  const live = q => { const m = f + q * SH.STEP; return m >= inAt && m < endAt; };
  const meD = Object.entries((st.today && st.today.day === todayStr() && st.today.people) || {}).find(([e]) => isMeEmail(e) || canonical(e) === canonical(st.me));
  const wins = ((meD && meD[1].off) || []).map(w => w.full ? [0, 1440] : [toMin(w.from) ?? 0, toMin(w.to) ?? 1440]);
  const isOff = q => { const m = f + q * SH.STEP; return wins.some(([a, b]) => m + SH.STEP > a && m < b); };
  const wall = q => false;   // blocks may run across the break or time off; those minutes never count
  const counts = q => live(q) && !isBreak(q) && !isOff(q);
  Object.assign(SH, { from: f, n, ids, live, isBreak, isOff, wall, counts });
  const saved = LS.get('obx_shift6', null);
  if (!SH.blocks && saved && saved.day === todayStr()) { SH.blocks = saved.blocks; SH.touched = true; }
  const idSig = ids.join() + '|' + n;
  if (!SH.hdLoaded && st.user) { SH.hdLoaded = true; getDoc(doc(db, 'hours', todayStr() + '_' + canonical(st.me))).then(d => { const x = d.exists() ? d.data() : null; if (x && (x.items || []).length && !SH.touched) { SH.logged = {}; x.items.forEach(i => { SH.logged[i.id] = i.min; }); SH.idSig = ''; SH.sig = ''; shPaint(); } }).catch(() => {}); }
  if (!SH.blocks || (!SH.touched && SH.idSig !== idSig)) {   // first look: one block per task, one after another, sized by hours already logged today, else by what you worked on (the break inside a block doesn't count)
    SH.idSig = idSig; const work = []; for (let q = 0; q < n; q++) if (counts(q)) work.push(q);
    const sp = SH.logged ? ids.map(id => Math.round((SH.logged[id] || 0) / SH.STEP) * SH.STEP) : shSplit(ids, work.length * SH.STEP); SH.blocks = []; let w = 0;
    ids.forEach((id, k) => { const c = sp[k] / SH.STEP; if (!c || w >= work.length) return; const s0 = work[w], e0 = work[Math.min(work.length, w + c) - 1] + 1; w += c; SH.blocks.push({ id, s: s0, e: e0 }); });
  }
  { const seen = new Set(); SH.blocks = (SH.blocks || []).filter(b => !seen.has(b.id) && seen.add(b.id)); }   // never more than one block per task
  SH.blocks = SH.blocks.filter(b => ids.includes(b.id) && b.s < n).map(b => ({ id: b.id, s: Math.max(0, b.s), e: Math.max(b.s + 1, Math.min(n, b.e)) }));
  shCount();
}
function shCount() { SH.min = {}; let tot = 0; SH.ids.forEach(id => { SH.min[id] = 0; }); SH.blocks.forEach(b => { for (let q = b.s; q < b.e; q++) if (SH.counts(q)) { SH.min[b.id] = (SH.min[b.id] || 0) + SH.STEP; tot += SH.STEP; } }); SH.total = tot; }
const shName = k => (find(k) || {}).name || 'Task';
function shSegCol(q) { const W = shSched(), h = (SH.from + q * SH.STEP + SH.STEP / 2) / 60, g = (W.segments || []).find(x => h >= x.start && h < x.end); return g ? g.color : 'rgba(255,255,255,0.06)'; }
function shPaint() {
  const host = document.querySelector('#content-completion .obx-plan'); if (!host) return;
  let box = host.querySelector('#obx-shift');
  if (!st.user || !(typeof mode !== 'undefined' && mode === 'out')) { if (box) box.hidden = true; return; }
  if (SH.drag) return;
  shSync();
  if (!box) { box = document.createElement('div'); box.id = 'obx-shift'; host.appendChild(box); shHook(box); }
  box.hidden = false;
  const sig = JSON.stringify([SH.blocks, SH.ids, shOT(), riyadhNow().min >> 2]);
  if (sig === SH.sig && box.firstChild) { shTags(box); return; } SH.sig = sig;
  if (!SH.ids.length) { box.innerHTML = ''; return; }
  const W = shSched(), n = SH.n, span = n * SH.STEP, now = riyadhNow().min;
  const cells = Array.from({ length: n }, (_, q) => { const cls = ['obx-sh-cell'];
    if (q % (60 / SH.STEP) === 0) cls.push('is-hour-start'); if (SH.isBreak(q)) cls.push('is-break'); if (SH.isOff(q)) cls.push('is-off'); if (!SH.live(q)) cls.push('is-past');
    { const h = (SH.from + q * SH.STEP) / 60, g = (W.segments || []).find(x => h >= x.start && h < x.end); cls.push(!g ? 'sg0' : /break/i.test(g.name) ? 'sgb' : /over/i.test(g.name) ? 'sgo' : (W.segments || []).indexOf(g) === 0 ? 'sg1' : 'sg2'); }
    return `<div class="${cls.join(' ')}"></div>`; }).join('');
  const hours = []; for (let i = 0; i <= W.workEnd - W.workStart; i++) { const h = W.workStart + i; hours.push(`<span style="left:${i / (W.workEnd - W.workStart) * 100}%">${h % 12 || 12}</span>`); }
  const nowL = now > SH.from && now < SH.from + span ? `<div class="obx-sh-now" style="left:${(now - SH.from) / span * 100}%"></div>` : '';
  const offRuns = []; for (let q = 0; q < n; q++) if (SH.isOff(q)) { const r = offRuns[offRuns.length - 1]; if (r && r.e === q) r.e++; else offRuns.push({ s: q, e: q + 1 }); }
  const segs = (W.segments || []).map(g => `<span class="${/break/i.test(g.name) ? 'brk' : /over/i.test(g.name) ? 'ot' : ''}" style="left:${(g.start * 60 - SH.from) / span * 100}%;width:${(g.end - g.start) * 60 / span * 100}%;--c:${g.color}">${esc(g.name)}</span>`).join('');
  const ticks = Array.from({ length: n + 1 }, (_, q) => `<i class="${q % 4 === 0 ? 'h' : ''}" style="left:${q / n * 100}%"></i>`).join('');
  box.innerHTML = `<div class="obx-sh-segs">${segs}</div><div class="timeoff-shift-bar-wrap obx-sh-wrap${shOT() ? ' ot' : ''}"><button type="button" class="obx-sh-ext" title="${shOT() ? 'Back to the normal day' : 'Worked late? Stretch the day to 12 AM'}"><i class="ti ti-chevrons-${shOT() ? 'left' : 'right'}"></i><span>${shOT() ? '' : 'OT'}</span></button>
      <div class="timeoff-shift-bar obx-sh-bar">${cells}${offRuns.map(r => `<div class="obx-sh-offbox" style="left:${r.s / n * 100}%;width:${(r.e - r.s) / n * 100}%"><span>${r.e - r.s >= 3 ? 'TIME OFF' : 'OFF'}</span></div>`).join('')}<div class="obx-sh-runs"></div>${nowL}</div>
      <div class="obx-sh-ticks">${ticks}</div><div class="timeoff-shift-hour-labels">${hours.join('')}<b class="obx-sh-tot"></b></div></div><div class="obx-sh-help">Drag on an empty part of the bar to add a task · drag a block to move it · drag its edge to resize</div>`;
  shLayout(box);
}
function shTags(box) {   // each Goal Check card carries its number and hours; tap it to add another block for that task
  document.querySelectorAll('#obx-check .obx-chk[data-id]').forEach(c => { const id = c.dataset.id, i = SH.ids.indexOf(id), top = c.querySelector('.top'); if (!top || i < 0) return;
    let t = top.querySelector('.obx-sh-tag'); if (!t) { t = document.createElement('button'); t.type = 'button'; t.className = 'obx-sh-tag'; const chip = top.querySelector('.obx-chip, .dn'); top.insertBefore(t, chip || null); }
    const m = SH.min[id] || 0, html = `<b>${i + 1}</b><span>${m ? shHM(m) : '+ hours'}</span>`; if (t.innerHTML !== html) t.innerHTML = html; t.dataset.k = id; t.classList.toggle('none', !m); t.title = m ? 'Add another block for this task' : 'Add this task to the bar'; });
}
function shLayout(box) {   // place the blocks and update the numbers without rebuilding the bar (smooth while dragging)
  const n = SH.n, el = box.querySelector('.obx-sh-runs'); if (!el) return; shCount();
  { const bw = box.querySelector('.obx-sh-bar').clientWidth; box.style.setProperty('--cw', (bw / n) + 'px'); }
  const ds = [...el.querySelectorAll('.obx-sh-blk')];
  SH.blocks.forEach((b, j) => { let d = ds.find(x => x.dataset.id === b.id);
    if (!d) { d = document.createElement('div'); d.className = 'obx-sh-blk'; d.innerHTML = `<i class="eg l" data-edge="l"></i><span class="tx"><b class="no"></b><span class="nm"></span></span><b class="hrs"></b><button type="button" class="rm" title="Remove" aria-label="Remove"><i class="ti ti-x"></i></button><i class="eg r" data-edge="r"></i>`; el.appendChild(d); }
    const tk = find(b.id); d.style.setProperty('--bc', COLOR[bucket(tk && tk.status)] || '#43D9FF'); d.classList.toggle('first', j === 0 || SH.blocks[j - 1].id !== b.id);
    d.dataset.j = j; d.dataset.id = b.id; d.style.left = b.s / n * 100 + '%'; d.style.width = (b.e - b.s) / n * 100 + '%';
    let m = 0; for (let q = b.s; q < b.e; q++) if (SH.counts(q)) m += SH.STEP;
    d.querySelector('.no').textContent = SH.ids.indexOf(b.id) + 1; d.querySelector('.nm').textContent = shName(b.id); d.querySelector('.hrs').textContent = shHM(m);
    d.classList.toggle('narrow', b.e - b.s < 6); d.classList.toggle('tiny', b.e - b.s < 3);
    d.style.setProperty('--ox', -((b.s % 4) * 100 / Math.max(1, b.e - b.s) * 0) + 'px'); d.style.setProperty('--hs', b.s % 4); });
  ds.forEach(d => { if (!SH.blocks.some(b => b.id === d.dataset.id)) d.remove(); });
  // free stretches: time you were in, not on the break or time off, with no task on it
  el.querySelectorAll('.obx-sh-gap').forEach(g => g.remove());
  const cov = q => SH.blocks.some(b => q >= b.s && q < b.e); let g0 = -1;
  for (let q = 0; q <= n; q++) { const freeQ = q < n && SH.counts(q) && !cov(q); if (freeQ && g0 < 0) g0 = q; if (!freeQ && g0 >= 0) { if (q - g0 >= 2) { const g = document.createElement('div'); g.className = 'obx-sh-gap'; g.style.left = g0 / n * 100 + '%'; g.style.width = (q - g0) / n * 100 + '%'; g.innerHTML = `<span>${shHM((q - g0) * SH.STEP)}${q - g0 >= 4 ? ' free' : ''}</span>`; el.prepend(g); } g0 = -1; } }
  const tot = box.querySelector('.obx-sh-tot'); if (tot) tot.textContent = shHM(SH.total);
  try { applyPlanToLog(); } catch (e) {}
  shTags(box);
}
function shHook(box) {
  const save = () => { SH.touched = true; LS.set('obx_shift6', { day: todayStr(), blocks: SH.blocks }); SH.sig = JSON.stringify([SH.blocks, SH.ids, shOT(), riyadhNow().min >> 2]); };
  const taken = (j, q) => SH.wall(q) || SH.blocks.some((b, k) => k !== j && q >= b.s && q < b.e);
  const addBlock = (id, el) => {   // an hour in the biggest free stretch
    let best = null; for (let q = 0; q < SH.n;) { if (!SH.live(q) || taken(-1, q)) { q++; continue; } let e2 = q; while (e2 < SH.n && SH.live(e2) && !taken(-1, e2)) e2++; if (!best || e2 - q > best.e - best.s) best = { s: q, e: e2 }; q = e2; }
    if (!best) { if (el) { el.classList.remove('nope'); void el.offsetWidth; el.classList.add('nope'); } return; }
    SH.blocks.push({ id, s: best.s, e: Math.min(best.e, best.s + 4) }); save(); shLayout(box);
  };
  box.addEventListener('click', e => {
    if (e.target.closest('.obx-sh-ext')) {   // stretch or shrink the day: blocks glide to their new place, the new hours unfold
      const bar0 = box.querySelector('.obx-sh-bar'), w0 = bar0 ? bar0.clientWidth : 1, was = {};
      box.querySelectorAll('.obx-sh-blk').forEach(d => { was[d.dataset.id] = [d.offsetLeft / w0 * 100, d.offsetWidth / w0 * 100]; });
      const growing = !shOT(); LS.set('obx_shift_ot', growing ? todayStr() : ''); SH.sig = ''; shPaint();
      box.classList.add(growing ? 'ot-in' : 'ot-out'); setTimeout(() => box.classList.remove('ot-in', 'ot-out'), 700);
      box.querySelectorAll('.obx-sh-blk').forEach(d => { const o = was[d.dataset.id]; if (!o) return; const L = d.style.left, Wd = d.style.width;
        d.style.transition = 'none'; d.style.left = o[0] + '%'; d.style.width = o[1] + '%'; void d.offsetWidth;
        d.style.transition = 'left .5s cubic-bezier(.16,1,.3,1), width .5s cubic-bezier(.16,1,.3,1)'; d.style.left = L; d.style.width = Wd;
        setTimeout(() => { d.style.transition = ''; }, 520); });
      if (growing) box.querySelectorAll('.obx-sh-cell').forEach((c, q) => { if (q >= 32) { c.style.animationDelay = (q - 32) * 12 + 'ms'; c.classList.add('grow'); } });
      return; }
    const rm = e.target.closest('.obx-sh-blk .rm'); if (rm) { const dEl = rm.closest('.obx-sh-blk'), id = dEl.dataset.id; dEl.classList.add('dying'); setTimeout(() => { SH.blocks = SH.blocks.filter(b => b.id !== id); save(); shLayout(box); }, 180); }
  });
  document.addEventListener('click', e => { const t = e.target.closest('#obx-check .obx-sh-tag'); if (!t) return; e.preventDefault(); e.stopPropagation();
    const j = SH.blocks.findIndex(b => b.id === t.dataset.k); if (j < 0) { addBlock(t.dataset.k, t); return; }
    const d = box.querySelector(`.obx-sh-blk[data-id="${CSS.escape(t.dataset.k)}"]`); if (d) { d.classList.remove('flash'); void d.offsetWidth; d.classList.add('flash'); } }, true);
  box.addEventListener('pointerdown', e => {   // drag on an empty part of the bar to draw a block, then pick its task
    if (e.button > 0 || e.target.closest('.obx-sh-blk') || e.target.closest('.obx-sh-pick') || !e.target.closest('.obx-sh-bar')) return; e.preventDefault();
    box.querySelector('.obx-sh-pick')?.remove();
    const bar = box.querySelector('.obx-sh-bar'), r = bar.getBoundingClientRect(), cw = r.width / SH.n, at = x => Math.max(0, Math.min(SH.n - 1, Math.floor((x - r.left) / cw)));
    const taken = q => SH.blocks.some(b => q >= b.s && q < b.e), a = at(e.clientX); if (taken(a)) return;
    let lo = a, hi = a + 1; while (lo > 0 && !taken(lo - 1)) lo--; while (hi < SH.n && !taken(hi)) hi++;
    box.classList.add('drawing'); const ghost = document.createElement('div'); ghost.className = 'obx-sh-ghost'; bar.querySelector('.obx-sh-runs').appendChild(ghost);
    let s0 = a, e0 = a + 1;
    const go = ev => { const b = Math.max(lo, Math.min(hi - 1, at(ev.clientX))); s0 = Math.min(a, b); e0 = Math.max(a, b) + 1;
      ghost.style.left = s0 / SH.n * 100 + '%'; ghost.style.width = (e0 - s0) / SH.n * 100 + '%'; ghost.textContent = shHM((e0 - s0) * SH.STEP); };
    go(e);
    const up = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); box.classList.remove('drawing');
      const free = SH.ids.filter(id => !SH.blocks.some(b => b.id === id)), place = id => { SH.blocks = SH.blocks.filter(b => b.id !== id); SH.blocks.push({ id, s: s0, e: e0 }); ghost.remove(); box.querySelector('.obx-sh-pick')?.remove(); save(); shLayout(box);
        const d = box.querySelector(`.obx-sh-blk[data-id="${CSS.escape(id)}"]`); if (d) { d.classList.remove('born'); void d.offsetWidth; d.classList.add('born'); } };
      if (SH.ids.length === 1) { place(SH.ids[0]); return; }
      if (free.length === 1) { place(free[0]); return; }
      const pk = document.createElement('div'); pk.className = 'obx-sh-pick'; pk.style.left = Math.min(80, Math.max(0, s0 / SH.n * 100)) + '%';
      pk.innerHTML = `<div class="ph">${shHM((e0 - s0) * SH.STEP)} on…</div>` + SH.ids.map((id, i) => `<button type="button" data-id="${esc(id)}"><i style="background:${COLOR[bucket((find(id) || {}).status)] || '#43D9FF'}"></i><span>${esc(shName(id))}</span>${SH.blocks.some(b => b.id === id) ? '<em>move here</em>' : ''}</button>`).join('');
      box.querySelector('.obx-sh-wrap').appendChild(pk);
      pk.addEventListener('click', ev => { const btn = ev.target.closest('button[data-id]'); if (btn) place(btn.dataset.id); });
      setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (ev.target.closest('.obx-sh-pick')) return; pk.remove(); ghost.remove(); document.removeEventListener('pointerdown', off, true); }, true), 0);
    };
    addEventListener('pointermove', go); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  box.addEventListener('pointerdown', e => {
    const d = e.target.closest('.obx-sh-blk'); if (!d || e.button > 0 || e.target.closest('.rm')) return; e.preventDefault();
    const bar = box.querySelector('.obx-sh-bar'), r = bar.getBoundingClientRect(), id = d.dataset.id, x0 = e.clientX, cw = r.width / SH.n;
    const edge = e.target.closest('.eg') ? e.target.closest('.eg').dataset.edge : null;
    SH.blocks.sort((a, b) => a.s - b.s); const base = SH.blocks.map(b => ({ ...b })), j = base.findIndex(b => b.id === id), b0 = base[j];
    SH.drag = true; box.classList.add('dragging'); d.classList.add('on', edge ? 'rs' : 'mv');
    const tip = document.createElement('b'); tip.className = 'obx-sh-tip'; bar.appendChild(tip);
    // the blocks next to it get pushed along as you drag (and shrink if they hit the end of the day), then settle
    const pushed = (want) => {
      const out = base.map(b => ({ ...b })); out[j] = want;
      for (let k = j + 1; k < out.length; k++) { const p = out[k - 1], c = out[k]; if (c.s < p.e) { const len = c.e - c.s; c.s = p.e; c.e = Math.min(SH.n, c.s + len); } }
      for (let k = j - 1; k >= 0; k--) { const p = out[k + 1], c = out[k]; if (c.e > p.s) { const len = c.e - c.s; c.e = p.s; c.s = Math.max(0, c.e - len); } }
      return out.every(b => b.e - b.s >= 1) ? out : null;
    };
    const go = ev => { const dq = Math.round((ev.clientX - x0) / cw); let want;
      if (edge === 'l') want = { ...b0, s: Math.max(0, Math.min(b0.e - 1, b0.s + dq)) };
      else if (edge === 'r') want = { ...b0, e: Math.min(SH.n, Math.max(b0.s + 1, b0.e + dq)) };
      else { const len = b0.e - b0.s, s1 = Math.max(0, Math.min(SH.n - len, b0.s + dq)); want = { ...b0, s: s1, e: s1 + len }; }
      let res = pushed(want);
      if (!res) { for (let t = Math.abs(dq) - 1; t >= 0 && !res; t--) { const q = Math.sign(dq) * t;   // no room left: stop at the furthest spot that fits
          const w2 = edge === 'l' ? { ...b0, s: Math.max(0, Math.min(b0.e - 1, b0.s + q)) } : edge === 'r' ? { ...b0, e: Math.min(SH.n, Math.max(b0.s + 1, b0.e + q)) } : { ...b0, s: b0.s + q, e: b0.e + q }; res = pushed(w2); } }
      if (res) { SH.blocks = res; shLayout(box); }
      const b = SH.blocks.find(x => x.id === id); tip.style.left = ((b.s + b.e) / 2) / SH.n * 100 + '%';
      tip.textContent = `${shName(id).slice(0, 28)} · ${shClock(SH.from + b.s * SH.STEP)} – ${shClock(SH.from + b.e * SH.STEP)}`; };
    go(e);
    const up = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); tip.remove();
      box.querySelectorAll('.obx-sh-blk.on').forEach(x => x.classList.remove('on', 'rs', 'mv')); box.classList.remove('dragging'); SH.drag = false; save(); shLayout(box); };
    addEventListener('pointermove', go); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}
async function shSave() {
  if (!SH.blocks || !st.user || !SH.ids.length) return; shCount();
  const day = todayStr(), me = canonical(st.me), saved = LS.get('obx_hrs_saved', null), prev = saved && saved.day === day ? saved.min : {};
  const items = SH.ids.filter(id => (SH.min[id] || 0) > 0 || prev[id]).map(id => ({ id, name: String((find(id) || {}).name || '').slice(0, 200), min: SH.min[id] || 0 }));
  try { await setDoc(doc(db, 'hours', day + '_' + me), { day, email: me, total: SH.total, other: 0, items, at: serverTimestamp() }); } catch (e) { console.warn('[shift] day not saved', e.code || e); }
  const now = {};
  for (const i of items) {
    now[i.id] = i.min; const delta = i.min - (prev[i.id] || 0); if (!delta) continue;
    const t = find(i.id); if (!t) continue;
    const hours = Math.max(0, Math.round(((Number(t.hours) || 0) + delta / 60) * 100) / 100); t.hours = hours;
    try { await updateDoc(doc(db, 'tasks', i.id), { hours, updatedAt: serverTimestamp(), updatedBy: st.me, dirty: true, dirtyFields: arrayUnion('hours') }); } catch (e) { console.warn('[shift] task not saved', i.id, e.code || e); }
  }
  LS.set('obx_hrs_saved', { day, min: now });
}
if (/[?&]test=1/.test(location.search)) window.__sh = { SH, save: () => shSave(), paint: () => shPaint() };
(function hookShift() {
  const go = () => {
    if (typeof window.submit !== 'function' || typeof window.setMode !== 'function') return setTimeout(go, 500);
    const sub = window.submit;
    window.submit = function () {
      const wasOut = typeof mode !== 'undefined' && mode === 'out', before = typeof isSubmitting !== 'undefined' && isSubmitting;
      const r = sub.apply(this, arguments);
      try { if (wasOut && !before && typeof isSubmitting !== 'undefined' && isSubmitting && !/[?&]dry=1/.test(location.search)) shSave(); } catch (e) { console.warn('[shift]', e); }
      return r;
    };
    Object.assign(window.submit, sub);
    shPaint(); setInterval(shPaint, 1000);
  };
  go();
})();

// every rename goes through write(): keep the first letter capital
{ const w1 = write; write = function (id, fields) { if (fields && typeof fields.name === 'string') fields.name = capName(fields.name); return w1.apply(this, arguments); }; }

// ---- Hide the log side: a LOG tab on the other screen edge folds the log away and the tasks panel fills the screen ----
(() => {
  const wideOK = () => window.matchMedia('(min-width: 1220px)').matches;
  const col = () => byId('obx-col');
  function tab() {
    let t = byId('obx-logtab'); if (t) return t;
    t = document.createElement('button'); t.type = 'button'; t.id = 'obx-logtab'; t.title = 'Hide or show the log side';
    t.innerHTML = '<i class="ti ti-chevron-right obx-logtab-chev"></i><span>LOG</span>';
    t.onclick = () => setLogs(!document.body.classList.contains('obx-logs-off'));
    document.body.appendChild(t);
    // same size as the TASKS tab on the other edge
    const twin = byId('obx-tab'), match = () => { if (twin && twin.offsetHeight) { t.style.height = twin.offsetHeight + 'px'; t.style.width = twin.offsetWidth + 'px'; } };
    if (twin && window.ResizeObserver) new ResizeObserver(match).observe(twin);
    match(); setTimeout(match, 600);
    return t;
  }
  // the panel's box when it fills the screen: 46px from each edge (room for both tabs), measured against whatever it's positioned in
  function fit() {
    const c = col(); if (!c) return;
    const was = document.body.classList.contains('obx-logs-off'); if (!was) return;
    const z = c.getBoundingClientRect(), cs = getComputedStyle(c), vh = window.innerHeight;
    const bx = z.left - (parseFloat(cs.left) || 0), by = z.top - (parseFloat(cs.top) || 0);   // where its containing box sits on screen
    // same top and height as with the log showing (level with the clock row), so it only grows sideways
    const ct = document.querySelector('.container'), cr = ct ? ct.getBoundingClientRect() : { top: 0 }, hr = ct && ct.querySelector('.header-row'), tlOn = document.body.classList.contains('obx-tl-on');
    const top = Math.round(hr ? hr.getBoundingClientRect().top : 20), cb = document.querySelector('.colorbar'), tb = cb ? Math.round(cb.getBoundingClientRect().bottom) : 0, db = byId('obx-daystrip'), bs = db ? db.offsetHeight : 0;
    // the same gap above the bottom day bar as below the top strip
    const h = Math.max(300, vh - (tlOn ? top - cr.top : top) - (tlOn ? 20 : botGap()));
    c.style.setProperty('--lx', (44 - bx) + 'px'); c.style.setProperty('--ly', (top - by) + 'px');
    c.style.setProperty('--lw', (window.innerWidth - 88) + 'px'); c.style.setProperty('--lh', h + 'px');
  }
  window.addEventListener('resize', () => fit());
  // obx-full: the tasks panel fills the screen (tasks open, log off, and no full page beside it)
  function syncFull() { const b = document.body.classList, v = b.contains('obx-open') && b.contains('obx-logs-off') && !b.contains('obx-side-on'); if (b.contains('obx-full') !== v) b.toggle('obx-full', v); }
  window.__obxSyncFull = syncFull;
  new MutationObserver(syncFull).observe(document.body, { attributes: true, attributeFilter: ['class'] }); syncFull();
  // Log and page take turns beside the tasks: opening one closes the other in one move (the old one slides out right, the new one in)
  function swap(toPage) {
    // the log never moves: the page slides in over it (the log is put away once covered) or slides off it to the right
    const b = document.body, wi = () => byId('obx-wide-in'), set = (e, n) => { if (e) e.style.viewTransitionName = n; };
    if (!toPage) set(wi(), 'obxpage');
    const done = () => { set(wi(), ''); b.classList.remove('obx-swapping'); };
    if (!toPage) b.classList.add('obx-swapping');   // the log is shown at once, under the page, with no fade
    const upd = () => {
      if (toPage) { b.classList.add('obx-swapping', 'obx-logs-off', 'obx-side-on'); LS.set('obx_logs_off', true); LS.set('obx_side_on', true); }
      else { set(wi(), ''); b.classList.remove('obx-side-on'); LS.set('obx_side_on', false); b.classList.remove('obx-logs-off', 'obx-logs-back'); LS.set('obx_logs_off', false); }
      syncFull(); fit(); try { window.__obxPin && window.__obxPin(); } catch (e) {} if (typeof placeInfo === 'function') placeInfo(); if (typeof fitSide === 'function') fitSide();
      if (toPage) set(wi(), 'obxpage');
    };
    if (typeof haptic === 'function') haptic(8);
    if (!morph(upd, done, true)) { upd(); done(); }
  }
  window.__obxSwap = swap;
  function setLogs(off, silent) {
    const b = document.body, c = col(); LS.set('obx_logs_off', !!off);
    if (silent || !c || !b.classList.contains('obx-open') || !wideOK() || matchMedia('(prefers-reduced-motion: reduce)').matches) { b.classList.toggle('obx-logs-off', !!off); fit(); return; }
    if (b.classList.contains('obx-logs-off') === !!off) return;
    if (!off && b.classList.contains('obx-side-on')) { swap(false); return; }   // log back: the page makes way
    if (typeof haptic === 'function') haptic(8);
    // the log itself slides off to the right edge (and back in from it), instead of fading out under the tasks
    const parts = () => { const ct = document.querySelector('.container'), hr = ct && ct.querySelector('.header-row'), ls = byId('obx-logscroll'), arr = []; if (ls) arr.push([ls, 'obxlog']); if (hr && !b.classList.contains('obx-side-on')) arr.push([hr, 'obxclock']); return arr; };
    const pp = parts(), nameAll = v => pp.forEach(([e, n]) => { e.style.viewTransitionName = v ? n : ''; });
    if (off) nameAll(true);
    if (morph(() => { b.classList.remove('obx-logs-back'); b.classList.toggle('obx-logs-off', !!off); syncFull(); fit(); try { window.__obxPin && window.__obxPin(); } catch (e) {} if (typeof placeInfo === 'function') placeInfo(); nameAll(!off); }, () => nameAll(false))) return;
    nameAll(false);
    const from = c.getBoundingClientRect();
    let to;
    if (off) { b.classList.add('obx-logs-off'); fit(); to = c.getBoundingClientRect(); }
    else { b.classList.remove('obx-logs-off'); try { window.__obxPin && window.__obxPin(); } catch (e) {} to = c.getBoundingClientRect(); b.classList.add('obx-logs-off', 'obx-logs-back'); }
    // animate in the panel's own coordinates (its offset from where --lx/--ly put it is the screen offset)
    const z = c.getBoundingClientRect(), ox = parseFloat(c.style.getPropertyValue('--lx')) || 0, oy = parseFloat(c.style.getPropertyValue('--ly')) || 0;
    const kf = r => ({ left: (ox + r.left - z.left) + 'px', top: (oy + r.top - z.top) + 'px', width: r.width + 'px', height: r.height + 'px', right: 'auto', bottom: 'auto' });
    const a = c.animate([kf(from), kf(to)], { duration: 420, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' });
    a.onfinish = a.oncancel = () => { if (!off) b.classList.remove('obx-logs-off', 'obx-logs-back'); };
  }
  function boot() {
    if (!byId('obx-col')) return setTimeout(boot, 400);
    tab(); setLogs(!!LS.get('obx_logs_off', false), true);
    new MutationObserver(() => requestAnimationFrame(fit)).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    setTimeout(fit, 800);
  }
  boot();
})();

// ---- line hover: a faint white box from the drag grip to where that line's content ends (text, link buttons, picture, table) ----
(() => {
  let box = null, cur = null, held = false, raf = 0, mx = 0, my = 0, typing = false;
  const el = () => { if (!box) { box = document.createElement('div'); box.id = 'obx-gripbox'; document.body.appendChild(box); } return box; };
  function extent(pb) {
    const grip = pb.querySelector(':scope > .obx-bgrip'); if (!grip) return null;
    const g = grip.getBoundingClientRect();
    let R = -Infinity, T = g.top, B = g.bottom;
    const add = r => { if (!r || (r.width < 1 && r.height < 1)) return; R = Math.max(R, r.right); T = Math.min(T, r.top); B = Math.max(B, r.bottom); };
    [...pb.children].forEach(ch => {
      if (ch === grip || ch.classList.contains('obx-bgrip')) return;
      if (ch.matches('.tx')) {   // text: only as wide as the words (and link buttons) actually reach
        const r = document.createRange(); r.selectNodeContents(ch);
        const rs = [...r.getClientRects()].filter(q => q.width > 0.5); rs.forEach(add);
        const q = ch.getBoundingClientRect(); T = Math.min(T, q.top); B = Math.max(B, q.bottom); if (!rs.length) R = Math.max(R, q.left + 24);
        return;
      }
      const media = ch.querySelector('img, table, .file, video, iframe') || ch;
      add(media.getBoundingClientRect());
    });
    if (!isFinite(R)) R = g.right + 24;
    return { l: g.left, t: T, w: Math.max(R + 6 - g.left, g.width + 24), h: B - T };
  }
  function show(pb) {
    const x = extent(pb), b = el(); if (!x) return hide(true);
    const fresh = !b.classList.contains('on') || cur !== pb; cur = pb;
    if (!b.classList.contains('on')) b.style.transition = 'none';
    b.style.transform = `translate(${Math.round(x.l)}px, ${Math.round(x.t)}px)`; b.style.width = Math.round(x.w) + 'px'; b.style.height = Math.round(x.h) + 'px';
    if (b.style.transition === 'none') { void b.offsetWidth; b.style.transition = ''; }
    b.classList.add('on'); pb.classList.add('obx-hov');
    if (fresh) document.querySelectorAll('#obx-doc .obx-pb.obx-hov').forEach(o => { if (o !== pb) o.classList.remove('obx-hov'); });
  }
  function hide(force) { if (held && !force) return; if (cur) cur.classList.remove('obx-hov'); cur = null; if (box) box.classList.remove('on'); }
  function track() {
    raf = 0; if (held) { if (cur) show(cur); return; } if (typing) return;
    const t = document.elementFromPoint(mx, my), pb = t && t.closest && t.closest('#obx-doc .obx-pb');
    if (pb && !t.closest('#obx-gripbox')) show(pb); else hide();
  }
  document.addEventListener('mousemove', e => { mx = e.clientX; my = e.clientY; typing = false; if (!raf) raf = requestAnimationFrame(track); }, { passive: true, capture: true });
  document.addEventListener('keydown', e => { if (e.target.closest && e.target.closest('#obx-doc')) { typing = true; hide(); } }, true);   // writing: the box steps aside until the mouse moves
  document.addEventListener('pointerdown', e => { const g = e.target.closest && e.target.closest('#obx-doc .obx-bgrip'); if (g) { held = true; el().classList.add('held'); const pb = g.closest('.obx-pb'); if (pb) show(pb); } }, true);
  const release = () => { if (!held) return; held = false; if (box) box.classList.remove('held'); if (!raf) raf = requestAnimationFrame(track); };
  window.addEventListener('pointerup', release, true); window.addEventListener('pointercancel', release, true); window.addEventListener('blur', () => { release(); hide(); });
  document.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(track); }, true);
  document.addEventListener('mouseleave', () => hide());
})();

// ---- usage panel: Abdullah only, Ctrl+Shift+U. Reads one small doc, and only while the panel is open ----
const UG = { me: 'sc.kaya.mori@gmail.com', unsub: null, d: null, t: 0 };
const UG_ROWS = [
  ['FIRESTORE READS', 'fsReads', 50000, 'today'], ['FIRESTORE WRITES', 'fsWrites', 20000, 'today'], ['FIRESTORE DELETES', 'fsDeletes', 20000, 'today'],
  ['APPS SCRIPT · ALL TIMERS', 'gasTrig', 90 * 60000, 'today'], ['REALTIME DB DOWNLOADS', 'rtdbBytesMonth', 10 * 1024 ** 3, 'this month'], ['CLOUDFLARE · AI CONNECTOR', 'cfReqs', 100000, 'today']];
const ugFmt = (k, v) => k === 'syncRunMs' || k === 'gasTrig' ? Math.round(v / 60000) + ' min' : k === 'rtdbBytesMonth' ? (v / 1024 ** 2).toFixed(0) + ' MB' : v >= 1000 ? (v / 1000).toFixed(1) + 'K' : String(v);
function ugPaint() {
  const box = byId('obx-usage'); if (!box) return;
  const d = Object.assign({}, UG.d || {}); if (d.gas) d.gasTrig = d.gas.trigMs; else d.gasTrig = d.syncRunMs;
  const at = tsMs(d.at), ago = at ? Math.round((Date.now() - at) / 60000) : -1;
  const row = ([n, k, lim, per]) => { const v = Number(d[k]); if (!(v >= 0)) return `<div class="ug-r"><span class="ug-n">${n}</span><span class="ug-v">not measured</span></div>`;
    const p = Math.min(100, v / lim * 100), c = p >= 70 ? 'red' : p >= 50 ? 'amb' : '';
    return `<div class="ug-r ${c}"><span class="ug-n">${n}</span><span class="ug-bar"><i style="width:${Math.max(1, p).toFixed(1)}%"></i></span><span class="ug-p">${p < 1 && v > 0 ? '<1' : Math.round(p)}%</span><span class="ug-v">${ugFmt(k, v)} / ${ugFmt(k, lim)} ${per}</span></div>`; };
  box.innerHTML = `<div class="ug-h"><span>USAGE · FREE LIMITS</span><span class="ug-x" title="Close (Ctrl+Shift+U)">✕</span></div>` +
    (UG.d ? UG_ROWS.map(row).join('') + (d.gas && d.gas.by ? `<div class="ug-by">${Object.entries(d.gas.by).sort((x, y) => y[1] - x[1]).map(([n, ms]) => `${esc(n)} ${(ms / 60000).toFixed(1)} min`).join(' · ')}</div>` : '') + 
      `<div class="ug-f">Updated ${ago < 0 ? '?' : ago < 1 ? 'just now' : ago + ' min ago'} · hourly · Firestore resets 11 AM Riyadh${d.err ? ' · ' + esc(String(d.err)).slice(0, 140) : ''}</div>`
      : `<div class="ug-f">${UG.t ? 'No usage report yet. It is written once an hour.' : 'Loading…'}</div>`);
  box.querySelector('.ug-x').onclick = ugToggle;
}
function ugToggle() {
  let box = byId('obx-usage');
  if (box) { box.remove(); if (UG.unsub) UG.unsub(); UG.unsub = null; clearInterval(UG.t); UG.t = 0; return; }
  box = document.createElement('div'); box.id = 'obx-usage'; document.body.appendChild(box); ugPaint();
  UG.unsub = onSnapshot(doc(db, 'meta', 'usage'), s => { UG.d = s.exists() ? s.data() : null; ugPaint(); }, e => { UG.d = { err: String(e.code || e) }; ugPaint(); });
  UG.t = setInterval(ugPaint, 60000);
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.code !== 'KeyU') return;
  if (!st.user || !(st.myEmails || []).concat(st.me).includes(UG.me)) return;   // only Abdullah
  e.preventDefault(); ugToggle();
});


// ---- Messages: comment notifications, like a chat app -------------------------------------------------------
// Every comment carries `to` (owner, helpers, blocker people, @mentions, people already talking on the task) and
// `toDay` (email|day). Each page listens only to comments sent to it in the last 7 days: a handful of reads.
const INB = { unsub: null, key: '', items: new Map(), first: true, seen: LS.get('obx_cm_seen', {}), open: false };
function cmRecipients(taskId, text, also) {
  const t = find(taskId) || {}, set = new Set();
  const add = e => { if (e && String(e).includes('@')) set.add(canonical(String(e).toLowerCase())); };
  (t.assigneeEmails || []).forEach(add);
  if (t.block) [(t.block || {}).by, t.block.owner, t.block.from].forEach(add);
  if (t.solved) add(t.solved.by);
  (also || []).forEach(add);
  if (CM.id === taskId) CM.list.forEach(c => { if (c.by && c.by !== 'notion') add(c.by); });
  if (/@(all|team|everyone)\b/i.test(text || '')) (st.people || []).forEach(p => add(p.email));
  (String(text || '').match(/@([A-Za-z؀-ۿ]+)/g) || []).forEach(m => { const n = m.slice(1).toLowerCase(), p = (st.people || []).find(q => String(q.name || '').split(' ')[0].toLowerCase() === n); if (p) add(p.email); });
  set.delete(canonical(st.me)); (st.myEmails || []).forEach(e => set.delete(canonical(e)));
  return [...set].slice(0, 10);
}
function inboxKeys() {
  const me = canonical(st.me); if (!me) return [];
  const out = []; for (let i = 0; i < 8; i++) out.push(me + '|' + FMT_DAY.format(new Date(Date.now() - 9 * 3600e3 - i * 864e5)));
  return out;
}
function startInbox() {
  if (!st.user || !(st.people || []).length) return;
  const keys = inboxKeys(), k = keys.join(); if (!keys.length || k === INB.key) return;
  INB.key = k; if (INB.unsub) INB.unsub(); INB.first = true;
  INB.unsub = onSnapshot(query(collection(db, 'comments'), where('toDay', 'array-contains-any', keys)), snap => {
    const fresh = [];
    snap.docChanges().forEach(ch => {
      const c = { id: ch.doc.id, ...ch.doc.data({ serverTimestamps: 'estimate' }) };
      if (ch.type === 'removed') { INB.items.delete(c.id); return; }
      const isNew = !INB.items.has(c.id); INB.items.set(c.id, c);
      if (isNew && !INB.first && !c.deleted && canonical(c.by) !== canonical(st.me)) fresh.push(c);
    });
    if (INB.first) ntfSummary([...INB.items.values()].filter(c => cmUnread(c) && Date.now() - tsMs(c.at) < 864e5));
    INB.first = false;
    fresh.forEach(c => cmNotify(c));
    paintBell(); paintUnread();
  }, e => console.warn('[OBX] inbox', e.code || e));
  st.unsubs.push(() => { if (INB.unsub) INB.unsub(); INB.unsub = null; INB.key = ''; });
}
setInterval(() => { try { startInbox(); } catch (e) {} }, 10 * 60000);   // a new day: listen to the new day's messages
const cmUnread = c => !c.deleted && canonical(c.by) !== canonical(st.me) && tsMs(c.at) > (INB.seen[c.taskId] || 0);
function cmMarkSeen(taskId) {
  if (!taskId) return; const now = Date.now();
  const any = [...INB.items.values()].some(c => c.taskId === taskId && cmUnread(c));
  if (!any && (INB.seen[taskId] || 0) > now - 60000) return;
  INB.seen[taskId] = now;
  const keep = {}; Object.entries(INB.seen).filter(([, v]) => v > now - 30 * 864e5).forEach(([k, v]) => { keep[k] = v; }); INB.seen = keep;
  LS.set('obx_cm_seen', keep); paintBell(); paintUnread();
  byId('obx-ntf') && byId('obx-ntf').querySelectorAll(`.ntf[data-task="${CSS.escape(taskId)}"]`).forEach(n => ntfClose(n));
}
function paintBell() {
  const b = byId('obx-bell'); if (!b) return;
  const n = [...INB.items.values()].filter(cmUnread).length, el = b.querySelector('.obx-bell-n');
  el.hidden = !n; el.textContent = n > 99 ? '99+' : String(n); b.classList.toggle('has', !!n);
  { const cap = byId('obx-isl-cap'); if (cap) { let x = cap.querySelector('.obx-isl-n'); if (!x) { x = document.createElement('b'); x.className = 'obx-isl-n'; x.title = 'Comments and blockers for you'; cap.appendChild(x); } x.hidden = !n; x.textContent = n > 99 ? '99+' : String(n); } }
  if (INB.open) paintInbox();
  { const m = byId('obx-isl-log'); if (m && m.classList.contains('on') && m.dataset.tab === 'msgs') paintIslLog(); }
}
function paintUnread() {
  const by = new Map(); [...INB.items.values()].filter(cmUnread).forEach(c => by.set(c.taskId, (by.get(c.taskId) || 0) + 1));
  document.querySelectorAll('.obx-row[data-id], #obx-tree-body .obx-tn[data-id], #obx-people li[data-id], #obx-people li[data-ub]').forEach(el => {
    const id = el.dataset.id || el.dataset.ub, n = by.get(id) || 0;
    el.classList.toggle('obx-unread', !!n); if (n) el.dataset.unread = n; else delete el.dataset.unread;
  });
}
// a new message: pop-up card, sound, and a system notification when the tab is in the background
function cmNotify(c, quiet) {
  if (CM.id === c.taskId && !document.hidden) { const box = byId('obx-cmts'); if (box && !box.classList.contains('min')) { cmMarkSeen(c.taskId); return; } }
  const t = find(c.taskId), who = nameOf(c.by) || c.byName || 'Someone', first = String(who).split(' ')[0];
  const what = c.kind === 'block' ? 'blocked a task on you' : c.kind === 'unblock' ? 'solved a blocker' : 'commented';
  if (!quiet) try { tone(c.kind === 'block' ? 'block' : c.kind === 'unblock' ? 'unblock' : 'comment'); } catch (e) {}
  if (!quiet && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { const n = new Notification(first + ' ' + what + (t ? ' · ' + t.name : ''), { body: String(c.text || '').slice(0, 180), tag: 'obx-' + c.id, icon: (st.profiles[canonical(c.by)] || {}).photo || undefined });
      n.onclick = () => { window.focus(); cmGo(c.taskId, c.id); n.close(); }; } catch (e) {}
  }
  let box = byId('obx-ntf'); if (!box) { box = document.createElement('div'); box.id = 'obx-ntf'; document.body.appendChild(box);  }
  if (document.querySelector(`#obx-ntf .ntf[data-cid="${CSS.escape(c.id)}"]`)) return;
  { const sm = box.querySelector('.ntf-sum'); if (sm) ntfClose(sm, true); }
  const prev = box.querySelector(`.ntf[data-task="${CSS.escape(c.taskId)}"]:not(.out)`), cnt = prev ? (+prev.dataset.n || 1) + 1 : 1;
  const msgs = (prev && prev._msgs ? prev._msgs : []).concat([c]).slice(-12);
  if (prev) { prev._gone = 1; prev.remove(); }
  const el = document.createElement('div'); el.className = 'ntf k-' + esc(c.kind || 'comment') + (prev ? ' in' : ''); el.dataset.task = c.taskId; el.dataset.cid = c.id; el.dataset.n = cnt; el.dataset.at = tsMs(c.at) || Date.now();
  const smart = ntfSmart(c, t, first), ar = /[\u0600-\u06FF]/.test(String(c.text || ''));
  const kTag = c.kind === 'unblock' ? '<span class="ntf-kt ok">Solved</span>' : c.kind === 'block' ? '<span class="ntf-kt bl">Blocker</span>' : '', stt = t ? bucket(t.status) : '';
  el.innerHTML = `<div class="ntf-top">${avatarHTML(c.by, 'sm')}<b class="ntf-who">${esc(first)}</b>${t ? `<button type="button" class="ntf-task s-${esc(stt)}" title="Open ${esc(t.name)}"><i class="ti ti-file-text"></i><span class="nm">${esc(t.name)}</span>${kTag}${cnt > 1 ? `<span class="ntf-n">${cnt}</span>` : ''}<i class="ti ti-arrow-up-right go"></i></button>` : `<span class="ntf-task none">${kTag}</span>`}<span class="ntf-t">${ntfAgo(tsMs(c.at))}</span><button type="button" class="ntf-c" title="Dismiss"><i class="ti ti-x"></i></button></div>
    <div class="ntf-x obx-cm"><div class="x">${msgs.slice(0, -1).map(m => `<div class="ntf-old" dir="auto"><span class="ow">${esc(String(nameOf(m.by) || m.byName || '').split(' ')[0])} · ${ntfAgo(tsMs(m.at))}</span>${cmRich(String(m.text || '').slice(0, 1500))}</div>`).join('')}<div class="ntf-last" dir="auto">${cmRich(String(c.text || '').slice(0, 3000))}</div></div></div>
    <div class="ntf-more-a"><div class="ntf-in">
      <div class="ntf-q">${smart.map(q => `<button type="button" class="ntf-qb${q.act ? ' act' : ''}" data-q="${esc(q.text || '')}"${q.act ? ` data-act="${esc(q.act)}"` : ''} title="${q.act ? '' : 'Click to send. Right-click to edit first'}">${q.act ? '<i class="ti ti-arrow-up-right"></i>' : ''}${esc(q.label)}</button>`).join('')}</div>
      <div class="ntf-r"><textarea rows="1" maxlength="4000" placeholder="Reply to ${esc(first)}…" dir="auto"></textarea><button type="button" class="ntf-send" title="Send (Enter)"><i class="ti ti-arrow-up"></i></button></div>
      <div class="ntf-hint"><span>Enter to send · Shift+Enter new line</span><button type="button" class="ntf-open">Open task <i class="ti ti-arrow-right"></i></button></div>
    </div></div>`;
  el._msgs = msgs; box.prepend(el);
  requestAnimationFrame(() => { const x = el.querySelector('.ntf-x .x'); if (x && x.scrollHeight > x.clientHeight + 2) { x.classList.add('ovf'); x.insertAdjacentHTML('afterend', '<div class="ntf-mr">Point here to read all <i class="ti ti-chevron-down"></i></div>'); } });
  requestAnimationFrame(() => el.classList.add('in'));
  el.addEventListener('pointerenter', () => { const x = el.querySelector('.ntf-x .x'); if (x) requestAnimationFrame(() => { x.scrollTop = x.scrollHeight; }); });
  const inp = el.querySelector('textarea'), grow = () => { inp.style.height = 'auto'; inp.style.height = Math.min(120, inp.scrollHeight) + 'px'; el.querySelector('.ntf-send').classList.toggle('on', !!inp.value.trim()); };
  const send = () => { const v = inp.value.trim(); if (!v) return; if (!c.test) addCommentTo(c.taskId, v); inp.value = ''; grow(); const q = el.querySelector('.ntf-q'); if (q) q.remove();
    el.querySelector('.ntf-x').insertAdjacentHTML('afterend', `<div class="ntf-me"><i class="ti ti-check"></i> Sent: ${esc(v.slice(0, 140))}</div>`); el.classList.add('done'); cmMarkSeen(c.taskId); el._t = setTimeout(() => ntfClose(el), 2200); };
  inp.addEventListener('input', grow);
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') { inp.blur(); } });
  inp.addEventListener('focus', () => clearTimeout(el._t));
  el.querySelectorAll('.ntf-qb').forEach(b => {
    b.onclick = e => { e.stopPropagation(); if (b.dataset.act) { cmGo(c.taskId, c.id); ntfClose(el); return; } inp.value = b.dataset.q; b.classList.add('sent'); send(); };
    b.oncontextmenu = e => { if (b.dataset.act) return; e.preventDefault(); e.stopPropagation(); inp.value = b.dataset.q; grow(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); };   // edit a smart reply before sending
  });
  el.querySelector('.ntf-send').onclick = e => { e.stopPropagation(); send(); };
  el.querySelector('.ntf-open').onclick = e => { e.stopPropagation(); cmGo(c.taskId, c.id); ntfClose(el); };
  { const tb = el.querySelector('button.ntf-task'); if (tb) tb.onclick = e => { e.stopPropagation(); cmGo(c.taskId, c.id); ntfClose(el); }; }
  el.querySelector('.ntf-c').onclick = e => { e.stopPropagation(); cmMarkSeen(c.taskId); ntfClose(el); };
  el.addEventListener('click', e => { if (e.target.closest('.ntf-more-a, .ntf-c')) return; cmGo(c.taskId, c.id); ntfClose(el); });
  ntfMore();
}
const ntfAgo = ms => { const d = Math.max(0, Date.now() - (ms || Date.now())) / 1000; return d < 60 ? 'now' : d < 3600 ? Math.floor(d / 60) + 'm ago' : d < 86400 ? Math.floor(d / 3600) + 'h ago' : Math.floor(d / 86400) + 'd ago'; };
setInterval(() => { document.querySelectorAll('#obx-ntf .ntf[data-at] .ntf-t').forEach(x => { x.textContent = ntfAgo(+x.closest('.ntf').dataset.at); });
  const b = byId('obx-ntf'), lg = byId('obx-isl-log'); if (b) b.classList.toggle('away', !!(INB.open || (lg && lg.classList.contains('on')))); }, 500);
// on opening the site: one short card for what came in while you were away, not a stack of old messages
function ntfSummary(list) {
  if (!list.length) return;
  let box = byId('obx-ntf'); if (!box) { box = document.createElement('div'); box.id = 'obx-ntf'; document.body.appendChild(box); }
  const tasks = new Set(list.map(c => c.taskId)), last = list.slice().sort((a, b) => tsMs(b.at) - tsMs(a.at))[0], who = [...new Set(list.map(c => String(nameOf(c.by) || c.byName || '').split(' ')[0]).filter(Boolean))];
  const el = document.createElement('div'); el.className = 'ntf ntf-sum'; el.dataset.at = tsMs(last.at) || Date.now();
  el.innerHTML = `<div class="ntf-top">${avatarHTML(last.by, 'sm')}<div class="ntf-h"><b>${list.length} new message${list.length > 1 ? 's' : ''}</b></div><span class="ntf-t">${ntfAgo(tsMs(last.at))}</span><button type="button" class="ntf-c" title="Dismiss"><i class="ti ti-x"></i></button></div><div class="ntf-x">While you were away: ${esc(who.slice(0, 3).join(', ') || 'the team')} on ${tasks.size} task${tasks.size > 1 ? 's' : ''}</div><div class="ntf-q"><button type="button" class="ntf-qb go"><i class="ti ti-inbox"></i>Open messages</button></div>`;
  el.querySelector('.ntf-c').onclick = e => { e.stopPropagation(); ntfClose(el); };
  el.addEventListener('click', e => { if (e.target.closest('.ntf-c')) return; ntfClose(el); openIslLog('msgs'); });
  box.prepend(el); requestAnimationFrame(() => el.classList.add('in'));
}
// preview hook: shows pop-ups on this screen only, sends nothing (test cards never post a reply)
window.__obxNtfTest = (n, texts) => { if (Array.isArray(texts)) { const ids0 = [...document.querySelectorAll('.obx-row[data-id]')].map(r => r.dataset.id), p0 = (st.people || []).filter(x => canonical(x.email) !== canonical(st.me)); texts.forEach((tx, i) => cmNotify({ id: 'test' + Date.now() + i, test: true, taskId: ids0[i + 3], by: (p0[i % p0.length] || {}).email, kind: ['unblock', 'block', 'comment'][i % 3], text: tx, at: new Date(Date.now() - 60000 * (i + 1)) }, true)); return; } const ids = [...document.querySelectorAll('.obx-row[data-id]')].map(r => r.dataset.id), p = (st.people || []).filter(x => canonical(x.email) !== canonical(st.me)), T = ['Done. I checked the signed agreement in DocuSign. The Net Revenue definition allows only platform fees, taxes and refunds before the split, so corporate tax is not deductible.', 'When can you send the updated budget?', 'Let me check', 'The delay is because the task needs much more time than planned.', 'هل يمكنك مراجعة الملف اليوم؟'], K = ['unblock', 'comment', 'comment', 'comment', 'comment'];
  for (let i = 0; i < (n || 5); i++) cmNotify({ id: 'test' + Date.now() + i, test: true, taskId: ids[i % 3], by: (p[i % p.length] || {}).email, kind: K[i % 5], text: T[i % 5], at: new Date(Date.now() - (9 - i) * 60000) }, true); };
function ntfClearAll() {
  const box = byId('obx-ntf'); if (!box) return;
  const cards = [...box.querySelectorAll('.ntf:not(.out)')]; new Set(cards.map(c => c.dataset.task).filter(Boolean)).forEach(id => { try { cmMarkSeen(id); } catch (e) {} });
  cards.forEach((c, i) => setTimeout(() => ntfClose(c), i * 40)); const bar = box.querySelector('.ntf-bar'); if (bar) bar.remove();
}
// smart one-tap replies: read what kind of message it is, who sent it and in which language
function ntfSmart(c, t, first) {
  const raw = String(c.text || ''), x = raw.toLowerCase(), k = c.kind || 'comment', ar = /[\u0600-\u06FF]/.test(raw), n = first || '';
  const R = (label, text) => ({ label, text: text || label }), open = label => ({ label, act: 'open' });
  if (ar) {
    if (k === 'unblock') return [open('افتح وراجع'), R('أراجعه الآن 👀'), R('شكرًا لك 🙌')];
    if (k === 'block') return [open('افتح المهمة'), R('أعمل عليه الآن'), R('أحتاج مزيدًا من التفاصيل')];
    if (/متى|موعد/.test(raw)) return [R('اليوم'), R('غدًا'), R('خلال هذا الأسبوع')];
    if (/[؟?]/.test(raw)) return [R('نعم ✅'), R('لا'), R('سأتحقق وأعود إليك')];
    return [R('تم الاستلام 👍'), R('أعمل عليه')];
  }
  if (k === 'unblock') return [open('Open & review'), R('Reviewing it now 👀'), R(`Thanks ${n} 🙌`.trim())];
  if (k === 'block') return [open('Open task'), R('On it, I\'ll update you today'), R('Need more details: what exactly is missing?')];
  if (/^(let me check|checking|on it|ok|okay|noted|sure|will do|got it)\b/.test(x.trim())) return [R('Thanks 👍'), R('Let me know once it\'s done'), R('Any blockers?')];
  if (/\b(when|eta|by when|deadline|how long)\b/.test(x)) return [R('Today before 5'), R('Tomorrow'), R('This week')];
  if (/\?\s*$|\?/.test(x) && /^(is|are|can|could|do|does|did|should|will|would|have|has|shall)\b/m.test(x.trim())) return [R('Yes ✅'), R('No'), R('Let me check and get back to you')];
  if (/\?/.test(x)) return [R('Let me check and get back to you'), R('Good question, give me a minute')];
  if (/\b(done|finished|sent|uploaded|fixed|ready|completed|shared)\b/.test(x)) return [R(`Thanks ${n}, reviewing now 👀`.trim()), R('Great work 👏')];
  if (/\b(review|check|look at|feedback|thoughts)\b/.test(x)) return [R('Looking now 👀'), R('Looks good ✅'), R('Will review today')];
  if (/\b(pay|payment|invoice|transfer)\b/.test(x)) return [R('Paid ✅'), R('Will pay today'), R('Send me the details')];
  if (/\b(sorry|delay|late|stuck|blocked)\b/.test(x)) return [R('No problem, what do you need from me?'), R('Thanks for the heads up')];
  return [R('Got it 👍'), R('On it'), R('Will do today')];
}
function ntfClose(el, now) { if (!el || el._gone) return; el._gone = 1; clearTimeout(el._t); if (now) { el.remove(); ntfMore(); return; } el.classList.remove('in'); el.classList.add('out'); setTimeout(() => { el.remove(); ntfMore(); }, 260); }
function ntfMore() {
  const box = byId('obx-ntf'); if (!box) return;
  const cards = [...box.querySelectorAll('.ntf:not(.out)')], cap = matchMedia('(max-width: 700px), (pointer: coarse)').matches ? 2 : 3; cards.forEach((c, i) => c.classList.toggle('hid', i >= cap));
  let bar = box.querySelector('.ntf-bar');
  if (cards.length >= 2) { if (!bar) { bar = document.createElement('div'); bar.className = 'ntf-bar'; bar.innerHTML = '<span class="nb-n"></span><button type="button" class="nb-all">Clear all <i class="ti ti-x"></i></button>';
      bar.querySelector('.nb-all').onclick = e => { e.stopPropagation(); ntfClearAll(); }; }
    box.prepend(bar); bar.querySelector('.nb-n').textContent = cards.length + ' notifications'; }
  else if (bar) bar.remove();
  let m = box.querySelector('.ntf-more'); const extra = cards.length - cap;
  if (extra > 0) { if (!m) { m = document.createElement('button'); m.type = 'button'; m.className = 'ntf-more'; m.onclick = () => openIslLog('msgs'); box.appendChild(m); } m.textContent = '+' + extra + ' more · open messages'; }
  else if (m) m.remove();
}
// a reply sent from a pop-up or the inbox, for a task that may not be open
function addCommentTo(taskId, text) {
  if (CM.id === taskId) { addComment(taskId, text, 'comment'); return; }
  const others = [...INB.items.values()].filter(c => c.taskId === taskId).map(c => c.by);
  addComment(taskId, text, 'comment', { toAlso: others });
}
function cmOpenBox(focus) {
  const box = byId('obx-cmts'); if (!box) return;
  if (box.classList.contains('min')) { box.classList.remove('min'); LS.set('obx_cmts_min', false); }
  const l = box.querySelector('.obx-cmts-l'); if (l) l.scrollTop = l.scrollHeight;
  try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
  if (focus && !sheetMode()) { const ta = box.querySelector('textarea'); if (ta) ta.focus({ preventScroll: true }); }
  cmMarkSeen(CM.id);
}
// the inbox: every message to you, newest first, grouped by task
function paintInbox() {
  let m = byId('obx-inbox'); if (!m) return;
  const all = [...INB.items.values()].filter(c => !c.deleted && canonical(c.by) !== canonical(st.me)).sort((a, b) => tsMs(b.at) - tsMs(a.at));
  const groups = []; all.forEach(c => { let g = groups.find(x => x.id === c.taskId); if (!g) groups.push(g = { id: c.taskId, list: [] }); g.list.push(c); });
  const perm = 'Notification' in window ? Notification.permission : 'denied';
  m.querySelector('.ib-l').innerHTML = (perm === 'default' ? '<button type="button" class="ib-perm"><i class="ti ti-bell-ringing"></i>Turn on desktop alerts</button>' : '') + (groups.length ? groups.slice(0, 30).map(g => {
    const t = find(g.id), c = g.list[0], un = g.list.filter(cmUnread).length;
    return `<div class="ib-g${un ? ' un' : ''}" data-task="${esc(g.id)}">${avatarHTML(c.by, 'sm')}<div class="ib-b"><div class="ib-h"><b>${esc(t ? t.name : 'A task')}</b><span>${esc(agoShort(tsMs(c.at) / 1000))}</span></div><div class="ib-x"><em>${esc(String(nameOf(c.by) || c.byName || '').split(' ')[0])}:</em> ${esc(String(c.text || '').slice(0, 140))}</div></div>${un ? `<i class="ib-n">${un}</i>` : ''}</div>`;
  }).join('') : '<div class="ib-e">No messages in the last week.</div>');
}
function toggleInbox(force) {
  let m = byId('obx-inbox'); const on = force !== undefined ? force : !m;
  if (!on) { if (m) m.remove(); INB.open = false; document.removeEventListener('pointerdown', ibOutside, true); return; }
  if (!m) { m = document.createElement('div'); m.id = 'obx-inbox'; m.innerHTML = '<div class="ib-hd"><span>MESSAGES</span><button type="button" class="ib-all">Mark all read</button></div><div class="ib-l"></div>'; document.body.appendChild(m); }
  const b = byId('obx-bell'), r = b.getBoundingClientRect();
  m.style.top = Math.round(r.bottom + 8) + 'px'; m.style.left = Math.round(Math.max(12, Math.min(innerWidth - 372, r.right - 360))) + 'px';
  INB.open = true; paintInbox();
  m.onclick = e => {
    if (e.target.closest('.ib-perm')) { Notification.requestPermission().then(() => paintInbox()); return; }
    if (e.target.closest('.ib-all')) { [...new Set([...INB.items.values()].map(c => c.taskId))].forEach(id => { INB.seen[id] = Date.now(); }); LS.set('obx_cm_seen', INB.seen); paintBell(); paintUnread(); return; }
    const g = e.target.closest('.ib-g'); if (g) { toggleInbox(false); openFromToday(g.dataset.task, { comments: true }); }
  };
  setTimeout(() => document.addEventListener('pointerdown', ibOutside, true), 0);
}
function ibOutside(e) { if (!e.target.closest('#obx-inbox, #obx-bell')) toggleInbox(false); }
document.addEventListener('click', e => { if (e.target.closest('#obx-bell')) { e.stopPropagation(); toggleInbox(); } }, true);
// keep the unread dots on rows after every repaint
new MutationObserver(recs => { if (paintUnread._t || !INB.items.size || !recs.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches('.obx-row, .obx-tn, li') || n.querySelector('.obx-row, .obx-tn, li'))))) return; paintUnread._t = setTimeout(() => { paintUnread._t = 0; paintUnread(); }, 300); }).observe(document.body, { childList: true, subtree: true });

// @name in a comment: pick a teammate; they get the message even if they are not on the task
function mentionPicker(ta) {
  let pk = null, sel = 0, list = [];
  const close = () => { if (pk) pk.remove(); pk = null; };
  const word = () => { const v = ta.value.slice(0, ta.selectionStart), m = v.match(/@([A-Za-z؀-ۿ]*)$/); return m ? m[1].toLowerCase() : null; };
  const put = p => { const v = ta.value, pos = ta.selectionStart, before = v.slice(0, pos).replace(/@([A-Za-z؀-ۿ]*)$/, '@' + String(p.name).split(' ')[0] + ' '); ta.value = before + v.slice(pos); ta.selectionStart = ta.selectionEnd = before.length; close(); ta.focus(); };
  const paint = () => { pk.innerHTML = list.map((p, i) => `<div class="mp${i === sel ? ' on' : ''}" data-i="${i}">${avatarHTML(p.email, 'sm')}<span>${esc(p.name)}</span></div>`).join(''); };
  ta.addEventListener('input', () => {
    const w = word(); if (w === null) { close(); return; }
    list = [{ email: '', name: 'everyone' }, ...(st.people || []).filter(p => canonical(p.email) !== canonical(st.me))].filter(p => String(p.name).toLowerCase().startsWith(w) || String(p.name).toLowerCase().includes(' ' + w)).slice(0, 6);
    if (!list.length) { close(); return; }
    if (!pk) { pk = document.createElement('div'); pk.className = 'obx-mpick'; ta.closest('.obx-cmts-in').appendChild(pk); pk.addEventListener('mousedown', e => { const d = e.target.closest('.mp'); if (d) { e.preventDefault(); put(list[+d.dataset.i]); } }); }
    sel = 0; paint();
  });
  ta.addEventListener('keydown', e => {
    if (!pk) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); sel = (sel + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length; paint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); put(list[sel]); }
    else if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); }
  }, true);
  ta.addEventListener('blur', () => setTimeout(close, 150));
}

// ---- Blockers always link two people. Anything else is repaired by the task's owner page: ---------------------
// a task in a blocked status with nobody named goes back to how it was (To do), and a parent never carries a blocker
// (its subtasks do). Each task is repaired at most once per page load.
const HEAL = new Set();
function healBlockers() {
  if (!st.user || !st.loaded || !st.loaded.open) return;
  allTasks().forEach(t => {
    if (!t || t.archived || HEAL.has(t.id) || !canEdit(t)) return;
    const mineOrNobody = canonical(ownerOf(t)) === canonical(st.me) || (!ownerOf(t) && isParent(t));   // a parent nobody owns is cleared by whoever sees it
    if (!mineOrNobody) return;
    if (bucket(t.status) === 'blocked' && !hasBlock(t) && !isParent(t)) {
      HEAL.add(t.id); const back = t.block && t.block.prev && bucket(t.block.prev) !== 'blocked' ? t.block.prev : 'TODO';
      write(t.id, { status: back, open: true, closedDay: '', block: null }, ['status'], true); console.info('[OBX] blocked with nobody named: back to', back, t.name);
    } else if (isParent(t) && (hasBlock(t) || (bucket(t.status) === 'blocked' && bucket(rolledStatus(t) || 'TODO') !== 'blocked'))) {
      HEAL.add(t.id); write(t.id, { status: rolledStatus(t) || 'TODO', open: true, closedDay: '', block: null }, ['status'], true); console.info('[OBX] parent carried a blocker: cleared', t.name);
    }
  });
}
setInterval(() => { try { healBlockers(); } catch (e) {} }, 15000);

// ---- Doorbell: the person waiting on a blocker can ring the one it waits on (only them). Rings travel on the
// live presence line (no database reads or writes), so they arrive at once on any open page of that person.
const RING = { done: new Set(), last: 0, cards: new Map() };
function canRing(t) {
  if (!t || !hasBlock(t) || bucket(t.status) !== 'blocked') return false;
  const me = canonical(st.me), to = canonical((t.block || {}).by);
  return to !== me && (t.assigneeEmails || []).map(canonical).concat([canonical(t.block.owner || ''), canonical(t.block.from || '')]).includes(me);
}
function ringHTML(t) { return canRing(t) ? `<button type="button" class="obx-ring" data-id="${esc(t.id)}" title="Ring ${esc(nameOf((t.block || {}).by))}: a doorbell on their screen"><i class="ti ti-bell-ringing"></i></button>` : ''; }
function ringBlocker(t, btn) {
  if (!canRing(t) || !st.myConn) return;
  const now = Date.now(); if (now - RING.last < 120) return; RING.last = now;
  const to = canonical((t.block || {}).by), on = ((st.presence || {})[to] || Object.values(st.presence || {}).find(p => canonical(p.email) === to));
  update(st.myConn, { ring: { id: Math.random().toString(36).slice(2, 10), to, task: t.id, from: canonical(st.me), at: now } }).catch(() => {});
  if (btn) { btn.classList.remove('rang'); void btn.offsetWidth; btn.classList.add('rang'); }
  ringFlicker(t.id);
  try { tone('ring-out'); } catch (e) {}
  const first = String(nameOf(to) || '').split(' ')[0];
  toast(on ? `Ringing ${first}…` : `${first} is not on the site right now. The ring reaches them when the page is open.`);
}
function ringCheck(all) {
  const me = canonical(st.me); if (!me) return;
  Object.values(all).forEach(conns => Object.values(conns || {}).forEach(c => {
    const r = c && c.ring; if (!r || !r.id || RING.done.has(r.id)) return;
    RING.done.add(r.id);
    if (canonical(r.to) !== me || Math.abs(Date.now() - Number(r.at || 0)) > 90000) return;   // only rings for me, only fresh ones
    ringShow(r);
  }));
}
function ringShow(r) {
  const t = find(r.task), first = String(nameOf(r.from) || '').split(' ')[0] || 'Someone';
  try { tone('ring'); } catch (e) {}
  ringFlicker(r.task);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { try { const n = new Notification(`🔔 ${first} is ringing you`, { body: t ? t.name + (t.block && (t.block || {}).why ? ' · ' + (t.block || {}).why : '') : '', tag: 'obx-ring-' + r.task, renotify: true }); n.onclick = () => { window.focus(); openFromToday(r.task, { comments: true }); n.close(); }; } catch (e) {} }
  let box = byId('obx-ntf'); if (!box) { box = document.createElement('div'); box.id = 'obx-ntf'; document.body.appendChild(box);  }
  let el = RING.cards.get(r.task + '|' + r.from);
  if (el && el.isConnected) { el.dataset.n = String(Number(el.dataset.n || 1) + 1); el.querySelector('.rn').textContent = '×' + el.dataset.n; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return; }
  el = document.createElement('div'); el.className = 'ntf k-ring shake'; el.dataset.task = r.task; el.dataset.n = '1';
  el.innerHTML = `<span class="ring-ic"><i class="ti ti-bell-ringing"></i></span><div class="ntf-b"><div class="ntf-h"><b>${esc(first)}</b> is ringing you<span class="rn"></span></div>${t ? `<div class="ntf-k">${esc(t.name)}</div>` : ''}${t && t.block && (t.block || {}).why ? `<div class="ntf-x">${esc((t.block || {}).why)}</div>` : ''}<div class="ring-a"><button type="button" class="go">Open</button><button type="button" class="no">Dismiss</button></div></div>`;
  box.prepend(el); RING.cards.set(r.task + '|' + r.from, el); requestAnimationFrame(() => el.classList.add('in'));
  el.querySelector('.go').onclick = e => { e.stopPropagation(); openFromToday(r.task, { comments: true }); ntfClose(el); };
  el.querySelector('.no').onclick = e => { e.stopPropagation(); ntfClose(el); };
  if (typeof ntfMore === 'function') ntfMore();
}

// a ring makes the blocker's line and both its rows flicker, on the ringer's screen and on the one being rung
function ringFlicker(taskId) {
  const box = byId('obx-people'); if (!box || !taskId) return;
  const E = CSS.escape(taskId), sel = `[data-bl="${E}"], [data-blg~="${E}"], li[data-ubs~="${E}"], li[data-ub="${E}"], li.k-blocked[data-id="${E}"], li.k-unblock[data-id="${E}"], .obx-flines[data-ub~="${E}"], .obx-flines[data-w~="${E}"]`;
  const until = Date.now() + 2600; clearInterval(box._flk);
  const on = () => { box.querySelectorAll(sel).forEach(x => x.classList.add('obx-ring-flick')); if (Date.now() > until) { clearInterval(box._flk); box.querySelectorAll('.obx-ring-flick').forEach(x => x.classList.remove('obx-ring-flick')); } };
  on(); box._flk = setInterval(on, 200);
}

// the two people of a blocker: the one waiting (owner) and the one it waits on
function blockPair(taskId, also) {
  const t = find(taskId) || {}, set = new Set();
  [ownerOf(t), t.block && (t.block || {}).by, t.block && t.block.owner, ...(also || [])].forEach(e => { if (e && String(e).includes('@')) set.add(canonical(String(e).toLowerCase())); });
  set.delete(canonical(st.me)); (st.myEmails || []).forEach(e => set.delete(canonical(e)));
  return [...set].slice(0, 4);
}
// ring everyone your blocked tasks wait on, with one press
function ringAll(btn) {
  const mine = allTasks().filter(t => canRing(t) && canonical(ownerOf(t)) === canonical(st.me));
  if (!mine.length) { toast('None of your tasks is waiting on someone.'); return; }
  const now = Date.now(); if (now - RING.last < 120) return; RING.last = now;
  if (!st.myConn) return;
  // one ring per person, carrying all the tasks they hold up
  const by = new Map(); mine.forEach(t => { const k = canonical((t.block || {}).by); if (!by.has(k)) by.set(k, t); });
  let i = 0; by.forEach((t, to) => setTimeout(() => update(st.myConn, { ring: { id: Math.random().toString(36).slice(2, 10), to, task: t.id, from: canonical(st.me), at: Date.now() } }).catch(() => {}), i++ * 260));
  mine.forEach(t => ringFlicker(t.id));
  try { tone('ring-out'); } catch (e) {}
  if (btn) { btn.classList.remove('rang'); void btn.offsetWidth; btn.classList.add('rang'); }
  toast('Ringing ' + [...by.keys()].map(e => String(nameOf(e) || '').split(' ')[0]).join(', ') + '…');
}

// hovering a day on the top strip says how far it is: "in 3 days", "5 days ago", "Today"
(() => {
  let tip = null;
  document.addEventListener('pointermove', e => {
    const c = e.target.closest && e.target.closest('.colorbar.obx-q i[data-d]');
    if (!c) { if (tip) tip.style.opacity = '0'; return; }
    if (!tip) { tip = document.createElement('div'); tip.id = 'obx-qtip'; document.body.appendChild(tip); }
    const d = Number(c.dataset.d), when = new Date(Number(c.dataset.ts));
    const day = when.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    const rel = d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : d > 0 ? `in ${d} days` : `${-d} days ago`;
    const qWkOf = d => { const sun = new Date(d.getTime() - d.getUTCDay() * 864e5), y = sun.getUTCFullYear(), j = new Date(Date.UTC(y, 0, 1)), first = new Date(Date.UTC(y, 0, 1 + (7 - j.getUTCDay()) % 7)); return { y, w: Math.round((sun - first) / 864e5 / 7) + 1 }; };
    const W = qWkOf(when);
    tip.innerHTML = `<b>${esc(rel)}</b> · ${esc(day)} · <span class="wk">W-${W.w}</span>`;
    const r = c.getBoundingClientRect(), w = tip.offsetWidth || 120;
    tip.style.left = Math.round(Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2))) + 'px'; tip.style.opacity = '1';
  }, { passive: true });
})();
// speed: pause animations and the busy timers while the site is not visible (background tab / minimised)
(() => { const away = () => document.body && document.body.classList.toggle('obx-away', document.hidden); document.addEventListener('visibilitychange', away); away(); })();
// read receipts: after the messages are drawn, watch which ones come onto your screen
// and keep your place: ticking a box or voting redraws the messages, which used to jump the list to the top
{ const _paintC = paintComments; paintComments = function (...a) {
    const l0 = document.querySelector('#obx-cmts .obx-cmts-l'), top = l0 ? l0.scrollTop : 0, atEnd = l0 ? l0.scrollHeight - l0.scrollTop - l0.clientHeight < 40 : true, n0 = l0 ? l0.querySelectorAll('.obx-cm').length : 0;
    const r = _paintC.apply(this, a);
    try { const l = document.querySelector('#obx-cmts .obx-cmts-l');
      if (l && n0) { const n1 = l.querySelectorAll('.obx-cm').length; if (!(atEnd && n1 > n0)) l.scrollTop = atEnd ? l.scrollHeight : top; }   // a new message while you're at the bottom still scrolls down
      requestAnimationFrame(cmWatchRead); } catch (e) {}
    return r; }; }
// the page scrolls the same way when a decision on the task page is redrawn
{ const _pp = paintPolls; paintPolls = function (...a) { const d = byId('obx-docscroll'), t = d ? d.scrollTop : 0; const r = _pp.apply(this, a); if (d && d.scrollTop !== t) d.scrollTop = t; return r; }; }
// the All tasks fold button follows what is open
{ const _rt = renderTree; renderTree = function (...a) { const r = _rt.apply(this, a); try { paintTreeFold(); } catch (e) {} return r; }; }
// layout guard: boxes that never scroll (overflow hidden) must never be shifted. Jumping to a task or message used to
// slide the whole top area (clock, tasks bar) up and out of view. Any such shift is put straight back.
document.addEventListener('scroll', e => {
  const el = e.target; if (!el || el === document || el.nodeType !== 1 || (!el.scrollTop && !el.scrollLeft)) return;
  const c = getComputedStyle(el); if ((c.overflowY === 'hidden' || c.overflowY === 'clip') && el.scrollTop) el.scrollTop = 0;
  if ((c.overflowX === 'hidden' || c.overflowX === 'clip') && el.scrollLeft && !el.closest('#obx-tl-scroll, .obx-strip, .colorbar')) el.scrollLeft = 0;
}, true);
{ const q = byId('obx-qbar'); if (q) { q.scrollTop = 0; } }
// the browser's "scroll into view" also shifts boxes that are not meant to scroll; put them back right after
{ const _siv = Element.prototype.scrollIntoView;
  const fixUp = el => { for (let a = el && el.parentElement; a && a !== document.body; a = a.parentElement) { if (!a.scrollTop && !a.scrollLeft) continue; const c = getComputedStyle(a);
      if ((c.overflowY === 'hidden' || c.overflowY === 'clip') && a.scrollTop) a.scrollTop = 0;
      if ((c.overflowX === 'hidden' || c.overflowX === 'clip') && a.scrollLeft && !a.closest('#obx-tl-scroll, .colorbar')) a.scrollLeft = 0; }
    if (window.scrollY && document.body.classList.contains('obx-open')) window.scrollTo(0, 0); };
  Element.prototype.scrollIntoView = function (o) { const r = _siv.call(this, o); try { fixUp(this); setTimeout(() => fixUp(this), 120); setTimeout(() => fixUp(this), 700); } catch (e) {} return r; };
  // and once on load, in case it already happened
  setTimeout(() => { ['obx-qbar', 'obx-info-body'].forEach(id => { const x = byId(id); if (x && x.scrollTop && getComputedStyle(x).overflowY === 'hidden') x.scrollTop = 0; }); }, 1500); }
// the real culprit: the page itself (body) can't scroll, but jumping to something used to push it up, hiding the
// tasks bar and cutting the clock. Keep it at the top, always.
{ const pin = () => { const b = document.body, h = document.documentElement;
    if (b && b.scrollTop && getComputedStyle(b).overflowY === 'hidden') b.scrollTop = 0;
    if (h && h.scrollTop && (getComputedStyle(h).overflowY === 'hidden' || (b && getComputedStyle(b).overflowY === 'hidden'))) h.scrollTop = 0; };
  window.addEventListener('scroll', pin, { passive: true }); document.addEventListener('scroll', e => { if (e.target === document || e.target === document.body) pin(); }, true);
  const _siv2 = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { const r = _siv2.call(this, o); pin(); setTimeout(pin, 120); setTimeout(pin, 700); return r; };
  setTimeout(pin, 800); setInterval(pin, 3000); }
// "scroll into view" done our way: only the nearest list that really scrolls moves (smoothly); the page never does
{ const _siv3 = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (o) {
    const opt = typeof o === 'object' && o ? o : { block: o === false ? 'end' : 'start' };
    let sc = this.parentElement; while (sc && sc !== document.body) { const c = getComputedStyle(sc); if (/(auto|scroll)/.test(c.overflowY) && sc.scrollHeight > sc.clientHeight + 1) break; sc = sc.parentElement; }
    if (!sc || sc === document.body) return;   // nothing scrollable around it: leave the page alone
    const r = this.getBoundingClientRect(), s = sc.getBoundingClientRect(), blk = opt.block || 'start'; let d;
    if (blk === 'center') d = r.top - s.top - (sc.clientHeight - r.height) / 2;
    else if (blk === 'end') d = r.bottom - s.bottom;
    else if (blk === 'nearest') d = r.top < s.top ? r.top - s.top : r.bottom > s.bottom ? r.bottom - s.bottom : 0;
    else d = r.top - s.top;
    if (Math.abs(d) > 1) sc.scrollTo({ top: sc.scrollTop + d, behavior: opt.behavior === 'smooth' ? 'smooth' : 'auto' });
  }; }
// quick replies on the bottom-right pop-ups (like phone notifications): picked from what the message is
function ntfQuick(c) {
  const t = String(c.text || '').toLowerCase(), k = c.kind || 'comment';
  if (k === 'unblock') return ['Reviewing now 👀', 'Thanks 🙌'];   // they finished their part: you review it
  if (k === 'block' || k === 'blocker') return ['On it', 'Need more info'];
  if (/\bblock/.test(t)) return ['On it', 'Done, unblocked', 'Need more info'];
  if (/\b(pay|payment|invoice|transfer)\b/.test(t)) return ['Paid ✅', 'Will pay today', 'Send me the details'];
  if (/\b(review|check|look at|feedback)\b/.test(t)) return ['Looking now 👀', 'Looks good ✅', 'Will review today'];
  if (/\b(when|eta|deadline|by when)\b/.test(t)) return ['Today', 'Tomorrow', 'This week'];
  if (/\?/.test(t)) return ['Yes ✅', 'No', 'Let me check'];
  if (/\b(done|finished|sent|uploaded|fixed)\b/.test(t)) return ['Thanks! 🙌', 'Great work 👏', 'Got it 👍'];
  return ['Got it 👍', 'On it', 'Will do today'];
}
// the "click again to decide" prompt on a decision answer (survives the redraw after the vote)
var POLL_ARM = null;
function pollArmPaint() {
  const put = () => {
    document.querySelectorAll('.obx-poll .po3.arm').forEach(r => { r.classList.remove('arm'); const b = r.querySelector('.pv3'); if (b) delete b.dataset.arm; });
    if (!POLL_ARM || Date.now() >= POLL_ARM.until) return;
    document.querySelectorAll(`.pv3[data-pv="${CSS.escape(POLL_ARM.pid)}"][data-i="${POLL_ARM.i}"]`).forEach(b => { b.dataset.arm = POLL_ARM.msg; const r = b.closest('.po3'); if (r) r.classList.add('arm'); });
  };
  put(); [60, 200, 600, 1200].forEach(t => setTimeout(put, t));
  clearTimeout(pollArmPaint._t); if (POLL_ARM) pollArmPaint._t = setTimeout(() => { POLL_ARM = null; put(); }, POLL_ARM.until - Date.now() + 20);
}
// every pop-up placed with top/left (decision form, menus, pickers) is kept fully on screen, also when it grows
{ const fit = el => { if (!el.isConnected || !el.style || (!el.style.top && !el.style.left)) return; const cs = getComputedStyle(el); if (cs.position !== 'fixed') return;
    const m = 8, vh = innerHeight, vw = innerWidth, maxH = vh - m * 2; let r = el.getBoundingClientRect();
    if (r.height > maxH) { el.style.maxHeight = maxH + 'px'; el.style.overflowY = 'auto'; r = el.getBoundingClientRect(); }
    if (r.bottom > vh - m) { el.style.top = Math.max(m, vh - m - r.height) + 'px'; el.style.bottom = 'auto'; }
    else if (r.top < m) el.style.top = m + 'px';
    if (r.right > vw - m) { el.style.left = Math.max(m, vw - m - r.width) + 'px'; el.style.right = 'auto'; }
    else if (r.left < m) el.style.left = m + 'px'; };
  const RO = new ResizeObserver(es => es.forEach(e => fit(e.target)));
  new MutationObserver(ms => ms.forEach(mu => mu.addedNodes.forEach(n => { if (n.nodeType !== 1 || n.id === 'obx-ntf' || /obx-toast/.test(n.className)) return; requestAnimationFrame(() => { fit(n); try { if (getComputedStyle(n).position === 'fixed') RO.observe(n); } catch (e) {} }); }))).observe(document.body, { childList: true });
  addEventListener('resize', () => document.querySelectorAll('body > .obx-pform, body > .obx-pmenu').forEach(fit)); }
// the task page must always end level with the tasks card: re-check after anything that could have nudged it
{ const refit = () => { try { if (document.body.classList.contains('obx-side-on')) fitSide(); } catch (e) {} };
  setInterval(refit, 1200);
  ['focusin', 'pointerup', 'keyup', 'resize'].forEach(ev => addEventListener(ev, () => { requestAnimationFrame(refit); setTimeout(refit, 350); }, { passive: true, capture: true })); }
// ---- Time on tasks. Each task records, per person, how long it was Active (owner's time) and how long it sat
// Blocked waiting on someone (that person's time). Only working hours count: Sun-Thu, 9-1 and 2-5 Riyadh time,
// so breaks, evenings and weekends never inflate it. The owner's page books the time; up to ACT_MAX Active tasks per person,
// starting another parks the first. Idle for 30 minutes on the site: "Still on this task?"; no answer in 5 -> parked.
const tsMs2 = x => x && (x.toMillis ? x.toMillis() : x.seconds ? x.seconds * 1000 : 0);
var WK_SEGS = [[9 * 60, 13 * 60], [14 * 60, 17 * 60]], WK_DAYS = [0, 1, 2, 3, 4], RIY = 3 * 3600e3;
function workMs(a, b) { if (!(b > a)) return 0; a = Math.max(a, b - 120 * 864e5); let tot = 0;
  for (let d = Math.floor((a + RIY) / 864e5) * 864e5 - RIY; d < b; d += 864e5) { if (!WK_DAYS.includes(new Date(d + RIY).getUTCDay())) continue;
    for (const [s, e] of WK_SEGS) { const x = Math.max(a, d + s * 60e3), y = Math.min(b, d + e * 60e3); if (y > x) tot += y - x; } }
  return tot; }
const tmKey = e => String(canonical(e || '') || 'unknown').replace(/\./g, ',');
const tmEmail = k => String(k).replace(/,/g, '.');
const actWho = t => { const w = Array.isArray(t.actBy) ? t.actBy : t.actBy ? [t.actBy] : (t.assigneeEmails || []).slice(0, 4); return w.length ? w : [ownerOf(t)]; };
function tmOf(t) { const m = t.tm || {}; return { act: { ...(m.act || {}) }, blk: { ...(m.blk || {}) } }; }
function actTotal(t) { const m = tmOf(t), ok = tmKey(ownerOf(t)); let s = (Number(m.act[ok]) || 0) + (Number(t.actMs) || 0); if (bucket(t.status) === 'active') { const a0 = Number(t.actAt) || tsMs2(t.updatedAt); if (a0) s += Math.max(0, Date.now() - a0); } return s; }   /* Active counts every minute it runs (breaks, evenings, weekends too); Blocked counts work hours only */
function blkTotal(t) { const m = tmOf(t); let s = Object.values(m.blk).reduce((x, y) => x + (Number(y) || 0), 0); if (bucket(t.status) === 'blocked' && t.blkAt) s += workMs(Number(t.blkAt), Date.now()); return s; }
function tmPeople(t) {   // [{email, act, blk}] with live time added
  const m = tmOf(t), out = {}; const add = (k, f, v) => { if (!v) return; const e = tmEmail(k); (out[e] = out[e] || { email: e, act: 0, blk: 0 })[f] += v; };
  Object.entries(m.act).forEach(([k, v]) => add(k, 'act', Number(v) || 0)); Object.entries(m.blk).forEach(([k, v]) => add(k, 'blk', Number(v) || 0));
  if (t.actMs) add(tmKey(ownerOf(t)), 'act', Number(t.actMs));
  if (bucket(t.status) === 'active') { const a0 = Number(t.actAt) || tsMs2(t.updatedAt); if (a0) { const w = Math.max(0, Date.now() - a0); actWho(t).forEach(e => add(tmKey(e), 'act', w)); } }
  if (bucket(t.status) === 'blocked' && t.blkAt) add(tmKey(t.blkBy || (t.block && (t.block || {}).by)), 'blk', workMs(Number(t.blkAt), Date.now()));
  return Object.values(out).sort((a, b) => (b.act + b.blk) - (a.act + a.blk)); }
function actFmt(ms) { const m = Math.floor(ms / 60e3); if (m < 1) return '0m'; const h = Math.floor(m / 60); return h ? `${h}h ${m % 60}m` : `${m}m`; }
var ACT_BUSY = new Set(), ACT_LAST = Date.now();
['pointerdown', 'keydown', 'wheel', 'pointermove'].forEach(ev => addEventListener(ev, () => { ACT_LAST = Date.now(); }, { passive: true, capture: true }));
function tmSave(t, patch) { ACT_BUSY.add(t.id); Object.assign(t, patch);
  return updateDoc(doc(db, 'tasks', t.id), { ...patch, updatedAt: serverTimestamp() }).catch(e => console.warn('time', e && e.code)).finally(() => setTimeout(() => ACT_BUSY.delete(t.id), 3000)); }
// close the running Active stretch at `end` (used when parking)
function tmCloseAct(t, end) { const m = tmOf(t), w = t.actAt ? Math.max(0, end - Number(t.actAt)) : 0; actWho(t).forEach(e => { const k = tmKey(e); m.act[k] = (Number(m.act[k]) || 0) + w; });
  if (t.actMs) { const k = tmKey(ownerOf(t)); m.act[k] = (Number(m.act[k]) || 0) + Number(t.actMs); } return { tm: m, actAt: 0, actMs: 0 }; }
function parkTask(t, end, why) {
  if (!t || bucket(t.status) !== 'active') return;
  tmSave(t, { ...tmCloseAct(t, end || Date.now()), parked: true });
  setStatus(t, 'TODO', null, true);
  if (why) toast(`Paused: ${t.name} · ${why}`);
}
const ACT_MAX = 3;   /* Active tasks per person at once */
function actTrack() {
  if (!st.user) return;
  const mine = [];
  for (const t of allTasks()) {
    if (isOwner(t) && !ACT_BUSY.has(t.id) && !t._pending && t.actAt && typeof isParent === 'function' && isParent(t)) {   /* it just became a parent: book its own clock up to when its first subtask arrived, then stop */
      const k0 = Math.min(...kidsOf(t.id).map(k => tsMs2(k.createdAt) || Date.now()), Date.now()); tmSave(t, tmCloseAct(t, Math.max(Number(t.actAt), k0))); continue; }
    if (!isOwner(t) || ACT_BUSY.has(t.id) || t._pending || (typeof isParent === 'function' && isParent(t))) continue;   // parents take their status from subtasks: no clock of their own
    const b = bucket(t.status), end = Math.max(0, Math.min(Date.now(), tsMs2(t.updatedAt) || Date.now()));
    let patch = null; const m = tmOf(t);
    if (b === 'active' && !t.actAt) patch = { actAt: end || Date.now(), actBy: (t.assigneeEmails || [ownerOf(t)]).slice(0, 4).map(canonical), parked: false };
    else if (b !== 'active' && t.actAt) { const w = Math.max(0, end - Number(t.actAt)); actWho(t).forEach(e => { const k = tmKey(e); m.act[k] = (Number(m.act[k]) || 0) + w; }); patch = { tm: m, actAt: 0 }; }
    if (b === 'blocked' && !t.blkAt) patch = { ...(patch || {}), blkAt: end || Date.now(), blkBy: canonical((t.block && (t.block || {}).by) || '') };
    else if (b !== 'blocked' && t.blkAt) { const k = tmKey(t.blkBy || ''); m.blk[k] = (Number(m.blk[k]) || 0) + workMs(Number(t.blkAt), Math.max(Number(t.blkAt), end)); patch = { ...(patch || {}), tm: m, blkAt: 0 }; }
    if (t.actMs && !patch) { const k = tmKey(ownerOf(t)); m.act[k] = (Number(m.act[k]) || 0) + Number(t.actMs); patch = { tm: m, actMs: 0 }; }   // the older single counter folds in
    if (b === 'active' && t.actAt && !patch) { const now = (t.assigneeEmails || [ownerOf(t)]).slice(0, 4).map(canonical).join(), was = actWho(t).map(canonical).join(); if (now !== was) { patch = { ...tmCloseAct(t, Date.now()), actAt: Date.now(), actBy: now.split(',') }; } }
    if (b === 'done' && t.parked) patch = { ...(patch || {}), parked: false };
    if (patch) tmSave(t, patch);
    if (b === 'active' && !(typeof isParent === 'function' && isParent(t))) mine.push(t);
  }
  // logged out or on time off: the Active task is parked so its timer stops
  { const dm = st.today && st.today.day === todayStr() && st.today.people && st.today.people[canonical(st.me)], off = typeof offState === 'function' ? offState(st.me) : null;
    if (mine.length && ((dm && dm.loggedOut) || (off && off.kind === 'off'))) { mine.forEach(t => parkTask(t, Date.now(), dm && dm.loggedOut ? 'logged out' : 'time off')); return; } }
  // up to ACT_MAX Active tasks per person (AI work runs in parallel): past that, the oldest are paused
  if (mine.length > ACT_MAX) { mine.sort((a, b) => (Number(b.actAt) || Date.now()) - (Number(a.actAt) || Date.now())); mine.slice(ACT_MAX).forEach(t => parkTask(t, Date.now(), `max ${ACT_MAX} Active at a time`)); }
}
// "Still on this task?": 30 minutes with no input on the site while a task is Active, in working hours
var IDLE_ASK = null;
function idleCheck() {
  if (!st.user || IDLE_ASK) return;
  const now = Date.now(); if (now - ACT_LAST < 30 * 60e3) return;   /* the idle check runs any time, since Active time counts any time */
  const t = allTasks().find(x => isOwner(x) && bucket(x.status) === 'active' && !(typeof isParent === 'function' && isParent(x))); if (!t) return;
  const idleFrom = ACT_LAST;
  const box = document.createElement('div'); box.className = 'obx-idle';
  box.innerHTML = `<div class="ic"><i class="ti ti-clock-pause"></i></div><div class="tx"><b>Still on this task?</b><span>${esc(t.name)}</span><small>No answer in 5 minutes pauses it and leaves the idle time out.</small><div class="bt"><button type="button" class="y">Yes, still on it</button><button type="button" class="n">Pause it</button></div><i class="bar"></i></div>`;
  document.body.appendChild(box); requestAnimationFrame(() => box.classList.add('in'));
  try { tone('ring'); } catch (e) {}
  try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { const n = new Notification('Still on this task?', { body: t.name, tag: 'obx-idle', requireInteraction: true }); n.onclick = () => { window.focus(); n.close(); }; } } catch (e) {}
  const done = park => { clearTimeout(IDLE_ASK.tm); box.classList.remove('in'); setTimeout(() => box.remove(), 250); IDLE_ASK = null; ACT_LAST = Date.now();
    if (park) parkTask(t, idleFrom, 'idle time left out'); };
  IDLE_ASK = { box, tm: setTimeout(() => done(true), 5 * 60e3) };
  box.querySelector('.y').onclick = () => done(false); box.querySelector('.n').onclick = () => done(true);
}
// start of the day: no Active task in working hours -> "What are you starting with?" (once a day)
function startAsk() {
  if (!st.user || document.querySelector('.obx-idle')) return;
  const now = Date.now(), day = todayStr(); if (!workMs(now - 60e3, now) || LS.get('obx_startask', '') === day) return;
  const mineAll = allTasks().filter(x => isOwner(x) && !(typeof isParent === 'function' && isParent(x)));
  if (mineAll.some(x => bucket(x.status) === 'active')) { LS.set('obx_startask', day); return; }
  const pick = mineAll.filter(x => bucket(x.status) === 'todo').sort((a, b) => (b.parked ? 1 : 0) - (a.parked ? 1 : 0)).slice(0, 6); if (!pick.length) return;
  LS.set('obx_startask', day);
  const box = document.createElement('div'); box.className = 'obx-idle start';
  box.innerHTML = `<div class="ic"><i class="ti ti-player-play-filled"></i></div><div class="tx"><b>What are you starting with?</b><small>It goes Active and its timer starts.</small><div class="pk">${pick.map(x => `<button type="button" data-id="${esc(x.id)}">${x.parked ? '<em>PAUSED</em>' : ''}${esc(x.name)}</button>`).join('')}</div><div class="bt"><button type="button" class="n">Not now</button></div></div>`;
  document.body.appendChild(box); requestAnimationFrame(() => box.classList.add('in'));
  const close = () => { box.classList.remove('in'); setTimeout(() => box.remove(), 250); };
  box.querySelector('.n').onclick = close;
  box.querySelectorAll('.pk button').forEach(b => { b.onclick = () => { const t = find(b.dataset.id); close(); if (t) setStatus(t, 'ACTIVE'); }; });
}
// the task page: on the right of the status row, two small chips.
// Time: total worked, with the faces of who worked; click shows each person (owner, helper, blocker) once.
// Progress: done/total checklist items (page first, then comments) and %; click jumps to the next open one.
function tmChipHTML(t) {
  const ppl = tmPeople(t), tot = actTotal(t), own = canonical(ownerOf(t)), on = bucket(t.status) === 'active';
  const faces = (ppl.length ? ppl : [{ email: ownerOf(t) }]).slice(0, 3).map(p => avatarHTML(p.email, 'sm')).join('');
  return `<button type="button" class="obx-ixc tm${on ? ' on' : ''}" data-ixc="tm" title="Time on this task (Active counts all the time, Blocked only in work hours). Click for each person.">${on ? '<i class="sp"></i>' : '<i class="ti ti-clock"></i>'}<span class="v">${actFmt(tot)}</span><span class="fc">${faces}</span></button>`;
}
function tmPopHTML(t) {
  const ppl = tmPeople(t), own = canonical(ownerOf(t));
  if (!ppl.length) return `<div class="obx-ixpop"><div class="h">Time on this task</div><div class="e">No time yet. It starts when the task goes Active.</div></div>`;
  return `<div class="obx-ixpop"><div class="h">Time on this task <small>working hours</small></div>` + ppl.map(p => {
    const role = canonical(p.email) === own ? 'Owner' : p.act ? 'Helper' : 'Blocker';
    return `<div class="r">${avatarHTML(p.email, 'sm')}<span class="n">${esc(String(nameOf(p.email) || p.email).split(' ')[0])}<small>${role}</small></span>${p.act ? `<b>${actFmt(p.act)}</b>` : ''}${p.blk ? `<b class="w" title="Time the task waited on them">${actFmt(p.blk)} blocking</b>` : ''}</div>`; }).join('') + `</div>`;
}
// checklist items: the page's to-dos, then every comment's - [ ] lines
function ckItems(t) {
  const out = [];
  document.querySelectorAll('#obx-doc .obx-pb.k-to_do').forEach(el => { const b = el.querySelector('.ck'); if (b) out.push({ where: 'page', el, done: b.classList.contains('on'), text: ((el.querySelector('.tx') || el).textContent || '').trim() }); });
  let list = (typeof CM !== 'undefined' && CM.id === t.id && Array.isArray(CM.list) && CM.list.length) ? CM.list : null;
  if (list) (window.__ckc = window.__ckc || {})[t.id] = list; else list = (window.__ckc || {})[t.id] || [];
  list.filter(c => !c.deleted && !c.del).forEach(c => { const txt = typeof cmEff === 'function' ? cmEff(c) : String(c.text || ''); (txt.match(/^\s*[-*•]\s+\[( |x|X)\].*$/gm) || []).forEach((m, i) => out.push({ where: 'cm', cid: c.id, i, done: /\[(x|X)\]/.test(m), text: m.replace(/^\s*[-*•]\s+\[( |x|X)\]\s*/, '').replace(/[*_`~]/g, '').trim(), by: c.by })); });
  return out;
}
function ckChipHTML(t) {
  const it = ckItems(t); if (!it.length) return '';
  const d = it.filter(x => x.done).length, pct = Math.round(d / it.length * 100);
  return `<button type="button" class="obx-ixc ck${pct === 100 ? ' full' : ''}" data-ixc="ck" style="--p:${pct}%" title="${d} of ${it.length} checklist items done. Click for the next open one."><i class="ring"></i><span class="v">${d}/${it.length}</span><b>${pct}%</b></button>`;
}
var CK_AT = -1;
function ckNext(t) {
  const it = ckItems(t), open = it.map((x, k) => [x, k]).filter(([x]) => !x.done); if (!open.length) { toast('Every checklist item is done.'); return; }
  const nx = open.find(([, k]) => k > CK_AT) || open[0]; CK_AT = nx[1]; const x = nx[0];
  const flash = el => { if (!el) return; el.classList.remove('obx-cknext'); void el.offsetWidth; el.classList.add('obx-cknext'); setTimeout(() => el.classList.remove('obx-cknext'), 1800); };
  // page item: comments fold away so nothing covers it; comment item: comments open full
  const cbox = byId('obx-cmts'), fold = () => { const f = cbox && cbox.querySelector('.cmfold'); if (f) f.click(); };
  const setFull = on => { document.body.classList.toggle('obx-cm-full', on); try { LS.set('obx_cm_full', on); if (typeof cmFullBtn === 'function') cmFullBtn(cbox); } catch (e) {} };
  if (x.where === 'page') { setFull(false); if (cbox && !cbox.classList.contains('min')) fold(); }
  else { if (cbox && cbox.classList.contains('min')) fold(); setFull(true); }
  if (x.where === 'page') { const sc = byId('obx-docscroll'); if (sc && x.el.isConnected) setTimeout(() => { const d = x.el.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 3; sc.scrollTo({ top: sc.scrollTop + d, behavior: 'smooth' }); }, 260); flash(x.el); return; }
  if (typeof cmGo === 'function') cmGo(t.id, x.cid);
  const hl = (k = 0) => { const b = document.querySelector(`.obx-cm[data-cid="${CSS.escape(x.cid)}"]`) || document.querySelector(`[data-cid="${CSS.escape(x.cid)}"]`); const lis = b ? [...b.querySelectorAll('.x .li.ck[data-ln]')] : []; if (!b && k < 40) return setTimeout(() => hl(k + 1), 40); flash(lis[x.i] || b); }; hl();
}
function tmPaint() {
  const body = byId('obx-info-body'), tid = body && body.dataset.task, bar = body && body.querySelector('.obx-ix-bar'); if (!tid || !bar) return;
  const t = find(tid); if (!t) return;
  const old = body.querySelector('.obx-ix-tm'); if (old) old.remove();
  { const ob = bar.querySelector('[data-act="owner"]'), ow = ownerOf(t); if (ob && ow) { const e = canonical(ow), nm = String(nameOf(e) || '').split(/\s+-\s+|\s+/)[0] || 'Owner', h = `${avatarHTML(e, 'sm')}<span>${esc(nm)}</span>`; if (ob.dataset.h !== h) { ob.dataset.h = h; ob.innerHTML = h; } } }   // the team name and photo, also when people load after the page
  { let rg = bar.querySelector('.obx-ix-ring'); const rh = ringHTML(t);   // blocked: a ring button (icon only) beside the people, to remind the blocker
    if (rh) { if (!rg) { rg = document.createElement('span'); rg.className = 'obx-ix-ring'; rg.addEventListener('click', e => { const b = e.target.closest('.obx-ring'); if (b) { e.stopPropagation(); ringBlocker(find(b.dataset.id), b); } }); }
      const by = t.block && canonical((t.block || {}).by), after = [...bar.querySelectorAll('.obx-ix-h[data-email]')].find(x => canonical(x.dataset.email) === by) || bar.querySelector('.obx-ix-helpers') || bar.querySelector('[data-act="owner"]');   /* right beside the blocker's photo */ if (after && rg.previousElementSibling !== after) after.after(rg); if (rg.dataset.h !== rh) { rg.dataset.h = rh; rg.innerHTML = rh; } }
    else if (rg) rg.remove(); }
  const h = ckChipHTML(t) + tmChipHTML(t); let box = bar.querySelector('.obx-ix-right');
  if (!box) { box = document.createElement('span'); box.className = 'obx-ix-right'; bar.appendChild(box); }
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
  // a full-width strip under the row: one segment per checklist item, green when done; click a segment to go to it
  const it = ckItems(t); let strip = body.querySelector('.obx-ix-prog');
  if (!it.length) { if (strip) strip.remove(); return; }
  const sh = `<div class="obx-ix-prog" title="${it.filter(x => x.done).length} of ${it.length} done">` + it.slice(0, 60).map((x, k) => `<i class="${x.done ? 'd' : ''}${x.where === 'cm' ? ' c' : ''}" data-ck="${k}"></i>`).join('') + `</div>`;
  if (!strip) { bar.insertAdjacentHTML('beforeend', sh); } else if (strip.outerHTML !== sh) strip.outerHTML = sh;
}
document.addEventListener('click', e => {
  let c = e.target.closest && e.target.closest('[data-ixc]'); const sg = !c && e.target.closest && e.target.closest('.obx-ix-prog i[data-ck]'); if (sg) c = { dataset: { ixc: 'seg', k: sg.dataset.ck } }; const pop = document.querySelector('.obx-ixpop-w');
  if (!c) { if (e.isTrusted && pop && !e.target.closest('.obx-ixpop-w')) pop.remove(); return; }   // a tick made from the list must not close the list
  e.preventDefault(); e.stopPropagation(); const body = byId('obx-info-body'), t = body && find(body.dataset.task); if (!t) return;
  if (c.dataset.ixc === 'ck') { if (pop) { pop.remove(); return; } const w = document.createElement('div'); w.className = 'obx-ixpop-w'; document.body.appendChild(w); ckPop(t, w, c); return; }
  if (c.dataset.ixc === 'seg') { CK_AT = Number(c.dataset.k) - 1; ckNext(t); return; }
  if (pop) { pop.remove(); return; }
  const w = document.createElement('div'); w.className = 'obx-ixpop-w'; w.innerHTML = tmPopHTML(t); document.body.appendChild(w);
  const r = c.getBoundingClientRect(); w.style.top = Math.round(r.bottom + 6) + 'px'; w.style.left = Math.round(Math.max(8, Math.min(innerWidth - w.offsetWidth - 8, r.right - w.offsetWidth))) + 'px';
}, true);
setInterval(() => { try { actTrack(); } catch (e) {} try { idleCheck(); } catch (e) {} try { tmPaint(); } catch (e) {}
  document.querySelectorAll('.obx-act.on').forEach(el => { const r = el.closest('[data-id]'), t = r && find(r.dataset.id); if (!t) return; const s = actFmt(actTotal(t)), tx = el.lastChild; if (tx && tx.nodeType === 3 && tx.textContent !== s) tx.textContent = s; }); }, 20000);
setTimeout(() => { try { actTrack(); } catch (e) {} try { tmPaint(); } catch (e) {} }, 4000);
setTimeout(() => { try { startAsk(); } catch (e) {} }, 9000);
// the time and progress boxes appear as soon as the task page or its comments arrive (not on the next 20s tick)
{ let q = 0; const kick = () => { if (q) return; q = setTimeout(() => { q = 0; try { tmPaint(); } catch (e) {} }, 60); };
  const hook = () => { const tg = byId('obx-info') || byId('obx-info-body'); if (!tg) return setTimeout(hook, 500); new MutationObserver(ms => { if (ms.every(m => m.target.closest && m.target.closest('.obx-ix-right, .obx-ix-prog'))) return; kick(); }).observe(tg, { childList: true, subtree: true }); kick(); };
  hook(); }
// Today: on each person's Active task, the live time takes the place of the word ACTIVE
function personTimers() {
  document.querySelectorAll('.obx-ptm').forEach(x => x.remove());
  document.querySelectorAll('.obx-dlist li.k-parked[data-id]').forEach(li => { const t = find(li.dataset.id), kl = li.querySelector('.kl'); if (!t || !kl) return; const h = `<span class="obx-kt pz" title="Paused"><i class="pzb"></i><span class="v">${actFmt(actTotal(t))}</span></span>`; if (kl.dataset.h !== h) { kl.dataset.h = h; kl.innerHTML = h; } });
  /* blocked: the same timer as on the row (blocker photo + time blocked, work hours only); the ring button stays */
  document.querySelectorAll('.obx-dlist li.k-review[data-id]').forEach(li => {   /* the review clock runs on the owner from the moment it was sent back */
    const t = find(li.dataset.id), kl = li.querySelector('.kl'); if (!t || !kl || !t.review) return;
    const txt = actFmt(rvMs(t));
    const h = `<span class="obx-kt rv" title="In review for ${txt}"><i class="ti ti-eye"></i><span class="v">${txt}</span></span>`;
    if (kl.dataset.h !== h) { kl.dataset.h = h; kl.innerHTML = h; } });
  document.querySelectorAll('.obx-dlist li.k-unblock:not(.k-rsent)').forEach(li => {   /* only on the blocker's row (not one sent for review); the waiting owner's row keeps its status label */ const t = find(li.dataset.id || li.dataset.ub || ''), kl = li.querySelector('.kl'); if (!t || !kl) return;
    const ring = kl.querySelector('.obx-ring'), who = li.classList.contains('k-unblock') ? ownerOf(t) : (t.block && (t.block || {}).by), ms = blkTotal(t);
    const h = `<span class="obx-kt bk" title="Blocked for ${actFmt(ms)} (working hours only)">${who ? avatarHTML(who, 'sm') : '<i class="ti ti-hourglass-high"></i>'}<span class="v">${actFmt(ms)}</span></span>`;
    if (kl.dataset.h !== h) { kl.dataset.h = h; kl.innerHTML = (ring ? ring.outerHTML : '') + h; } });
  document.querySelectorAll('.obx-dlist li.k-active[data-id]').forEach(li => {
    const t = find(li.dataset.id), kl = li.querySelector('.kl'); if (!t || !kl) return;
    let kt = kl.querySelector('.obx-kt'); const txt = actFmt(actTotal(t));
    if (!kt) { kl.innerHTML = `<span class="obx-kt" title="Active for ${txt}"><i class="sp"></i><span class="v">${txt}</span></span>`; }
    else { const v = kt.querySelector('.v'); if (v && v.textContent !== txt) v.textContent = txt; }
  });
}
setInterval(() => { try { personTimers(); } catch (e) {} }, 20000);
{ let q = 0; const tg = byId('obx-today') || document.body; new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; try { personTimers(); } catch (e) {} }); }).observe(tg, { childList: true, subtree: true }); }

window.__obxShow = (tid, hl) => { selectTask(tid); if (hl && hl.cm) { aiShowOpen('cm'); cmGo(tid, hl.cm); return; } aiShowOpen('page'); aiHighlight(tid, hl || { page: true }); };   /* debug: the same path the connector's show uses */
window.__obxTime = () => allTasks().map(t => ({ n: t.name, s: t.status, own: isOwner(t), p: !!t._pending, busy: ACT_BUSY.has(t.id), a: t.actAt || 0, pk: !!t.parked }));
// running timers tick every second, so it's clear they're moving
setInterval(() => { if (document.hidden) return;
  document.querySelectorAll('.obx-act.on, .obx-act.bk, .obx-act.rv, .obx-kt, .obx-ixc.tm.on').forEach(el => { const r = el.closest('[data-id]'); let t = r && find(r.dataset.id); if (el.classList.contains('obx-ixc')) { const ib = byId('obx-info-body'); t = ib && find(ib.dataset.task); }
    if (!t && el.classList.contains('obx-ptm')) { const pe = el.closest('.obx-person'); const em = pe && canonical(pe.dataset.email); t = em && allTasks().find(x => canonical(ownerOf(x)) === em && bucket(x.status) === 'active'); }
    if (!t) return; const ms = el.classList.contains('rv') ? rvMs(t) : el.classList.contains('bk') ? blkTotal(t) : actTotal(t), v = el.querySelector('.v'), sx = el.querySelector('.s'), a = actFmt(ms), b = String(Math.floor(ms / 1000) % 60).padStart(2, '0') + 's';
    if (v && v.textContent !== a) v.textContent = a; if (sx && sx.textContent !== b) { sx.textContent = b; sx.classList.remove('tk'); void sx.offsetWidth; sx.classList.add('tk'); } }); }, 1000);
// ticking a box on the page or in a comment updates the progress chip
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#obx-doc, .obx-cmts')) { setTimeout(() => { try { tmPaint(); } catch (x) {} }, 350); setTimeout(() => { try { tmPaint(); } catch (x) {} }, 1500); } }, true);
// the checklist list: tick a box right there, or press the words to travel to it
function ckPop(t, w, anchor) {
  const it = ckItems(t), d = it.filter(x => x.done).length;
  const row = (x, k) => `<div class="ck-r${x.done ? ' d' : ''}"><button type="button" class="bx" data-tick="${k}" title="${x.done ? 'Untick' : 'Tick'}">${x.done ? '<i class="ti ti-check"></i>' : ''}</button><button type="button" class="go" data-go="${k}" title="Go to it">${esc(x.text || 'Item')}</button>${x.where === 'cm' && x.by ? avatarHTML(x.by, 'sm') : ''}</div>`;
  const pg = it.map((x, k) => [x, k]).filter(([x]) => x.where === 'page'), cm = it.map((x, k) => [x, k]).filter(([x]) => x.where === 'cm');
  w.innerHTML = `<div class="obx-ixpop ckl"><div class="h">Checklist <small>${d}/${it.length} done</small></div><div class="bar"><i style="width:${it.length ? Math.round(d / it.length * 100) : 0}%"></i></div>` + (pg.length ? `<div class="g">Page</div>` + pg.map(([x, k]) => row(x, k)).join('') : '') + (cm.length ? `<div class="g">Comments</div>` + cm.map(([x, k]) => row(x, k)).join('') : '') + (it.length ? '' : '<div class="e">No checklist yet.</div>') + `</div>`;
  if (anchor) { const r = anchor.getBoundingClientRect(); w.style.top = Math.round(r.bottom + 6) + 'px'; w.style.left = Math.round(Math.max(8, Math.min(innerWidth - w.offsetWidth - 8, r.right - w.offsetWidth))) + 'px'; }
  if (w._bound) return; w._bound = 1;
  w.addEventListener('click', ev => { ev.stopPropagation();
    const tk = ev.target.closest('[data-tick]'), go = ev.target.closest('[data-go]'); const list = ckItems(t);
    if (tk) { const x = list[+tk.dataset.tick]; if (!x) return;
      if (x.where === 'page') { const b = x.el.querySelector('.ck'); if (b) b.click(); }
      else { const bub = document.querySelector(`.obx-cm[data-cid="${CSS.escape(x.cid)}"]`), li = bub && bub.querySelectorAll('.x .li.ck[data-ln]')[x.i]; if (li) li.click(); else toast('Open the comments once to tick this one.'); }
      tk.closest('.ck-r').classList.toggle('d'); setTimeout(() => { if (w.isConnected) ckPop(t, w); try { tmPaint(); } catch (e) {} }, 350); return; }
    if (go) { w.remove(); CK_AT = Number(go.dataset.go) - 1; ckNext(t); }
  });
}
// a redraw of the comments mid-highlight brings the highlight back where it was (so a fast jump never loses it)
{ let q = 0; new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; const h = window.__hl; if (!h || !h.at) return; const age = Date.now() - h.at; if (age > 2300) return;
    const el = document.querySelector(`.obx-cm[data-cid="${CSS.escape(h.cid)}"]`); if (!el || el.classList.contains('cm-hl')) return;
    const b = el.querySelector('.b'); if (b) b.style.animationDelay = (-age) + 'ms'; el.classList.add('cm-hl'); setTimeout(() => { el.classList.remove('cm-hl'); if (b) b.style.animationDelay = ''; }, 2400 - age); }); }).observe(document.body, { childList: true, subtree: true }); }

// break time (1 PM Riyadh, Sun–Thu): a short happy jingle, once a day
function breakJingle() {
  if (!st.sound) return; try { unlockAudio(); } catch (e) {} if (!actx) return;
  const t0 = actx.currentTime + 0.02;
  [[784, 0], [988, 0.1], [1175, 0.2], [1568, 0.32], [1319, 0.46], [1568, 0.56]].forEach(([f, d], i) => {
    const o = actx.createOscillator(), g = actx.createGain(); o.type = i % 2 ? 'triangle' : 'square';
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    o.frequency.setValueAtTime(f, t0 + d); o.connect(g); g.connect(lp); lp.connect(actx.destination);
    g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(i === 5 ? 0.13 : 0.09, t0 + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + (i === 5 ? 0.45 : 0.12));
    o.start(t0 + d); o.stop(t0 + d + 0.5); });
}
setInterval(() => { try {
  const n = new Date(Date.now() + RIY), day = n.getUTCDay(), min = n.getUTCHours() * 60 + n.getUTCMinutes(), key = n.toISOString().slice(0, 10);
  if (WK_DAYS.includes(day) && min >= 13 * 60 && min < 13 * 60 + 2 && LS.get('obx_breakjingle', '') !== key) { LS.set('obx_breakjingle', key); breakJingle(); obxToast('Break time ☕ blocked timers pause until 2 PM', { kind: 'info', sticky: true }); }
} catch (e) {} }, 15000);
// ---- Break: 1-2 PM Riyadh on work days the clocks stop (only working hours count). Active timers show "break".
// "Working through break" (from the 1 PM note) keeps your Active task's clock running until 2 PM: the stretch is
// remembered on your page and added to the task when the break ends or the task leaves Active.
const inBreak = (ms = Date.now()) => { const n = new Date(ms + RIY), m = n.getUTCHours() * 60 + n.getUTCMinutes(); return WK_DAYS.includes(n.getUTCDay()) && m >= 13 * 60 && m < 14 * 60; };
const breakEnd = (ms = Date.now()) => { const n = new Date(ms + RIY); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), 14, 0) - RIY; };
function wtbGet() { const w = LS.get('obx_wtb', null); return w && w.tid && w.at ? w : null; }
function wtbLive(t) { const w = wtbGet(); if (!w || w.tid !== t.id || bucket(t.status) !== 'active') return 0; return Math.max(0, Math.min(Date.now(), breakEnd(w.at)) - w.at); }
function wtbStart() {
  const t = allTasks().find(x => isOwner(x) && bucket(x.status) === 'active' && !(typeof isParent === 'function' && isParent(x)));
  if (!t) { toast('Set a task Active first, then press Working through break.'); return; }
  LS.set('obx_wtb', { tid: t.id, at: Date.now() }); document.body.classList.remove('obx-break'); toast('Got it: ' + t.name + ' keeps counting through the break.');
}
function wtbBook() {   // the break ended or the task left Active: add the stretch once
  const w = wtbGet(); if (!w) return; const t = find(w.tid), now = Date.now();
  if (t && bucket(t.status) === 'active' && inBreak(now) && now < breakEnd(w.at)) return;   // still going
  const end = Math.min(now, breakEnd(w.at), t && bucket(t.status) !== 'active' ? (tsMs2(t.updatedAt) || now) : now), add = Math.max(0, end - w.at);
  LS.set('obx_wtb', null);
  if (t && add > 0) { const m = tmOf(t); actWho(t).forEach(e => { const k = tmKey(e); m.act[k] = (Number(m.act[k]) || 0) + add; }); tmSave(t, { tm: m }); }
}
setInterval(() => { try {
  const br = inBreak(), w = wtbGet(); document.body.classList.toggle('obx-break', br && !w);
  wtbBook();
  { const n = new Date(Date.now() + RIY), m = n.getUTCHours() * 60 + n.getUTCMinutes(), wd = [0, 1, 2, 3, 4].includes(n.getUTCDay());   /* outside 9-5 on work days, or a weekend: timers stand still */
    document.body.classList.toggle('obx-offhrs', !br && !(wd && m >= 540 && m < 1020)); }
} catch (e) {} }, 1000);

// back from break (2 PM, work days): no pop-up. In Today, your own Active and Paused tasks glow softly with a small
// button on each (keep / resume), so you pick what you're on and the team sees it. It stops once you pick, or at 2:30.
function backPick() {
  const n = new Date(Date.now() + RIY), m = n.getUTCHours() * 60 + n.getUTCMinutes(), day = n.toISOString().slice(0, 10);
  const on = st.user && WK_DAYS.includes(n.getUTCDay()) && m >= 14 * 60 && m < 14 * 60 + 30 && LS.get('obx_backpicked', '') !== day;
  document.body.classList.toggle('obx-backpick', !!on);
  document.querySelectorAll('.obx-bp').forEach(x => { if (!on) x.remove(); });
  if (!on) return;
  const me = document.querySelector(`.obx-person[data-email="${CSS.escape(canonical(st.me))}"]`) || [...document.querySelectorAll('.obx-person[data-email]')].find(p => isMeEmail(p.dataset.email));
  if (!me) return;
  me.querySelectorAll('.obx-dlist li.k-active[data-id], .obx-dlist li.k-parked[data-id]').forEach(li => {
    li.classList.add('obx-bpli'); if (li.querySelector('.obx-bp')) return;
    const act = li.classList.contains('k-active'), b = document.createElement('button'); b.type = 'button'; b.className = 'obx-bp' + (act ? ' keep' : '');
    b.title = act ? 'Keep working on this' : 'Resume this'; b.innerHTML = act ? '<i class="ti ti-check"></i>' : '<i class="ti ti-player-play-filled"></i>';
    b.onclick = e => { e.preventDefault(); e.stopPropagation(); LS.set('obx_backpicked', day); const t = find(li.dataset.id); if (t && !act) setStatus(t, 'ACTIVE'); backPick(); document.querySelectorAll('.obx-bpli').forEach(x => x.classList.remove('obx-bpli')); };
    li.appendChild(b);
  });
}
setInterval(() => { try { backPick(); } catch (e) {} }, 5000);
{ let q = 0; const tg = byId('obx-today') || document.body; new MutationObserver(() => { if (q || !document.body.classList.contains('obx-backpick')) return; q = requestAnimationFrame(() => { q = 0; try { backPick(); } catch (e) {} }); }).observe(tg, { childList: true, subtree: true }); }
// a breadcrumb piece opens that task (its page, and its place in All tasks); the pillar logo shows the pillar
function crumbGo(nid, t) {
  const tk = find(nid);
  if (tk) { try { selectTask(nid); } catch (e) {} try { revealInTree(nid, true); } catch (e) {} return; }
  try { revealNode(nid, t); } catch (e) {}
}
document.addEventListener('click', e => {   // crumbs outside the task rows too (task page header, Today)
  const piece = e.target.closest && e.target.closest('.obx-crumb [data-node]'); if (!piece || piece.closest('.obx-row')) return;
  e.preventDefault(); e.stopPropagation(); crumbGo(piece.dataset.node, null);
}, true);

