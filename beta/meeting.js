// OFF BOX daily log: MEETING page (BETA).
// A fourth page next to Log In, Time Off and Log Out. Question 1 reuses the Time Off "when" card (days, shift bar,
// from / until / duration). Question 2 is the meeting itself: title, who, where, agenda, linked tasks.
// Internally the page runs as the Time Off page with its own copy of the time picker, so every time tool works
// the same; the time off draft is kept aside and comes back when you leave.
(function () {
  'use strict';
  var meetMode = false;
  var Q1 = '#43D9FF', Q2 = '#FFB800';
  function blankTime() { return { days: [], from: '', to: '', durationHours: 1, _previousRange: null, _userCleared: false, lockedToNow: false }; }
  function blankMeeting() { return { title: '', attendees: [], agenda: [''], tasks: [] }; }
  function M() { if (!state.meeting) state.meeting = blankMeeting(); if (!Array.isArray(state.meeting.agenda) || !state.meeting.agenda.length) state.meeting.agenda = ['']; return state.meeting; }
  function api() { return window.OBXTasks || {}; }
  function esc(s) { return escapeHtml(String(s == null ? '' : s)); }
  function me() { try { return (api().me && api().me()) || ''; } catch (e) { return ''; } }
  function people() { try { return (api().people && api().people()) || []; } catch (e) { return []; } }
  function avatar(email) { try { return api().avatar ? api().avatar(email) : ''; } catch (e) { return ''; } }
  function nameOfEmail(email) { var p = people().find(function (x) { return x.email === email; }); return p ? p.name : email.split('@')[0]; }
  function first(n) { return String(n || '').split(/\s+/)[0]; }

  function meetingComplete() {
    var m = M();
    return !!(m.title || '').trim() && m.attendees.length > 0 && m.agenda.some(function (a) { return (a || '').trim(); });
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
    return { day: day, from: m, to: Math.min(m + 60, we) };
  }

  // ---- entering and leaving the page ---------------------------------------------------------------
  function enter() {
    if (!meetMode) {
      state._offTime = state.timeOff;
      state.timeOff = state.meetTime || blankTime();
      if (!state.timeOff.days.length || state.timeOff.days.some(function (i) { return i < new Date().getDay(); })) state.timeOff.days = [new Date().getDay()];   // today by default
      if (state.timeOff.days.length > 1) state.timeOff.days = [state.timeOff.days[0]];
      meetMode = true;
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
    meetMode = false;
    document.body.classList.remove('mode-meet');
    var st = document.querySelector('#timeoff-section .timeoff-section-title'); if (st) st.textContent = 'Time Off Summary';
    var ni = document.getElementById('notes-input'); if (ni && NOTES_PH) ni.placeholder = NOTES_PH;
    var si = document.querySelector('#timeoff-section .timeoff-section-num i'); if (si) si.className = 'ti ti-clipboard-check';
  }
  function paint() {
    var bo = document.getElementById('btn-off'), bm = document.getElementById('btn-meet');
    if (bm) bm.className = 'mode-btn mode-btn-meet mode-btn-small' + (meetMode ? ' active-meet' : '');
    if (meetMode && bo) bo.className = 'mode-btn mode-btn-off mode-btn-small';
    if (!meetMode) return;
    var g = document.getElementById('greeting-sub'); if (g) g.textContent = 'Book it properly: a time, the people, and what you will talk about.';
    var nt = document.getElementById('notes-title'); if (nt) nt.textContent = 'Optional Meeting Notes';
    var ni = document.getElementById('notes-input'); if (ni) { if (!NOTES_PH) NOTES_PH = ni.placeholder; ni.placeholder = 'Anything people should read or prepare before the meeting.'; }
    var ns = document.getElementById('notes-section'); if (ns) ns.classList.remove('notes-mode-off');
    var st = document.querySelector('#timeoff-section .timeoff-section-title'); if (st) st.textContent = 'Meeting Summary';
    var si = document.querySelector('#timeoff-section .timeoff-section-num i'); if (si) si.className = 'ti ti-calendar-event';
    updateTimeOffSummary(); updateSubmitState(); growAll();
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
  var PH = ['e.g. Agree who owns the Steam page update', 'e.g. Set the date for the next playtest', 'e.g. Decide on the Devotion contract edits', 'e.g. Split the Gamescom follow-ups'];
  function pointHTML(a, i, n) {
    return '<div class="meet-point" data-i="' + i + '"><span class="meet-point-n">' + (i + 1) + '</span>' +
      '<textarea class="meet-point-in" rows="1" data-i="' + i + '" maxlength="300" placeholder="' + esc(PH[i % PH.length]) + '" enterkeyhint="next">' + esc(a) + '</textarea>' +
      '<button type="button" tabindex="-1" class="meet-point-x" data-i="' + i + '" title="Remove"' + (n > 1 ? '' : ' hidden') + '><i class="ti ti-x"></i></button></div>';
  }
  function agendaHTML() {
    var m = M();
    return m.agenda.map(function (a, i) { return pointHTML(a, i, m.agenda.length); }).join('');
  }
  function tasksHTML() {
    return M().tasks.map(function (t) {
      return '<span class="meet-task"><i class="ti ti-file-text"></i><span>' + esc(t.name) + '</span><button type="button" tabindex="-1" class="meet-task-x" data-id="' + esc(t.id) + '" title="Unlink"><i class="ti ti-x"></i></button></span>';
    }).join('');
  }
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
        '<div class="meet-row top"><span class="meet-label">Agenda</span><div class="meet-agenda" id="meet-agenda">' + agendaHTML() + '</div></div>' +
        '<div class="meet-row top meet-linked" id="meet-linked"' + (m.tasks.length ? '' : ' hidden') + '><span class="meet-label">Tasks</span><div class="meet-tasks" id="meet-tasks">' + tasksHTML() + '</div></div>' +
        '<div class="meet-drop-hint"><i class="ti ti-link"></i>Drop to link this task</div>' +
      '</div></div>';
  }
  // Small, local updates only: redrawing the whole card replayed its entrance animation on every click.
  function redrawAgenda(focusIdx) {
    var box = document.getElementById('meet-agenda'); if (!box) return;
    box.innerHTML = agendaHTML(); growAll();
    if (focusIdx != null) { var f = box.querySelector('.meet-point-in[data-i="' + focusIdx + '"]'); if (f) { f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} } }
    changed();
  }
  function redrawTasks() {
    var box = document.getElementById('meet-tasks'), row = document.getElementById('meet-linked'); if (!box || !row) return;
    box.innerHTML = tasksHTML(); row.hidden = !M().tasks.length;
    changed();
  }
  function linkTask(t) {
    if (!meetMode || !t || !t.id) return false;
    var m = M(); if (m.tasks.some(function (x) { return x.id === t.id; })) return false;
    if (m.tasks.length >= 10) return false;
    m.tasks.push({ id: t.id, name: t.name || '' }); redrawTasks();
    var row = document.getElementById('meet-linked'); if (row) { row.classList.remove('meet-flash'); void row.offsetWidth; row.classList.add('meet-flash'); }
    return true;
  }
  window.OBXMeeting = { active: function () { return meetMode; }, link: linkTask };
  // Agenda points wrap onto new lines and the box grows with the text.
  function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  function growAll() { document.querySelectorAll('.meet-point-in').forEach(grow); }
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
    updateTimeOffSummary(); updateSubmitState();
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
    if (!list.length) return '';
    return '<div class="meet-booked"><div class="meet-booked-h"><i class="ti ti-calendar-check"></i>Booked<span>' + list.length + '</span></div>' +
      list.slice(0, 8).map(function (m) {
        return '<div class="meet-booked-r"><div class="meet-booked-t"><b>' + esc(m.title) + '</b><small>' + esc(whenText(m)) + '</small></div>' +
          '<span class="meet-booked-w" title="Discord"><i class="ti ti-brand-discord"></i></span>' +
          '<span class="meet-booked-av">' + [m.by].concat(m.attendees || []).filter(function (e, i, a) { return e && a.indexOf(e) === i; }).slice(0, 5).map(avatar).join('') + '</span>' +
          (m.by === me() ? '<button type="button" class="meet-cancel" data-id="' + esc(m.id) + '" title="Cancel this meeting (double-click)"><i class="ti ti-x"></i></button>' : '') + '</div>';
      }).join('') + '</div>';
  }
  function meetSummary() {
    var body = document.getElementById('timeoff-summary-body'); if (!body) return;
    var w = document.getElementById('card-timeoff'), wd = timeComplete();
    if (w && w.classList.contains('done') !== wd) { w.classList.toggle('done', wd); var q2 = w.querySelector('.q-content'); if (q2) q2.classList.toggle('done', wd); }
    var m = M(), t = state.timeOff;
    var parts = [];
    if (t.days.length) {
      var days = t.days.slice().sort(function (a, b) { return a - b; }).map(function (i) { var s = TIME_OFF_DAYS[i]; return colorizeDay(i, s.charAt(0) + s.slice(1).toLowerCase() + '-' + getThisWeekDateLabel(i)); }).join(', ');
      parts.push('<b class="meet-sum-title">' + (m.title.trim() ? esc(m.title.trim()) : '<span class="meet-dim">Untitled meeting</span>') + '</b> on ' + days +
        (t.from && t.to ? ' from ' + colorizeTime(t.from) + ' to ' + colorizeTime(t.to) : '') + '.');
    }
    if (t.days.length) parts.push('On <strong style="color:#8C9EFF"><i class="ti ti-brand-discord"></i> Discord</strong>.');
    if (m.attendees.length) parts.push('With <span class="meet-sum-people">' + m.attendees.map(function (e) { return '<span class="meet-sum-p">' + avatar(e) + esc(first(nameOfEmail(e))) + '</span>'; }).join('') + '</span>');
    var pts = m.agenda.filter(function (a) { return (a || '').trim(); });
    var html = '';
    if (tooSoon()) { body.innerHTML = '<div class="timeoff-empty meet-warn"><i class="ti ti-clock-exclamation"></i><span>A meeting has to start at least 15 minutes from now. Pick a later time, or tap ASAP.</span></div>' + bookedHTML(); return; }
    if (!parts.length && !pts.length) html = '<div class="timeoff-empty"><i class="ti ti-arrow-up"></i><span>Your meeting summary will appear here as you fill in the questions above.</span></div>';
    else {
      html = '<div class="meet-sum">' + parts.map(function (p) { return '<p>' + p + '</p>'; }).join('') +
        (pts.length ? '<ol class="meet-sum-agenda">' + pts.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ol>' : '') +
        (m.tasks.length ? '<div class="meet-sum-tasks">' + m.tasks.map(function (x) { return '<span class="meet-task"><i class="ti ti-file-text"></i><span>' + esc(x.name) + '</span></span>'; }).join('') + '</div>' : '') + '</div>';
    }
    body.innerHTML = html + bookedHTML();
  }

  // ---- events on question 2 (delegated, the card is redrawn often) -------------------------------------------
  document.addEventListener('click', function (e) {
    if (!meetMode || !e.target.closest) return;
    var m = M(), b;
    if ((b = e.target.closest('.meet-person'))) { var em = b.dataset.email, i = m.attendees.indexOf(em); if (i >= 0) m.attendees.splice(i, 1); else m.attendees.push(em); b.classList.toggle('selected', i < 0); changed(); haptic(8); return; }
    if ((b = e.target.closest('.meet-point-x'))) { m.agenda.splice(Number(b.dataset.i), 1); if (!m.agenda.length) m.agenda = ['']; redrawAgenda(); return; }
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
    else if (el.classList && el.classList.contains('meet-point-in')) {
      if (/\n/.test(el.value)) el.value = el.value.replace(/\n+/g, ' ');   // one point per box: Enter starts the next point
      grow(el);
      var i = Number(el.dataset.i); m.agenda[i] = el.value;
      var box = document.getElementById('meet-agenda');
      if (i === m.agenda.length - 1 && el.value.trim() && m.agenda.length < 12 && box) {   // a fresh empty line appears below, no click needed
        m.agenda.push(''); var tmp = document.createElement('div'); tmp.innerHTML = pointHTML('', m.agenda.length - 1, m.agenda.length); box.appendChild(tmp.firstChild);
        box.querySelectorAll('.meet-point-x').forEach(function (x) { x.hidden = false; }); box.lastElementChild.querySelector('.meet-point-x').hidden = true;
      }
      changed();
    }
  });
  document.addEventListener('keydown', function (e) {   // arrow up / down walk between the agenda points
    var el = e.target;
    if (!meetMode || !el.classList || !el.classList.contains('meet-point-in') || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey) return;
    var pos = el.selectionStart, ln = lineOf(el, pos), i = Number(el.dataset.i);
    var target = e.key === 'ArrowUp' ? (ln.line <= 1 ? document.querySelector('.meet-point-in[data-i="' + (i - 1) + '"]') : null)
                                      : (ln.line >= ln.lines ? document.querySelector('.meet-point-in[data-i="' + (i + 1) + '"]') : null);
    if (!target) return;
    e.preventDefault(); target.focus();
    var at = e.key === 'ArrowUp' ? target.value.length : Math.min(pos, target.value.length);
    try { target.setSelectionRange(at, at); } catch (x) {}
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!meetMode || !e.target.classList || !e.target.classList.contains('meet-point-in') || e.key !== 'Enter') return;
    e.preventDefault();
    var m = M(), i = Number(e.target.dataset.i);
    if (!(e.target.value || '').trim()) return;
    if (i === m.agenda.length - 1 && m.agenda.length < 12) { m.agenda.push(''); redrawAgenda(i + 1); }
    else { var n = document.querySelector('.meet-point-in[data-i="' + (i + 1) + '"]'); if (n) n.focus(); }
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
      title: m.title.trim(), where: 'discord', attendees: m.attendees.slice(), tasks: m.tasks.slice(0, 10),
      agenda: m.agenda.map(function (a) { return (a || '').trim(); }).filter(Boolean), notes: (state.notes || '').trim(),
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
  renderLogoff = function () { return meetMode ? renderWhen(_renderLogoff()) + renderInfo() : _renderLogoff(); };
  getDoneCount = function () { return meetMode ? (timeComplete() ? 1 : 0) + (meetingComplete() ? 1 : 0) : _getDone(); };
  timeoffNeedsConfirm = function () { return meetMode ? false : _needsConfirm(); };
  updateTimeOffSummary = function () { return meetMode ? meetSummary() : _summary(); };
  updateSubmitState = function () {
    _updateSubmit();
    if (!meetMode) return;
    var btn = document.getElementById('submit-btn');
    if (btn && btn.classList.contains('ready')) { btn.classList.remove('mode-off-ready'); btn.classList.add('mode-meet-ready'); setSubmitLabel('Book meeting', 'ti-calendar-plus'); }
  };
  submit = function (forYesterday) { if (meetMode) { book(); return; } return _submit(forYesterday); };
  isPageEmpty = function () {
    if (!meetMode) return _empty();
    var m = M(), t = state.timeOff;
    return !t.days.length && !t.from && !m.title.trim() && !m.attendees.length && !m.agenda.some(function (a) { return (a || '').trim(); }) && !m.tasks.length && !(state.notes || '').trim();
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
  window.OBXMeetingsChanged = function () { if (meetMode) meetSummary(); };
  // Came back to an unfinished meeting: open the Meeting page again.
  try { var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d && d.mode === 'meet' && !_submitted) setTimeout(function () { setMode('meet'); }, 0); } catch (e) {}
})();
