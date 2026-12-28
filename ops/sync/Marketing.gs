/*
 * MARKETING DATABASE -> BRAND PAGE, one way.
 * The marketing sheet stays the place where numbers are kept. Once an hour its tabs are read in one request, turned into one small
 * document (meta/marketing) and written only when something changed. The Brand page and the AI connector read that one document.
 * An empty cell stays empty on the page, it is never turned into 0.
 * The sheet is found by the link kept on the KPI page ("Marketing database"), so no id lives in the code.
 */
var MK = {
  DOC: 'meta/marketing', NAME: 'OFF_BOX_Marketing_Performance_Database', APPS: ['youtube', 'tiktok', 'instagram', 'x'],
  TABS: { games: 'Games!A:F', yt: 'YouTube_Videos!A:O', ytd: 'YouTube_Daily!A:P', ig: 'Instagram_Posts!A:R', igd: 'Instagram_Daily!A:T', tt: 'TikTok_Posts!A:AB', x: 'X_Posts!A:Z', rd: 'Video_Readings!A:R',
    wl: 'Steam_Wishlist_Daily!A:F', utm: 'Steam_UTM!A:U', tr: 'Steam_Traffic!A:Q', ev: 'External_Videos!A:Q', evs: 'External_Video_Snapshots!A:F', rp: 'Reddit_Posts!A:R', men: 'Mentions!A:H', aud: 'Audience_Snapshots!A:G', ma: 'Meta_Ads_Daily!A:Z', ta: 'TikTok_Ads_Daily!A:Z' }
};
function mkNum(s) { s = String(s === undefined || s === null ? '' : s).replace(/[,%\s]/g, ''); return s === '' || isNaN(Number(s)) ? null : Number(s); }
function mkDay(s) {   // 2026-12-25 or 12/25/2026 (month first, as the imports write it)
  s = String(s || '').trim(); var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s), p = function (n) { return ('0' + n).slice(-2); }; if (m) return m[1] + '-' + p(m[2]) + '-' + p(m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); return m ? m[3] + '-' + p(m[1]) + '-' + p(m[2]) : '';
}
function mkRows(v) { if (!v || v.length < 2) return []; var h = v[0].map(String); return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i] === undefined ? '' : r[i]; }); return o; }); }
function mkTitle(s) {   // the title without its hashtags and link words
  s = String(s || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/#\S+/g, ' ').replace(/,?\s*link in bio,?/ig, ',').replace(/\s*\|\s*$/, '').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').trim().replace(/[,.\s]+$/, '');
  s = s.replace(/^FLING UP TOGETHER\s*[|:-]?\s*(?=\S)/i, '').replace(/^NOW ON STEAM/i, 'Now on Steam'); return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 110);
}
function mkGame(id, title) { if (/deep ?strike/i.test(title)) return 'Deep Strike'; if (/dum ?dum/i.test(title)) return 'Dum Dum'; return /^GAME-FUT/i.test(id) ? 'P1' : /P(roject)?[-_ ]?2|BIT/i.test(id) ? 'P2' : /P(roject)?[-_ ]?3/i.test(id) ? 'P3' : id || 'P1'; }
function mkPct(v) { v = mkNum(v); return v === null ? null : Math.round((v > 0 && v <= 1 ? v * 100 : v) * 10) / 10; }

