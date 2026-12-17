/*
 * OFF BOX Ops Sync + Agent API
 * - Keeps the live task layer (Firebase Firestore) and Notion "OFF BOX Synced Ops Data" in step.
 *   syncTick() runs every minute: pushes panel/agent edits to Notion, then pulls Notion edits.
 * - Serves a small JSON API for each person's AI agent (doGet/doPost with a personal key).
 * Secrets live in Script Properties, never in this file:
 *   NOTION_TOKEN   Notion integration "OFFBOX Ops Sync" token
 *   AGENT_KEYS     JSON {"<sha256 of key>": "email"}
 *   PEOPLE_JSON    team list (Notion user id, email, name)
 */

var CFG = {
  PROJECT_ID: 'booming-cascade-516318-b4',
  NOTION_DB: 'dbc7e65326ef82c085fe01bebe2e821f',
  NOTION_VERSION: '2022-06-28',
  TZ: 'Asia/Riyadh',
  LOG_SHEET_ID: '1GYCxqJK8JrrkqirsZ7U2U3_bSzrjtrdirUgJOg4SBy4',
  CLOSED: ['DONE', 'APPROVED', 'Cancelled', 'Archived'],
  STATUSES: ['Backlog', 'TODO', 'ACTIVE', 'Review', 'Testing', 'Changes Requested', 'Decision Needed',
             'BLOCKED', 'Changes', 'Decision', 'Dependency', 'Waiting', 'DONE', 'APPROVED', 'Cancelled', 'Archived', 'ㅤ']
};

// Team list (Notion user id <-> email) is kept in Script Properties as PEOPLE_JSON, not in code:
// [{"id":"<notion user id>","email":"...","name":"...","alt":["other gmail"]}]
var _PEOPLE = null;
function people() { if (!_PEOPLE) _PEOPLE = JSON.parse(prop('PEOPLE_JSON') || '[]'); return _PEOPLE; }

function personById(id) { var P = people(); for (var i = 0; i < P.length; i++) if (P[i].id === id) return P[i]; return null; }
function personByEmail(email) {
  email = String(email || '').toLowerCase();
  var P = people();
  for (var i = 0; i < P.length; i++) {
    var p = P[i];
    if (p.email === email || (p.alt && p.alt.indexOf(email) >= 0)) return p;
  }
  return null;
}
function prop(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function setProp(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }
// The work day runs 9:00 to 9:00 Riyadh, so a 1 AM log-out still belongs to the day before.
function today() { return Utilities.formatDate(new Date(Date.now() - 9 * 3600 * 1000), CFG.TZ, 'yyyy-MM-dd'); }
function isClosed(status) { return CFG.CLOSED.indexOf(status) >= 0; }
function nid(id) { return String(id || '').replace(/-/g, ''); }

// =====================================================================================
// FIRESTORE (REST, as the studio account; not limited by the panel's security rules)
// =====================================================================================
var FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + CFG.PROJECT_ID + '/databases/(default)/documents';

function fsFetch(method, url, body) {
  var opts = {
    method: method,
    muteHttpExceptions: true,
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': CFG.PROJECT_ID }
  };
  if (body) opts.payload = JSON.stringify(body);
  var res = UF.fetch(url, opts);
  var code = res.getResponseCode();
  var txt = res.getContentText();
  if (code === 404) return null;
  if (code >= 300) throw new Error('Firestore ' + method + ' ' + code + ': ' + txt.slice(0, 300));
  return txt ? JSON.parse(txt) : {};
}

function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (v && v.__serverTime) return { timestampValue: new Date().toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') { var f = {}; Object.keys(v).forEach(function (k) { f[k] = toFs(v[k]); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}
function fromFs(val) {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(fromFs);
  if ('mapValue' in val) { var o = {}; var f = val.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = fromFs(f[k]); }); return o; }
  return null;
}
function docToObj(doc) {
  var o = {};
  var f = doc.fields || {};
  Object.keys(f).forEach(function (k) { o[k] = fromFs(f[k]); });
  o._id = doc.name.split('/').pop();
  o._updateTime = doc.updateTime;
  return o;
}
function fsGet(path) { var d = fsFetch('get', FS_BASE + '/' + path); return d ? docToObj(d) : null; }

// Batched writes. ops: [{path, data, mask?: [fields], precondition?: updateTime}]
function fsCommit(ops) {
  for (var i = 0; i < ops.length; i += 400) {
    var writes = ops.slice(i, i + 400).map(function (op) {
      var w = { update: { name: 'projects/' + CFG.PROJECT_ID + '/databases/(default)/documents/' + op.path, fields: {} } };
      Object.keys(op.data).forEach(function (k) { w.update.fields[k] = toFs(op.data[k]); });
      if (op.mask) w.updateMask = { fieldPaths: op.mask };
      if (op.precondition) w.currentDocument = { updateTime: op.precondition };
      return w;
    });
    fsFetch('post', FS_BASE.replace('/documents', '/documents:commit'), { writes: writes });
  }
}

function fsCommitSafe(ops) {
  try { fsCommit(ops); return; } catch (e) { if (String(e.message || e).indexOf('FAILED_PRECONDITION') < 0 && String(e.message || e).indexOf('NOT_FOUND') < 0) throw e; }
  ops.forEach(function (op) { try { fsCommit([op]); } catch (e) { var m = String(e.message || e); if (m.indexOf('FAILED_PRECONDITION') < 0 && m.indexOf('NOT_FOUND') < 0) throw e; } });
}
// The live layer uses its own ids for tasks made in the panel (local_...). Notion uses page ids.
function docIdOf(notionId, lm) { return notionId ? ((lm || getLocalMap())[notionId] || notionId) : notionId; }
function notionIdOf(docId) {
  if (!docId || /^p:/.test(docId)) return '';
  if (!/^local_/.test(docId)) return docId;
  var p = fsGet('tasks/' + docId); return (p && p.notionId) || '';
}
function fsQuery(where) {
  var q = { structuredQuery: { from: [{ collectionId: 'tasks' }], limit: 2000 } };
  if (where) q.structuredQuery.where = where;
  var res = fsFetch('post', FS_BASE + ':runQuery', q) || [];
  return res.filter(function (r) { return r.document; }).map(function (r) { return docToObj(r.document); });
}
function eq(field, value) { return { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toFs(value) } }; }

// =====================================================================================
// NOTION
// =====================================================================================
function notion(method, path, body) {
  var token = prop('NOTION_TOKEN');
  if (!token) throw new Error('NOTION_TOKEN missing in Script Properties');
  var opts = {
    method: method, muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token, 'Notion-Version': CFG.NOTION_VERSION }
  };
  if (body) opts.payload = JSON.stringify(body);
  for (var attempt = 0; attempt < 3; attempt++) {
    var res = UF.fetch('https://api.notion.com/v1/' + path, opts);
    var code = res.getResponseCode();
    if (code === 429 || code >= 500) { Utilities.sleep(1000 * (attempt + 1)); continue; }
    var json = JSON.parse(res.getContentText() || '{}');
    if (code >= 300) throw new Error('Notion ' + code + ': ' + (json.message || res.getContentText().slice(0, 200)));
    return json;
  }
  throw new Error('Notion busy, will retry next minute');
}

function plain(rich) { return (rich || []).map(function (r) { return r.plain_text || ''; }).join(''); }

// Notion page -> task fields (without hierarchy, added separately)
// Page icon as text: 'emoji:📁' or an image URL (Notion's own icons and custom emoji). Uploaded files expire, so they are skipped.
function pageIcon(ic) {
  if (!ic) return '';
  if (ic.type === 'emoji') return 'emoji:' + ic.emoji;
  if (ic.type === 'external' && ic.external) return ic.external.url || '';
  if (ic.type === 'custom_emoji' && ic.custom_emoji) return ic.custom_emoji.url || '';
  if (ic.type === 'icon' && ic.icon && ic.icon.name) return 'https://www.notion.so/icons/' + ic.icon.name + '_' + (ic.icon.color || 'gray') + '.svg';  // Notion's own icon set
  return '';
}
function pageToTask(p) {
  var pr = p.properties || {};
  var status = pr['Status'] && pr['Status'].status ? pr['Status'].status.name : '';
  var people = (pr['Assignee'] && pr['Assignee'].people) || [];
  var emails = [], names = [];
  people.forEach(function (u) { var m = personById(u.id); if (m) { emails.push(m.email); names.push(m.name); } else if (u.name) names.push(u.name); });
  var parents = (pr['Parent item'] && pr['Parent item'].relation) || [];
  var blockedBy = (pr['Blocked by'] && pr['Blocked by'].relation) || [];
  var dl = pr['Deadline'] && pr['Deadline'].date;
  var dept = (pr['Department '] && pr['Department '].multi_select) || [];
  return {
    name: plain(pr['Task Name'] && pr['Task Name'].title) || '(untitled)',
    status: status || 'ㅤ',
    open: !isClosed(status),
    priority: pr['Priority'] && pr['Priority'].select ? pr['Priority'].select.name : '',
    hours: pr['Hours Logged'] && typeof pr['Hours Logged'].number === 'number' ? pr['Hours Logged'].number : 0,
    deadline: dl ? (dl.end || dl.start || '').slice(0, 10) : '',
    assigneeEmails: emails,
    assigneeNames: names,
    parentId: parents.length ? nid(parents[0].id) : '',
    blockedByIds: blockedBy.map(function (r) { return nid(r.id); }),
    department: dept.map(function (d) { return d.name; }),
    details: plain(pr['Task details'] && pr['Task details'].rich_text).slice(0, 600),
    notionId: nid(p.id),
    icon: pageIcon(p.icon),
    notionUrl: p.url,
    notionEditedAt: p.last_edited_time,
    archived: !!p.archived || !!p.in_trash
  };
}

