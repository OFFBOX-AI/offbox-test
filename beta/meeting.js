// OFF BOX daily log: MEETING page (BETA).
// A fourth page next to Log In, Time Off and Log Out. Question 1 reuses the Time Off "when" card (days, shift bar,
// from / until / duration). Question 2 is the meeting itself: title, who, where, agenda, linked tasks.
// Internally the page runs as the Time Off page with its own copy of the time picker, so every time tool works
// the same; the time off draft is kept aside and comes back when you leave.
(function () {
  'use strict';
  var meetMode = false;
  var roomId = '';   // a meeting open on this page: the cards show it live instead of the booking form
  var Q1 = '#43D9FF', Q2 = '#FFB800';
  function blankTime() { return { days: [], from: '', to: '', durationHours: 1, _previousRange: null, _userCleared: false, lockedToNow: false }; }
  function blankMeeting() { return { title: '', goal: '', attendees: [], agenda: [''], mins: [''], links: [null], tasks: [], followFrom: '' }; }
  function M() {
    if (!state.meeting) state.meeting = blankMeeting();
    var m = state.meeting;
    if (!Array.isArray(m.agenda) || !m.agenda.length) m.agenda = [''];
    if (!Array.isArray(m.mins)) m.mins = [];
    while (m.mins.length < m.agenda.length) m.mins.push('');
    m.mins.length = m.agenda.length;
    if (!Array.isArray(m.links)) m.links = [];
    while (m.links.length < m.agenda.length) m.links.push(null);
    m.links.length = m.agenda.length;
    if (!Array.isArray(m.tasks)) m.tasks = [];
    if (typeof m.goal !== 'string') m.goal = '';
    return m;
  }
  function meetMinutes() { var t = state.timeOff; if (!t.from || !t.to) return 0; var a = t.from.split(':'), b = t.to.split(':'); return (Number(b[0]) * 60 + Number(b[1])) - (Number(a[0]) * 60 + Number(a[1])); }
  function agendaMinutes() { return M().mins.reduce(function (s, v, i) { return s + ((M().agenda[i] || '').trim() ? (parseInt(v, 10) || 0) : 0); }, 0); }
  function api() { return window.OBXTasks || {}; }
  function esc(s) { return escapeHtml(String(s == null ? '' : s)); }
  function me() { try { return (api().me && api().me()) || ''; } catch (e) { return ''; } }
  function people() { try { return (api().people && api().people()) || []; } catch (e) { return []; } }
  function avatar(email) { try { return api().avatar ? api().avatar(email) : ''; } catch (e) { return ''; } }
  function nameOfEmail(email) { var p = people().find(function (x) { return x.email === email; }); return p ? p.name : email.split('@')[0]; }
  function first(n) { return String(n || '').split(/\s+/)[0]; }

  function meetingComplete() {
    var m = M();
    return !!(m.title || '').trim() && !!(m.goal || '').trim() && m.attendees.length > 0 && m.agenda.some(function (a, i) { return (a || '').trim() || m.links[i]; });
  }
  // A meeting starts at least 15 minutes from now (time to see it and get on Discord), never in the past.
  var LEAD_MIN = 15;
  function dayDate(i) { var t = new Date(), d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(t.getDate() - t.getDay() + i); return d; }
  function startOf(i, hhmm) { var d = dayDate(i), p = String(hhmm || '00:00').split(':'); d.setHours(Number(p[0]) || 0, Number(p[1]) || 0, 0, 0); return d; }
  function earliest() { var t = state.timeOff; if (!t.days.length || !t.from) return null; return startOf(Math.min.apply(null, t.days), t.from); }
  function tooSoon() { var e = earliest(); return !!e && e.getTime() < Date.now() + (LEAD_MIN - 2) * 60000; }   // 2 minutes of grace while you fill in the rest
  function timeComplete() { return state.timeOff.days.length > 0 && !!state.timeOff.from && !!state.timeOff.to && !tooSoon(); }
  function soonestSlot() {   // next quarter hour at least 15 minutes away, inside the work day
    var ws = WORK_SCHEDULE.workStart * 60, we = WORK_SCHEDULE.workEnd * 60, now = new Date();
    var m = now.getHours() * 60 + now.getMinutes() + LEAD_MIN;   // ASAP: exactly 15 minutes from this minute
    var day = now.getDay();
    if (m < ws) m = ws;
    if (m > we - 15) { day = day + 1; m = ws; }
    if (day > 6) return null;
    return { day: day, from: m, to: Math.min(m + 30, we) };   // 30 minutes by default: short keeps it tight
  }

  // ---- entering and leaving the page ---------------------------------------------------------------
  function enter() {
    if (!meetMode) {
      state._offTime = state.timeOff;
      state.timeOff = state.meetTime || blankTime();
      if (!state.timeOff.days.length || state.timeOff.days.some(function (i) { return i < new Date().getDay(); })) state.timeOff.days = [new Date().getDay()];   // today by default
      if (state.timeOff.days.length > 1) state.timeOff.days = [state.timeOff.days[0]];
      meetMode = true;
      if (!state.timeOff.from || !state.timeOff.to) { var sl = soonestSlot(); if (sl) { state.timeOff.days = [sl.day]; state.timeOff.from = minutesToHHMM(sl.from); state.timeOff.to = minutesToHHMM(sl.to); state.timeOff.durationHours = 0.5; } }
    }
    document.body.classList.add('mode-meet');
    _setMode('off');
    paint();
  }
  function leave() {
    if (!meetMode) return;
    state.meetTime = state.timeOff;
    state.timeOff = state._offTime || blankTime();
    delete state._offTime;
    meetMode = false; roomId = '';
    document.body.classList.remove('mode-meet', 'meet-room');
    var ob = document.getElementById('meet-outcomes'); if (ob) ob.innerHTML = '';
    var st = document.querySelector('#timeoff-section .timeoff-section-title'); if (st) st.textContent = 'Time Off Summary';
    var sb = document.querySelector('#timeoff-section .timeoff-section-sub'); if (sb) sb.textContent = 'Live preview · updates as you fill in';
    var ni = document.getElementById('notes-input'); if (ni && NOTES_PH) ni.placeholder = NOTES_PH;
    var si = document.querySelector('#timeoff-section .timeoff-section-num i'); if (si) si.className = 'ti ti-clipboard-check';
  }
  function paint() {
    var bo = document.getElementById('btn-off'), bm = document.getElementById('btn-meet');
    if (bm) bm.className = 'mode-btn mode-btn-meet mode-btn-small' + (meetMode ? ' active-meet' : '');
    if (meetMode && bo) bo.className = 'mode-btn mode-btn-off mode-btn-small';
    if (!meetMode) return;
    document.body.classList.toggle('meet-room', !!roomId);
    if (roomId) {
      var g0 = document.getElementById('greeting-sub'); if (g0) g0.textContent = 'The meeting runs here. Drag a task onto it to put it on the agenda.';
      var st0 = document.querySelector('#timeoff-section .timeoff-section-title'); if (st0) st0.textContent = 'Meeting Summary';
      var si0 = document.querySelector('#timeoff-section .timeoff-section-num i'); if (si0) si0.className = 'ti ti-calendar-event';
      var sb0 = document.querySelector('#timeoff-section .timeoff-section-sub'); if (sb0) sb0.textContent = 'Agenda and decisions · live';
      if (api().paintRoom) api().paintRoom();
      return;
    }
    var g = document.getElementById('greeting-sub'); if (g) g.textContent = 'Book it properly: a time, the people, and what you will talk about.';
    var nt = document.getElementById('notes-title'); if (nt) nt.textContent = 'Optional Meeting Notes';
    var ni = document.getElementById('notes-input'); if (ni) { if (!NOTES_PH) NOTES_PH = ni.placeholder; ni.placeholder = 'Anything people should read or prepare before the meeting.'; }
    var ns = document.getElementById('notes-section'); if (ns) ns.classList.remove('notes-mode-off');
    var sb = document.querySelector('#timeoff-section .timeoff-section-sub'); if (sb) sb.textContent = 'Live preview · updates as you fill in';
    var st = document.querySelector('#timeoff-section .timeoff-section-title'); if (st) st.textContent = 'Meeting Summary';
    var si = document.querySelector('#timeoff-section .timeoff-section-num i'); if (si) si.className = 'ti ti-calendar-event';
    updateTimeOffSummary(); updateSubmitState(); growAll(); paintTotal(); renderOutcomes();
  }

  // ---- question 1 (when) is the Time Off card, re-dressed; question 2 is new --------------------------------
  function renderWhen(offHtml) {
    var i = offHtml.indexOf('<div class="question-card', 10);
    var card = i > 0 ? offHtml.slice(0, i) : offHtml;
    return card
      .replace('style="--q-color:#A78BFA"', 'style="--q-color:' + Q1 + '"')
      .replace('style="background:#A78BFA"', 'style="background:' + Q1 + '"')
      .replace('ti-calendar-off q-icon', 'ti-calendar-time q-icon')
      .replace('<div class="title">Time Off</div>', '<div class="title">When</div>')
      .replace('When will you be unavailable?', 'When is the meeting?')
      .replace(/data-tip="Pick the days[^"]*"/, 'data-tip="Pick the day, then drag the bar to set the start and end. It has to start at least 15 minutes from now, so nobody gets pulled into a call by surprise."')
      .replace('<span>Current Time</span>', '<span>ASAP</span>').replace('ti-clock-hour-3', 'ti-bolt');
  }
  function whoHTML() {
    var m = M(), mine = me();
    var list = people().filter(function (p) { return p.email !== mine; });
    if (!list.length) return '<div class="meet-empty-note"><i class="ti ti-lock"></i>Sign in to the Tasks panel to pick people.</div>';
    return '<div class="meet-people">' + list.map(function (p) {
      var on = m.attendees.indexOf(p.email) >= 0;
      return '<button type="button" class="meet-person' + (on ? ' selected' : '') + '" data-email="' + esc(p.email) + '">' +
        '<span class="meet-av">' + avatar(p.email) + '</span><span class="meet-pn">' + esc(first(p.name)) + '</span></button>';
    }).join('') + '</div>';
  }
  var PH = ['e.g. Who owns the Steam page', 'e.g. Next playtest date', 'e.g. Devotion contract edits', 'e.g. Gamescom follow-ups'];
  function pointHTML(a, i, n) {
    var L = M().links[i];
    var minBox = '<label class="meet-point-min" title="Minutes for this point"><input type="text" inputmode="numeric" maxlength="3" data-i="' + i + '" placeholder="--" value="' + esc(M().mins[i] || '') + '" tabindex="-1"><span>min</span></label>';
    var x = '<button type="button" tabindex="-1" class="meet-point-x" data-i="' + i + '" title="Remove"' + (n > 1 || L ? '' : ' hidden') + '><i class="ti ti-x"></i></button>';
    if (L) return '<div class="meet-point linked" data-i="' + i + '"><span class="meet-point-n">' + (i + 1) + '</span>' +
      '<span class="meet-point-task" title="' + esc(L.name) + '"><i class="ti ti-file-text"></i><span>' + esc(L.name) + '</span>' + (L.tag ? '<em class="t-' + esc(L.tag.toLowerCase()) + '">' + esc(L.tag) + '</em>' : '') + '</span>' + minBox + x + '</div>';
    return '<div class="meet-point" data-i="' + i + '"><span class="meet-point-n">' + (i + 1) + '</span>' +
      '<textarea class="meet-point-in" rows="1" data-i="' + i + '" maxlength="300" placeholder="' + esc(i === 0 ? 'A topic, or drag a task here' : PH[i % PH.length]) + '" enterkeyhint="next">' + esc(a) + '</textarea>' + minBox + x + '</div>';
  }
  function agendaHTML() {
    var m = M();
    return m.agenda.map(function (a, i) { return pointHTML(a, i, m.agenda.length); }).join('');
  }
  // Suggested agenda points: BLOCKED and LATE tasks of the people in the meeting (yours included).
  function taskTag(t) { var late = t.deadline && t.deadline < ymd() && t.bucket !== 'done'; return t.bucket === 'blocked' ? 'BLOCKED' : late ? 'LATE' : t.bucket === 'backlog' ? 'BACKLOG' : ''; }
  function suggestions() {
    var m = M(), who = [me()].concat(m.attendees), all = [];
    try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
    var have = m.links.filter(Boolean).map(function (l) { return l.id; });
    return all.filter(function (t) { var g = taskTag(t); return (g === 'BLOCKED' || g === 'LATE') && who.indexOf(t.owner) >= 0 && have.indexOf(t.id) < 0; })
      .sort(function (a, b) { return (taskTag(a) === 'BLOCKED' ? 0 : 1) - (taskTag(b) === 'BLOCKED' ? 0 : 1) || String(a.deadline).localeCompare(String(b.deadline)); }).slice(0, 6);
  }
  function suggestHTML() {
    var list = suggestions();
    return '<span class="meet-sg-l">Add</span>' + list.map(function (t) { var g = taskTag(t); return '<button type="button" class="meet-sg" data-id="' + esc(t.id) + '" title="' + esc(t.name + (t.where ? ' · ' + t.where : '')) + '"><em class="t-' + g.toLowerCase() + '">' + g + '</em><span>' + esc(t.name) + '</span></button>'; }).join('') +
      '<button type="button" class="meet-sg find" id="meet-find"><i class="ti ti-search"></i>Find a task</button>';
  }
  function redrawSuggest() { var b = document.getElementById('meet-suggest'); if (b) b.innerHTML = suggestHTML(); }
  function renderInfo() {
    var m = M(), done = meetingComplete();
    return '<div class="question-card' + (done ? ' done' : '') + '" id="card-meetinfo" style="--q-color:' + Q2 + '">' +
      '<div class="q-header-block" style="background:' + Q2 + '">' +
        '<div class="num">2</div><i class="ti ti-brand-discord q-icon" aria-hidden="true"></i><div class="title">Info</div>' +
        '<div class="q-actions-solo"><button type="button" class="icon-sq-btn q-info-btn" data-tip="No agenda, no meeting. Say what it is about, who needs to be on the Discord call, and the points to get through. Drag a task onto this card to link it." aria-label="What this is for"><i class="ti ti-info-circle"></i></button></div>' +
      '</div>' +
      '<div class="q-content active' + (done ? ' done' : '') + '">' +
        '<input type="text" class="meet-title" id="meet-title" maxlength="90" placeholder="e.g. Review the Devotion contract before signing" value="' + esc(m.title) + '">' +
        '<div class="meet-row"><span class="meet-label">Who</span>' + whoHTML() + '</div>' +
        '<div class="meet-row top"><span class="meet-label">Decide</span><textarea class="meet-goal" id="meet-goal" rows="1" maxlength="200" placeholder="What do we need to decide? e.g. Whether we accept the Devotion edits or push back">' + esc(m.goal) + '</textarea></div>' +
        '<div class="meet-row top"><span class="meet-label">Agenda</span><div><div class="meet-agenda" id="meet-agenda">' + agendaHTML() + '</div><div class="meet-total" id="meet-total"></div></div></div>' +
        '<div class="meet-row top"><span class="meet-label"></span><div class="meet-suggest" id="meet-suggest">' + suggestHTML() + '</div></div>' +
        '<div class="meet-drop-hint"><i class="ti ti-list-details"></i>Drop to put this task on the agenda</div>' +
        '<button type="button" class="meet-solo" id="meet-solo"><i class="ti ti-flask"></i>Test solo meeting</button>' +
      '</div></div>';
  }
  // Small, local updates only: redrawing the whole card replayed its entrance animation on every click.
  function redrawAgenda(focusIdx) {
    var box = document.getElementById('meet-agenda'); if (!box) return;
    box.innerHTML = agendaHTML(); growAll();
    if (focusIdx != null) { var f = box.querySelector('.meet-point-in[data-i="' + focusIdx + '"]'); if (f) { f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} } }
    changed();
  }
  function redrawTasks() { redrawAgenda(); redrawSuggest(); }
  function addItem(link, text, min, at) {
    var m = M(); if (m.agenda.length >= 12) return false;
    var last = m.agenda.length - 1, emptyTail = !(m.agenda[last] || '').trim() && !m.links[last];
    var i = at != null ? at : (emptyTail ? last : m.agenda.length);
    m.agenda.splice(i, 0, text || (link ? link.name : '')); m.mins.splice(i, 0, min ? String(min) : ''); m.links.splice(i, 0, link || null);
    if (!emptyTail || at != null) { if ((m.agenda[m.agenda.length - 1] || '').trim() || m.links[m.agenda.length - 1]) { m.agenda.push(''); m.mins.push(''); m.links.push(null); } }
    redrawAgenda(); redrawSuggest();
    var row = document.querySelector('.meet-point[data-i="' + i + '"]'); if (row) { row.classList.remove('meet-flash'); void row.offsetWidth; row.classList.add('meet-flash'); }
    return true;
  }
  function linkTask(t) {
    if (!meetMode || !t || !t.id) return false;
    var m = M(); if (m.links.some(function (l) { return l && l.id === t.id; })) return false;
    var all = []; try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
    var full = all.find(function (x) { return x.id === t.id; }) || t;
    return addItem({ id: t.id, name: full.name || t.name || '', tag: taskTag(full) }, '', 10);
  }
  // Next time: open actions from the last meeting with the same people come first.
  function followUps() {
    var m = M(); if (m.followFrom) return;
    var set = [me()].concat(m.attendees).filter(Boolean).sort().join(','); if (!m.attendees.length) return;
    var all = []; try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
    var open = function (id) { return all.some(function (t) { return t.id === id; }); };
    var last = allMeetings().filter(function (x) { return (x.ended || endOf(x) < new Date()) && [x.by].concat(x.attendees || []).filter(Boolean).sort().join(',') === set; })
      .sort(function (a, b) { return endOf(b) - endOf(a); })[0];
    if (!last) return;
    var acts = (last.decisions || []).filter(function (d) { return d.taskId && open(d.taskId); }).map(function (d) { return (d.taskName || d.text) + ' (' + first(nameOfEmail(d.owner)) + ')'; });
    ((last.outcomes && last.outcomes.actions) || []).forEach(function (a) { if (a.taskId && open(a.taskId)) acts.push(a.what + ' (' + first(nameOfEmail(a.who)) + ')'); });
    if (!acts.length) return;
    m.followFrom = last.id;
    addItem(null, 'Open actions from ' + last.title + ': ' + acts.join('; '), Math.min(15, 3 + acts.length * 2), 0);
  }
  window.OBXMeeting = {
    active: function () { return meetMode && !roomId; }, link: linkTask,
    showRoom: function (id) { roomId = id; if (!meetMode) setMode('meet'); else { renderForm(); paint(); } window.scrollTo({ top: 0, behavior: 'smooth' }); },
    hideRoom: function () { if (!roomId) return; roomId = ''; document.body.classList.remove('meet-room'); if (meetMode) { renderForm(); paint(); } }
  };
  // Testing only: a meeting with just you, starting now, so the live view can be tried without the team.
  function soloTest() {
    var now = new Date(), end = new Date(now.getTime() + 15 * 60000);
    var hm = function (d) { return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    var day = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    var all = []; try { all = api().tasks() || []; } catch (e) {}
    var mineT = all.filter(function (t) { return t.owner === me() && ['Done', 'Backlog', 'Archived'].indexOf(t.status) < 0; })[0];
    var items = [{ id: 'i0' + Math.random().toString(36).slice(2, 6), title: 'Check the meeting flow works', taskId: '', min: 5 }];
    if (mineT) items.push({ id: 'i1' + Math.random().toString(36).slice(2, 6), title: mineT.name, taskId: mineT.id, min: 5 });
    var p = { title: 'Solo test', goal: 'Test the meeting flow', where: 'discord', attendees: [], followFrom: '', tasks: mineT ? [{ id: mineT.id, name: mineT.name }] : [], items: items,
      agendaMin: items.map(function (x) { return x.min; }), agenda: items.map(function (x) { return x.title; }), notes: '', days: [day], from: hm(now), to: hm(end) };
    p.when = whenText(p);
    if (!api().bookMeeting) return;
    api().bookMeeting(p).then(function (id) { setTimeout(function () { api().openRoom(id); }, 300); }).catch(function (err) { console.warn(err); alertSoft(err.message || 'Could not start the test.'); });
  }
  function alertSoft(t) { var h = document.getElementById('progress-hint'); if (h) h.textContent = t; }
  // Agenda points wrap onto new lines and the box grows with the text.
  function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  function growAll() { document.querySelectorAll('.meet-point-in, .meet-goal').forEach(grow); }
  function paintTotal() {
    var el = document.getElementById('meet-total'); if (!el) return;
    var used = agendaMinutes(), len = meetMinutes();
    if (!used) { el.className = 'meet-total'; el.innerHTML = len ? '<i class="ti ti-clock"></i>Give each point a few minutes. The meeting is ' + len + ' min.' : ''; return; }
    var over = len && used > len;
    el.className = 'meet-total' + (over ? ' over' : used === len ? ' full' : '');
    el.innerHTML = over ? '<i class="ti ti-alert-triangle"></i>The agenda needs ' + used + ' min but the meeting is ' + len + '. Cut a point or make it longer.'
      : '<i class="ti ti-clock"></i>Agenda <b>' + used + '</b> of ' + (len || '?') + ' min' + (len && used < len ? ' · ' + (len - used) + ' min spare' : '');
  }
  // Which visual line is the caret on? Measured with a hidden copy of the box.
  var _mir = null;
  function lineOf(el, pos) {   // a plain div copy of the text box (textareas carry the log page's global styles)
    if (!_mir) { _mir = document.createElement('div'); _mir.setAttribute('aria-hidden', 'true'); document.body.appendChild(_mir); }
    var cs = getComputedStyle(el), lh = parseFloat(cs.lineHeight) || 18;
    var w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    _mir.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;padding:0;margin:0;border:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;' +
      'width:' + w + 'px;font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';font-weight:' + cs.fontWeight + ';letter-spacing:' + cs.letterSpacing + ';line-height:' + lh + 'px;';
    _mir.textContent = el.value.slice(0, pos) + '​'; var a = Math.max(1, Math.round(_mir.offsetHeight / lh));
    _mir.textContent = (el.value || '') + '​'; var all = Math.max(1, Math.round(_mir.offsetHeight / lh));
    return { line: a, lines: all };
  }
  function changed() {
    var c = document.getElementById('card-meetinfo'), done = meetingComplete();
    if (c && c.classList.contains('done') !== done) { c.classList.toggle('done', done); var q = c.querySelector('.q-content'); if (q) q.classList.toggle('done', done); }
    var w = document.getElementById('card-timeoff'), wd = timeComplete();
    if (w && w.classList.contains('done') !== wd) { w.classList.toggle('done', wd); var q2 = w.querySelector('.q-content'); if (q2) q2.classList.toggle('done', wd); }
    paintTotal(); updateTimeOffSummary(); updateSubmitState();
    if (typeof saveDraft === 'function') saveDraft();
  }

  // ---- the summary under the questions: a live preview, then the meetings already booked -------------------
  function hhmm12(v) { try { return formatTime12(v); } catch (e) { return v; } }
  function whenText(m) {
    var d = (m.days || []).map(function (s) { var x = new Date(s + 'T12:00:00'); return x.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' }); }).join(', ');
    return d + (m.from && m.to ? ' · ' + hhmm12(m.from) + ' to ' + hhmm12(m.to) : '');
  }
  function bookedHTML() {
    var list = []; try { list = (api().meetings && api().meetings()) || []; } catch (e) {}
    var mine = me();
    list = list.filter(function (m) { return !m.ended && (endOf(m) >= new Date() || m.by === mine || (m.live && m.live.startedAt)); });   // ahead, live, or yours to close
    if (!list.length) return '';
    return '<div class="meet-booked"><div class="meet-booked-h"><i class="ti ti-calendar-check"></i>Booked<span>' + list.length + '</span></div>' +
      list.slice(0, 8).map(function (m) {
        var live = m.live && m.live.startedAt, late = !live && endOf(m) < new Date();
        var stt = live ? '<em class="meet-st live">LIVE</em>' : late ? '<em class="meet-st late">NOT CLOSED</em>' : '';
        return '<div class="meet-booked-r' + (live ? ' live' : '') + '"><div class="meet-booked-t"><b>' + esc(m.title) + stt + '</b><small>' + esc(whenText(m)) + (m.goal ? ' · ' + esc(m.goal) : '') + '</small></div>' +
          '<span class="meet-booked-w" title="Discord"><i class="ti ti-brand-discord"></i></span>' +
          '<span class="meet-booked-av">' + [m.by].concat(m.attendees || []).filter(function (e, i, a) { return e && a.indexOf(e) === i; }).slice(0, 5).map(avatar).join('') + '</span>' +
          '<button type="button" class="meet-open" data-id="' + esc(m.id) + '">' + (live ? 'Join' : m.by === mine ? (late ? 'Close it' : 'Open') : 'Open') + '</button>' +
          (m.by === mine && !live ? '<button type="button" class="meet-cancel" data-id="' + esc(m.id) + '" title="Cancel this meeting (double-click)"><i class="ti ti-x"></i></button>' : '') + '</div>';
      }).join('') + '</div>';
  }
  function meetSummary() {
    var body = document.getElementById('timeoff-summary-body'); if (!body) return;
    try { paintClash(); } catch (e) { console.warn(e); }
    var w = document.getElementById('card-timeoff'), wd = timeComplete();
    if (w && w.classList.contains('done') !== wd) { w.classList.toggle('done', wd); var q2 = w.querySelector('.q-content'); if (q2) q2.classList.toggle('done', wd); }
    var m = M(), t = state.timeOff;
    var parts = [];
    if (t.days.length) {
      var days = t.days.slice().sort(function (a, b) { return a - b; }).map(function (i) { var s = TIME_OFF_DAYS[i]; return colorizeDay(i, s.charAt(0) + s.slice(1).toLowerCase() + '-' + getThisWeekDateLabel(i)); }).join(', ');
      parts.push('<b class="meet-sum-title">' + (m.title.trim() ? esc(m.title.trim()) : '<span class="meet-need">Needs a title</span>') + '</b> on ' + days +
        (t.from && t.to ? ' from ' + colorizeTime(t.from) + ' to ' + colorizeTime(t.to) : '') + '.');
    }
    if (t.days.length) parts.push('On <strong style="color:#8C9EFF"><i class="ti ti-brand-discord"></i> Discord</strong>' + (meetMinutes() ? ', <strong style="color:#fff">' + meetMinutes() + ' min</strong>' : '') + '.');
    if ((m.goal || '').trim()) parts.push('To decide: <strong style="color:#FFB800">' + esc(m.goal.trim()) + '</strong>');
    if (m.attendees.length) parts.push('With <span class="meet-sum-people">' + m.attendees.map(function (e) { return '<span class="meet-sum-p">' + avatar(e) + esc(first(nameOfEmail(e))) + '</span>'; }).join('') + '</span>');
    var pts = m.agenda.map(function (a, i) { return { t: m.links[i] ? m.links[i].name : (a || '').trim(), m: parseInt(m.mins[i], 10) || 0, task: !!m.links[i] }; }).filter(function (x) { return x.t; });
    var html = '';
    if (tooSoon()) { body.innerHTML = '<div class="timeoff-empty meet-warn"><i class="ti ti-clock-exclamation"></i><span>A meeting has to start at least 15 minutes from now. Pick a later time, or tap ASAP.</span></div>' + bookedHTML(); return; }
    if (!parts.length && !pts.length) html = '<div class="timeoff-empty"><i class="ti ti-arrow-up"></i><span>Your meeting summary will appear here as you fill in the questions above.</span></div>';
    else {
      html = '<div class="meet-sum">' + parts.map(function (p) { return '<p>' + p + '</p>'; }).join('') +
        (pts.length ? '<ol class="meet-sum-agenda">' + pts.map(function (a) { return '<li>' + (a.task ? '<span class="meet-task"><i class="ti ti-file-text"></i><span>' + esc(a.t) + '</span></span>' : esc(a.t)) + (a.m ? ' <span class="meet-sum-min">' + a.m + ' min</span>' : '') + '</li>'; }).join('') + '</ol>' : '') +
        '</div>';
    }
    body.innerHTML = html + bookedHTML();
  }

  // Find any task on the board for the agenda: BLOCKED, LATE and Backlog come first.
  function openFind(anchor) {
    var old = document.getElementById('meet-picker'); if (old) { old.remove(); return; }
    var all = []; try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
    var rank = function (t) { var g = taskTag(t); return g === 'BLOCKED' ? 0 : g === 'LATE' ? 1 : g === 'BACKLOG' ? 2 : 3; };
    all.sort(function (a, b) { return rank(a) - rank(b); });
    var pk = document.createElement('div'); pk.id = 'meet-picker';
    pk.innerHTML = '<input type="text" placeholder="Search the board" maxlength="60"><div class="meet-pk-list"></div>';
    document.body.appendChild(pk);
    var r = anchor.getBoundingClientRect();
    pk.style.left = Math.min(r.left, window.innerWidth - 340) + 'px'; pk.style.top = (r.bottom + 6) + 'px';
    var inp = pk.querySelector('input'), lst = pk.querySelector('.meet-pk-list');
    function draw() {
      var q = inp.value.trim().toLowerCase(), have = M().links.filter(Boolean).map(function (l) { return l.id; });
      var hits = all.filter(function (t) { return have.indexOf(t.id) < 0 && (!q || (t.name + ' ' + t.where).toLowerCase().indexOf(q) >= 0); }).slice(0, 40);
      lst.innerHTML = hits.length ? hits.map(function (t) { var g = taskTag(t); return '<button type="button" data-id="' + esc(t.id) + '">' + (g ? '<em class="t-' + g.toLowerCase() + '">' + g + '</em>' : '<i class="ti ti-file-text"></i>') + '<span>' + esc(t.name) + '</span><small>' + esc(t.where) + '</small></button>'; }).join('')
        : '<div class="meet-pk-none">' + (all.length ? 'No match' : 'Sign in to the Tasks panel first') + '</div>';
    }
    draw(); inp.focus();
    inp.addEventListener('input', draw);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') pk.remove(); if (e.key === 'Enter') { var b = lst.querySelector('button'); if (b) b.click(); } });
    lst.addEventListener('click', function (e) { var b = e.target.closest('button[data-id]'); if (!b) return; var t = all.find(function (x) { return x.id === b.dataset.id; }); if (t) linkTask(t); pk.remove(); });
    setTimeout(function () { document.addEventListener('pointerdown', function off(e) { if (!e.target.closest('#meet-picker, #meet-find')) { pk.remove(); document.removeEventListener('pointerdown', off, true); } }, true); }, 0);
  }
  // Clashes: other meetings that day, and everyone's time off (today), drawn over the time bar.
  function ymd() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function hm(v) { var p = String(v || '0:0').split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  function selDay() { var t = state.timeOff; return t.days.length ? datesOf([t.days[0]])[0] : ''; }
  function offOverlap(email) {
    var day = selDay(), today = ymd(), t = state.timeOff; if (day !== today) return null;
    var rec = []; try { rec = (api().offToday && api().offToday()) || []; } catch (e) {}
    var p = rec.find(function (x) { return x.email === email; }); if (!p) return null;
    var f = hm(t.from), u = hm(t.to);
    return p.off.find(function (w) { return w.full || (!t.from ? true : hm(w.from) < u && hm(w.to) > f); }) || null;
  }
  function paintClash() {
    var wrap = document.querySelector('#card-timeoff .timeoff-shift-bar-wrap'), bar = document.getElementById('timeoff-shift-bar'); if (!wrap || !bar) return;
    var ov = wrap.querySelector('.meet-clash'); if (!ov) { ov = document.createElement('div'); ov.className = 'meet-clash'; wrap.appendChild(ov); }
    var S = WORK_SCHEDULE.workStart * 60, E = WORK_SCHEDULE.workEnd * 60, pct = function (x) { return Math.max(0, Math.min(100, (x - S) / (E - S) * 100)); };
    var day = selDay(), html = '';
    allMeetings().filter(function (x) { return x.firstDay === day && !x.ended; }).forEach(function (x) {
      html += '<i class="mc-m" style="left:' + pct(hm(x.from)) + '%;width:' + (pct(hm(x.to)) - pct(hm(x.from))) + '%" title="' + esc('Meeting: ' + x.title + ' · ' + hhmm12(x.from) + ' to ' + hhmm12(x.to)) + '"><span>' + esc(x.title) + '</span></i>';
    });
    if (day === ymd()) {
      var rec = []; try { rec = (api().offToday && api().offToday()) || []; } catch (e) {}
      rec.forEach(function (p, k) { p.off.forEach(function (w) { var f = w.full ? S : hm(w.from), u = w.full ? E : hm(w.to); html += '<i class="mc-o" style="left:' + pct(f) + '%;width:' + (pct(u) - pct(f)) + '%;bottom:' + (k * 5) + 'px" title="' + esc(first(nameOfEmail(p.email)) + ' is off ' + (w.full ? 'all day' : hhmm12(w.from) + ' to ' + hhmm12(w.to))) + '"></i>'; }); });
    }
    if (ov.innerHTML !== html) ov.innerHTML = html;
    document.querySelectorAll('.meet-person').forEach(function (b) { var o = offOverlap(b.dataset.email); b.classList.toggle('is-off', !!o); b.title = o ? first(nameOfEmail(b.dataset.email)) + ' is off then' : ''; });
  }

  // ---- events on question 2 (delegated, the card is redrawn often) -------------------------------------------
  document.addEventListener('click', function (e) {
    if (!meetMode || !e.target.closest) return;
    var m = M(), b;
    if ((b = e.target.closest('.meet-person'))) { var em = b.dataset.email, i = m.attendees.indexOf(em); if (i >= 0) m.attendees.splice(i, 1); else m.attendees.push(em); b.classList.toggle('selected', i < 0); followUps(); redrawSuggest(); changed(); haptic(8); return; }
    if ((b = e.target.closest('.meet-sg[data-id]'))) { var all = []; try { all = api().tasks(); } catch (x) {} var t = all.find(function (x) { return x.id === b.dataset.id; }); if (t) linkTask(t); return; }
    if ((b = e.target.closest('#meet-find'))) { openFind(b); return; }
    if ((b = e.target.closest('#meet-solo'))) { b.disabled = true; b.innerHTML = '<i class="ti ti-loader-2"></i>Starting…'; soloTest(); return; }
    if ((b = e.target.closest('.meet-open'))) { if (api().openRoom) api().openRoom(b.dataset.id); return; }
    if ((b = e.target.closest('.meet-point-x'))) { var k = Number(b.dataset.i); m.agenda.splice(k, 1); m.mins.splice(k, 1); m.links.splice(k, 1); if (!m.agenda.length || m.links[m.agenda.length - 1] || (m.agenda[m.agenda.length - 1] || '').trim()) { m.agenda.push(''); m.mins.push(''); m.links.push(null); } redrawAgenda(); redrawSuggest(); return; }
    if ((b = e.target.closest('.meet-task-x'))) { m.tasks = m.tasks.filter(function (t) { return t.id !== b.dataset.id; }); redrawTasks(); return; }
    if ((b = e.target.closest('.meet-cancel'))) {   // first click arms, second click cancels
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.innerHTML = 'Cancel?'; setTimeout(function () { if (b.isConnected) { b.classList.remove('armed'); b.innerHTML = '<i class="ti ti-x"></i>'; } }, 2500); return; }
      b.disabled = true; api().cancelMeeting(b.dataset.id).catch(function (err) { b.disabled = false; b.textContent = 'Failed'; console.warn(err); });
    }
  });
  document.addEventListener('input', function (e) {
    if (!meetMode) return;
    var m = M(), el = e.target;
    if (el.id === 'meet-title') { m.title = el.value; changed(); }
    else if (el.id === 'meet-goal') { if (/\n/.test(el.value)) el.value = el.value.replace(/\n+/g, ' '); grow(el); m.goal = el.value; changed(); }
    else if (el.parentNode && el.parentNode.classList && el.parentNode.classList.contains('meet-point-min')) { el.value = el.value.replace(/\D/g, '').slice(0, 3); M().mins[Number(el.dataset.i)] = el.value; changed(); }
    else if (el.classList && el.classList.contains('meet-point-in')) {
      if (/\n/.test(el.value)) el.value = el.value.replace(/\n+/g, ' ');   // one point per box: Enter starts the next point
      grow(el);
      var i = Number(el.dataset.i); m.agenda[i] = el.value;
      var box = document.getElementById('meet-agenda');
      if (i === m.agenda.length - 1 && el.value.trim() && m.agenda.length < 12 && box) {   // a fresh empty line appears below, no click needed
        m.agenda.push(''); m.mins.push(''); m.links.push(null); var tmp = document.createElement('div'); tmp.innerHTML = pointHTML('', m.agenda.length - 1, m.agenda.length); box.appendChild(tmp.firstChild);
        box.querySelectorAll('.meet-point-x').forEach(function (x) { x.hidden = false; }); box.lastElementChild.querySelector('.meet-point-x').hidden = true;
      }
      changed();
    }
  });
  document.addEventListener('keydown', function (e) {   // arrow up / down walk between the agenda points
    var el = e.target;
    if (!meetMode || !el.classList || !el.classList.contains('meet-point-in') || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey) return;
    var pos = el.selectionStart, ln = lineOf(el, pos), i = Number(el.dataset.i);
    var ins = [].slice.call(document.querySelectorAll('.meet-point-in')), k = ins.indexOf(el);
    var target = e.key === 'ArrowUp' ? (ln.line <= 1 ? ins[k - 1] : null) : (ln.line >= ln.lines ? ins[k + 1] : null);
    if (!target) return;
    e.preventDefault(); target.focus();
    var at = e.key === 'ArrowUp' ? target.value.length : Math.min(pos, target.value.length);
    try { target.setSelectionRange(at, at); } catch (x) {}
  }, true);
  document.addEventListener('keydown', function (e) {
    if (meetMode && e.target.id === 'meet-goal' && e.key === 'Enter') { e.preventDefault(); var f = document.querySelector('.meet-point-in'); if (f) f.focus(); }
  });
  document.addEventListener('keydown', function (e) {
    if (!meetMode || !e.target.classList || !e.target.classList.contains('meet-point-in') || e.key !== 'Enter') return;
    e.preventDefault();
    var m = M(), i = Number(e.target.dataset.i);
    if (!(e.target.value || '').trim()) return;
    if (i === m.agenda.length - 1 && m.agenda.length < 12) { m.agenda.push(''); m.mins.push(''); m.links.push(null); redrawAgenda(i + 1); }
    else { var n = document.querySelector('.meet-point-in[data-i="' + (i + 1) + '"]'); if (n) n.focus(); }
  });

  // ---- after the meeting: decisions and action items (each action becomes a Notion task) ------------------------
  var OC = {};   // open outcome forms, by meeting id
  function endOf(m) { return new Date((m.lastDay || m.firstDay) + 'T' + (m.to || '23:59') + ':00'); }
  function allMeetings() { try { return (api().meetings && api().meetings()) || []; } catch (e) { return []; } }
  function pendingOutcomes() { var mine = me(); return allMeetings().filter(function (m) { return m.by === mine && !m.ended && !m.outcomes && endOf(m) < new Date(); }); }
  function ocState(id) {
    if (!OC[id]) {
      var mt = allMeetings().find(function (x) { return x.id === id; }) || {}, lt = (mt.tasks || [])[0], all = [];
      try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
      var p = lt && all.find(function (t) { return t.id === lt.id; });
      OC[id] = { decisions: [''], actions: [{ what: '', who: '', due: '' }], parent: p ? { id: p.id, name: p.name, level: p.level, pillarName: p.pillarName, objectiveId: p.objectiveId } : null };
    }
    return OC[id];
  }
  function ocActionHTML(a, i) {
    var ppl = people();
    return '<div class="meet-oc-act" data-i="' + i + '">' +
      '<textarea class="meet-oc-what" rows="1" data-i="' + i + '" maxlength="200" placeholder="' + (i ? 'Next action' : 'e.g. Send Devotion our contract edits') + '">' + esc(a.what) + '</textarea>' +
      '<select class="meet-oc-who" data-i="' + i + '"><option value="">Who</option>' + ppl.map(function (p) { return '<option value="' + esc(p.email) + '"' + (a.who === p.email ? ' selected' : '') + '>' + esc(first(p.name)) + '</option>'; }).join('') + '</select>' +
      '<input type="date" class="meet-oc-due" data-i="' + i + '" value="' + esc(a.due) + '" min="' + ymd() + '">' +
      '</div>';
  }
  function ocFormHTML(m) {
    var o = ocState(m.id);
    return '<div class="meet-oc-form" data-id="' + esc(m.id) + '">' +
      '<div class="meet-row top"><span class="meet-label">Decided</span><div class="meet-oc-decs">' + o.decisions.map(function (d, i) { return '<textarea class="meet-oc-dec" rows="1" data-i="' + i + '" maxlength="200" placeholder="' + (i ? 'Another decision' : 'e.g. We accept the edits except clause 7') + '">' + esc(d) + '</textarea>'; }).join('') + '</div></div>' +
      '<div class="meet-row top"><span class="meet-label">Actions</span><div class="meet-oc-acts">' + o.actions.map(ocActionHTML).join('') + '</div></div>' +
      '<div class="meet-row"><span class="meet-label">Under</span><button type="button" class="meet-oc-parent">' + (o.parent ? '<i class="ti ti-file-text"></i>' + esc(o.parent.name) : '<i class="ti ti-folder"></i>Pick where the new tasks go') + '</button></div>' +
      '<div class="meet-oc-foot"><span class="meet-oc-hint"></span><button type="button" class="meet-oc-save"><i class="ti ti-check"></i>Save outcomes</button></div></div>';
  }
  function renderOutcomes() { paintBadge(); }   // v2: meetings are closed in the live room
  function paintBadge() {
    var b = document.getElementById('btn-meet'); if (!b) return;
    var n = pendingOutcomes().length, s = b.querySelector('.meet-badge');
    if (!n) { if (s) s.remove(); return; }
    if (!s) { s = document.createElement('span'); s.className = 'meet-badge'; b.appendChild(s); }
    s.textContent = n; s.title = n + ' meeting' + (n > 1 ? 's' : '') + ' you booked ended without being closed';
  }
  function ocCheck(id) {
    var o = ocState(id), acts = o.actions.filter(function (a) { return a.what.trim(); }), decs = o.decisions.filter(function (d) { return d.trim(); });
    if (!acts.length && !decs.length) return 'Write at least one decision or action.';
    var bad = acts.find(function (a) { return !a.who || !a.due; }); if (bad) return 'Every action needs who and by when.';
    if (acts.length && !o.parent) return 'Pick where the new tasks go.';
    return '';
  }
  document.addEventListener('click', function (e) {
    if (!meetMode || !e.target.closest) return;
    var card = e.target.closest('.meet-oc'); if (!card) return;
    var id = card.dataset.id, o = ocState(id), b;
    if (e.target.closest('.meet-oc-open')) { o.open = !o.open; renderOutcomes(); var f = document.querySelector('.meet-oc[data-id="' + id + '"] .meet-oc-dec'); if (f && o.open) f.focus(); return; }
    if ((b = e.target.closest('.meet-oc-parent'))) { if (api().pickObjective) api().pickObjective(b, function (p) { o.parent = p; b.innerHTML = '<i class="ti ti-folder"></i>' + esc(p.name.replace(/^\s*OBJ\s*[:\-]\s*/i, '')); }); return; }
    if ((b = e.target.closest('.meet-oc-save'))) {
      var why = ocCheck(id), hint = card.querySelector('.meet-oc-hint');
      if (why) { hint.textContent = why; hint.className = 'meet-oc-hint warn'; return; }
      b.disabled = true; hint.className = 'meet-oc-hint'; hint.textContent = 'Saving and creating tasks…';
      api().saveOutcomes(id, { decisions: o.decisions.map(function (d) { return d.trim(); }).filter(Boolean), actions: o.actions.filter(function (a) { return a.what.trim(); }).map(function (a) { return { what: a.what.trim(), who: a.who, due: a.due }; }), parent: o.parent })
        .then(function (n) { delete OC[id]; hint.textContent = n ? n + ' task' + (n > 1 ? 's' : '') + ' created. They reach Notion within a minute.' : 'Saved.'; setTimeout(renderOutcomes, 1500); })
        .catch(function (err) { b.disabled = false; hint.className = 'meet-oc-hint warn'; hint.textContent = 'Not saved: ' + ((err && (err.code || err.message)) || err); });
    }
  });
  document.addEventListener('input', function (e) {
    if (!meetMode) return;
    var el = e.target, card = el.closest && el.closest('.meet-oc'); if (!card) return;
    var o = ocState(card.dataset.id), i = Number(el.dataset.i);
    if (el.tagName === 'TEXTAREA') { if (/\n/.test(el.value)) el.value = el.value.replace(/\n+/g, ' '); grow(el); }
    if (el.classList.contains('meet-oc-dec')) {
      o.decisions[i] = el.value;
      if (i === o.decisions.length - 1 && el.value.trim() && o.decisions.length < 10) { o.decisions.push(''); var t = document.createElement('div'); t.innerHTML = '<textarea class="meet-oc-dec" rows="1" data-i="' + (i + 1) + '" maxlength="200" placeholder="Another decision"></textarea>'; el.parentNode.appendChild(t.firstChild); }
    } else if (el.classList.contains('meet-oc-what')) {
      o.actions[i].what = el.value;
      if (i === o.actions.length - 1 && el.value.trim() && o.actions.length < 12) { o.actions.push({ what: '', who: '', due: '' }); var t2 = document.createElement('div'); t2.innerHTML = ocActionHTML(o.actions[i + 1], i + 1); el.closest('.meet-oc-acts').appendChild(t2.firstChild); }
    }
    var hint = card.querySelector('.meet-oc-hint'); if (hint && hint.classList.contains('warn')) { hint.textContent = ''; hint.className = 'meet-oc-hint'; }
  });
  document.addEventListener('change', function (e) {
    if (!meetMode) return;
    var el = e.target, card = el.closest && el.closest('.meet-oc'); if (!card) return;
    var o = ocState(card.dataset.id), i = Number(el.dataset.i);
    if (el.classList.contains('meet-oc-who')) o.actions[i].who = el.value;
    if (el.classList.contains('meet-oc-due')) o.actions[i].due = el.value;
  });
  document.addEventListener('keydown', function (e) {   // Enter in a decision or action moves to the next line
    if (!meetMode || e.key !== 'Enter' || !e.target.closest || !e.target.closest('.meet-oc-form') || e.target.tagName !== 'TEXTAREA') return;
    e.preventDefault();
    var all = [].slice.call(e.target.closest('.meet-oc-form').querySelectorAll('textarea')), k = all.indexOf(e.target);
    if (all[k + 1]) all[k + 1].focus();
  });

  // ---- booking ---------------------------------------------------------------------------------------------
  function datesOf(days) {
    var today = new Date(), sun = new Date(today); sun.setDate(today.getDate() - today.getDay());
    return days.slice().sort(function (a, b) { return a - b; }).map(function (i) {
      var d = new Date(sun); d.setDate(sun.getDate() + i);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    });
  }
  function missing() {
    var c = !timeComplete() ? document.getElementById('card-timeoff') : !meetingComplete() ? document.getElementById('card-meetinfo') : null;
    if (!c) return false;
    c.scrollIntoView({ behavior: 'smooth', block: 'center' });
    c.classList.remove('meet-shake'); void c.offsetWidth; c.classList.add('meet-shake');
    return true;
  }
  var booking = false;
  function book() {
    if (booking) return;
    if (missing()) return;
    var nm = formatName(document.getElementById('name-input').value);
    if (!nm) { document.getElementById('name-warning').classList.add('show'); document.getElementById('name-strip').classList.add('invalid'); document.getElementById('name-input').focus(); return; }
    var m = M(), t = state.timeOff, days = datesOf(t.days);
    var payload = {
      title: m.title.trim(), where: 'discord', attendees: m.attendees.slice(), followFrom: m.followFrom || '',
      tasks: m.links.filter(Boolean).map(function (l) { return { id: l.id, name: l.name }; }).slice(0, 12),
      items: m.agenda.map(function (a, i) { var L = m.links[i]; return { id: 'i' + i + Math.random().toString(36).slice(2, 6), title: (L ? L.name : (a || '').trim()), taskId: L ? L.id : '', min: parseInt(m.mins[i], 10) || 5 }; }).filter(function (x) { return x.title; }),
      goal: m.goal.trim(),
      agendaMin: m.agenda.map(function (a, i) { return (a || '').trim() || m.links[i] ? (parseInt(m.mins[i], 10) || 0) : -1; }).filter(function (x) { return x >= 0; }),
      agenda: m.agenda.map(function (a, i) { return m.links[i] ? m.links[i].name : (a || '').trim(); }).filter(Boolean), notes: (state.notes || '').trim(),
      days: days, from: t.from, to: t.to
    };
    payload.when = whenText(payload);
    booking = true; lockSubmitButtons(); haptic(20);
    var go = api().bookMeeting ? api().bookMeeting(payload) : Promise.reject(new Error('The Tasks panel is still loading.'));
    go.then(function () {
      booking = false;
      lastSubmitDate = new Date();
      var who = payload.attendees.map(function (e) { return first(nameOfEmail(e)); }).join(', ');
      state.meeting = blankMeeting(); state.timeOff = blankTime(); state.notes = '';
      showSuccess();
      var ti = document.getElementById('success-title'), ms = document.getElementById('success-msg');
      if (ti) ti.textContent = 'Meeting booked';
      if (ms) ms.textContent = payload.title + ' · ' + payload.when + '. ' + (who ? who + ' can see it now.' : '');
    }).catch(function (err) {
      booking = false;
      var sb = document.getElementById('submit-btn'); if (sb) { sb.disabled = false; sb.classList.remove('is-submitting'); }
      isSubmitting = false; updateSubmitState();
      var hint = document.getElementById('progress-hint');
      if (hint) hint.innerHTML = '<span style="color:#FF6B9D">Not booked: ' + esc(String((err && (err.code || err.message)) || err)) + '</span>';
    });
  }

  // ---- wiring into the log page ------------------------------------------------------------------------------
  var _cur = selectCurrentTime, _toggleDay = toggleTimeOffDay;
  selectCurrentTime = function () {
    if (!meetMode) return _cur();
    var sl = soonestSlot(); if (!sl) return;
    state.timeOff.lockedToNow = false; state.timeOff.days = [sl.day];
    state.timeOff.from = minutesToHHMM(sl.from); state.timeOff.to = minutesToHHMM(sl.to); state.timeOff.durationHours = (sl.to - sl.from) / 60;
    renderForm(); growAll(); changed();
  };
  toggleTimeOffDay = function (idx) {
    if (meetMode && idx < new Date().getDay()) {   // no meetings in the past
      var c = document.querySelectorAll('.timeoff-day')[idx]; if (c) { c.classList.remove('meet-shake'); void c.offsetWidth; c.classList.add('meet-shake'); }
      return;
    }
    if (meetMode) {   // one day per meeting: picking a day replaces the last one
      if (state.timeOff.days.length === 1 && state.timeOff.days[0] === idx) return;
      state.timeOff.days = [];
    }
    _toggleDay(idx); if (meetMode) changed();
  };
  var _tile = buildTimeoffTileHtml;
  buildTimeoffTileHtml = function (field) { var h = _tile(field); return meetMode ? h.replace(/OFF FROM/g, 'STARTS').replace(/>UNTIL</g, '>ENDS<') : h; };
  var NOTES_PH = '';
  var _setMode = setMode, _renderLogoff = renderLogoff, _getDone = getDoneCount, _updateSubmit = updateSubmitState,
      _submit = submit, _summary = updateTimeOffSummary, _needsConfirm = timeoffNeedsConfirm, _reset = doResetPage, _empty = isPageEmpty;
  setMode = function (m) {
    if (m === 'meet') { enter(); return; }
    leave(); _setMode(m); paint();
  };
  function roomHTML() {
    return '<div id="obx-room" class="inline" data-id="' + esc(roomId) + '">' +
      '<div class="question-card rm-q rm-q-live" style="--q-color:' + Q1 + '">' +
        '<div class="q-header-block" style="background:' + Q1 + '"><div class="num">1</div><i class="ti ti-broadcast q-icon" aria-hidden="true"></i><div class="title">Live</div></div>' +
        '<div class="q-content active"><div id="rm-head" class="rm-head-in"></div><div id="rm-banner" class="rm-banner" hidden></div><div id="rm-tl" class="rm-tl"></div></div></div>' +
      '<div class="question-card rm-q" style="--q-color:' + Q2 + '">' +
        '<div class="q-header-block" style="background:' + Q2 + '"><div class="num">2</div><i class="ti ti-gavel q-icon" aria-hidden="true"></i><div class="title">Decide</div></div>' +
        '<div class="q-content active"><div id="rm-main" class="rm-main"></div></div></div>' +
      '<div class="question-card rm-q" style="--q-color:#8C9EFF">' +
        '<div class="q-header-block" style="background:#8C9EFF"><div class="num">3</div><i class="ti ti-file-text q-icon" aria-hidden="true"></i><div class="title">Task</div></div>' +
        '<div class="q-content active"><aside id="rm-side" class="rm-side"></aside></div></div>' +
      '<div class="question-card rm-q rm-q-live" id="rm-tr" style="--q-color:#FF4483">' +
        '<div class="q-header-block" style="background:#FF4483"><div class="num">4</div><i class="ti ti-microphone q-icon" aria-hidden="true"></i><div class="title">Transcript</div></div>' +
        '<div class="q-content active"><div id="rm-tr-top" class="rm-tr-top"></div><div id="rm-tr-note"></div>' +
        '<div class="rm-feed-wrap"><div id="rm-feed" class="rm-feed"></div><button type="button" id="rm-jump" class="rm-jump" data-a="trlive" hidden><i class="ti ti-arrow-down"></i>Jump to live</button></div></div></div>' +
      '</div>';
  }
  renderLogoff = function () { return meetMode ? (roomId ? roomHTML() : renderWhen(_renderLogoff()) + renderInfo()) : _renderLogoff(); };
  getDoneCount = function () { return meetMode && roomId ? 0 : meetMode ? (timeComplete() ? 1 : 0) + (meetingComplete() ? 1 : 0) : _getDone(); };
  timeoffNeedsConfirm = function () { return meetMode ? false : _needsConfirm(); };
  updateTimeOffSummary = function () { if (meetMode && roomId) { if (api().paintRoom) api().paintRoom(); return; } return meetMode ? meetSummary() : _summary(); };
  updateSubmitState = function () {
    _updateSubmit();
    if (!meetMode) return;
    var btn = document.getElementById('submit-btn');
    if (btn && btn.classList.contains('ready')) { btn.classList.remove('mode-off-ready'); btn.classList.add('mode-meet-ready'); setSubmitLabel('Book meeting', 'ti-calendar-plus'); }
  };
  submit = function (forYesterday) { if (meetMode && roomId) return; if (meetMode) { book(); return; } return _submit(forYesterday); };
  isPageEmpty = function () {
    if (!meetMode) return _empty();
    var m = M(), t = state.timeOff;
    return !t.days.length && !t.from && !m.title.trim() && !m.attendees.length && !m.agenda.some(function (a, i) { return (a || '').trim() || m.links[i]; }) && !(state.notes || '').trim();
  };
  doResetPage = function () {
    if (!meetMode) return _reset();
    state.timeOff = blankTime(); state.meeting = blankMeeting(); state.notes = '';
    renderForm(); var ni = document.getElementById('notes-input'); if (ni) ni.value = '';
    updateSubmitState();
  };
  // Drafts keep the time off answers and the meeting answers apart, and remember you were on the Meeting page.
  saveDraft = function () {
    clearTimeout(_draftT);
    _draftT = setTimeout(function () {
      try {
        var nameEl = document.getElementById('name-input');
        var snap = JSON.parse(JSON.stringify(state));
        if (meetMode) { snap.meetTime = snap.timeOff; snap.timeOff = snap._offTime || blankTime(); }
        delete snap._offTime;
        if (snap.attachment && snap.attachment.data) snap.attachment.data = null;
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ state: snap, mode: meetMode ? 'meet' : mode, name: nameEl ? nameEl.value : '', ts: Date.now() }));
      } catch (e) {}
    }, 400);
  };

  // The Meeting button sits between Time Off and Log Out.
  function addButton() {
    if (document.getElementById('btn-meet')) return;
    var off = document.getElementById('btn-off'); if (!off) return;
    var b = document.createElement('button');
    b.className = 'mode-btn mode-btn-meet mode-btn-small'; b.id = 'btn-meet'; b.type = 'button';
    b.innerHTML = '<i class="ti ti-calendar-event" aria-hidden="true"></i>\n      Meeting';
    b.addEventListener('click', function () { setMode('meet'); });
    off.parentNode.insertBefore(b, off.nextSibling);
  }
  addButton();
  window.OBXMeetingsChanged = function () { if (meetMode && roomId) { if (api().paintRoom) api().paintRoom(); } else if (meetMode) meetSummary(); renderOutcomes(); };
  setInterval(function () { paintBadge(); }, 60000);
  // Came back to an unfinished meeting: open the Meeting page again.
  try { var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d && d.mode === 'meet' && !_submitted) setTimeout(function () { setMode('meet'); }, 0); } catch (e) {}
})();