// T: { tab key: rows }. Pure, so it can be tested without Google.
function mkBuild(T, today) {
  var by = {}, out = { today: today, v: [], wl: {}, mon: {}, fol: {}, st: [], utm: [], ads: [], talk: [] }, key = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ''); };
  // the same title on another app within a week is the same video; a second upload on the same app is its own video
  function vid(title, game, day, len, a, url) {
    var g = mkGame(game, title), k = g + '|' + key(mkTitle(title)), L = by[k] = by[k] || [], o = null;
    L.forEach(function (q) { if (o) return; var h = q.a[a]; if (q.d && day && Math.abs(Date.parse(q.d) - Date.parse(day)) > 7 * 864e5) return; if (h && url && h.u && h.u !== url) return; o = q; });
    if (!o) { o = { t: mkTitle(title), g: g, d: day, len: len || null, a: {} }; L.push(o); out.v.push(o); }
    if (day && (!o.d || day < o.d)) o.d = day; if (len && !o.len) o.len = len; return o;
  }
  function app(o, a, url) { var x = o.a[a]; if (!x) x = o.a[a] = {}; if (url && !x.u) x.u = url; return x; }
  function put(x, r) { Object.keys(r).forEach(function (k) { if (r[k] !== null && r[k] !== undefined && r[k] !== '') x[k] = r[k]; }); }
  function grow(L, end) { var o = null; for (var i = 0; i < L.length && L[i][0] <= end; i++) o = L[i][1]; return o; }
  // YouTube: one reading a day per video
  var S = {}, own = {}; (T.ytd || []).forEach(function (r) { var d = mkDay(r.Record_Date), v = mkNum(r.Views); if (!d || v === null) return; (S[r.Video_ID] = S[r.Video_ID] || []).push([d, v, r]); });
  Object.keys(S).forEach(function (k) { S[k].sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }); });
  var first = '', last = ''; Object.keys(S).forEach(function (k) { var L = S[k]; if (!first || L[0][0] < first) first = L[0][0]; if (L[L.length - 1][0] > last) last = L[L.length - 1][0]; });
  var used = [];
  (T.yt || []).forEach(function (r) {
    if (!r.Video_Title) return; own[r.YouTube_Video_ID] = 1; var o = vid(r.Video_Title, r.Game_ID, mkDay(r.Published_Date), mkNum(r.Duration_Seconds), 'youtube', r.Video_URL), x = app(o, 'youtube', r.Video_URL), L = S[r.Video_ID] || []; x.id = r.YouTube_Video_ID; if (!L.length) return;
    if (o.g === 'P1') used.push([o.d, L]); var z = L[L.length - 1], q = z[2]; put(x, { on: z[0], v: z[1], l: mkNum(q.Likes), c: mkNum(q.Comments), sh: mkNum(q.Shares), fo: mkNum(q.Subscribers_Gained), im: mkNum(q.Impressions) });
    var aw = mkNum(q.Average_View_Duration_Seconds); if (aw !== null && o.len) x.aw = Math.round(aw / o.len * 1000) / 10;
    var step = Math.max(1, Math.ceil(L.length / 40)), h = []; for (var i = L.length - 1; i >= 0; i -= step) h.unshift([L[i][0], L[i][1]]); if (h.length > 1) x.h = h;
  });
  // new views per month: what the month added. A video that came out later starts from 0; an older one starts from its first reading
  if (first) for (var m = first.slice(0, 7); m <= last.slice(0, 7); m = mkNext(m)) {
    if (m === first.slice(0, 7) && first.slice(8) > '05') continue; var n = 0; used.forEach(function (u) { var L = u[1], b = grow(L, mkPrev(m) + '-31'), e = grow(L, m + '-31'); if (e === null) return; n += e - (b !== null ? b : u[0] >= m ? 0 : L[0][1]); }); out.mon[m] = { youtube: Math.max(0, n) };
  }
  // the other apps' own tabs
  (T.tt || []).forEach(function (r) { if (!r.Post_ID && !r.Post_URL) return; var o = vid(r.Hook || r.Notes || 'TikTok post', r.Game_ID, mkDay(r.Published_Date), null, 'tiktok', r.Post_URL), aw = mkNum(r.Average_Watch_Time_Seconds); put(app(o, 'tiktok', r.Post_URL), { on: mkDay(r.Last_Checked_At), v: mkNum(r.Views), l: mkNum(r.Likes), c: mkNum(r.Comments), sh: mkNum(r.Shares), sv: mkNum(r.Saves), fo: mkNum(r.Followers_Gained), aw: aw !== null && o.len ? Math.round(aw / o.len * 1000) / 10 : null, pd: /paid/i.test(r.Organic_Or_Paid) ? 1 : null }); });
  var IG = {}; (T.igd || []).forEach(function (r) { var d = mkDay(r.Snapshot_Date); if (d && (!IG[r.Post_ID] || IG[r.Post_ID].d <= d)) IG[r.Post_ID] = { d: d, r: r }; });
  (T.ig || []).forEach(function (r) { if (!r.Post_ID && !r.Post_URL) return; var o = vid(r.Hook || r.Notes || 'Instagram post', r.Game_ID, mkDay(r.Published_Date), null, 'instagram', r.Post_URL), x = app(o, 'instagram', r.Post_URL), q = (IG[r.Post_ID] || {}).r; if (q) { var aw = mkNum(q.Average_Watch_Time_Seconds); put(x, { on: IG[r.Post_ID].d, v: mkNum(q.Video_Views), l: mkNum(q.Likes), c: mkNum(q.Comments), sh: mkNum(q.Shares), sv: mkNum(q.Saves), fo: mkNum(q.Followers_Gained), aw: aw !== null && o.len ? Math.round(aw / o.len * 1000) / 10 : null }); } });
  (T.x || []).forEach(function (r) {
    if (!r.X_Post_ID && !r.Post_URL) return; if (/external/i.test(r.Owned_Or_External)) { out.talk.push({ k: 'post', t: String(r.Post_Text || 'Post on X').slice(0, 110), who: r.Author_Name || r.Author_Username, u: r.Post_URL, d: mkDay(r.Published_At), v: mkNum(r.Impressions), ok: /pending/i.test(r.Review_Status) ? 0 : 1 }); return; }
    var o = vid(r.Post_Text || 'X post', r.Game_ID, mkDay(r.Published_At), null, 'x', r.Post_URL); put(app(o, 'x', r.Post_URL), { on: mkDay(r.Last_Checked_At), v: mkNum(r.Video_Views) !== null ? mkNum(r.Video_Views) : mkNum(r.Impressions), l: mkNum(r.Likes), c: mkNum(r.Replies), sh: mkNum(r.Reposts), sv: mkNum(r.Bookmarks) });
  });
  // Video_Readings: one row = one video on one app on one day. The newest row wins, field by field; older rows stay as history
  (T.rd || []).filter(function (r) { return r.Video && r.App; }).map(function (r) { r._d = mkDay(r.Reading_Date); return r; }).sort(function (a, b) { return a._d < b._d ? -1 : a._d > b._d ? 1 : 0; }).forEach(function (r) {
    var a = String(r.App).trim().toLowerCase(); a = /^you|^yt/.test(a) ? 'youtube' : /^tik|^tt/.test(a) ? 'tiktok' : /^ins|^ig/.test(a) ? 'instagram' : /^x$|twit/.test(a) ? 'x' : ''; if (!a) return;
    var o = vid(r.Video, r.Game_ID, mkDay(r.Published_Date), mkNum(r.Length_Seconds), a, r.Link), x = app(o, a, r.Link), v = mkNum(r.Views);
    put(x, { on: r._d, v: v, aw: mkPct(r.Average_Watched_Percent), st: mkPct(r.Stayed_Past_Start_Percent), l: mkNum(r.Likes), c: mkNum(r.Comments), sh: mkNum(r.Shares), sv: mkNum(r.Saves), fo: mkNum(r.New_Followers) });
    if (r.Leave_Curve) { var cv = String(r.Leave_Curve).split(/[^0-9.]+/).filter(String).map(Number); if (cv.length > 1) x.cv = cv; }
    if (r._d && v !== null && a !== 'youtube') { x.h = (x.h || []).filter(function (p) { return p[0] !== r._d; }).concat([[r._d, v]]); }
  });
  out.v.forEach(function (o) { MK.APPS.forEach(function (a) { var x = o.a[a]; if (!x || !x.h || a === 'youtube' || o.g !== 'P1') return; x.h.forEach(function (p, i) { var m = p[0].slice(0, 7), add = p[1] - (i ? x.h[i - 1][1] : o.d >= m ? 0 : p[1]); (out.mon[m] = out.mon[m] || {})[a] = (out.mon[m][a] || 0) + Math.max(0, add); }); }); });
  out.v.sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : 0; });
  // Steam
  (T.wl || []).forEach(function (r) { var d = mkDay(r.Date), v = mkNum(r.Wishlist_Additions); if (d && v !== null && !/DEMO/i.test(r.Game_ID)) out.wl[d] = (out.wl[d] || 0) + v; });
  var W = {}; (T.tr || []).forEach(function (r) { var a = mkDay(r.Report_Period_Start), b = mkDay(r.Report_Period_End); if (!a || !b) return; var w = W[a + b] || (W[a + b] = { a: a, b: b, im: 0, vi: 0, bot: 0, se: 0, src: {} }), im = mkNum(r.Store_Impressions) || 0, vi = mkNum(r.Store_Visits) || 0, s = String(r.Traffic_Source || ''); w.im += im; if (/bot/i.test(s)) { w.bot += vi; return; } w.vi += vi; if (/search (suggestions|results)/i.test(s) && !/tags/i.test(s)) w.se += vi; w.src[s] = (w.src[s] || 0) + vi; });
  out.st = Object.keys(W).map(function (k) { var w = W[k]; w.src = Object.keys(w.src).map(function (s) { return [s, w.src[s]]; }).filter(function (x) { return x[1]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 6); var n = 0, any = false; if (Date.parse(w.b) - Date.parse(w.a) < 40 * 864e5) for (var t = Date.parse(w.a); t <= Date.parse(w.b); t += 864e5) { var q = out.wl[new Date(t).toISOString().slice(0, 10)]; if (q !== undefined) { n += q; any = true; } } w.wl = any ? n : null; return w; }).filter(function (w) { return Date.parse(w.b) - Date.parse(w.a) < 40 * 864e5; }).sort(function (a, b) { return a.b < b.b ? -1 : 1; }).slice(-26);
  // tagged links: paid when the link says so, ours when it comes from one of our apps, the rest by its own name
  var U = {}; (T.utm || []).forEach(function (r) { var d = mkDay(r.Report_Date), vi = mkNum(r.Trusted_Visits) !== null ? mkNum(r.Trusted_Visits) : mkNum(r.Tracked_Visits), w = mkNum(r.Wishlist_Additions); if (!d || (!vi && !w)) return; var s = String(r.UTM_Source || ''), md = String(r.UTM_Medium || ''), kd = /paid|cpc|cpm|\bads?\b|sponsor/i.test(md + ' ' + s) ? 'paid' : /you ?tube|^yt|linktree|tik ?tok|insta|\bx\b|twitter|discord|reddit|linkedin|offbox/i.test(s) ? 'own' : 'else', k = d.slice(0, 7) + '|' + kd + '|' + s + '|' + String(r.UTM_Content || r.UTM_Campaign || ''), o = U[k] || (U[k] = { m: d.slice(0, 7), k: kd, s: s, c: String(r.UTM_Content || r.UTM_Campaign || '').slice(0, 60), v: 0, w: 0 }); o.v += vi || 0; o.w += w || 0; });
  out.utm = Object.keys(U).map(function (k) { return U[k]; }).slice(-120);
  var UT = (T.utm || []).map(function (r) { return mkDay(r.Report_Date); }).filter(String).sort(); out.utmDays = UT.length ? [UT[0], UT[UT.length - 1]] : null;
  // paid campaigns
  var A = {}; [['Meta', T.ma], ['TikTok', T.ta]].forEach(function (p) { (p[1] || []).forEach(function (r) { var d = mkDay(r.Record_Date); if (!d) return; var k = p[0] + '|' + (r.Campaign_Name || r.Campaign_ID), o = A[k] || (A[k] = { p: p[0], n: String(r.Campaign_Name || r.Campaign_ID || '').slice(0, 60), a: d, b: d, im: 0, cl: 0, vv: 0, wl: null, sp: 0, cur: r.Currency || '' }); if (d < o.a) o.a = d; if (d > o.b) o.b = d; o.im += mkNum(r.Impressions) || 0; o.cl += mkNum(r.Link_Clicks) || mkNum(r.Clicks) || 0; o.vv += mkNum(r.Video_Views) || 0; o.sp += mkNum(r.Spend) || 0; var w = mkNum(r.Attributed_Wishlists); if (w !== null) { o.wl = (o.wl || 0) + w; } }); });
  out.ads = Object.keys(A).map(function (k) { return A[k]; }).sort(function (a, b) { return a.b < b.b ? 1 : -1; }).slice(0, 40);
  // followers, and other people talking about us
  (T.aud || []).forEach(function (r) { var a = String(r.Platform || '').toLowerCase(), d = mkDay(r.Observed_At), v = mkNum(r.Value); if (MK.APPS.indexOf(a) < 0 || !/follow|subscri/i.test(r.Metric) || v === null) return; (out.fol[a] = out.fol[a] || []).push([d, v]); }); Object.keys(out.fol).forEach(function (a) { out.fol[a].sort(function (x, y) { return x[0] < y[0] ? -1 : 1; }); });
  var E = {}; (T.evs || []).forEach(function (r) { var d = mkDay(r.Snapshot_Date), v = mkNum(r.Views); if (v === null) return; if (!E[r.External_Video_ID] || E[r.External_Video_ID][0] <= d) E[r.External_Video_ID] = [d, v]; });
  (T.ev || []).forEach(function (r) { if (own[r.Platform_Video_ID] || /^off ?box/i.test(r.Channel_Name) || /reject|not (us|relevant)|irrelevant/i.test(r.Review_Status)) return; var e = E[r.External_Video_ID]; out.talk.push({ k: 'video', t: String(r.Title || '').slice(0, 110), who: String(r.Channel_Name || '').slice(0, 50), u: r.Video_URL, d: mkDay(r.Published_At), v: e ? e[1] : null, ok: (r.Review_Status && !/pending/i.test(r.Review_Status)) || /\bfi?lu?i?ng ?up\b|fling ?up ?tog|fling ?friends|\ud50c\ub9c1 ?\uc5c5/i.test(r.Title) ? 1 : 0 }); });
  (T.rp || []).forEach(function (r) { if (r.Post_URL) out.talk.push({ k: 'post', t: String(r.Post_Title || '').slice(0, 110), who: r.Subreddit, u: r.Post_URL, d: mkDay(r.Published_At), v: null, ok: /pending/i.test(r.Review_Status) ? 0 : 1 }); });
  (T.men || []).forEach(function (r) { if (r.Title || r.Link) out.talk.push({ k: /press|article/i.test(r.Kind) ? 'press' : /video/i.test(r.Kind) ? 'video' : 'post', t: String(r.Title || '').slice(0, 110), who: r.Who, u: r.Link, d: mkDay(r.Published_Date), v: mkNum(r.Views), ok: 1 }); });
  out.talk.sort(function (a, b) { return b.ok - a.ok || (b.v || 0) - (a.v || 0); });   // only what names our game, or what someone confirmed, is counted
  out.talkN = { video: 0, press: 0, post: 0, open: 0, views: 0 }; out.talk.forEach(function (x) { if (!x.ok) { out.talkN.open++; return; } out.talkN[x.k]++; out.talkN.views += x.v || 0; }); out.talk = out.talk.slice(0, 120);
  return out;
}
function mkNext(m) { var y = +m.slice(0, 4), k = +m.slice(5) + 1; if (k > 12) { k = 1; y++; } return y + '-' + ('0' + k).slice(-2); }
function mkPrev(m) { var y = +m.slice(0, 4), k = +m.slice(5) - 1; if (!k) { k = 12; y--; } return y + '-' + ('0' + k).slice(-2); }

