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
    wl: 'Steam_Wishlist_Daily!A:F', utm: 'Steam_UTM!A:U', tr: 'Steam_Traffic!A:Q', ev: 'External_Videos!A:Q', evs: 'External_Video_Snapshots!A:F', rp: 'Reddit_Posts!A:R', men: 'Mentions!A:H', aud: 'Audience_Snapshots!A:G', ma: 'Meta_Ads_Daily!A:Z', ta: 'TikTok_Ads_Daily!A:Z', camp: 'Campaigns!A:K', wo: 'Steam_Wishlist_Older!A:E' }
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
  out.wk = []; if (last) { for (var wd = Date.parse(first); wd <= Date.parse(last); wd += 864e5) { var ds = new Date(wd); if (ds.getUTCDay() !== 6) continue; var iso = ds.toISOString().slice(0, 10), wt = 0; used.forEach(function (u) { wt += grow(u[1], iso) || 0; }); out.wk.push([iso, wt]); } if (!out.wk.length) out.wk.push([last, used.reduce(function (a, u) { return a + (grow(u[1], last) || 0); }, 0)]); }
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
  // paid or organic: the dates of the Campaigns tab decide. Wishlists made on the days of a wishlist campaign are paid. On the days of other ads Steam does not say which ones came from the ads, so they stay apart. All other days are organic
  var CP = (T.camp || []).map(function (r) { return { a: mkDay(r.Start_Date), b: mkDay(r.End_Date) || today, p: /wish/i.test(r.Objective), g: String(r.Game_ID || '') }; }).filter(function (c) { return c.a && !/DEMO/i.test(c.g) && mkGame(c.g, '') === 'P1'; }), wd = Object.keys(out.wl).sort(), WS = {};
  var wsAdd = function (d, n) { var c = CP.filter(function (x) { return d >= x.a && d <= x.b; }), k = c.some(function (x) { return x.p; }) ? 'p' : c.length ? 'q' : 'o', m = WS[d.slice(0, 7)] || (WS[d.slice(0, 7)] = { p: 0, o: 0, q: 0 }); m[k] += n; };
  (T.wo || []).forEach(function (r) { var d = mkDay(r.From), n = mkNum(r.Wishlist_Additions); if (d && n !== null && (!wd.length || d < wd[0])) wsAdd(d, n); }); wd.forEach(function (d) { wsAdd(d, out.wl[d]); }); out.ws = CP.length ? WS : null;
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
  out.talkDay = (T.evs || []).map(function (r) { return mkDay(r.Snapshot_Date); }).sort().pop() || '';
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

