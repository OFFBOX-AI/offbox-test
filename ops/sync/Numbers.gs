/*
 * NUMBERS SHEET <-> OPS SITE, both ways.
 * The dashboard, KPIs, OKRs, risks and people live in two pages of the ops system. Every table there has a tab in the
 * Google Sheet linked from the KPI page. numbersTick() compares both with the last copy it agreed on and moves only what changed.
 * - changed in one place: copied to the other. Changed in both: the sheet wins, because people link their own systems there.
 * - a cell holding a formula is never overwritten. An error (#REF!, loading) is ignored, the last good value stays.
 * - a row removed in one place is removed in the other, unless many vanish at once: then they come back.
 * - History never loses a row. "Linked numbers" turns one linked cell per KPI into history, one number per week or month.
 * Cost: one Sheets request and three document reads per run. Nothing is written when nothing changed.
 */
var NB = {
  KPI: 'local_1yigwg94x0q3', PEOPLE: 'local_ibnhk5hdgus0', BASE: 'sheetbase/numbers',
  T: [
    { k: 'targets', p: 'KPI', tab: 'KPIs', first: 'kpi', need: 'target', key: ['kpi', 'for', 'by'] },
    { k: 'hist', p: 'KPI', tab: 'History', first: 'kpi', need: 'value', key: ['kpi', 'for', 'date'], keep: true },
    { k: 'okrs', p: 'KPI', tab: 'OKRs', first: 'objective', need: 'key result', key: ['objective', 'key result'], ro: ['tasks'] },
    { k: 'risks', p: 'KPI', tab: 'Risks', first: 'risk', need: 'likelihood', key: ['risk'], ro: ['task', 'fix tasks'] },
    { k: 'money', p: 'KPI', tab: 'Money expected', first: 'money', need: 'amount', key: ['money'] },
    { k: 'cuts', p: 'KPI', tab: 'Breakdowns', first: 'graph', need: 'label', key: ['graph', 'for', 'label'] },
    { k: 'people', p: 'PEOPLE', tab: 'People', first: 'name', need: 'company', key: ['name', 'company'], ro: ['tasks'] },
    { k: 'links', p: 'PEOPLE', tab: 'Connections', first: 'from', need: 'how', key: ['from', 'to'] },
    { k: 'comp', p: 'PEOPLE', tab: 'Companies', first: 'company', need: 'logo', key: ['company'] }
  ],
  LINKED: 'Linked numbers', MON: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
};