function queryNotion(filter) {
  var out = [], cursor = null;
  do {
    var body = { page_size: 100 };
    if (filter) body.filter = filter;
    if (cursor) body.start_cursor = cursor;
    var r = notion('post', 'databases/' + CFG.NOTION_DB + '/query', body);
    out = out.concat(r.results || []);
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return out;
}

// =====================================================================================
// SYNC
// =====================================================================================

// Every minute. A lock stops two runs overlapping.
function syncTick() {
  if (quotaOut()) return;
  var T0 = Date.now(), used = ufUsed(), minute = new Date().getMinutes();
  if (used > SYNC_STOP) return;
  if (used > SYNC_SLOW && minute % 5) return;
  // LIGHT SCHEDULE (Abdullah, 17 Dec 2026: "really light"):
  // - Notion: once a week, Friday 3 AM Riyadh (four passes in that hour so a week of changes always fits). Nothing else touches Notion.
  // - Today's log-ins: every minute only while people log in or out (Sun-Thu, 6 AM to 7 PM Riyadh); every 15 minutes otherwise, every 30 on weekends.
  var rH = Number(Utilities.formatDate(new Date(), 'Asia/Riyadh', 'H')), rD = Number(Utilities.formatDate(new Date(), 'Asia/Riyadh', 'u'));   // u: 1 Mon .. 7 Sun
  var weekend = rD === 5 || rD === 6, busy = !weekend && rH >= 6 && rH < 19;
  var notionNow = isBackupDay() && rH === 3 && minute % 15 === 0;
  if (!notionNow && minute % (busy ? 5 : weekend ? 30 : 15)) return;   // light: every 5 min in work hours, 15 min off hours, 30 min at weekends
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var pushed = 0, pulled = 0;
    if (notionNow) {
      pushed = pushDirty();
      try { pushComments(); if (minute === 15) pushComments(true); } catch (eC) { console.error('pushComments', eC); }
      pulled = pullChanged();
    }
    try { pushToday(); } catch (eT) { console.error('pushToday', eT); }
    var prE = PropertiesService.getScriptProperties();
    if (pushed || pulled || prE.getProperty('HAD_ERR') !== 'no') { setMeta({ lastTick: new Date().toISOString(), lastPushed: pushed, lastPulled: pulled, lastError: '' }); prE.setProperty('HAD_ERR', 'no'); }   // an old error is cleared on the next good run
  } catch (e) {
    console.error(e); noteQuota(e);
    try { setMeta({ lastTick: new Date().toISOString(), lastError: String(e.message || e).slice(0, 300) }); PropertiesService.getScriptProperties().setProperty('HAD_ERR', '1'); } catch (e2) {}
  } finally {
    lock.releaseLock(); ufSave();
    try { addRunMs(Date.now() - T0); } catch (eR) {}
  }
  try { var pr = PropertiesService.getScriptProperties(), hk = Utilities.formatDate(new Date(), 'Asia/Riyadh', 'yyyy-MM-dd HH');
    if (pr.getProperty('USAGE_H2') !== hk) { pr.setProperty('USAGE_H2', hk); usageTick(); } } catch (eU) { console.error('usage', eU); }   // once an hour
}

function setMeta(fields) {
  fsCommit([{ path: 'meta/sync', data: fields, mask: Object.keys(fields) }]);
}

// Full import + hierarchy rebuild. Run once at setup, then nightly.
// =====================================================================================
// USAGE: once an hour, today's use of each free limit goes to meta/usage (only Abdullah's panel reads it)
// =====================================================================================
var USAGE_PROJECT = 'booming-cascade-516318-b4';
function addRunMs(ms) {
  var pr = PropertiesService.getScriptProperties(), k = 'RUNMS_' + Utilities.formatDate(new Date(), 'Asia/Riyadh', 'yyyy-MM-dd');
  pr.setProperty(k, String((Number(pr.getProperty(k)) || 0) + ms));
}
function monitoringSum(metric, startIso, endIso) {
  var url = 'https://monitoring.googleapis.com/v3/projects/' + USAGE_PROJECT + '/timeSeries?filter=' + encodeURIComponent('metric.type="' + metric + '"') +
    '&interval.startTime=' + encodeURIComponent(startIso) + '&interval.endTime=' + encodeURIComponent(endIso) +
    '&aggregation.alignmentPeriod=3600s&aggregation.perSeriesAligner=ALIGN_SUM&aggregation.crossSeriesReducer=REDUCE_SUM';
  var r = UF.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) { var em = ''; try { em = JSON.parse(r.getContentText()).error.message; } catch (x) {} throw new Error(metric.split('/').pop() + ' ' + r.getResponseCode() + ' ' + String(em).slice(0, 70)); }
  var n = 0;
  (JSON.parse(r.getContentText()).timeSeries || []).forEach(function (ts) { (ts.points || []).forEach(function (pt) { n += Number(pt.value.int64Value || pt.value.doubleValue || 0); }); });
  return n;
}
function usageTick() {
  var now = new Date(), end = now.toISOString(), errs = [];
  // Firestore's free limits reset at midnight Pacific (11 AM Riyadh); the Realtime Database counts per month
  var dayStart = new Date(Utilities.formatDate(now, 'America/Los_Angeles', "yyyy-MM-dd'T'00:00:00") + pacificOffset(now)).toISOString();
  var monthStart = new Date(Utilities.formatDate(now, 'America/Los_Angeles', "yyyy-MM-01'T'00:00:00") + pacificOffset(now)).toISOString();
  function get(m, st) { try { return monitoringSum(m, st, end); } catch (e) { errs.push(String(e.message || e)); return -1; } }
  var data = {
    at: now, day: Utilities.formatDate(now, 'Asia/Riyadh', 'yyyy-MM-dd'),
    fsReads: get('firestore.googleapis.com/document/read_ops_count', dayStart),
    fsWrites: get('firestore.googleapis.com/document/write_ops_count', dayStart),
    fsDeletes: get('firestore.googleapis.com/document/delete_ops_count', dayStart),
    rtdbBytesMonth: get('firebasedatabase.googleapis.com/network/sent_bytes_count', monthStart),
    syncRunMs: Number(PropertiesService.getScriptProperties().getProperty('RUNMS_' + Utilities.formatDate(now, 'Asia/Riyadh', 'yyyy-MM-dd'))) || 0,
    gas: gasUsage(now, errs),
    cfReqs: (function () { try { var c = fsGet('meta/cfusage') || {}; return Number(c['d' + Utilities.formatDate(now, 'UTC', 'yyyyMMdd')]) || 0; } catch (e) { errs.push('cloudflare ' + e.message); return -1; } })(),
    err: errs.join(' | ').slice(0, 600)
  };
  fsCommit([{ path: 'meta/usage', data: data }]);
  return data;
}
// Apps Script run time for ALL of this account's scripts (sync, team log + Telegram, CEO assistant): one shared daily allowance.
// Each hour only the last hour's runs are fetched and added to today's total, so it stays one small request.
function gasUsage(now, errs) {
  var pr = PropertiesService.getScriptProperties(), day = Utilities.formatDate(now, 'Asia/Riyadh', 'yyyy-MM-dd');
  var tot = JSON.parse(pr.getProperty('GAS_' + day) || '{"trig":0,"all":0,"by":{}}');
  var since = pr.getProperty('GAS_SINCE') || new Date(now.getTime() - 3600000).toISOString(), page = '', newest = since, guard = 0;
  try {
    do {
      var url = 'https://script.googleapis.com/v1/processes?pageSize=200&userProcessFilter.startTime=' + encodeURIComponent(since) + (page ? '&pageToken=' + encodeURIComponent(page) : '');
      var r = UF.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      if (r.getResponseCode() !== 200) { var em = ''; try { em = JSON.parse(r.getContentText()).error.message; } catch (x) {} throw new Error('apps script ' + r.getResponseCode() + ' ' + String(em).slice(0, 70)); }
      var j = JSON.parse(r.getContentText());
      (j.processes || []).forEach(function (p) {
        if (!p.duration || !p.startTime || p.startTime <= since) return;
        var ms = Math.round(parseFloat(p.duration) * 1000), name = p.projectName || '?';
        if (Utilities.formatDate(new Date(p.startTime), 'Asia/Riyadh', 'yyyy-MM-dd') !== day) return;
        tot.all += ms; tot.by[name] = (tot.by[name] || 0) + ms;
        if (p.processType === 'TIME_DRIVEN') tot.trig += ms;
        if (p.startTime > newest) newest = p.startTime;
      });
      page = j.nextPageToken || '';
    } while (page && ++guard < 10);
    pr.setProperty('GAS_' + day, JSON.stringify(tot)); pr.setProperty('GAS_SINCE', newest);
  } catch (e) { errs.push(String(e.message || e)); }
  return { trigMs: tot.trig, allMs: tot.all, by: tot.by };
}

function pacificOffset(d) { var z = Utilities.formatDate(d, 'America/Los_Angeles', 'Z'); return z.slice(0, 3) + ':' + z.slice(3); }

