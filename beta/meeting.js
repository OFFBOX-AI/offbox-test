// OFF BOX daily log: MEETING page (BETA).
// A fourth page next to Log In, Time Off and Log Out. Question 1 reuses the Time Off "when" card (days, shift bar,
// from / until / duration). Question 2 is the meeting itself: title, who, where, agenda, linked tasks.
// Internally the page runs as the Time Off page with its own copy of the time picker, so every time tool works
// the same; the time off draft is kept aside and comes back when you leave.
(function () {
  'use strict';
  var meetMode = false;
  var Q1 = '#43D9FF', Q2 = '#FFB800';
  var WHERE = [
    { k: 'discord', label: 'Discord', icon: 'brand-discord' },
    { k: 'meet', label: 'Google Meet', icon: 'video' },
    { k: 'office', label: 'In person', icon: 'building' },
    { k: 'phone', label: 'Phone call', icon: 'phone' }
  ];
  function blankTime() { return { days: [], from: '', to: '', durationHours: 1, _previousRange: null, _userCleared: false, lockedToNow: false }; }
  function blankMeeting() { return { title: '', attendees: [], where: '', agenda: [''], tasks: [] }; }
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
    return !!(m.title || '').trim() && m.attendees.length > 0 && !!m.where && m.agenda.some(function (a) { return (a || '').trim(); });
  }
  function timeComplete() { return state.timeOff.days.length > 0 && !!state.timeOff.from && !!state.timeOff.to; }

  // ---- entering and leaving the page ---------------------------------------------------------------
  function enter() {
    if (!meetMode) {
      state._offTime = state.timeOff;
      state.timeOff = state.meetTime || blankTime();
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
    updateTimeOffSummary(); updateSubmitState();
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
      .replace(/data-tip="Pick the days[^"]*"/, 'data-tip="Pick the day, then drag the bar to set the start and end. Everyone you invite sees it before it starts, no surprise calls."');
  }
  function whoHTML() {
    var m = M(), mine = me();
    var list = people().filter(function (p) { return p.email !== mine; });
    if (!list.length) return '<div class="meet-empty-note"><i class="ti ti-lock"></i>Sign in to the Tasks panel to pick people.</div>';
    return '<div class="meet-people">' + list.map(function (p) {
      var on = m.attendees.indexOf(p.email) >= 0;
      return '<button type="button" class="meet-person' + (on ? ' selected' : '') + '" data-email="' + esc(p.email) + '">' +
        '<span class="meet-av">' + avatar(p.email) + '</span><span class="meet-pn">' + esc(first(p.name)) + '</span>' +
        '<i class="ti ti-check meet-tick"></i></button>';
    }).join('') + '</div>';
  }
  function whereHTML() {
    var m = M();
    return '<div class="meet-where">' + WHERE.map(function (w) {
      return '<button type="button" class="meet-where-tile' + (m.where === w.k ? ' selected' : '') + '" data-where="' + w.k + '">' +
        '<i class="ti ti-' + w.icon + '"></i><span>' + w.label + '</span></button>';
    }).join('') + '</div>';
  }
  function agendaHTML() {
    var m = M();
    return '<div class="meet-agenda" id="meet-agenda">' + m.agenda.map(function (a, i) {
      return '<div class="meet-point" data-i="' + i + '"><span class="meet-point-n">' + (i + 1) + '</span>' +
        '<input type="text" class="meet-point-in" data-i="' + i + '" maxlength="140" placeholder="' + (i === 0 ? 'First thing to decide or discuss' : 'Next point') + '" value="' + esc(a) + '" enterkeyhint="next">' +
        (m.agenda.length > 1 ? '<button type="button" class="meet-point-x" data-i="' + i + '" title="Remove"><i class="ti ti-x"></i></button>' : '') + '</div>';
    }).join('') + '<button type="button" class="meet-add" id="meet-add-point"><i class="ti ti-plus"></i>Add a point</button></div>';
  }
  function tasksHTML() {
    var m = M();
    return '<div class="meet-tasks" id="meet-tasks">' + m.tasks.map(function (t) {
      return '<span class="meet-task"><i class="ti ti-file-text"></i><span>' + esc(t.name) + '</span><button type="button" class="meet-task-x" data-id="' + esc(t.id) + '" title="Unlink"><i class="ti ti-x"></i></button></span>';
    }).join('') + '<button type="button" class="meet-add" id="meet-link-task"><i class="ti ti-link"></i>Link a task</button></div>';
  }
  function renderInfo() {
    var m = M(), done = meetingComplete();
    return '<div class="question-card' + (done ? ' done' : '') + '" id="card-meetinfo" style="--q-color:' + Q2 + '">' +
      '<div class="q-header-block" style="background:' + Q2 + '">' +
        '<div class="num">2</div><i class="ti ti-list-details q-icon" aria-hidden="true"></i><div class="title">Info</div>' +
        '<div class="q-actions-solo"><button type="button" class="icon-sq-btn q-info-btn" data-tip="No agenda, no meeting. Say what it is, who needs to be there, where, and the points to get through. Link the tasks it is about." aria-label="What this is for"><i class="ti ti-info-circle"></i></button></div>' +
      '</div>' +
      '<div class="q-content active' + (done ? ' done' : '') + '">' +
        '<div class="q-prompt">What is it about?</div>' +
        '<input type="text" class="meet-title" id="meet-title" maxlength="90" placeholder="Meeting title, e.g. Publisher deck review" value="' + esc(m.title) + '">' +
        '<div class="meet-label">Who needs to be there</div>' + whoHTML() +
        '<div class="meet-label">Where</div>' + whereHTML() +
        '<div class="meet-label">Agenda</div>' + agendaHTML() +
        '<div class="meet-label">Linked tasks <span>optional</span></div>' + tasksHTML() +
      '</div></div>';
  }
  function repaintInfo(focusSel) {
    var old = document.getElementById('card-meetinfo'); if (!old) return;
    var tmp = document.createElement('div'); tmp.innerHTML = renderInfo();
    old.replaceWith(tmp.firstChild);
    if (focusSel) { var f = document.querySelector(focusSel); if (f) { f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} } }
    changed();
  }
  function changed() {
    var c = document.getElementById('card-meetinfo'), done = meetingComplete();
    if (c) { c.classList.toggle('done', done); var q = c.querySelector('.q-content'); if (q) q.classList.toggle('done', done); }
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
    var w = function (k) { var x = WHERE.find(function (y) { return y.k === k; }); return x || { label: k, icon: 'calendar' }; };
    return '<div class="meet-booked"><div class="meet-booked-h"><i class="ti ti-calendar-check"></i>Booked<span>' + list.length + '</span></div>' +
      list.slice(0, 8).map(function (m) {
        var wh = w(m.where);
        return '<div class="meet-booked-r"><div class="meet-booked-t"><b>' + esc(m.title) + '</b><small>' + esc(whenText(m)) + '</small></div>' +
          '<span class="meet-booked-w" title="' + esc(wh.label) + '"><i class="ti ti-' + wh.icon + '"></i></span>' +
          '<span class="meet-booked-av">' + [m.by].concat(m.attendees || []).filter(function (e, i, a) { return e && a.indexOf(e) === i; }).slice(0, 5).map(avatar).join('') + '</span>' +
          (m.by === me() ? '<button type="button" class="meet-cancel" data-id="' + esc(m.id) + '" title="Cancel this meeting (double-click)"><i class="ti ti-x"></i></button>' : '') + '</div>';
      }).join('') + '</div>';
  }
  function meetSummary() {
    var body = document.getElementById('timeoff-summary-body'); if (!body) return;
    var m = M(), t = state.timeOff;
    var parts = [];
    if (t.days.length) {
      var days = t.days.slice().sort(function (a, b) { return a - b; }).map(function (i) { var s = TIME_OFF_DAYS[i]; return colorizeDay(i, s.charAt(0) + s.slice(1).toLowerCase() + '-' + getThisWeekDateLabel(i)); }).join(', ');
      parts.push('<b class="meet-sum-title">' + (m.title.trim() ? esc(m.title.trim()) : '<span class="meet-dim">Untitled meeting</span>') + '</b> on ' + days +
        (t.from && t.to ? ' from ' + colorizeTime(t.from) + ' to ' + colorizeTime(t.to) : '') + '.');
    }
    if (m.where) { var w = WHERE.find(function (x) { return x.k === m.where; }); parts.push('Where: <strong style="color:' + Q2 + '"><i class="ti ti-' + w.icon + '"></i> ' + w.label + '</strong>.'); }
    if (m.attendees.length) parts.push('With <span class="meet-sum-people">' + m.attendees.map(function (e) { return '<span class="meet-sum-p">' + avatar(e) + esc(first(nameOfEmail(e))) + '</span>'; }).join('') + '</span>');
    var pts = m.agenda.filter(function (a) { return (a || '').trim(); });
    var html = '';
    if (!parts.length && !pts.length) html = '<div class="timeoff-empty"><i class="ti ti-arrow-up"></i><span>Your meeting summary will appear here as you fill in the questions above.</span></div>';
    else {
      html = '<div class="meet-sum">' + parts.map(function (p) { return '<p>' + p + '</p>'; }).join('') +
        (pts.length ? '<ol class="meet-sum-agenda">' + pts.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ol>' : '') +
        (m.tasks.length ? '<div class="meet-sum-tasks">' + m.tasks.map(function (x) { return '<span class="meet-task"><i class="ti ti-file-text"></i><span>' + esc(x.name) + '</span></span>'; }).join('') + '</div>' : '') + '</div>';
    }
    body.innerHTML = html + bookedHTML();
  }

  // ---- linking a task: a small search over the open tasks -------------------------------------------------
  function openTaskPicker(anchor) {
    var old = document.getElementById('meet-picker'); if (old) { old.remove(); return; }
    var all = []; try { all = (api().tasks && api().tasks()) || []; } catch (e) {}
    var pk = document.createElement('div'); pk.id = 'meet-picker';
    pk.innerHTML = '<input type="text" placeholder="Search tasks" maxlength="60"><div class="meet-pk-list"></div>';
    document.body.appendChild(pk);
    var r = anchor.getBoundingClientRect();
    pk.style.left = Math.min(r.left, window.innerWidth - 340) + 'px'; pk.style.top = (r.bottom + 6) + 'px';
    var inp = pk.querySelector('input'), lst = pk.querySelector('.meet-pk-list');
    function draw() {
      var q = inp.value.trim().toLowerCase(), have = M().tasks.map(function (t) { return t.id; });
      var hits = all.filter(function (t) { return have.indexOf(t.id) < 0 && (!q || t.name.toLowerCase().indexOf(q) >= 0 || t.where.toLowerCase().indexOf(q) >= 0); }).slice(0, 30);
      lst.innerHTML = hits.length ? hits.map(function (t) { return '<button type="button" data-id="' + esc(t.id) + '"><i class="ti ti-file-text"></i><span>' + esc(t.name) + '</span><small>' + esc(t.where) + '</small></button>'; }).join('')
        : '<div class="meet-pk-none">' + (all.length ? 'No match' : 'Sign in to the Tasks panel to link tasks') + '</div>';
    }
    draw(); inp.focus();
    inp.addEventListener('input', draw);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') pk.remove(); if (e.key === 'Enter') { var b = lst.querySelector('button'); if (b) b.click(); } });
    lst.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-id]'); if (!b) return;
      var t = all.find(function (x) { return x.id === b.dataset.id; }); if (!t) return;
      M().tasks.push({ id: t.id, name: t.name }); pk.remove(); repaintInfo();
    });
    setTimeout(function () { document.addEventListener('pointerdown', function off(e) { if (!e.target.closest('#meet-picker, #meet-link-task')) { pk.remove(); document.removeEventListener('pointerdown', off, true); } }, true); }, 0);
  }

  // ---- events on question 2 (delegated, the card is redrawn often) -------------------------------------------
  document.addEventListener('click', function (e) {
    if (!meetMode || !e.target.closest) return;
    var m = M(), b;
    if ((b = e.target.closest('.meet-person'))) { var em = b.dataset.email, i = m.attendees.indexOf(em); if (i >= 0) m.attendees.splice(i, 1); else m.attendees.push(em); repaintInfo(); haptic(8); return; }
    if ((b = e.target.closest('.meet-where-tile'))) { m.where = m.where === b.dataset.where ? '' : b.dataset.where; repaintInfo(); haptic(8); return; }
    if (e.target.closest('#meet-add-point')) { if (m.agenda.length >= 12) return; m.agenda.push(''); repaintInfo('.meet-point-in[data-i="' + (m.agenda.length - 1) + '"]'); return; }
    if ((b = e.target.closest('.meet-point-x'))) { m.agenda.splice(Number(b.dataset.i), 1); repaintInfo(); return; }
    if ((b = e.target.closest('.meet-task-x'))) { m.tasks = m.tasks.filter(function (t) { return t.id !== b.dataset.id; }); repaintInfo(); return; }
    if ((b = e.target.closest('#meet-link-task'))) { openTaskPicker(b); return; }
    if ((b = e.target.closest('.meet-cancel'))) {   // first click arms, second click cancels
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.innerHTML = 'Cancel?'; setTimeout(function () { if (b.isConnected) { b.classList.remove('armed'); b.innerHTML = '<i class="ti ti-x"></i>'; } }, 2500); return; }
      b.disabled = true; api().cancelMeeting(b.dataset.id).catch(function (err) { b.disabled = false; b.textContent = 'Failed'; console.warn(err); });
    }
  });
  document.addEventListener('input', function (e) {
    if (!meetMode) return;
    var m = M(), el = e.target;
    if (el.id === 'meet-title') { m.title = el.value; changed(); }
    else if (el.classList && el.classList.contains('meet-point-in')) { m.agenda[Number(el.dataset.i)] = el.value; changed(); }
  });
  document.addEventListener('keydown', function (e) {
    if (!meetMode || !e.target.classList || !e.target.classList.contains('meet-point-in') || e.key !== 'Enter') return;
    e.preventDefault();
    var m = M(), i = Number(e.target.dataset.i);
    if (!(e.target.value || '').trim()) return;
    if (i === m.agenda.length - 1 && m.agenda.length < 12) { m.agenda.push(''); repaintInfo('.meet-point-in[data-i="' + (i + 1) + '"]'); }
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
      title: m.title.trim(), where: m.where, attendees: m.attendees.slice(), tasks: m.tasks.slice(0, 10),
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
    return !t.days.length && !t.from && !m.title.trim() && !m.attendees.length && !m.where && !m.agenda.some(function (a) { return (a || '').trim(); }) && !m.tasks.length && !(state.notes || '').trim();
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