// ---- words out of a page cell, and back
function nbText(h) {
  h = String(h == null ? '' : h);
  for (var i = 0; i < 40; i++) {   // a date or money box keeps what was typed in data-w: use that, not what it shows today
    var m = /<span\b[^>]*\bdata-w="([^"]*)"[^>]*>/.exec(h); if (!m) break;
    var p = m.index + m[0].length, d = 1, re = /<(\/?)span\b[^>]*>/g, x; re.lastIndex = p;
    while (d && (x = re.exec(h))) d += x[1] ? -1 : 1;
    h = h.slice(0, m.index) + m[1] + h.slice(d ? p : re.lastIndex);
  }
  h = h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return h.replace(/[\u00a0\s]+/g, ' ').trim().replace(/^@(?=\S)/, '');
}
function nbEsc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function nbDate(s) {   // any usual way of writing a full date -> 2026-12-26
  s = String(s || '').trim(); var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), z = function (n) { return ('0' + n).slice(-2); };
  if (m) return m[1] + '-' + z(m[2]) + '-' + z(m[3]);
  m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})$/.exec(s); if (!m) return '';
  var i = NB.MON.indexOf(m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase()); return i < 0 ? '' : m[3] + '-' + z(i + 1) + '-' + z(m[1]);
}
function nbSay(d) { var a = d.split('-'); return Number(a[2]) + ' ' + NB.MON[a[1] - 1] + ' ' + a[0]; }
function nbNorm(s) {   // two cells mean the same when this is the same
  s = String(s == null ? '' : s).replace(/[\u00a0\s]+/g, ' ').trim().replace(/^@(?=\S)/, ''); var d = nbDate(s); if (d) return d;
  return /^-?[\d,]*\.?\d+$/.test(s) ? String(Number(s.replace(/,/g, ''))) : s;
}
function nbBad(s) { return /^#(REF|N\/A|VALUE|NAME|DIV|ERROR|NUM|NULL)|^Loading/i.test(String(s || '')); }
function nbSame(a, b) { return nbNorm(a) === nbNorm(b); }
function nbKey(c, T) { return T.key.map(function (k) { return nbNorm(c[k]).toLowerCase(); }).join('|'); }

// ---- reading both sides into the same shape: { heads, rows: [{ c: {column: words}, i: index, raw }] }
function nbSite(doc, T) {
  var ids = doc.order || Object.keys(doc.b || {}), out = null;
  ids.forEach(function (id) {
    var b = (doc.b || {})[id]; if (out || !b || b.k !== 'table' || !b.rj) return; var R; try { R = JSON.parse(b.rj); } catch (e) { return; }
    var h = (R[0] || []).map(function (x) { return nbText(x).toLowerCase(); }); if (h[0] !== T.first || h.indexOf(T.need) < 0) return; if (T.k === 'targets' && h.indexOf('value') >= 0) return;
    out = { id: id, heads: h, all: R, rows: [] };
    R.slice(1).forEach(function (r) { var c = {}; h.forEach(function (k, j) { c[k] = nbText(r[j]); }); if (c[h[0]]) out.rows.push({ c: c, raw: r }); });
  });
  return out;
}
function nbTab(v, T) {
  var hr = -1; for (var i = 0; i < Math.min(10, v.length); i++) if (String((v[i] || [])[0] || '').trim().toLowerCase() === T.first && (v[i] || []).length > 1) { hr = i; break; }
  if (hr < 0) return null; var h = v[hr].map(function (x) { return String(x || '').trim().toLowerCase(); }), out = { heads: h.slice(), row0: hr + 1, last: hr + 1, rows: [] };
  v.slice(hr + 1).forEach(function (r, i) {
    var c = {}; h.forEach(function (k, j) { if (k) c[k] = String(r[j] == null ? '' : r[j]).trim(); }); if (!c[h[0]]) return;
    if (T.k === 'targets' && 'direction' in c) c.target = c.target ? (c.direction || 'at least') + ' ' + c.target : '';   // the sheet keeps the number and its direction apart, so it can calculate
    out.rows.push({ c: c, r: hr + 2 + i }); out.last = hr + 2 + i;
  });
  return out;
}
// the page's column names win; the sheet's own extra columns (Pillar, Reached) are left alone
function nbCols(S, W) { return S.heads.filter(function (h) { return h && W.heads.indexOf(h) >= 0; }); }

// ---- a renamed row: gone under its old name, there under a new one, same place, mostly the same content
function nbRenames(rows, base, T, cols) {
  var have = {}, was = {}, out = []; rows.forEach(function (r) { have[nbKey(r.c, T)] = 1; }); base.forEach(function (b) { was[nbKey(b, T)] = 1; });
  rows.forEach(function (r, i) {
    var k = nbKey(r.c, T), b = base[i]; if (was[k] || !b) return; var o = nbKey(b, T); if (have[o]) return;
    var rest = cols.filter(function (c) { return T.key.indexOf(c) < 0 && (T.ro || []).indexOf(c) < 0 && (r.c[c] || b[c]); }), eq = rest.filter(function (c) { return nbSame(r.c[c], b[c]); }).length;
    if (rest.length ? eq / rest.length >= 0.5 : base.length === rows.length) out.push([o, r]);
  });
  return out;
}

// ---- the merge. Works only on plain objects, so it can be tested anywhere
function nbMerge(T, S, W, base) {
  var cols = nbCols(S, W), ro = T.ro || [], first = !base, log = [], note = [];
  base = (base || []).map(function (b) { return Object.assign({}, b); });
  var idx = function (rows) { var m = {}; rows.forEach(function (r) { var k = nbKey(r.c, T); if (!m[k]) m[k] = r; }); return m; };
  var setS = function (r, c, v) { r.c[c] = v; (r.set = r.set || {})[c] = v; }, setW = function (r, c, v) { r.c[c] = v; (r.set = r.set || {})[c] = v; };
  [[W, S, setS], [S, W, setW]].forEach(function (q) {   // names changed on one side follow on the other
    var ob = idx(q[1].rows); nbRenames(q[0].rows, base, T, cols).forEach(function (x) {
      var b = base.filter(function (y) { return nbKey(y, T) === x[0]; })[0], o = ob[x[0]]; if (!b) return;
      T.key.forEach(function (c) { if (o && cols.indexOf(c) >= 0 && !nbSame(o.c[c], x[1].c[c])) { if (q[0] === W) log.push({ n: o.c[T.first], f: c, a: o.c[c], b: x[1].c[c] }); q[2](o, c, x[1].c[c]); } b[c] = x[1].c[c]; });
    });
  });
  var bs = {}; base.forEach(function (b) { bs[nbKey(b, T)] = b; }); var sm = idx(S.rows), wm = idx(W.rows), keys = [], seen = {};
  S.rows.concat(W.rows).forEach(function (r) { var k = nbKey(r.c, T); if (!seen[k]) { seen[k] = 1; keys.push(k); } });
  var gone = function (A, B) { return Object.keys(bs).filter(function (k) { return !A[k] && B[k]; }).length; }, lim = Math.max(2, Math.floor(base.length * 0.2)), okW = gone(wm, sm) <= lim && !T.keep, okS = gone(sm, wm) <= lim && !T.keep;
  keys.forEach(function (k) {
    var s = sm[k], w = wm[k], b = bs[k];
    if (s && w) return cols.forEach(function (c) {
      var a = s.c[c], v = w.c[c]; if (nbSame(a, v)) return;
      if (nbBad(v)) return; if (ro.indexOf(c) >= 0) return setW(w, c, a);
      var fromSheet = b ? !nbSame(v, b[c]) : !a;   // no shared past yet: a filled page cell wins, an empty one takes the sheet's
      if (fromSheet) { log.push({ n: s.c[T.first], f: c, a: a, b: v }); setS(s, c, v); } else setW(w, c, a);
    });
    if (s) {
      var same = b && cols.every(function (c) { return ro.indexOf(c) >= 0 || nbSame(s.c[c], b[c]); });
      if (b && same && okW) { s.del = 1; log.push({ n: s.c[T.first], o: 'del', a: '' }); return; }
      if (b && !okW && !T.keep) note.push('kept ' + s.c[T.first]); var n = { c: {}, add: 1, set: {} }; cols.forEach(function (c) { if (s.c[c]) setW(n, c, s.c[c]); }); W.rows.push(n); return;
    }
    if (T.key.some(function (c) { return nbBad(w.c[c]); })) return;
    if (T.gone && T.gone[k]) { if (w.r) w.del = 1; return; }   // a number someone removed on purpose stays removed
    var sameW = b && cols.every(function (c) { return ro.indexOf(c) >= 0 || nbBad(w.c[c]) || nbSame(w.c[c], b[c]); });
    if (b && sameW && okS) { w.del = 1; return; }
    var m = { c: {}, add: 1, set: {} }; cols.forEach(function (c) { if (w.c[c] && !nbBad(w.c[c]) && ro.indexOf(c) < 0) setS(m, c, w.c[c]); }); S.rows.push(m); log.push({ n: w.c[T.first], o: 'add', b: w.c.value || w.c.target || '' });
  });
  var end = S.rows.filter(function (r) { return !r.del; }).map(function (r) { var o = {}; cols.forEach(function (c) { if (r.c[c]) o[c] = r.c[c]; }); return o; });
  return { cols: cols, base: end, log: first ? [] : log, note: note, site: S.rows.some(function (r) { return r.set || r.del; }), sheet: W.rows.some(function (r) { return r.set || r.del; }) };
}

// ---- one linked cell per KPI becomes history: this week's (or month's) number is updated, older ones are never touched
function nbPeriod(day, every) { if (/month/i.test(every || '')) return day.slice(0, 7); var d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.toISOString().slice(0, 10); }
function nbLinked(L, W, targets, today) {
  var ev = {}; targets.forEach(function (t) { ev[(t.c.kpi + '|' + (t.c['for'] || 'Studio')).toLowerCase()] = t.c['how often']; });
  L.rows.forEach(function (l) {
    var v = l.c.value, day = nbDate(l.c.date), id = (l.c.kpi + '|' + (l.c['for'] || 'Studio')).toLowerCase(); if (!v || nbBad(v) || nbBad(l.c.date) || !/\d/.test(v)) return;
    var H = W.rows.filter(function (r) { return (r.c.kpi + '|' + (r.c['for'] || 'Studio')).toLowerCase() === id && nbDate(r.c.date); }).sort(function (a, b) { return nbDate(a.c.date) < nbDate(b.c.date) ? -1 : 1; }), last = H[H.length - 1];
    if (!day) { if (last && nbSame(last.c.value, v)) return; day = today; } if (day > today) return; var ld = last ? nbDate(last.c.date) : ''; if (ld && (day < ld || (day === ld && nbSame(last.c.value, v)))) return;
    var by = l.c['confirmed by'] || '', who = by && !/\(sheet\)/.test(by) ? by + ' (sheet)' : by, put = function (r, o) { Object.keys(o).forEach(function (c) { if (W.heads.indexOf(c) >= 0 && !nbSame(r.c[c], o[c])) { r.c[c] = o[c]; (r.set = r.set || {})[c] = o[c]; } }); };
    if (last && /\(sheet\)/.test(last.c['confirmed by'] || '') && nbPeriod(ld, ev[id]) === nbPeriod(day, ev[id])) return put(last, { value: v, date: nbSay(day) });
    var n = { c: {}, add: 1, set: {} }; put(n, { kpi: l.c.kpi, 'for': l.c['for'] || 'Studio', value: v, date: nbSay(day), source: l.c.source || '', 'confirmed by': who }); W.rows.push(n);
  });
}

// ---- writing back
function nbA1(c, r) { var s = ''; c++; while (c) { s = String.fromCharCode(65 + (c - 1) % 26) + s; c = Math.floor((c - 1) / 26); } return s + r; }
function nbCellOut(v) { var d = nbDate(v), n = nbNorm(v); return d ? d : /^-?\d*\.?\d+$/.test(n) && String(v).replace(/[,\s]/g, '').charAt(0) !== '+' && !/^0\d/.test(String(v)) ? Number(n) : /^[=+\-@']/.test(v) ? "'" + v : v; }
function nbSheetWrites(T, W, isFormula) {
  var out = [], next = W.last;
  W.rows.forEach(function (r) {
    if (!r.set || r.del) return; var row = r.r || ++next, set = Object.assign({}, r.set);
    if (T.k === 'targets' && 'target' in set && W.heads.indexOf('direction') >= 0) { var m = /^\s*(at least|at most|under|below|max\w*)?\s*(.*)$/i.exec(set.target); set.direction = m[2] ? (/most|under|below|max/i.test(m[1] || '') ? 'at most' : 'at least') : ''; set.target = m[2]; if (!set.target) delete set.direction; }
    Object.keys(set).forEach(function (c) { var j = W.heads.indexOf(c); if (j < 0 || (r.r && isFormula(row, j))) return; out.push({ range: "'" + T.tab + "'!" + nbA1(j, row), values: [[nbCellOut(set[c])]] }); });
  });
  return out;
}
function nbSiteRows(S) {
  var used = S.rows.filter(function (r) { return r.raw && r.del; }).map(function (r) { return r.raw; });
  var R = S.all.filter(function (r) { return used.indexOf(r) < 0; });
  S.rows.forEach(function (r) {
    if (r.del || !r.set) return; if (r.raw) { Object.keys(r.set).forEach(function (c) { r.raw[S.heads.indexOf(c)] = nbEsc(r.set[c]); }); return; }
    R.push(S.heads.map(function (h) { return r.set[h] ? nbEsc(r.set[h]) : ''; }));
  });
  return JSON.stringify(R);
}

function nbApi(method, path, body) {
  var o = { method: method, muteHttpExceptions: true, contentType: 'application/json', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': CFG.PROJECT_ID } }; if (body) o.payload = JSON.stringify(body);
  var r = UF.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + path, o); if (r.getResponseCode() >= 300) throw new Error('Numbers sheet ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200)); return JSON.parse(r.getContentText() || '{}');
}
function nbTaskNames(page, S, T, names) {   // the task columns show names in the sheet; each new one is looked up once
  (T.ro || []).forEach(function (c) {
    var j = S.heads.indexOf(c); if (j < 0) return; S.rows.forEach(function (r) {
      var ids = []; String(r.raw[j] || '').replace(/data-tk="([^"]+)"|\[\[task:([\w-]+)/g, function (m, a, b) { ids.push(a || b); return m; }); if (!ids.length) return;
      r.c[c] = ids.map(function (id) { if (!names[id] && (names.__n = (names.__n || 0) + 1) <= 25) { var t = fsGet('tasks/' + id); if (t && t.name) names[id] = t.name; } return names[id] || 'Task'; }).join(', ');
    });
  });
}
function numbersTick(dry) {
  if (!dry) try { marketingTick(); } catch (e) { console.error('marketing', e); }   // the Brand page's numbers, once an hour
  var B = fsGet(NB.BASE) || {}, names = B.names || {}, D = { KPI: fsGet('docs/' + NB.KPI), PEOPLE: fsGet('docs/' + NB.PEOPLE) }, sid = ''; if (!D.KPI || !D.KPI.b) return 'no page';
  Object.keys(D.KPI.b).some(function (id) { var m = /docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/.exec(String(D.KPI.b[id].t || '')); if (m) sid = m[1]; return !!m; }); if (!sid) return 'no sheet link on the KPI page';
  var base = B.json ? JSON.parse(B.json) : {}, meta = nbApi('get', sid + '?fields=sheets.properties(sheetId,title)').sheets.map(function (s) { return s.properties; }), gid = {}; meta.forEach(function (m) { gid[m.title] = m.sheetId; });
  var L = NB.T.filter(function (T) { return T.tab in gid && D[T.p] && D[T.p].b; }), tabs = L.map(function (T) { return T.tab; }); if (NB.LINKED in gid) tabs.push(NB.LINKED);
  var q = function (opt) { return nbApi('get', sid + '/values:batchGet?valueRenderOption=' + opt + '&' + tabs.map(function (t) { return 'ranges=' + encodeURIComponent("'" + t + "'!A1:Z2000"); }).join('&')).valueRanges.map(function (x) { return x.values || []; }); };
  var V = q('FORMATTED_VALUE'), F = null, up = { KPI: {}, PEOPLE: {} }, data = [], dels = [], log = [], notes = [], today = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), tgt = null, nb = Object.assign({}, base), nN = Object.keys(names).length;
  L.forEach(function (T, i) {
    var S = nbSite(D[T.p], T), W = nbTab(V[i], T); if (!S || !W) { notes.push(T.tab + ' not found'); return; } if (T.k === 'targets') tgt = W.rows;
    nbTaskNames(D[T.p], S, T, names);
    T.gone = null; if (T.k === 'hist') { T.gone = {}; (D.KPI.gone || []).forEach(function (k) { T.gone[k] = 1; }); }
    if (T.k === 'hist' && tabs.length > L.length) { var K = nbTab(V[tabs.length - 1], { k: 'linked', first: 'kpi' }); if (K && base.hist) nbLinked(K, W, tgt || [], today); }
    var linked = W.rows.some(function (r) { return r.set; }), M = nbMerge(T, S, W, base[T.k]); notes = notes.concat(M.note); nb[T.k] = M.base;
    if (M.site) up[T.p][S.id] = nbSiteRows(S);
    if (M.sheet || linked) { if (!F) F = q('FORMULA'); data = data.concat(nbSheetWrites(T, W, function (r, j) { return /^=/.test(String(((F[i] || [])[r - 1] || [])[j] || '')); })); W.rows.filter(function (r) { return r.del && r.r; }).sort(function (a, b) { return b.r - a.r; }).forEach(function (r) { dels.push({ deleteDimension: { range: { sheetId: gid[T.tab], dimension: 'ROWS', startIndex: r.r - 1, endIndex: r.r } } }); }); }
    M.log.forEach(function (x) { log.push(Object.assign({ w: T.k }, x)); });
  });
  delete names.__n; var sum = { page: Object.keys(up.KPI).length + Object.keys(up.PEOPLE).length, sheet: data.length, removed: dels.length, log: log.length, notes: notes.slice(0, 10) }; if (dry) { sum.sample = data.slice(0, 12); return sum; }
  // the page first, and only if nobody saved it meanwhile: otherwise everything waits for the next run
  Object.keys(up).forEach(function (p) {
    var ids = Object.keys(up[p]); if (!ids.length) return; var b = {}; ids.forEach(function (id) { b[id] = { rj: up[p][id] }; });
    fsCommit([{ path: 'docs/' + NB[p], data: { b: b, updatedAt: new Date(), updatedBy: 'sheet' }, mask: ids.map(function (id) { return 'b.`' + id + '`.rj'; }).concat(['updatedAt', 'updatedBy']), precondition: D[p]._updateTime }]);
  });
  if (data.length) nbApi('post', sid + '/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data: data });
  if (dels.length) nbApi('post', sid + ':batchUpdate', { requests: dels });
  var js = JSON.stringify(nb); if (js !== B.json || Object.keys(names).length !== nN) fsCommit([{ path: NB.BASE, data: { json: js, names: names, at: new Date() } }]);
  if (log.length) try { nbLog(log, today); } catch (e) { console.error('numbers log', e); }
  return sum;
}
function nbLog(log, today) {   // the same change log the site writes
  var at = Date.now(), name = 'projects/' + CFG.PROJECT_ID + '/databases/(default)/documents/docs/log-' + today.slice(0, 7), up = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };
  var L = log.filter(function (x) { return x.w !== 'comp'; }).slice(0, 200).map(function (x, i) { var o = { at: at + i, by: 'sheet', w: x.w, n: String(x.n || '').slice(0, 90) }; if (x.o) o.o = x.o; else o.f = up(x.f); if (x.a) o.a = String(x.a).slice(0, 160); if (x.b) o.b = String(x.b).slice(0, 160); return o; }); if (!L.length) return;
  fsFetch('post', FS_BASE.replace('/documents', '/documents:commit'), { writes: [{ transform: { document: name, fieldTransforms: [{ fieldPath: 'L', appendMissingElements: { values: L.map(toFs) } }] }, currentDocument: { exists: true } }] });
}
function numbersTest() { var r = numbersTick(true); console.log(JSON.stringify(r)); return r; }