function isBackupDay() { return Utilities.formatDate(new Date(), 'Asia/Riyadh', 'u') === '5'; }   // Friday in Riyadh

function fullReconcile() {
  if (!isBackupDay()) return;                              // the full Notion check runs on Fridays only (3 AM)
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var startedAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    var pages = queryNotion(null);
    var tasks = pages.map(pageToTask).filter(function (t) { return !t.archived; });
    var byId = {};
    tasks.forEach(function (t) { byId[t.notionId] = t; });
    tasks.forEach(function (t) { applyHierarchy(t, byId); });

    var localMap = getLocalMap();
    var existing = {}, byNotion = {};
    fsQuery(null).forEach(function (d) { existing[d._id] = d; if (d.notionId && d._id !== d.notionId) byNotion[d.notionId] = d._id; });

    var ops = [];
    tasks.forEach(function (t) {
      var docId = localMap[t.notionId] || byNotion[t.notionId] || t.notionId;   // a task made in the panel keeps its own id: never a second copy
      var cur = existing[docId];
      if (cur && cur.dirty) return;                       // a panel edit is waiting to go to Notion: it wins
      var data = guardBlock(taskDoc(t, cur), cur);
      data.parentId = docIdOf(data.parentId, localMap); data.parentId = byNotion[data.parentId] || data.parentId;
      data.objectiveId = docIdOf(data.objectiveId, localMap); data.objectiveId = byNotion[data.objectiveId] || data.objectiveId;
      // only Notion's own fields are written: everything the live layer keeps for itself (blockers, who made it, comments...) stays
      var op = { path: 'tasks/' + docId, data: data, mask: Object.keys(data) }; if (cur && cur._updateTime) op.precondition = cur._updateTime;
      ops.push(op);
    });
    fsCommitSafe(ops);
    writeObjectives(tasks);
    fsCommit([{ path: 'meta/people', data: { list: people(), updatedAt: new Date() } }]);
    setProp('LAST_PULL', startedAt);
    setMeta({ lastFull: new Date().toISOString(), taskCount: tasks.length });
    return tasks.length;
  } finally {
    lock.releaseLock();
  }
}

function applyHierarchy(t, byId) {
  var depth = 0, cur = t, guard = 0, chain = [];
  while (cur && cur.parentId && byId[cur.parentId] && guard < 10) { cur = byId[cur.parentId]; chain.push(cur); depth++; guard++; }
  t.level = depth;                                         // 0 pillar, 1 objective, 2+ task
  t.parentName = t.parentId && byId[t.parentId] ? byId[t.parentId].name : '';
  t.pillarName = chain.length ? chain[chain.length - 1].name : '';
  t.crumbs = chain.slice().reverse().map(function (c) { return c.name; });   // pillar > objective > ... > parent
  t.objectiveId = depth >= 2 ? nid(chain[chain.length - 2].notionId) : (depth === 1 ? t.notionId : '');
}

function taskDoc(t, cur) {
  var closedDay = '';
  if (!t.open) closedDay = (cur && cur.open === false && cur.closedDay) ? cur.closedDay : (t.notionEditedAt || '').slice(0, 10);
  return {
    name: t.name, status: t.status, open: t.open, priority: t.priority, deadline: t.deadline,
    assigneeEmails: t.assigneeEmails, assigneeNames: t.assigneeNames,
    parentId: t.parentId, parentName: t.parentName || '', pillarName: t.pillarName || '',
    crumbs: t.crumbs || [], icon: t.icon || '',
    objectiveId: t.objectiveId || '', level: t.level === undefined ? 2 : t.level,
    blockedByIds: t.blockedByIds, department: t.department, details: t.details,
    notionId: t.notionId, notionUrl: t.notionUrl, notionEditedAt: t.notionEditedAt,
    closedDay: closedDay,
    updatedAt: (cur && cur.updatedAt && String(cur.notionEditedAt || '') === String(t.notionEditedAt || '')) ? new Date(cur.updatedAt) : new Date(),   // a real Notion edit counts as a change, so the site and the AI see it at once
    updatedBy: (cur && cur.updatedBy) || 'notion',
    source: (cur && cur.source) || 'notion',
    dirty: false, dirtyFields: [], syncedAt: new Date(), syncError: ''
  };
}


// A blocker needs a person and a reason (the site's rule). A blocked status set straight in Notion without one is refused:
// the live status stays (or To do for a new task) and is pushed back to Notion. Block it on the site or through the AI instead.
var BLOCKED_STATUSES = ['BLOCKED', 'Review', 'Testing', 'Changes Requested', 'Decision Needed', 'Changes', 'Decision', 'Dependency', 'Waiting'];
function guardBlock(data, cur) {
  if (BLOCKED_STATUSES.indexOf(data.status) < 0) return data;
  if (cur && cur.block && cur.block.by && String(cur.block.why || '').trim()) return data;
  var back = cur && cur.status && BLOCKED_STATUSES.indexOf(cur.status) < 0 && cur.status !== 'Archived' ? cur.status : 'TODO';
  data.status = back; data.open = CFG.CLOSED.indexOf(back) < 0; if (data.open) data.closedDay = '';
  data.dirty = true; data.dirtyFields = ['status'];
  data.syncError = 'Blocked in Notion without a person and a reason: kept as ' + back + '. Block it on the site (who + why).';
  return data;
}

function writeObjectives(tasks) {
  var objectives = tasks.filter(function (t) { return t.level === 1 && t.open; })
    .map(function (t) { return { id: t.notionId, name: t.name, pillar: t.pillarName }; })
    .sort(function (a, b) { return (a.pillar + a.name).localeCompare(b.pillar + b.name); });
  fsCommit([{ path: 'meta/objectives', data: { list: objectives, updatedAt: new Date() } }]);
}

function getLocalMap() { var d = fsGet('meta/localmap'); return (d && d.map) || {}; }

// Pull pages edited in Notion since the last pull (2 minute overlap so nothing is missed).
function pullChanged() {
  var since = prop('LAST_PULL');
  if (!since) { fullReconcile(); return -1; }
  var startedAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  var pages = queryNotion({ timestamp: 'last_edited_time', last_edited_time: { on_or_after: since } });
  if (!pages.length) { setProp('LAST_PULL', startedAt); return 0; }
  var localMap = getLocalMap();
  var ops = [], count = 0;
  pages.forEach(function (p) {
    var t = pageToTask(p);
    var docId = localMap[t.notionId] || t.notionId;
    if (docId === t.notionId) { var twin = fsQuery(eq('notionId', t.notionId)).filter(function (d) { return d._id !== t.notionId; })[0]; if (twin) docId = twin._id; }   // made in the panel: same task, its own id
    var cur = fsGet('tasks/' + docId);
    if (cur && cur.dirty) return;                          // panel wins until it is pushed
    if (t.archived) { if (cur) ops.push({ path: 'tasks/' + docId, data: { open: false, status: 'Archived', archived: true }, mask: ['open', 'status', 'archived'], precondition: cur._updateTime }); return; }
    if (cur && cur.notionEditedAt === t.notionEditedAt) return;  // nothing new
    // hierarchy from the parent doc (cheap) instead of a full walk
    var parent = t.parentId ? fsGet('tasks/' + (localMap[t.parentId] || t.parentId)) : null;
    if (!parent && t.parentId) parent = fsQuery(eq('notionId', t.parentId))[0] || null;   // parent made in the panel: find it by its Notion id
    t.level = parent ? (Number(parent.level) || 0) + 1 : 0;
    t.parentName = parent ? parent.name : '';
    t.pillarName = parent ? (parent.level === 0 ? parent.name : (parent.pillarName || '')) : '';
    t.crumbs = parent ? (parent.crumbs || []).concat([parent.name]) : [];
    t.objectiveId = t.level === 1 ? t.notionId : (parent ? (parent.level === 1 ? parent._id : (parent.objectiveId || '')) : '');
    var data = guardBlock(taskDoc(t, cur), cur);
    data.parentId = parent ? parent._id : docIdOf(data.parentId, localMap); data.objectiveId = docIdOf(data.objectiveId, localMap);
    var op = { path: 'tasks/' + docId, data: data, mask: Object.keys(data) }; if (cur && cur._updateTime) op.precondition = cur._updateTime;   // a panel edit in between wins; live-only fields are kept
    ops.push(op);
    count++;
  });
  fsCommitSafe(ops);
  setProp('LAST_PULL', startedAt);
  return count;
}