// ---- the same numbers inside the KPI page's own tables, so the dashboard draws, edits, links and explains them like every other number
function mkSets(D) {
  var K = [], H = [], C = [], SRC = 'Marketing database', P = D.v.filter(function (v) { return v.g === 'P1'; }), M = NB.MON, today = D.today;
  var kpi = function (n, f, u) { K.push({ kpi: n, for: f, unit: u || '', owner: 'Ammar', 'how often': 'Weekly', source: SRC }); }, hist = function (n, f, v, d, s) { if (v !== null && v !== undefined && d) H.push({ kpi: n, for: f, value: mkSay(v), date: nbSay(d), source: SRC + (s ? ', ' + s : ''), 'confirmed by': 'Marketing sheet', _d: d }); }, cut = function (g, f, st, rows, s, u) { if (rows.length) C.push({ g: g, f: f, st: st, rows: rows, s: SRC + (s ? ', ' + s : ''), u: u || '' }); };
  var V = 'Videos', O = 'Social', S = 'Steam page', T = 'Creators', nm = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X' };
  MK.APPS.forEach(function (a) {
    kpi(nm[a] + ' views', V); kpi(nm[a] + ' followers', O); (D.fol[a] || []).forEach(function (p) { hist(nm[a] + ' followers', O, p[1], p[0]); });
    if (a === 'youtube') { D.wk.forEach(function (p) { hist('YouTube views', V, p[1], p[0], 'all our videos together'); }); return; }
    var days = {}; P.forEach(function (v) { ((v.a[a] || {}).h || []).forEach(function (p) { days[p[0]] = 1; }); }); var wk = {}; Object.keys(days).sort().forEach(function (d) { wk[mkWeek(d)] = d; });
    Object.keys(wk).forEach(function (w) { var d = wk[w], n = 0; P.forEach(function (v) { var L = (v.a[a] || {}).h || []; for (var i = L.length - 1; i >= 0; i--) if (L[i][0] <= d) { n += L[i][1]; break; } }); hist(nm[a] + ' views', V, n, d, 'all our videos together'); });
  });
  cut('Followers by app', O, 'rows', MK.APPS.map(function (a) { var L = D.fol[a] || []; return L.length ? [nm[a], L[L.length - 1][1]] : null; }).filter(Boolean), 'latest count of each app');
  var ms = Object.keys(D.mon).sort().slice(-6), so = function (m) { return M[+m.slice(5) - 1] + (m === today.slice(0, 7) ? ' so far' : ''); }, sum = function (o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); };
  cut('New views per month', V, 'bars by month', ms.map(function (m) { return [so(m), sum(D.mon[m])]; }));
  kpi('Steam page visits', S); kpi('Seen on Steam', S); kpi('Visits that wishlist', S, '%'); D.st.forEach(function (w) { hist('Steam page visits', S, w.vi, w.b, 'one week, ' + mkSay(w.bot) + ' bots left out'); hist('Seen on Steam', S, w.im, w.b, 'one week'); if (w.wl !== null && w.vi) hist('Visits that wishlist', S, Math.round(w.wl / w.vi * 1000) / 10, w.b, 'one week, without bots'); });
  var z = D.st[D.st.length - 1]; if (z) cut('Where visitors come from', S, 'rows', z.src.map(function (x) { return [x[0].replace(/[()]/g, '').replace(/^./, function (c) { return c.toUpperCase(); }), x[1]]; }), 'week to ' + nbSay(z.b));
  if (D.ws) {
    var F = 'Fling Up Together', wm = Object.keys(D.ws).sort(), rs = [], tt = { p: 0, o: 0, q: 0 }, nt = 'Steam daily numbers, split by the dates in the Campaigns tab'; wm.forEach(function (m) { var w = D.ws[m], l = M[+m.slice(5) - 1] + ' ' + m.slice(0, 4) + ' / '; rs.push([l + 'Paid', w.p], [l + 'Organic', w.o]); if (w.q) rs.push([l + 'During ads', w.q]); tt.p += w.p; tt.o += w.o; tt.q += w.q; });
    cut('Paid and organic wishlists', F, 'split by month', rs, nt); cut('Where wishlists come from', S, 'rows', [['Paid', tt.p], ['Organic', tt.o]].concat(tt.q ? [['During ads', tt.q]] : []), 'all time. ' + nt);
  } else if (D.utmDays) { var t = 0; for (var d = Date.parse(D.utmDays[0]); d <= Date.parse(D.utmDays[1]); d += 864e5) t += D.wl[new Date(d).toISOString().slice(0, 10)] || 0; var k = function (q) { return D.utm.filter(function (u) { return u.k === q; }).reduce(function (a, u) { return a + u.w; }, 0); }, pd = Math.max(k('paid'), D.ads.filter(function (x) { return x.b >= D.utmDays[0] && x.a <= D.utmDays[1]; }).reduce(function (a, x) { return a + (x.wl || 0); }, 0)), ow = k('own'); cut('Where wishlists come from', S, 'rows', [['Organic', Math.max(0, t - pd - ow)], ['Our posts', ow], ['Paid', pd]], nbSay(D.utmDays[0]) + ' to ' + nbSay(D.utmDays[1]) + '. Organic is all wishlists minus the tagged ones, an estimate'); }
  kpi('Creator videos', T); kpi('Creator video views', T); kpi('Articles about us', T); kpi('Posts about us', T); if (D.talkDay) { hist('Creator videos', T, D.talkN.video, D.talkDay, 'videos that name our game'); hist('Creator video views', T, D.talkN.views, D.talkDay); if (D.talkN.press) hist('Articles about us', T, D.talkN.press, D.talkDay); if (D.talkN.post) hist('Posts about us', T, D.talkN.post, D.talkDay); }
  var seen = {}; cut('Most watched creator videos', T, 'rows', D.talk.filter(function (x) { return x.ok && x.v && x.k === 'video' && !seen[x.who] && (seen[x.who] = 1); }).slice(0, 6).map(function (x) { return [x.who || x.t, x.v]; }), 'best video of each creator');
  return { K: K, H: H, C: C };
}
function mkSay(v) { var a = String(v).split('.'); return a[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (a[1] ? '.' + a[1] : ''); }
function mkWeek(d) { var t = new Date(Date.parse(d)); t.setUTCDate(t.getUTCDate() - t.getUTCDay()); return t.toISOString().slice(0, 10); }
// pure: the page's tables in, the changed tables out. A KPI is added once and then belongs to the people: its owner, target and rhythm are never touched again.
// History only gains rows, at most one per number and week, and a row somebody removed stays removed. Graph values are replaced.
function mkApply(doc, X) {
  var by = {}, up = {}; NB.T.forEach(function (t) { by[t.k] = t; }); var gone = {}; (doc.gone || []).forEach(function (k) { gone[k] = 1; });
  var put = function (S, c) { return S.heads.map(function (h) { return c[h] ? nbEsc(c[h]) : ''; }); }, lo = function (s) { return nbNorm(s).toLowerCase(); };
  var K = nbSite(doc, by.targets), H = nbSite(doc, by.hist), C = nbSite(doc, by.cuts); if (!K || !H || !C) return { up: {}, note: 'tables not found' };
  // one move: followers live in Social, the views of every app in Videos, and graphs this sync no longer makes are taken off the page
  var mv = 0; [K, H].forEach(function (S) { var f = S.heads.indexOf('for'); S.rows.forEach(function (r) { var to = r.c.for === 'Videos' && /^(YouTube|TikTok|Instagram|X) followers$/.test(r.c.kpi) ? 'Social' : r.c.for === 'Social' && /^(TikTok|Instagram|X) views$/.test(r.c.kpi) ? 'Videos' : ''; if (to) { r.raw[f] = r.c.for = to; mv++; } }); }); if (mv) { up[K.id] = JSON.stringify(K.all); up[H.id] = JSON.stringify(H.all); }
  C.all = C.all.filter(function (r, i) { return !i || !(/^(Most watched videos|Wishlists after each video|New wishlists per month)$/.test(nbText(r[0])) && nbText(r[C.heads.indexOf('for')]) === 'Videos' && (mv = mv + 1)); });
  var hk = {}; K.rows.forEach(function (r) { hk[lo(r.c.kpi) + '|' + lo(r.c.for)] = 1; }); var first = !K.rows.some(function (r) { return r.c.for === 'Videos'; }), nk = X.K.filter(function (c) { return !hk[lo(c.kpi) + '|' + lo(c.for)]; }); if (!first) nk = [];   // someone who removes one does not get it back
  if (nk.length) up[K.id] = JSON.stringify(K.all.concat(nk.map(function (c) { return put(K, c); })));
  var hw = {}, ch = 0; H.rows.forEach(function (r) { var d = nbDate(r.c.date); if (d) { hw[lo(r.c.kpi) + '|' + lo(r.c.for) + '|' + mkWeek(d)] = 1; hw[lo(r.c.kpi) + '|' + lo(r.c.for) + '|' + d] = 1; } });
  var nh = X.H.filter(function (c) { var k = lo(c.kpi) + '|' + lo(c.for) + '|'; if (gone[nbKey(c, by.hist)] || hw[k + c._d] || hw[k + mkWeek(c._d)]) return false; hw[k + c._d] = hw[k + mkWeek(c._d)] = 1; return true; }); if (nh.length) up[H.id] = JSON.stringify(H.all.concat(nh.map(function (c) { return put(H, c); })));
  var mine = {}; X.C.forEach(function (g) { mine[lo(g.g) + '|' + lo(g.f)] = 1; }); var keep = C.all.filter(function (r, i) { return !i || !mine[lo(nbText(r[0])) + '|' + lo(nbText(r[C.heads.indexOf('for')]))]; }), add = []; X.C.forEach(function (g) { g.rows.forEach(function (r) { add.push(put(C, { graph: g.g, for: g.f, style: g.st, label: r[0], value: mkSay(r[1]) === '0' ? '0' : mkSay(r[1]), unit: g.u, source: g.s })); }); });
  var words = function (R) { return R.slice(1).map(function (r) { return r.map(nbText).map(nbNorm).join('~'); }).sort().join('^'); }, nr = keep.concat(add); if (add.length && (mv || words(nr) !== words(C.all))) { up[C.id] = JSON.stringify(nr); ch = add.length; }
  return { up: up, kpis: nk.length, hist: nh.length, graphs: ch };
}
function mkPage(D) {
  var doc = fsGet('docs/' + NB.KPI), R = mkApply(doc, mkSets(D)), ids = Object.keys(R.up); if (!ids.length) return R.note || 'same';
  var b = {}; ids.forEach(function (id) { b[id] = { rj: R.up[id] }; });
  fsCommit([{ path: 'docs/' + NB.KPI, data: { b: b, updatedAt: new Date(), updatedBy: 'sheet' }, mask: ids.map(function (id) { return 'b.`' + id + '`.rj'; }).concat(['updatedAt', 'updatedBy']), precondition: doc._updateTime }]);
  return R.kpis + ' numbers, ' + R.hist + ' readings, ' + R.graphs + ' graph values';
}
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
  if (!dry) try { sum.page = mkPage(D); } catch (e) { sum.page = String(e.message || e); console.error('marketing page', e); }
  if (dry || same) return sum; if (js.length > 700000) throw new Error('marketing copy too big: ' + js.length);
  fsCommit([{ path: MK.DOC, data: { json: js, sid: sid, at: new Date() } }]); return sum;
}
function marketingNow() { var r = marketingTick(true); console.log(JSON.stringify(r)); return r; }