function mkSheetId() {
  var C = CacheService.getScriptCache(), id = C.get('mk_sheet'); if (id) return id;
  var f = DriveApp.getFilesByName(MK.NAME); id = f.hasNext() ? f.next().getId() : ''; if (id) C.put('mk_sheet', id, 21600); return id;
}
function marketingTick(force, dry) {
  var C = CacheService.getScriptCache(); if (!force && C.get('mk_wait')) return 'waiting'; C.put('mk_wait', '1', 3300);
  var cur = fsGet(MK.DOC) || {}, sid = cur.sid || mkSheetId(); if (!sid) return 'no sheet';
  var meta = nbApi('get', sid + '?fields=sheets.properties(sheetId,title)').sheets.map(function (s) { return s.properties; }), gid = {}; meta.forEach(function (m) { gid[m.title] = m.sheetId; });
  var ks = Object.keys(MK.TABS).filter(function (k) { return MK.TABS[k].split('!')[0] in gid; }), V = nbApi('get', sid + '/values:batchGet?valueRenderOption=FORMATTED_VALUE&' + ks.map(function (k) { return 'ranges=' + encodeURIComponent(MK.TABS[k]); }).join('&')).valueRanges, T = {};
  ks.forEach(function (k, i) { T[k] = mkRows(V[i].values); });
  var D = mkBuild(T, Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd')); D.gid = {}; ['YouTube_Videos', 'Video_Readings', 'Mentions', 'External_Videos', 'Steam_UTM', 'Steam_Traffic', 'Audience_Snapshots', 'Meta_Ads_Daily'].forEach(function (t) { if (t in gid) D.gid[t] = gid[t]; });
  var js = JSON.stringify(D), same = js.replace(/"today":"[^"]*"/, '') === String(cur.json || '').replace(/"today":"[^"]*"/, ''), sum = { videos: D.v.length, talk: D.talk.length, size: js.length, changed: !same };
  if (dry || same) return sum; if (js.length > 700000) throw new Error('marketing copy too big: ' + js.length);
  fsCommit([{ path: MK.DOC, data: { json: js, sid: sid, at: new Date() } }]); return sum;
}
function marketingNow() { var r = marketingTick(true); console.log(JSON.stringify(r)); return r; }