// Push panel / agent edits to Notion.
function pushDirty(onlyDocId) {
  var docs = onlyDocId ? [fsGet('tasks/' + onlyDocId)].filter(Boolean) : fsQuery(eq('dirty', true));
  docs.sort(function (a, b) { return (Number(a.level) || 0) - (Number(b.level) || 0); });
  var n = 0;
  docs.forEach(function (d) {
    if (!d.dirty) return;
    try {
      var props = {};
      var fields = d.dirtyFields && d.dirtyFields.length ? d.dirtyFields : ['name', 'status'];
      var creating = !d.notionId;
      if (creating || fields.indexOf('name') >= 0) props['Task Name'] = { title: [{ text: { content: String(d.name || '').replace(/^(\s*(?:OBJ:\s*)?)([a-z\u00e0-\u00ff])/, function (m, p1, ch) { return p1 + ch.toUpperCase(); }) } }] };   // first letter always capital
      if (creating || fields.indexOf('status') >= 0) if (d.status && d.status !== 'ㅤ') props['Status'] = { status: { name: d.status } };
      if (creating || fields.indexOf('deadline') >= 0) props['Deadline'] = d.deadline ? { date: { start: d.deadline } } : { date: null };
      if (fields.indexOf('hours') >= 0) props['Hours Logged'] = { number: Math.round((Number(d.hours) || 0) * 100) / 100 };   // logged at Log Out
      if (fields.indexOf('priority') >= 0) props['Priority'] = d.priority ? { select: { name: d.priority } } : { select: null };   // cleared in the panel = cleared in Notion
      if (!creating && fields.indexOf('parent') >= 0) {   // moved in All tasks: new parent in Notion
        var mp = notionIdOf(d.parentId); if (!mp) throw new Error('Waiting for the new parent to reach Notion');
        props['Parent item'] = { relation: [{ id: mp }] };
      }
      if (!creating && fields.indexOf('assignee') >= 0) {   // hand-off from the panel: new owner first, helpers after
        var ppl = (d.assigneeEmails || []).map(personByEmail).filter(Boolean).map(function (p) { return { id: p.id }; });
        if (ppl.length) props['Assignee'] = { people: ppl };
      }
      var notionId = d.notionId, url = d.notionUrl || '', edited = '';
      if (creating) {
        if (!d.parentId) throw new Error('No parent picked; Notion tasks must sit under an objective');
        var pn = notionIdOf(d.parentId); if (!pn) throw new Error('Waiting for the parent to reach Notion');
        props['Parent item'] = { relation: [{ id: pn }] };
        var people = (d.assigneeEmails || []).map(personByEmail).filter(Boolean).map(function (p) { return { id: p.id }; });
        if (people.length) props['Assignee'] = { people: people };
        var page = notion('post', 'pages', { parent: { database_id: CFG.NOTION_DB }, properties: props });
        notionId = nid(page.id); url = page.url; edited = page.last_edited_time;
        var lm = getLocalMap(); lm[notionId] = d._id;
        fsCommit([{ path: 'meta/localmap', data: { map: lm }, mask: ['map'] }]);
      } else {
        var upd = notion('patch', 'pages/' + d.notionId, { properties: props });
        edited = upd.last_edited_time; url = upd.url;
      }
      // Clear the dirty flag only if nobody edited the doc while we were pushing.
      fsCommit([{ path: 'tasks/' + d._id,
                  data: { dirty: false, dirtyFields: [], notionId: notionId, notionUrl: url, notionEditedAt: edited, syncedAt: new Date(), syncError: '' },
                  mask: ['dirty', 'dirtyFields', 'notionId', 'notionUrl', 'notionEditedAt', 'syncedAt', 'syncError'],
                  precondition: d._updateTime }]);
      n++;
    } catch (e) {
      var msg = String(e.message || e);
      if (msg.indexOf('FAILED_PRECONDITION') >= 0) return;   // edited again meanwhile; next tick pushes the newer value
      try { fsCommit([{ path: 'tasks/' + d._id, data: { syncError: msg.slice(0, 200) }, mask: ['syncError'] }]); } catch (e2) {}
    }
  });
  return n;
}

// =====================================================================================
// TODAY (founders' log-in goals, log-outs, time off) -> meta/today, written only when it changes
// =====================================================================================
// Reads a log tab through the Sheets API with read-only access (no extra permission needed).
function sheetRows(name) {
  var url = 'https://sheets.googleapis.com/v4/spreadsheets/' + CFG.LOG_SHEET_ID + '/values/' + encodeURIComponent(name) +
            '?valueRenderOption=FORMATTED_VALUE';
  var res = UF.fetch(url, { muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': CFG.PROJECT_ID } });
  if (res.getResponseCode() >= 300) throw new Error('Sheets ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  var v = JSON.parse(res.getContentText()).values || [];
  if (v.length < 2) return [];
  var h = v[0].map(String);
  return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i] === undefined ? '' : r[i]; }); return o; });
}
// "2026-12-01", "12/1/2026" or "1/12/2026 (ar)" -> "2026-12-01"
function normDay(x) {
  x = String(x || '').trim();
  var m = x.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
  return x.slice(0, 10);
}

// The three log sheets in ONE request, and only their newest rows (the header plus the tail around the last known length).
var TAIL = { Daily_Log_In: 120, Daily_Log_Out: 120, Daily_Log_Off: 200 };
function sheetsTail(names) {
  var cache = CacheService.getScriptCache(), ranges = [], plan = [];
  names.forEach(function (n) { var L = Number(cache.get('len_' + n) || 0), a = L ? Math.max(2, L - TAIL[n]) : 2, b = L ? L + 200 : 5000;
    plan.push({ n: n, a: a }); ranges.push(n + '!1:1', n + '!A' + a + ':ZZ' + b); });
  var url = 'https://sheets.googleapis.com/v4/spreadsheets/' + CFG.LOG_SHEET_ID + '/values:batchGet?valueRenderOption=FORMATTED_VALUE&' + ranges.map(function (r) { return 'ranges=' + encodeURIComponent(r); }).join('&');
  var res = UF.fetch(url, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': CFG.PROJECT_ID } });
  if (res.getResponseCode() >= 300) throw new Error('Sheets ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  var vr = JSON.parse(res.getContentText()).valueRanges || [], out = {};
  plan.forEach(function (p, i) {
    var head = ((vr[2 * i] || {}).values || [[]])[0].map(String), rows = (vr[2 * i + 1] || {}).values || [];
    cache.put('len_' + p.n, String(p.a + rows.length - 1), 21600);
    out[p.n] = rows.map(function (r) { var o = {}; head.forEach(function (k, j) { o[k] = r[j] === undefined ? '' : r[j]; }); return o; });
  });
  return out;
}
function pushToday() {
  var t = today(), SH = sheetsTail(['Daily_Log_In', 'Daily_Log_Out', 'Daily_Log_Off']);
  function rowsFor(sheetName, dayHeader) {
    return (SH[sheetName] || []).filter(function (r) { return normDay(r[dayHeader]) === t; });
  }
  function who(row) {
    var p = row.Email ? personByEmail(row.Email) : null;
    if (p) return p;
    var first = String(row.Name || '').trim().split(/\s+/)[0].toLowerCase();
    var P = people();
    for (var i = 0; i < P.length; i++) if (P[i].name.toLowerCase() === first) return P[i];
    return null;
  }
  function hhmm(v) {
    var s = String(v || ''), m = s.match(/(\d{1,2}):(\d{2})/); if (!m) return '';
    var h = Number(m[1]); if (/pm/i.test(s) && h < 12) h += 12; if (/am/i.test(s) && h === 12) h = 0;
    return ('0' + h).slice(-2) + ':' + m[2];
  }
  var out = {};
  people().forEach(function (p) { out[p.email] = { name: p.name, goal: '', loginAt: '', blocker: '', loggedOut: false, logoutAt: '', offNow: '', off: [] }; });
  rowsFor('Daily_Log_In', 'For_Day').forEach(function (r) {
    var p = who(r); if (!p) return;
    var o = out[p.email]; o.goal = String(r.Goal || '').slice(0, 200); o.loginAt = hhmm(r.Time);
    o.blocker = String(r.Blocker).toUpperCase() === 'YES' ? String(r.Blocker_Detail || 'Blocked').slice(0, 160) : '';
  });
  rowsFor('Daily_Log_Out', 'For_Day').forEach(function (r) {
    var p = who(r); if (!p) return;
    out[p.email].loggedOut = true; out[p.email].logoutAt = hhmm(r.Time);
  });
  var nowMin = Number(Utilities.formatDate(new Date(), CFG.TZ, 'H')) * 60 + Number(Utilities.formatDate(new Date(), CFG.TZ, 'm'));
  rowsFor('Daily_Log_Off', 'Off_Date').forEach(function (r) {
    var p = who(r); if (!p) return;
    var full = String(r.Is_Full_Day).toUpperCase() === 'YES';
    var f = hhmm(r.From_Time), to = hhmm(r.To_Time);
    var fm = f ? Number(f.split(':')[0]) * 60 + Number(f.split(':')[1]) : 0, tm = to ? Number(to.split(':')[0]) * 60 + Number(to.split(':')[1]) : 24 * 60;
    if (full || (nowMin >= fm && nowMin < tm)) out[p.email].offNow = full ? 'Off today' : ('Off until ' + to);
    // Raw windows so the page can show live status and a minute-by-minute "back in" countdown.
    var reason = String(r.All_Reasons || '').split('|').map(function (x) { return x.trim(); }).filter(String).join(', ');
    if (/other/i.test(reason) && r.Other_Reason_Detail) reason = reason.replace(/Other/i, String(r.Other_Reason_Detail).slice(0, 60));
    out[p.email].off.push({ full: full, from: full ? '' : f, to: full ? '' : to, reason: reason.slice(0, 120) });
  });
  var payload = { day: t, people: out };
  var hash = sha256(JSON.stringify(payload));
  var cache = CacheService.getScriptCache();
  if (cache.get('today_hash') === hash) return;
  fsCommit([{ path: 'meta/today', data: { day: t, people: out, updatedAt: new Date() } }]);
  cache.put('today_hash', hash, 21600);
}

// =====================================================================================
// AGENT API  (each person's AI agent; read everything, add + update tasks)
// =====================================================================================
function doGet(e) { return api(e, 'GET'); }
function doPost(e) { return api(e, 'POST'); }


// ============================================================================
// DAILY BUDGET. This account also runs the team log (WRITE_LOG), which posts to Telegram.
// Google allows about 20,000 web calls a day per account. The sync counts its own calls and
// stays far below that, so the log and Telegram ALWAYS have room:
//   over SYNC_SLOW calls today: the sync runs every 5 minutes instead of every minute
//   over SYNC_STOP calls today: the sync stops until tomorrow (the log keeps working)
// ============================================================================
var SYNC_SLOW = 9000, SYNC_STOP = 12000;
var UF_COUNT = 0;
var UF = {
  fetch: function (u, o) { UF_COUNT++; return UrlFetchApp.fetch(u, o); },
  fetchAll: function (reqs) { UF_COUNT += reqs.length; return UrlFetchApp.fetchAll(reqs); }
};
function ufKey() { return 'uf_' + Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd'); }   // Google's day
function ufUsed() { return Number(CacheService.getScriptCache().get(ufKey()) || 0); }
function ufSave() {
  if (!UF_COUNT) return;
  try { var c = CacheService.getScriptCache(), k = ufKey(); c.put(k, String(Number(c.get(k) || 0) + UF_COUNT), 93600); } catch (e) {}
  UF_COUNT = 0;
}

function quotaOut() { return CacheService.getScriptCache().get('quota_out') === '1'; }
function noteQuota(err) { if (/too many times/i.test(String(err && err.message || err))) CacheService.getScriptCache().put('quota_out', '1', 1200); }
function api(e, method) { try { return api_(e, method); } finally { ufSave(); } }
function api_(e, method) {
  if (quotaOut() || ufUsed() > SYNC_STOP) return json({ ok: false, error: 'Sync paused for today to keep the team log and Telegram working. Your work is saved and goes to Notion tomorrow.' });
  var p = (e && e.parameter) || {};
  var body = {};
  if (method === 'POST' && e.postData && e.postData.contents) {
    try { body = JSON.parse(e.postData.contents); } catch (err) { body = {}; }
  }
  var args = {}; Object.keys(p).forEach(function (k) { args[k] = p[k]; }); Object.keys(body).forEach(function (k) { args[k] = body[k]; });
  var action = args.action || 'help';
  if (action === 'help') return json({ ok: true, help: HELP });
  if (action === 'setContent') { try { return json(setPageContent(args)); } catch (err) { noteQuota(err); return json({ ok: false, error: String(err.message || err) }); } }
  if (action === 'content') { try { return json(pageContent(args)); } catch (err) { noteQuota(err); return json({ ok: false, error: String(err.message || err) }); } }
  if (action === 'comments') { try { return json(pullComments(args)); } catch (err) { noteQuota(err); return json({ ok: false, error: String(err.message || err) }); } }
  if (action === 'driveStart') { try { return json(driveStart(args)); } catch (err) { noteQuota(err); return json({ ok: false, error: String(err.message || err) }); } }
  if (action === 'setDoc') { try { return json(setPageDoc(args)); } catch (err) { noteQuota(err); return json({ ok: false, error: String(err.message || err) }); } }
  var who = agentFor(args.key);
  if (!who) return json({ ok: false, error: 'Invalid or missing key' });
  if (rateLimited(who)) return json({ ok: false, error: 'Too many requests, slow down (60 per minute)' });
  try {
    if (action === 'tasks') return json({ ok: true, tasks: listTasks(args, who) });
    if (action === 'blockers') return json({ ok: true, blockers: listBlockers() });
    if (action === 'objectives') { var o = fsGet('meta/objectives'); return json({ ok: true, objectives: (o && o.list) || [] }); }
    if (action === 'status') return json({ ok: true, sync: fsGet('meta/sync') });
    if (action === 'add') return json(addTask(args, who));
    if (action === 'update') return json(updateTask(args, who));
    return json({ ok: false, error: 'Unknown action. Use action=help' });
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  }
}

var HELP = {
  about: 'OFF BOX live task layer. Changes show in the panel instantly and reach Notion within about a minute.',
  read: [
    'GET ?action=tasks&key=KEY                (open tasks, whole team)',
    'GET ?action=tasks&mine=1&key=KEY         (open tasks assigned to the key owner)',
    'GET ?action=tasks&assignee=EMAIL&key=KEY',
    'GET ?action=tasks&status=BLOCKED&key=KEY',
    'GET ?action=tasks&include_closed=1&key=KEY',
    'GET ?action=blockers&key=KEY             (BLOCKED / Decision Needed tasks + blockers from today\'s log-ins)',
    'GET ?action=objectives&key=KEY           (where new tasks can be filed: parentId values)',
    'GET ?action=status&key=KEY               (last sync time)'
  ],
  write: [
    'POST {"action":"add","key":KEY,"name":"...","parentId":"<objective or task id>","status":"TODO","deadline":"YYYY-MM-DD"}  (always assigned to your own founder)',
    'POST {"action":"update","key":KEY,"id":"<task id>","status":"ACTIVE","name":"...","deadline":"YYYY-MM-DD"}  (only tasks assigned to your founder)'
  ],
  statuses: CFG.STATUSES.filter(function (s) { return s !== 'ㅤ'; }),
  rules: 'Every task needs a parent (objective). Assignee defaults to the key owner. Every write is recorded with the agent owner.'
};

function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sha256(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2); }).join('');
}
function agentFor(key) {
  if (!key || String(key).length < 20) return null;
  var keys = JSON.parse(prop('AGENT_KEYS') || '{}');
  return keys[sha256(String(key))] || null;
}
function rateLimited(email) {
  var c = CacheService.getScriptCache(), k = 'agent_rate_' + sha256(email).slice(0, 16) + '_' + Math.floor(Date.now() / 60000);
  var n = Number(c.get(k) || '0') + 1; c.put(k, String(n), 120);
  return n > 60;
}

function slimTask(d) {
  return { id: d._id, name: d.name, status: d.status, priority: d.priority, deadline: d.deadline,
           assignees: d.assigneeEmails || [], parentId: d.parentId, parent: d.parentName, pillar: d.pillarName,
           level: d.level, blockedBy: d.blockedByIds || [], notionUrl: d.notionUrl || '', updatedBy: d.updatedBy,
           syncedToNotion: !d.dirty };
}

function listTasks(args, who) {
  var docs = String(args.include_closed) === '1' ? fsQuery(null) : fsQuery(eq('open', true));
  var assignee = args.mine ? who : (args.assignee || '').toLowerCase();
  var me = assignee ? personByEmail(assignee) : null;
  return docs.filter(function (d) {
    if (d.archived) return false;
    if (args.status && d.status !== args.status) return false;
    if (assignee) { var em = d.assigneeEmails || []; if (!(em.indexOf(assignee) >= 0 || (me && em.indexOf(me.email) >= 0))) return false; }
    return Number(d.level) >= 2 || String(args.all_levels) === '1';
  }).map(slimTask);
}

function listBlockers() {
  var tasks = fsQuery(eq('open', true)).filter(function (d) { return d.status === 'BLOCKED' || d.status === 'Decision Needed'; }).map(slimTask);
  var fromLogs = [];
  try {
    var t = today();
    sheetRows('Daily_Log_In').forEach(function (r) {
      if (normDay(r.For_Day) === t && String(r.Blocker).toUpperCase() === 'YES') fromLogs.push({ name: r.Name, blocker: r.Blocker_Detail, whoCanUnblock: r.Blocker_Unblocker });
    });
  } catch (e) { fromLogs = [{ error: 'Could not read today\'s log-ins: ' + e.message }]; }
  return { tasks: tasks, todaysLogIns: fromLogs };
}

function cleanStatus(s, fallback) { s = String(s || '').trim(); return CFG.STATUSES.indexOf(s) >= 0 && s !== 'ㅤ' ? s : fallback; }

function addTask(args, who) {
  var name = String(args.name || '').trim().slice(0, 200);
  if (!name) return { ok: false, error: 'name is required' };
  var parentId = nid(args.parentId);
  if (!parentId) return { ok: false, error: 'parentId is required (use action=objectives)' };
  var parent = fsGet('tasks/' + parentId);
  if (!parent) return { ok: false, error: 'parentId not found' };
  var parentNotionId = parent.notionId || (parent._id.indexOf('local_') === 0 ? '' : parent._id);
  if (!parentNotionId) return { ok: false, error: 'parent is not in Notion yet; try again in a minute' };
  var assignee = personByEmail(who);   // agents can only add tasks for their own founder
  var status = cleanStatus(args.status, 'TODO');
  var id = 'local_' + Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  var now = new Date();
  fsCommit([{ path: 'tasks/' + id, data: {
    name: name, status: status, open: !isClosed(status), parentId: parentNotionId,
    parentName: parent.name, pillarName: parent.level === 0 ? parent.name : (parent.pillarName || ''),
    objectiveId: parent.level === 1 ? parent._id : (parent.objectiveId || ''), level: (Number(parent.level) || 0) + 1,
    assigneeEmails: assignee ? [assignee.email] : [], assigneeNames: assignee ? [assignee.name] : [],
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(args.deadline || '')) ? args.deadline : today(),
    priority: '', closedDay: isClosed(status) ? today() : '', source: 'agent', createdBy: 'agent:' + who, createdAt: now,
    updatedAt: now, updatedBy: 'agent:' + who, dirty: true, dirtyFields: ['name', 'status', 'deadline'], notionId: null
  } }]);
  pushDirty(id);
  var d = fsGet('tasks/' + id);
  return { ok: true, task: slimTask(d), note: d.dirty ? 'Saved live; Notion will catch up within a minute' : 'Saved live and in Notion' };
}

function updateTask(args, who) {
  var id = String(args.id || '');
  var d = fsGet('tasks/' + id) || fsGet('tasks/' + nid(id));
  if (!d) return { ok: false, error: 'task not found' };
  var me = personByEmail(who), mine = me ? [me.email].concat(me.alt || []) : [who];
  if (!(d.assigneeEmails || []).length || mine.indexOf(String(d.assigneeEmails[0]).toLowerCase()) < 0) {
    return { ok: false, error: 'not your task: agents can only change tasks their founder owns (first person assigned in Notion)' };
  }
  var data = {}, fields = (d.dirtyFields || []).slice();
  if (args.name !== undefined) { var n = String(args.name).trim().slice(0, 200); if (n) { data.name = n; fields.push('name'); } }
  if (args.status !== undefined) { var s = cleanStatus(args.status, null); if (!s) return { ok: false, error: 'unknown status' }; data.status = s; data.open = !isClosed(s); data.closedDay = isClosed(s) ? today() : ''; fields.push('status'); }
  if (args.deadline !== undefined) { if (args.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(args.deadline)) return { ok: false, error: 'deadline must be YYYY-MM-DD' }; data.deadline = args.deadline || ''; fields.push('deadline'); }
  if (!Object.keys(data).length) return { ok: false, error: 'nothing to change' };
  data.updatedAt = new Date(); data.updatedBy = 'agent:' + who; data.dirty = true;
  data.dirtyFields = fields.filter(function (f, i) { return fields.indexOf(f) === i; });
  fsCommit([{ path: 'tasks/' + d._id, data: data, mask: Object.keys(data) }]);
  pushDirty(d._id);
  var after = fsGet('tasks/' + d._id);
  return { ok: true, task: slimTask(after) };
}

// =====================================================================================
// SETUP HELPERS (run from the editor)
// =====================================================================================
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncTick').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('fullReconcile').timeBased().atHour(3).everyDays(1).inTimezone(CFG.TZ).create();
  return 'triggers set';
}

// Creates one agent key per person. Keys are shown once in the log; only their hashes are stored.
function makeAgentKeys() {
  var keys = {}, out = [];
  people().forEach(function (p) {
    var k = 'obx_' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    keys[sha256(k)] = p.email;
    out.push(p.name + ' (' + p.email + '): ' + k);
  });
  setProp('AGENT_KEYS', JSON.stringify(keys));
  console.log(out.join('\n'));
  return out;
}

function selfTest() {
  var me = Session.getEffectiveUser().getEmail();
  var meta = fsGet('meta/sync');
  var r = notion('post', 'databases/' + CFG.NOTION_DB + '/query', { page_size: 1 });
  console.log('user=' + me + ' firestore=' + (meta ? 'ok' : 'empty') + ' notion=' + (r.results ? 'ok' : 'fail'));
}


// =====================================================================================
// PAGE CONTENT for the panel's task info box. The panel sends the signed-in founder's Firebase ID token;
// we check it with Google, check the founder is on the team, then read the Notion page body.
// =====================================================================================
var FIREBASE_WEB_KEY = 'AIzaSyB9pLFlNY9mu2VdnOoxX1al9IMjm5pqq_s';   // public web key, same as in the panel
function teamEmailFromToken(idToken) {
  if (!idToken) return null;
  var c = CacheService.getScriptCache(), ck = 'tok_' + sha256(String(idToken)).slice(0, 32), hit = c.get(ck);
  if (hit) return hit;
  var res = UF.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_WEB_KEY,
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  var u = (JSON.parse(res.getContentText()).users || [])[0];
  if (!u || !u.email || u.emailVerified !== true) return null;
  var email = String(u.email).toLowerCase();
  if (!personByEmail(email) && email !== 'offbox.team@gmail.com') return null;
  c.put(ck, email, 600);
  return email;
}
function richOut(rt) {
  return (rt || []).map(function (r) {
    var a = r.annotations || {};
    var o = { t: r.plain_text || '' };
    if (a.bold) o.b = 1; if (a.italic) o.i = 1; if (a.code) o.c = 1; if (a.strikethrough) o.s = 1; if (a.underline) o.u = 1;
    if (r.href) o.h = r.href;
    if (a.color && a.color !== 'default') o.col = a.color;
    if (r.type === 'mention' && r.mention && r.mention.type === 'user' && r.mention.user && r.mention.user.name) o.t = '@' + r.mention.user.name;
    if (r.type === 'mention' && r.mention && r.mention.type === 'page' && r.mention.page) o.pg = String(r.mention.page.id || '').replace(/-/g, '');
    return o;
  });
}
function blocksOut(id, depth, budget) {
  var out = [], cursor = null;
  do {
    var res = notion('get', 'blocks/' + id + '/children?page_size=100' + (cursor ? '&start_cursor=' + cursor : ''));
    (res.results || []).forEach(function (b) {
      if (budget.n-- <= 0) return;
      var v = b[b.type] || {}, o = { k: b.type, d: depth, nid: b.id };
      if (b.type === 'table') { o.w = v.table_width || 0; o.hdr = v.has_column_header ? 1 : 0; }
      if (b.type === 'table_row') o.cells = (v.cells || []).map(function (c) { return richOut(c); });
      if (v.rich_text) o.r = richOut(v.rich_text);
      if (b.type === 'to_do') o.x = v.checked ? 1 : 0;
      if (/^heading_/.test(b.type) && v.is_toggleable) o.tg = 1;
      if (b.type === 'code') o.lang = v.language || '';
      if (b.type === 'callout' && v.icon && v.icon.emoji) o.em = v.icon.emoji;
      if (b.type === 'image') o.src = (v.type === 'external' ? v.external.url : v.file && v.file.url) || '';
      if (b.type === 'bookmark' || b.type === 'embed' || b.type === 'link_preview') o.href = v.url || '';
      if (b.type === 'file' || b.type === 'pdf' || b.type === 'video' || b.type === 'audio') { o.href = (v.type === 'external' ? v.external.url : v.file && v.file.url) || ''; o.cap = (v.caption || []).map(function (r) { return r.plain_text || ''; }).join('') || v.name || ''; }
      if (b.type === 'child_page' || b.type === 'child_database') o.r = [{ t: v.title || 'Page' }];
      out.push(o);
      if (b.has_children && depth < 2 && b.type !== 'child_page' && b.type !== 'child_database' && budget.n > 0) out = out.concat(blocksOut(b.id, depth + 1, budget));
    });
    cursor = res.has_more ? res.next_cursor : null;
  } while (cursor && budget.n > 0);
  return out;
}
function pageContent(args) {
  var email = teamEmailFromToken(args.idToken);
  if (!email) return { ok: false, error: 'Not signed in' };
  var id = String(args.id || '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) return { ok: false, error: 'Missing id' };
  var c = CacheService.getScriptCache(), ck = 'pc3_' + id, hit = !args.fresh && c.get(ck);
  if (hit) return JSON.parse(hit);
  var out = { ok: true, id: id, blocks: blocksOut(id, 0, { n: 300 }), at: new Date().toISOString() };
  var str = JSON.stringify(out); if (str.length < 90000) c.put(ck, str, 60);
  return out;
}


// =====================================================================================
// WRITE PAGE CONTENT from the panel's description editor (simple text pages only).
// The panel sends markdown-ish lines; we keep the timeline ID line and the "Description" heading,
// replace everything else, and return the fresh blocks.
// =====================================================================================
var SIMPLE_BLOCKS = { paragraph: 1, heading_1: 1, heading_2: 1, heading_3: 1, bulleted_list_item: 1, numbered_list_item: 1, to_do: 1, quote: 1, divider: 1 };
function plainOf(b) { var v = b[b.type] || {}; return (v.rich_text || []).map(function (r) { return r.plain_text || ''; }).join('').trim(); }
function mdInline(s) {
  var out = [], re = /(\*\*([^*]+)\*\*|~~([^~]+)~~|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|_([^_]+)_)/g, last = 0, m;
  function push(t, ann, href) { if (!t) return; for (var i = 0; i < t.length; i += 1900) { var o = { type: 'text', text: { content: t.slice(i, i + 1900) } }; if (href) o.text.link = { url: href }; if (ann) o.annotations = ann; out.push(o); } }
  while ((m = re.exec(s))) {
    push(s.slice(last, m.index));
    if (m[2]) push(m[2], { bold: true }); else if (m[3]) push(m[3], { strikethrough: true }); else if (m[4]) push(m[4], { code: true });
    else if (m[5]) push(m[5], null, m[6]); else if (m[7]) push(m[7], { italic: true });
    last = re.lastIndex;
  }
  push(s.slice(last));
  return out;
}
function mdToBlocks(md) {
  var blocks = [];
  String(md || '').replace(/\r/g, '').split('\n').forEach(function (line) {
    var l = line.replace(/\s+$/, ''); if (!l.trim()) return;
    var m, b;
    if (/^---+$/.test(l.trim())) b = { type: 'divider', divider: {} };
    else if ((m = l.match(/^###\s+(.*)/))) b = { type: 'heading_3', heading_3: { rich_text: mdInline(m[1]) } };
    else if ((m = l.match(/^##\s+(.*)/))) b = { type: 'heading_2', heading_2: { rich_text: mdInline(m[1]) } };
    else if ((m = l.match(/^#\s+(.*)/))) b = { type: 'heading_1', heading_1: { rich_text: mdInline(m[1]) } };
    else if ((m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)/))) b = { type: 'to_do', to_do: { rich_text: mdInline(m[2]), checked: m[1].toLowerCase() === 'x' } };
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) b = { type: 'bulleted_list_item', bulleted_list_item: { rich_text: mdInline(m[1]) } };
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) b = { type: 'numbered_list_item', numbered_list_item: { rich_text: mdInline(m[1]) } };
    else if ((m = l.match(/^>\s?(.*)/))) b = { type: 'quote', quote: { rich_text: mdInline(m[1]) } };
    else b = { type: 'paragraph', paragraph: { rich_text: mdInline(l) } };
    b.object = 'block'; blocks.push(b);
  });
  return blocks;
}
function setPageContent(args) {
  var email = teamEmailFromToken(args.idToken);
  if (!email) return { ok: false, error: 'Not signed in' };
  var id = String(args.id || '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) return { ok: false, error: 'Missing id' };
  var kids = [], cursor = null;
  do { var res = notion('get', 'blocks/' + id + '/children?page_size=100' + (cursor ? '&start_cursor=' + cursor : '')); kids = kids.concat(res.results || []); cursor = res.has_more ? res.next_cursor : null; } while (cursor);
  var seen = false, drop = [];
  for (var i = 0; i < kids.length; i++) {
    var b = kids[i], txt = plainOf(b);
    if (b.type === 'paragraph' && /^OFF BOX (Timeline|Task) ID:/i.test(txt)) continue;            // keep the ID line
    if (!seen && /^heading_/.test(b.type) && /^description$/i.test(txt)) continue;                 // keep the template heading
    seen = true;
    if (!SIMPLE_BLOCKS[b.type] || b.has_children) return { ok: false, error: 'complex', detail: 'This page has ' + b.type.replace(/_/g, ' ') + ' content. Edit it in Notion.' };
    drop.push(b.id);
  }
  var tok = prop('NOTION_TOKEN'), hdr = { Authorization: 'Bearer ' + tok, 'Notion-Version': CFG.NOTION_VERSION };
  for (var j = 0; j < drop.length; j += 20) {
    UF.fetchAll(drop.slice(j, j + 20).map(function (bid) { return { url: 'https://api.notion.com/v1/blocks/' + bid, method: 'delete', headers: hdr, muteHttpExceptions: true }; }));
  }
  var blocks = mdToBlocks(args.md);
  for (var k = 0; k < blocks.length; k += 90) notion('patch', 'blocks/' + id + '/children', { children: blocks.slice(k, k + 90) });
  CacheService.getScriptCache().remove('pc_' + id);
  var out = pageContent({ idToken: args.idToken, id: id, fresh: 1 });
  out.savedBy = email;
  return out;
}


// =====================================================================================
// WRITE A WHOLE PAGE from the panel's live document (the live layer is the source; this runs in the background).
// args.blocks: [{k, t (inline markdown), x, d (depth), rows ([[cell md]]), hdr, em, lang, nid (keep this Notion block as is)}]
// Keeps the timeline ID line, the template "Description" heading and any block listed by nid (images, toggles...),
// replaces everything else, in order. One write at a time per script.
// =====================================================================================
function richIn(md) {
  var parts = String(md || '').split('\n'), out = [];
  parts.forEach(function (p, i) { out = out.concat(mdInline(p)); if (i < parts.length - 1) out.push({ type: 'text', text: { content: '\n' } }); });
  return out;
}
// rich runs from the panel ({t, b, i, u, s, c, h, col}) -> Notion rich_text
function richRuns(runs) {
  var out = [];
  (runs || []).forEach(function (x) {
    var t = String(x.t || ''); if (!t) return;
    if (x.pg) { out.push({ type: 'mention', mention: { type: 'page', page: { id: String(x.pg) } } }); return; }   // a task button in the panel = a page mention in Notion
    for (var i = 0; i < t.length; i += 1900) {
      var o = { type: 'text', text: { content: t.slice(i, i + 1900) } };
      if (x.h && /^https?:/.test(x.h)) o.text.link = { url: x.h };
      var a = {}; if (x.b) a.bold = true; if (x.i) a.italic = true; if (x.u) a.underline = true; if (x.s) a.strikethrough = true; if (x.c) a.code = true;
      if (x.col) a.color = String(x.col);
      if (Object.keys(a).length) o.annotations = a;
      out.push(o);
    }
  });
  return out;
}
function rt(b) { return b.r ? richRuns(b.r) : richIn(b.t); }
function docBlock(b) {
  var k = b.k, o;
  if (k === 'divider') o = { type: 'divider', divider: {} };
  else if (k === 'table') {
    var rows = (b.rows || []).filter(function (r) { return r && r.length; }), w = Math.max(1, rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0));
    if (!rows.length) rows = [['']];
    o = { type: 'table', table: { table_width: w, has_column_header: !!b.hdr, has_row_header: false, children: rows.map(function (r) {
      var cells = []; for (var i = 0; i < w; i++) cells.push(Array.isArray(r[i]) ? richRuns(r[i]) : richIn(r[i] || ''));
      return { object: 'block', type: 'table_row', table_row: { cells: cells } };
    }) } };
  }
  else if (k === 'file') o = { type: 'file', file: { type: 'external', external: { url: String(b.url || '') }, caption: [{ type: 'text', text: { content: String(b.name || 'File').slice(0, 1900) } }] } };
  else if (k === 'code') o = { type: 'code', code: { rich_text: [{ type: 'text', text: { content: String(b.t || '').slice(0, 1900) } }], language: b.lang || 'plain text' } };
  else if (k === 'callout') o = { type: 'callout', callout: { rich_text: rt(b), icon: { type: 'emoji', emoji: b.em || '💡' } } };
  else if (k === 'to_do') o = { type: 'to_do', to_do: { rich_text: rt(b), checked: !!b.x } };
  else if (k === 'toggle' && b.lv >= 1 && b.lv <= 3) { var hk = 'heading_' + b.lv; o = { type: hk }; o[hk] = { rich_text: rt(b), is_toggleable: true }; }
  else if (/^(paragraph|heading_1|heading_2|heading_3|bulleted_list_item|numbered_list_item|quote|toggle)$/.test(k)) { o = { type: k }; o[k] = { rich_text: rt(b) }; }
  else { o = { type: 'paragraph', paragraph: { rich_text: rt(b) } }; }
  o.object = 'block';
  return o;
}
function setPageDoc(args) {
  var email = teamEmailFromToken(args.idToken);
  if (!email) return { ok: false, error: 'Not signed in' };
  var id = String(args.id || '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) return { ok: false, error: 'Missing id' };
  var list = args.blocks || []; if (typeof list === 'string') list = JSON.parse(list);
  // the same page content sent again (a retry, another tab): already in Notion, do nothing
  var dc = CacheService.getScriptCache(), dk = 'doc_' + sha256(id + '|' + JSON.stringify(list)).slice(0, 40), dhit = dc.get(dk);
  if (dhit) return { ok: true, savedBy: email, at: dhit, same: true };
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var kids = [], cursor = null;
    do { var res = notion('get', 'blocks/' + id + '/children?page_size=100' + (cursor ? '&start_cursor=' + cursor : '')); kids = kids.concat(res.results || []); cursor = res.has_more ? res.next_cursor : null; } while (cursor);
    var keep = {}; list.forEach(function (b) { if (b.nid && b.k === 'raw') keep[String(b.nid).replace(/-/g, '')] = 1; });
    // images pasted in the panel: uploaded to Notion once, then kept (docs/<doc>.nids maps image id -> Notion block id)
    var docId = String(args.doc || '').replace(/[^a-zA-Z0-9_-]/g, ''), media = {}, newNids = {}, kidSet = {};
    kids.forEach(function (kb) { kidSet[String(kb.id).replace(/-/g, '')] = kb.id; });
    if (docId && list.some(function (b) { return b.k === 'image' && b.img; })) { var dd = fsGet('docs/' + docId); media = (dd && dd.nids) || {}; }
    list.forEach(function (b) { if (b.k === 'image' && b.img && media[b.img] && kidSet[String(media[b.img]).replace(/-/g, '')]) keep[String(media[b.img]).replace(/-/g, '')] = 1; });
    var anchor = null, seen = false, drop = [];
    for (var i = 0; i < kids.length; i++) {
      var kb = kids[i], txt = plainOf(kb);
      if (!seen && kb.type === 'paragraph' && /^OFF BOX (Timeline|Task) ID:/i.test(txt)) { anchor = kb.id; continue; }
      if (!seen && /^heading_/.test(kb.type) && /^description$/i.test(txt)) { anchor = kb.id; continue; }
      seen = true;
      if (keep[String(kb.id).replace(/-/g, '')]) continue;
      drop.push(kb.id);
    }
    var tok = prop('NOTION_TOKEN'), hdr = { Authorization: 'Bearer ' + tok, 'Notion-Version': CFG.NOTION_VERSION };
    for (var j = 0; j < drop.length; j += 20) {
      UF.fetchAll(drop.slice(j, j + 20).map(function (bid) { return { url: 'https://api.notion.com/v1/blocks/' + bid, method: 'delete', headers: hdr, muteHttpExceptions: true }; }));
    }
    // Build groups between kept blocks; nest by depth (Notion allows two levels in one request).
    var prev = anchor, group = [];
    var flush = function () {
      if (!group.length) return;
      for (var g = 0; g < group.length; g += 90) {
        var body = { children: group.slice(g, g + 90) }; if (prev) body.after = prev;
        var r = notion('patch', 'blocks/' + id + '/children', body), res2 = (r && r.results) || [];
        if (res2.length) prev = res2[res2.length - 1].id;   // Notion returns the new top-level blocks
      }
      group = [];
    };
    var stack = [];   // [{d, block}]
    list.forEach(function (b) {
      if (b.k === 'raw') { flush(); stack = []; if (b.nid) prev = b.nid; return; }
      if (b.k === 'image') {
        flush(); stack = []; if (!b.img) return;
        var have = media[b.img]; if (have && kidSet[String(have).replace(/-/g, '')]) { prev = have; return; }
        var ib = imageUploadBlock(b.img); if (!ib) return;
        var body1 = { children: [ib] }; if (prev) body1.after = prev;
        var r1 = notion('patch', 'blocks/' + id + '/children', body1), n1 = r1 && r1.results && r1.results[0] && r1.results[0].id;
        if (n1) { prev = n1; newNids[b.img] = n1; }
        return;
      }
      if (b.k === 'file' && !b.url) return;   // still uploading
      var nb = docBlock(b), d = Math.max(0, Math.min(2, Number(b.d) || 0));
      while (stack.length && stack[stack.length - 1].d >= d) stack.pop();
      var parent = stack.length ? stack[stack.length - 1].block : null;
      if (parent && d > 0 && parent.type !== 'table' && parent.type !== 'divider' && parent.type !== 'code' && !(/^heading_/.test(parent.type) && !parent[parent.type].is_toggleable)) {
        var pv = parent[parent.type]; pv.children = pv.children || []; pv.children.push(nb);
      } else { group.push(nb); d = 0; }
      stack.push({ d: d, block: nb });
    });
    flush();
    if (docId && Object.keys(newNids).length) fsCommit([{ path: 'docs/' + docId, data: { nids: newNids }, mask: Object.keys(newNids).map(function (k) { return 'nids.' + k; }) }]);
    CacheService.getScriptCache().remove('pc3_' + id);
    var at0 = new Date().toISOString(); try { dc.put(dk, at0, 21600); } catch (eP) {}
    return { ok: true, savedBy: email, at: at0 };
  } finally { lock.releaseLock(); }
}


// =====================================================================================
// COMMENTS: the live layer is the truth. Comments are written to Firestore (comments/*) by the panel
// and pushed to the task's Notion page as Notion comments; comments written in Notion are pulled in
// when someone opens that task.
// =====================================================================================
function fsQueryC(coll, where) {
  var q = { structuredQuery: { from: [{ collectionId: coll }], limit: 500 } };
  if (where) q.structuredQuery.where = where;
  var res = fsFetch('post', FS_BASE + ':runQuery', q) || [];
  return res.filter(function (r) { return r.document; }).map(function (r) { return docToObj(r.document); });
}
function commentLabel(c) {
  var head = c.kind === 'unblock' ? '✅ Blocker solved' + (c.blocker ? ' (' + c.blocker + ')' : '') + ' · ' : '';
  return head + (c.byName || c.by || 'Someone') + ': ' + String(c.text || '');
}
// Comments that can't reach Notion yet (task not in Notion, or an error) stop retrying every minute: they are parked
// (dirty off, retry on) and tried again once an hour, so they don't cost reads all day.
function pushComments(retry) {
  var list = fsQueryC('comments', eq(retry ? 'retry' : 'dirty', true)), n = 0;
  list.forEach(function (c) {
    try {
      var pid = notionIdOf(c.taskId); if (!pid) throw new Error('Waiting for the task to reach Notion');
      var res = notion('post', 'comments', { parent: { page_id: pid }, rich_text: [{ type: 'text', text: { content: commentLabel(c).slice(0, 1990) } }] });
      fsCommit([{ path: 'comments/' + c._id, data: { dirty: false, retry: false, notionCommentId: res.id, notionPageId: pid, syncedAt: new Date(), syncError: '' },
                  mask: ['dirty', 'retry', 'notionCommentId', 'notionPageId', 'syncedAt', 'syncError'], precondition: c._updateTime }]);
      n++;
    } catch (e) {
      var m = String(e.message || e); if (m.indexOf('FAILED_PRECONDITION') >= 0) return;
      try { fsCommit([{ path: 'comments/' + c._id, data: { syncError: m.slice(0, 200), dirty: false, retry: true }, mask: ['syncError', 'dirty', 'retry'] }]); } catch (e2) {}
    }
  });
  return n;
}
function pullComments(args) {
  var email = teamEmailFromToken(args.idToken);
  if (!email) return { ok: false, error: 'Not signed in' };
  var taskId = String(args.taskId || '').replace(/[^a-zA-Z0-9_-]/g, ''), pid = String(args.id || '').replace(/[^a-zA-Z0-9-]/g, '');
  if (!taskId || !pid) return { ok: false, error: 'Missing id' };
  var c = CacheService.getScriptCache(), ck = 'cm_' + pid; if (!args.fresh && c.get(ck)) return { ok: true, cached: true };
  var mine = {}; fsQueryC('comments', eq('taskId', taskId)).forEach(function (d) { if (d.notionCommentId) mine[nid(d.notionCommentId)] = 1; });
  var out = [], cursor = null, guard = 0;
  do {
    var r = notion('get', 'comments?block_id=' + pid + '&page_size=100' + (cursor ? '&start_cursor=' + cursor : ''));
    (r.results || []).forEach(function (x) { out.push(x); });
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor && ++guard < 5);
  var ops = [];
  out.forEach(function (x) {
    if (mine[nid(x.id)]) return;                                   // one we sent from the live layer
    var p = x.created_by && personById(x.created_by.id);
    ops.push({ path: 'comments/n_' + nid(x.id), data: { taskId: taskId, by: p ? p.email : 'notion', byName: p ? p.name : 'Notion', text: plain(x.rich_text).slice(0, 4000),
      kind: 'comment', at: new Date(x.created_time), source: 'notion', dirty: false, notionCommentId: x.id, notionPageId: pid } });
  });
  if (ops.length) fsCommit(ops);
  c.put(ck, '1', 45);
  return { ok: true, pulled: ops.length };
}


// =====================================================================================
// IMAGES pasted in the panel live in Firestore (images/<id>, a small data URL). On first push they are
// uploaded to Notion with the File Upload API and become a normal Notion image block.
// =====================================================================================
function imageUploadBlock(img) {
  var d = fsGet('images/' + String(img).replace(/[^a-zA-Z0-9_-]/g, '')); if (!d || !d.data) return null;
  var m = /^data:([^;]+);base64,(.*)$/.exec(String(d.data)); if (!m) return null;
  var mime = m[1], ext = (mime.split('/')[1] || 'png').replace('jpeg', 'jpg');
  var fu = notion('post', 'file_uploads', { filename: 'image.' + ext, content_type: mime });
  if (!fu || !fu.id) return null;
  var res = UF.fetch('https://api.notion.com/v1/file_uploads/' + fu.id + '/send', {
    method: 'post', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + prop('NOTION_TOKEN'), 'Notion-Version': CFG.NOTION_VERSION },
    payload: { file: Utilities.newBlob(Utilities.base64Decode(m[2]), mime, 'image.' + ext) }
  });
  if (res.getResponseCode() !== 200) { console.error('notion image send', res.getResponseCode(), res.getContentText().slice(0, 300)); return null; }
  return { object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: fu.id } } };
}

// =====================================================================================
// ATTACHMENTS: any file, any size, into the studio Google Drive (the account this script runs as).
// We open a resumable upload session for the signed-in founder; their browser sends the bytes straight to Drive.
// Files go in "OFF BOX Ops · Attachments", shared with the team.
// =====================================================================================
function attachFolderId() {
  var pr = PropertiesService.getScriptProperties(), id = pr.getProperty('ATTACH_FOLDER');
  if (id) { try { if (!DriveApp.getFolderById(id).isTrashed()) return id; } catch (e) {} }
  var f = DriveApp.createFolder('OFF BOX Ops · Attachments');
  people().forEach(function (p) { try { if (p.email) f.addEditor(p.email); } catch (e) {} });
  pr.setProperty('ATTACH_FOLDER', f.getId());
  return f.getId();
}
function driveStart(args) {
  var email = teamEmailFromToken(args.idToken);
  if (!email) return { ok: false, error: 'Not signed in' };
  var name = String(args.name || 'file').slice(0, 250), mime = String(args.mime || 'application/octet-stream'), size = Math.max(0, Number(args.size) || 0);
  var meta = { name: name, parents: [attachFolderId()], description: 'Attached in OFF BOX Ops by ' + email + (args.title ? ' to: ' + String(args.title).slice(0, 300) : '') };
  var res = UF.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,mimeType,webViewLink,iconLink', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true, payload: JSON.stringify(meta),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size), Origin: String(args.origin || 'https://offbox-ai.github.io') }
  });
  var loc = res.getHeaders()['Location'] || res.getHeaders()['location'];
  if (res.getResponseCode() !== 200 || !loc) return { ok: false, error: 'drive ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200) };
  return { ok: true, url: loc };
}
