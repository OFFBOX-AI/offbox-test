// OFF BOX Ops connector (MCP server) for Claude.
// Talks straight to the studio's live task layer (Firestore). Notion is never touched here:
// every write is marked dirty and the existing background sync carries it to Notion.
//
// One personal link per founder:  https://<worker>/mcp/<founder token>
// The founder token decides who Claude is acting as. Tokens are derived from the service key,
// so the only secret the Worker needs is SA_KEY (the Google service account JSON).
//
// Secrets (Cloudflare > Worker > Settings > Variables and Secrets):
//   SA_KEY   the service account JSON (Cloud Datastore User on the studio project)
// Optional plain variables:
//   PROJECT  defaults to booming-cascade-516318-b4

const PROJECT_DEFAULT = 'booming-cascade-516318-b4';
const CLOSED = ['DONE', 'APPROVED', 'Cancelled', 'Archived'];
const BLOCKED = ['BLOCKED', 'Review', 'Testing', 'Changes Requested', 'Decision Needed', 'Changes', 'Decision', 'Dependency', 'Waiting'];
const PROTOCOL = '2025-06-18';
// blocker kinds, exactly as the site: each is its own status in Notion
const BLOCK_KINDS = [{ k: 'review', label: 'Review', status: 'Review' }, { k: 'changes', label: 'Changes', status: 'Changes' }, { k: 'decision', label: 'Decision', status: 'Decision' }, { k: 'dependency', label: 'Dependency', status: 'Dependency' }, { k: 'waiting', label: 'Waiting', status: 'Waiting' }];
const blockKindOf = t => { if (!t) return 'waiting'; const s = t.status; if (s === 'Review' || s === 'Testing') return 'review'; if (s === 'Changes' || s === 'Changes Requested') return 'changes'; if (s === 'Decision' || s === 'Decision Needed') return 'decision'; if (s === 'Dependency') return 'dependency'; return t.block && t.block.kind && t.block.kind !== 'waiting' ? t.block.kind : 'waiting'; };
const blockLabelOf = t => { const k = blockKindOf(t), l = (BLOCK_KINDS.find(x => x.k === k) || BLOCK_KINDS[4]).label.toUpperCase(); return k === 'waiting' ? l : 'NEEDS ' + l; };
const ICON_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAMAAADVRocKAAAAwFBMVEWen5+4jylgXl+hXDMUlmMdSDcWcUwM5ZFBQD6cQE/UoiofMCwmPEUzf5I2h5ldLkB/goG9vMDeToIiISH2UVQZHR0eICAgHiAgIB6srKwcIB4dHiDxTlIgHR6ys7KPOTpQKyzPSEq0QkNvMjP3VY82NjRYWFmiPT6WlpamPkBpaGl3d3eJiIlIR0ZjLjD+wyvyuCoZWUFJ1vktSE+UPFAK9ZpeMDJGzPDJmikrUlo5lat1NU3NSnkOyoIJ/6O1RWw46H+TAAAAQHRSTlP/////////////////////////////////////////////////////////////////////////////////////73leyQAAD0hJREFUeF6FmgmTIzeOhXNsz7n3IEFSpCilpK67umx3t+9j//+/2vgemDo6HDsZdqtKJRIkjocHQJMXK8aT+KdYqanzGu8082LZ3Yq7W02WLXV+9maerVvW53rjw95SMS+eipmbW3ZLfeo5sUFvbJlzMqs9WaslmSMol26pWjWz5nzGTb/07Dl7SezcczZExxGzpcLviQPYZCnXbpYlwKxm43C9u3X25tgsTCxs5lY60vVZFronG0uT6RyJS3kpyayUZhO/8jZbmI+l7NitW+EMXCQnabKyl5ditfWOSix5y6n0LJF8olqrNbNlY2ubkB+3Tm29ptRfW669t66j6rZaEP82s1rYlN9KabkU1vOp3ps1LuqNfSauhSqz8+Fs3q3XWlrznM0t5YaGcvGGac+PZDVDfu/JqvZnARJ7s84n+HkqqZcqH0jDk2TDglGGNi3hQrac9vuHvz/t9/vTsph7RcuslI0SWtKuzRKOw3uWbTJrxSyjiWpFmyfe6j3JXJ3Nl/3xsJ2vnu3huF+FWLbqVitLVw22lJrhSzbpLuGktWVpK6EVrMXpmp2Oh7H19kbIfDiejKtZuPTlwe96eK1NBbctFVO0kvksF4vPu/uyZ9PtrH+31xIkbPuwIMLNeikROKhAPiEnqBP+im7QZsH84co9davpdFbM7dm197jWUSLQEou6Y4zMfllOPRER4WuIbzqJbuC+HMc2Y6/DcY+F9/uHw/kq/EkiiDjpGt171lVayzZ1HM1qyalaTsktV13Z7enaqoen0yJvChyyZY9hQnHzvNeKZD1ZZ2dPVhCYLU3JHHjLxQCpGnHUUzuNY+tF1vRwEynZk9cwT4jZngDE8CKUjdYKjtsmAxVX/2qtFGLl9vjHBZ/Kw4JOiHJOd9tfLvmwBhnbXY5iU+qABqEQZ8PWdVkdc57nwxvHyWyoCMQr0bS8DDONWxyWEd4lE2XaLhMHGAPnzKW2LkjzhUuPlZwM7FXAjlUBpgI+X1U5z9uluWFF/hZhkEqahlYjHWA+89N68e08n5yAS0DtiAzZmCQTMvzqtqewQ8MlOZICbc1lJKRwn/P+sp1xYXSD+9jd3d/u7uJHiyxjbqs/zfMJVOuAlHCSiJpK7cSyIkXgdrX//L0HoBSy2d+eXx83PI+PL+/lJ8BMtSYJ4U0nKSj3wI6a6lBRpDv+r8uNfsANRLh98bi7fjYvdwrg1jD4gWiQ1RYhpPIFlqs2pQrucytyn+y7nmcfOTiZ5/tpt9tsdrqAnt1u8wIh0C3WVdvtfFiqmEC3At57nQQSyVLPsptuG/h2QGLP3fzuVdtf9uen3W7z3rE+fj/0up3ng6Wcs9K2CIHcVGmdME7AwxqfCwck372PDdf/eJWw3e7Zi0iClLT6tZxMcGdufQKgnFirKd8YeB9+sO7/B89us3tGi+DXMjB9O89vKdecU0EjqUxKwzVi365AeQtF4fx3bCS1h/LDArtQWEhgjzWkUVLEWrwQB7V0qcn3wq2Qsuem5JDHs+qvfnh8fZWasANJKrxvLH1wOEsHvrJPgmcrzc0vHrqd58VhfubPOv9woaH6l7vuze4RvXu0RsiVNRjkq46fAqa5YAPYZ3dLl1vKGXBkKSj+iwPzei9odrdX3rpXSBUXssYdDt5kaY4uLBKMXS6AvR68kAS5wNh31dDuRegnmz3uuEIlkdVLBCmgUVOplieSQikQQS5wTiGA0LpFnDtcf7PbiEUI1fyeN94Pm14gaT6wOlXP5lOxVkX8lrMnI2VxmJd/HBFwFcIvLC4ZetzsylX9EgrzltyQIdl1qqWSQImxz5yU3Hw/dH/1SOfiNj2XabfZvYq05XDUscdefBPvgReFPdYErmf4snxot9m93N9/cR/P5h4Eh5O1YgkBGAEbXuXPebvmbpuUPj5DaQkoXs1fwoeUAeJ5fVF6UFXgUtFjEK4rAQO3Ca3wIvD+4qO42sFaA9Rfwnnu0ILgvL9sFOAl1TSMPEXIjjAdWjpS/wjsQMNczkljPIdgzauXnkkhIr9gv0haI9Qi0+6vuevQMVh0zjPX7HAbzEN+iGfC3LwU79zpvWMG86T77f7bLVFMhQ4UakKCCMZJUH1rIUW79Ox3YeRwdTEjUsMzK/29AjnwrudIzZ9lK49ILiW34w03386nWlSvEasRw6+vm82kYNvtNq/P718HggB30tktPz6KVEO8gvWE+PUz2/lIfZyHEYDnzZ09j1De7DYv78P+ciJQI7e3m/WyYrFSJirvG/EhREbCzVawewYPJSISfsDgCnZmVVh/ZchRlukGAN3Acl704+LSUcANFxCjv3vZrHxCMbLZvaoosnpjguAXqKhO1rP1yJU3SnwazKxhynNu7H4HXSlIi1R351ahLmjo5hHNy5SxoOZ1mMezXUZKu5sC9UcVtr4OsL4Ptuh4yVg4jkpOJ5KF238gYH5SR2KcdBOuSYHV4IHF7f5xs1HQ1dpu+aAS72BV0BZu8PD5BectoULuzn6ngEWEDqsK6B6iB/BFys9KBmJ3q6KhbW5pEvkMAbeOPBxNjZkXef/js6p1j+03u0cSvmj30MA13pP6qWSmrA7Aw9UfzwXeA9WntOTvg5k+3mv7V7GWZwhRV9q4JszrIwEW3ZYrG1zdcjuf2mpTdhUbery/f9z9z27z+HynUhJDXaXjKxV9ovSuNlkhc0aUnNW0/iI2Th2aiaz7l+Dvry/P1AhR9uLtItdjkZZyTHlRskmVytmLbsxw4ftcVo0xs7uoRXhD/Fklzo3y19LW5Q8TfZxQ4hVx1xGe7DjPe3Zt525E9HSwa7eknka7pivXtzhhnEJLrfTbsmM8+5SQcFTzT/RPtbweMX24i9t+O28PhwM9hysDEKhCGiocvwW7NRABEiRsKcKpx4KqZavqBVCQ1kQF+PS9DHJaGw8rEijDEskNX77A9VYWe2pElSNhPqjO19FpNMYlemu+PFDSUEXl1LydrlPOIXK9TSnDQsh3l2Qwzw9VtUFGAhxgb9UdpgZpLCVVdzsdxQ482hP9M0QloUgAQNU/B6N9w/toH+kOKPd4WoCJ0QxZTg867oFuHb2LQq046K1Ouh9ep0BTQrjytYegFKLI1Y4nKWqeD9HPoZsTv+/3witaTNfURTvpL6lBW6LLdal15wcHI9rdl6yixROmeFje3k5vp7fldMJ16OG0Kqj69Ou7X39hzSXzH1R7r/SdruUgXtt5fmjWW293P379J+Aw4O7AmdwTlqDTtp2P0WnOZv/7jueTJKyJ5UkE3opN0T/oayGKfWuhi/yPr7/5+k+qVBzIOaqKD/BU6C+cnh9/0f7v3i2eL4lNIEMviiIwqvDhRE+x6u4fX3/zzTdf/2i4MQ0ROygHVuI/mZ8OccBmNS7w7t0nWuyjDNsSnmBJmWhe0kmo43LHaLTbjxLAFeRuKSGACyWR2jfKdIiJ5VXA3z2fIYE6sOjPk3mGxl5c7MguRRJi/5SrvPWNrjjBXKv526xuPLXjp3GDXwjwcYOlWcuJDt7UUmFWkKlQIhscZVo3jNxAzIEZoxsEahCYAeWl+BICfr1KPUfOIgBJk2pwCuULdTmKD+OmjdInNc/42Pc4EI3H5mmvMonruNX/+if7q2qq4YwUYFD2InYdsxK0vOKhELQ0Vx+DQIuofToejwq16DVv97QnjSHG978s0bQKDcFLjS6OiFdUk/rr6PnM81MPZCYCgeyHh6eH/cPTl1+ONvbh4Qkg2m73QeS9Vlf3cr2AGlVNxMtj9OHJra7kZTsfo7/dG0sOqqCaJgjGVZZOrgKfR4srKhIfmVd9ptqKF+s+xQhALTziNaJhO7xVESwerE4/k5MtAKcLV1+e5vnU1iap26dYrA5j50rJ00Q1rjEKNd/bgDz5Ep607h+9erwLQsYCpg5Og/XIHMGb2/cDzk5urTYNB2iGCArV7qVyfLqWoP23C3M1zSkSHZr5CLIwqIm+/h5UPZ1O6mXLwvRBIxdwxmkMuBjDEahnhrCdj+q+h/fZx48f72hNmg7o6c9iM5Rul75pNEKM1mxMIPh/EiVxY5amlHFbRbA/+/78ww8ffnbWbsm1/au//vaXf+vqWawF6sgRxHDkVOXvyGhh9fCEc9NIZHZBd9n/88OHDx9+7in5gslr/ur3737/61fW+7kzO2BAC9ClOKWhosBtpkjRYDld5bY377VZ+Y8PP8QNrC4yfvrtu+++++73376VKtIlgE4tAi57ot/ZaAqS9KlZvdHbLNck7KSWi9lPP3386eNP/+7FfDkKjP78Lc9fvmU450oz0tBJHcgY+2UVBnk0xxkLivww6gmuDLuMA9K6ce/dakWAWemXh6y/suuAw0a3lWkJRshTPneXiHXFNVceNYoa6eenWJMA1aXBxNTk9ZNQDIfoGjKGG3nKTYV4bnQ2CgMv0ZW1ZR+t5TE2GT1yCVBrRAoIxicBB1E5WKWLJKnD3wG7cCtRfewgvBdq7UcHJ8gQL6iI38Y76wNIR+ST92lS55hBBvHiKC0nmSES7ZhsHMSCbp/j9o/enA9AkqYeGq/E8IKGEAJo30XaEmtOqlzazQToXz1P8pJQV7Rzx+iUVoIm3kr7/JkSe1SSSROg85TxImQUMcPXNKhDtWiX4Tt7I6NqKjFZpkGKdxIYrZXzJNiGCPnsdXVy+xxOCRdWreU12JjGmjIqkUzyzKgNmIwukibBuJoY+v/zbPeLE39mpAXVbRgXgAPbWx89uyhWM3GpzCOtwV5Ycxn3fn7240nQCRPUKJFxGa1sWp7yzRKRrO570CRVhM1qpzUeVmMSveyP53wdzxhYE7qwMuKNAWZUQbCFhrOqZ7dO2onOM5/l06MvL/rvXhZG7vunpydG7sIuBVYgP9NQfb9CO6zD6uJCU6ETQkluMgLf+IAnYHsNxeRY6yx2FJrjawqZcqcRvUpZrLqM5tT51fvyrJHnOnDF1vpWSux/BUggmSZAyrWdvnTneHydhC8njEyG23L4CY9pjJGVFDrlI0irqXVm/kyekM/VEooFPvl2CRZVUV7V3pF7r+NBQpXV5qOEijhkZNoRHeqFuLlDN7RT4mZiE/E9AY2tOl6KG3EX7JaJs2j/F2s9085RUwXNpJzU3cHuw4ka5SWESxmfY7GPvq5QWqalADojTsO+XJKjJr66EWQF4tUQG1/fGWgiO8VO+LdkNL7DEzNeff9HQ3x9+2R1aABfFUMUlvrZ/w/HRz/wJox81QAAAABJRU5ErkJggg==';
const CACHE_MS = 45000;
const ACT_MAX = 3;   // Active tasks per person at once

// ---------- small helpers ----------
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = s => b64u(enc.encode(s));
const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
const bucket = s => s === 'Cancelled' ? 'cancelled' : s === 'Archived' ? 'trash' : !s || s === 'Backlog' ? 'backlog' : s === 'TODO' ? 'todo' : s === 'ACTIVE' ? 'active' : CLOSED.includes(s) ? 'done' : BLOCKED.includes(s) ? 'blocked' : 'todo';
const LABEL = { todo: 'To do', paused: 'Paused', active: 'Active', blocked: 'Blocked', done: 'Done', backlog: 'Backlog', cancelled: 'Cancelled', trash: 'In trash' };
// task types (the site's Types board): work (default), milestone (one day or a range: start + deadline, no timer), routine (a repeat rule; each time it comes up it is To do, Active or Done)
const workDay = () => riyadhDay(new Date(Date.now() - 9 * 3600e3));   // the site's day: it turns over at 9:00 Riyadh
const DAYN = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const dnumW = d => Math.floor(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 864e5);
// default deadline for a new task: it starts the moment it is made; it is due at the end of its 3rd work day, the start day counting as day 1 when it is a work day (Fri/Sat skipped)
function defaultDue(day) { let d = dnumW(day); const wd = x => new Date(x * 864e5).getUTCDay(); let n = 0; for (;;) { if (![5, 6].includes(wd(d))) n++; if (n >= 3) break; d++; } return new Date(d * 864e5).toISOString().slice(0, 10); }
function repOfW(t) { const r = (t && t.rep) || {}; return { md: Math.min(31, Math.max(1, Number(r.md) || new Date(dnumW(String((t && t.start) || '2026-01-01')) * 864e5).getUTCDate() || 1)), n: Math.max(1, Number(r.n) || 1), u: ['d', 'm'].includes(r.u) ? r.u : 'w', days: Array.isArray(r.days) && r.days.length ? r.days.map(Number) : [0], end: ['date', 'count'].includes(r.end) ? r.end : 'never', until: String(r.until || ''), count: Math.max(1, Number(r.count) || 10), time: r.time || '' }; }
function routineDue(t, day) { const r = repOfW(t), s0 = dnumW(String(t.start || day).slice(0, 10)), d1 = dnumW(day); if (isNaN(s0) || d1 < s0) return false; if (r.end === 'date' && r.until && d1 > dnumW(r.until)) return false;
  const wk0 = s0 - new Date(s0 * 864e5).getUTCDay(); let cnt = 0, hitD = false;
  const s0d = new Date(s0 * 864e5);
  for (let d = s0; d <= d1; d++) { const dt = new Date(d * 864e5), mdays = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate(); const hit = r.u === 'm' ? (dt.getUTCDate() === Math.min(r.md, mdays) && ((dt.getUTCFullYear() - s0d.getUTCFullYear()) * 12 + dt.getUTCMonth() - s0d.getUTCMonth()) % r.n === 0) : r.u === 'd' ? (d - s0) % r.n === 0 : (r.days.includes(new Date(d * 864e5).getUTCDay()) && Math.floor((d - wk0) / 7) % r.n === 0); if (!hit) continue; cnt++; if (d === d1) hitD = true; }
  return hitD && !(r.end === 'count' && cnt > r.count); }
function repTxtW(t) { const r = repOfW(t); return (r.u === 'm' ? (r.n === 1 ? 'monthly' : 'every ' + r.n + ' months') + ' on day ' + r.md : r.u === 'd' ? (r.n === 1 ? 'every day' : 'every ' + r.n + ' days') : (r.n === 1 ? 'every ' : 'every ' + r.n + ' weeks on ') + r.days.map(d => DAYN[d]).join(' ')) + (r.time ? ' at ' + r.time : '') + (r.end === 'date' ? ', until ' + r.until : r.end === 'count' ? ', ' + r.count + ' times' : ''); }
const stripObj = n => String(n || '').replace(/^\s*OBJ\s*[:\-]\s*/i, '');
const capName = n => { n = String(n || '').trim().replace(/\s+/g, ' '); return n ? n[0].toUpperCase() + n.slice(1) : n; };

// ---------- Google auth (service account -> access token) ----------
let TOKEN = { v: '', exp: 0 };
async function saKey(env) { return typeof env.SA_KEY === 'string' ? JSON.parse(env.SA_KEY) : env.SA_KEY; }
async function importPk(pem) {
  const b = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const bytes = Uint8Array.from(b, c => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', bytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}
let TOKEN_P = null;
async function accessToken(env) {
  if (TOKEN.v && Date.now() < TOKEN.exp - 60000) return TOKEN.v;
  if (TOKEN_P) return TOKEN_P;   // one sign-in shared by every read that starts at once
  TOKEN_P = accessToken0(env).finally(() => { TOKEN_P = null; });
  return TOKEN_P;
}
async function accessToken0(env) {
  /* speed: a fresh server copy reuses the Google token kept in Cloudflare KV (a few ms) instead of signing in again (~0.4s) */
  try { if (env.OPS_KV) { const c = await env.OPS_KV.get('gtoken', { type: 'json', cacheTtl: 1800 }); if (c && c.v && Date.now() < c.exp - 120000) { TOKEN = c; return c.v; } if (c) { const d = await env.OPS_KV.get('gtoken', { type: 'json' }); if (d && d.v && Date.now() < d.exp - 120000) { TOKEN = d; return d.v; } } } } catch (e) {}
  const sa = await saKey(env), now = Math.floor(Date.now() / 1000);
  const head = b64uStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64uStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await importPk(sa.private_key), enc.encode(head + '.' + body));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + head + '.' + body + '.' + b64u(sig) });
  const j = await r.json(); if (!j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status));
  TOKEN = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  try { if (env.OPS_KV) { const p = env.OPS_KV.put('gtoken', JSON.stringify(TOKEN), { expirationTtl: 3500 }).catch(() => {}); if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(p); } } catch (e) {}
  return TOKEN.v;
}

// founder token = HMAC(service key, email): nothing extra to store, and a new service key rotates every link
async function founderToken(env, email) {
  const sa = await saKey(env);
  const k = await crypto.subtle.importKey('raw', enc.encode(sa.private_key_id + '|' + sa.private_key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode('offbox-ops-mcp:' + String(email).toLowerCase()))).slice(0, 32);
}

// ---------- Firestore REST ----------
const base = env => `https://firestore.googleapis.com/v1/projects/${env.PROJECT || PROJECT_DEFAULT}/databases/(default)/documents`;
function fromV(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue; if ('nullValue' in v) return null; if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromV);
  if ('mapValue' in v) { const o = {}; Object.entries(v.mapValue.fields || {}).forEach(([k, x]) => { o[k] = fromV(x); }); return o; }
  return null;
}
function toV(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toV) } };
  if (typeof x === 'object') { const f = {}; Object.entries(x).forEach(([k, v]) => { f[k] = toV(v); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(x) };
}
const docObj = d => { const o = { id: d.name.split('/').pop() }; Object.entries(d.fields || {}).forEach(([k, v]) => { o[k] = fromV(v); }); return o; };
let TRC = [];   // how long each trip took, written in the usage line
async function fs(env, path, opt = {}) {
  const t0 = Date.now(), tok = await accessToken(env), t1 = Date.now(), my = TRC;
  const r = await fetch(base(env) + path, { ...opt, headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' } });
  const j = await r.json().catch(() => ({})); my.push((/:commit/.test(path) ? 'w' : /:runQuery/.test(path) ? 'q' : 'r') + (Date.now() - t1) + (t1 - t0 > 5 ? '(key' + (t1 - t0) + ')' : '') + (r.ok ? '' : '!' + r.status));
  try { const m = String(opt.method || 'GET').toUpperCase(); if (r.ok && (m === 'GET' || /:runQuery|:batchGet/.test(path))) RDC.n += Array.isArray(j) ? Math.max(1, j.filter(x => x && (x.document || x.found)).length) : j.documents ? Math.max(1, j.documents.length) : 1; } catch (e) {}   // count our own database reads for the daily read alert
  if (!r.ok) throw new Error('Live layer error ' + r.status + ': ' + ((j.error && j.error.message) || '').slice(0, 200));
  return j;
}
async function getDoc0(env, path) { try { return docObj(await fs(env, '/' + path)); } catch (e) { if (/ 404/.test(e.message)) return null; throw e; } }
/* per-request read memo: a tool's reads are started together up front (prefetch) instead of one after another; any write clears it */
let MEMO = new Map();
function getDoc(env, path) { let p = MEMO.get(path); if (!p) { p = getDoc0(env, path); MEMO.set(path, p); p.catch(() => MEMO.delete(path)); } return p.then(d => d && typeof d === 'object' ? JSON.parse(JSON.stringify(d)) : d); }

let CACHE = { at: 0, tasks: null, people: null, objectives: null };
// Open tasks: one full read is shared by every connector call (Cloudflare's cache) and refreshed every 30 minutes.
// Every call still checks what changed since the last check (only the changed tasks are read, usually 0-3), so the
// AI always sees teammates' changes live. The connector's own writes patch the shared copy in place.
// READ SAVER (17 Dec 2026): the open-tasks list is kept in Cloudflare KV (free, not Google). A cold start reads the snapshot from KV
// and then asks the database only for the tasks changed since it: a handful of reads instead of every open task.
// A full re-read happens about once a day (every write bumps updatedAt, so the delta catches everything else). KV writes are spaced (free plan: 1,000 a day).
// KV writes are the tightest limit (1,000 a day for everything). The saved list is a starting point only: whoever reads it still asks the
// database for what changed since. So it is saved again only when tasks changed and the saved copy is 30 minutes old (10 when many changed).
let ENVG = null, KV_PUT_AT = 0, KV_SAVED = 0, KV_NEWS = 0, KV_OFF = 0;
const kvFail = e => { if (/limit|429/i.test(String(e && e.message || e))) KV_OFF = Date.now() + 600000; };   // over the daily limit: extras stop trying for a while, real saves still try
const FULL_MS_KV = 20 * 3600000, FULL_MS_NOKV = 1800000, CK = 'https://offbox-ops.cache/open-tasks-v2', KVK = 'open-tasks-v1';
const FULL_MS_NOW = () => (ENVG && ENVG.OPS_KV ? FULL_MS_KV : FULL_MS_NOKV);
async function sharedGet() {
  try { if (ENVG && ENVG.OPS_KV) { const c = await ENVG.OPS_KV.get(KVK, 'json'); if (c) { KV_SAVED = c.since || c.at || 0; return c; } } } catch (e) {}
  try { const r = await caches.default.match(CK); return r ? await r.json() : null; } catch (e) { return null; } }
async function sharedPut(c) {
  if (ENVG && ENVG.OPS_KV) { const now = Date.now(), age = now - KV_SAVED; if (now < KV_OFF || now - KV_PUT_AT < 180000 || (KV_SAVED && (!KV_NEWS || age < (KV_NEWS >= 40 ? 600000 : 1800000)))) return; KV_PUT_AT = now; KV_SAVED = c.since || now; KV_NEWS = 0;
    const p = ENVG.OPS_KV.put(KVK, JSON.stringify(c)).catch(kvFail); if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(p); return; }
  try { await caches.default.put(CK, new Response(JSON.stringify(c), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + FULL_MS_NOKV / 1000 } })); } catch (e) {} }
let OT_PRE = null;
async function openTasks(env, fresh) {
  if (OT_PRE) { const p = OT_PRE; OT_PRE = null; return p; }   /* started early by the prefetch */
  return openTasks0(env, fresh);
}
async function openTasks0(env, fresh) {
  let c = (CACHE.tasks && CACHE.full) ? { at: CACHE.full, since: CACHE.since, tasks: CACHE.tasks } : await sharedGet();
  if (!c || !c.tasks || Date.now() - c.at > FULL_MS_NOW()) {
    const now = Date.now();
    const rows = await fs(env, ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'tasks' }], where: { fieldFilter: { field: { fieldPath: 'open' }, op: 'EQUAL', value: { booleanValue: true } } } } }) });
    KV_SAVED = 0; c = { at: now, since: now, tasks: rows.filter(r => r.document).map(r => docObj(r.document)).filter(t => !t.archived) };
  } else if (Date.now() - (c.since || 0) > 1500) {
    // live check: only the tasks changed since the last look (a few seconds of overlap so nothing slips between)
    const now = Date.now(), from = new Date((c.since || c.at) - 10000).toISOString();
    const rows = await fs(env, ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'tasks' }], where: { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: { timestampValue: from } } } } }) });
    const list = c.tasks.slice(), was = new Map(list.map(x => [x.id, x.updatedAt])); rows.forEach(r => { if (!r.document) return; const d = docObj(r.document); if (was.has(d.id) ? was.get(d.id) !== d.updatedAt : d.open !== false && !d.archived) KV_NEWS++; });
    rows.filter(r => r.document).map(r => docObj(r.document)).forEach(t => { const i = list.findIndex(x => x.id === t.id);
      if (t.open === false || t.archived) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = t; else list.push(t); });
    c = { at: c.at, since: now, tasks: list };
  }
  CACHE.tasks = c.tasks; CACHE.full = c.at; CACHE.since = c.since; CACHE.at = Date.now(); await sharedPut(c);
  return CACHE.tasks;
}
const PK = 'https://offbox-ops.cache/people-v1';
const QUICK_OBJ = '39f7e65326ef81fc82bbfeeae0d71f3d';   // Infrastructure > Operations: home of the Quick tasks folder
async function people(env) {   /* the team list lives in Cloudflare's shared cache too: every request used to start with a ~1s read of it */
  if (CACHE.people && Date.now() - (CACHE.pAt || 0) < 600000) return CACHE.people;
  try { if (env && env.OPS_KV) { const c = await env.OPS_KV.get('people-v1', { type: 'json', cacheTtl: 1800 }); if (c && c.list && Date.now() - c.at < 3600000) { CACHE.people = c.list; CACHE.pAt = Date.now(); return c.list; } } } catch (e) {}
  try { const r = await caches.default.match(PK); if (r) { const c = await r.json(); if (c && c.list && Date.now() - c.at < 600000) { CACHE.people = c.list; CACHE.pAt = c.at; return c.list; } } } catch (e) {}
  let d; try { d = await getDoc(env, 'meta/people'); } catch (e) {   // the live layer is down or out of quota: use the last saved team list, however old
    let old = CACHE.people; try { if (!old && env && env.OPS_KV) { const c = await env.OPS_KV.get('people-v1', 'json'); old = c && c.list; } } catch (x) {}
    if (old && old.length) return old; throw e; }
  CACHE.people = (d && d.list) || []; CACHE.pAt = Date.now();
  try { if (env && env.OPS_KV) { const p = env.OPS_KV.put('people-v1', JSON.stringify({ at: CACHE.pAt, list: CACHE.people })).catch(() => {}); if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(p); } } catch (e) {}
  try { await caches.default.put(PK, new Response(JSON.stringify({ at: CACHE.pAt, list: CACHE.people }), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=600' } })); } catch (e) {}
  return CACHE.people;
}
function queryEq(env, field, value, coll) {   /* memoized per request like getDoc; any write forgets all searches */
  const k = 'q:' + (coll || 'tasks') + ':' + field + ':' + JSON.stringify(value); let p = MEMO.get(k);
  if (!p) { p = queryEq0(env, field, value, coll); MEMO.set(k, p); p.catch(() => MEMO.delete(k)); }
  return p.then(r => JSON.parse(JSON.stringify(r)));
}
async function queryEq0(env, field, value, coll) {
  const rows = await fs(env, ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: coll || 'tasks' }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toV(value) } } } }) });
  return rows.filter(r => r.document).map(r => docObj(r.document));
}
async function commit(env, writes) {
  const forget = () => { [...MEMO.keys()].forEach(k => { if (k.startsWith('q:')) MEMO.delete(k); }); writes.forEach(w => { const n = (w.update && w.update.name) || w.delete || (w.transform && w.transform.document) || ''; const i = String(n).indexOf('/documents/'); if (i >= 0) MEMO.delete(String(n).slice(i + 11)); }); };   /* only what was written is read again */
  forget();
  await fs(env, ':commit', { method: 'POST', body: JSON.stringify({ writes }) });
  forget();
  // patch the cached open tasks with what we just wrote, instead of re-reading everything
  let list = CACHE.tasks; if (!list) { const hit = await sharedGet(); list = hit && hit.tasks; }
  if (!list) return;
  list = list.slice(); let touched = false;
  writes.forEach(w => {
    const name = (w.update && w.update.name) || w.delete || ''; const m = String(name).match(/\/documents\/tasks\/([^/]+)$/); if (!m) return;
    const id = m[1], i = list.findIndex(t => t.id === id); touched = true;
    if (w.delete) { if (i >= 0) list.splice(i, 1); return; }
    const f = {}; Object.entries(w.update.fields || {}).forEach(([k, v]) => { f[k] = fromV(v); });
    (w.updateTransforms || []).forEach(x => { if (x.setToServerValue) f[x.fieldPath] = new Date().toISOString(); if (x.appendMissingElements) { const cur = i >= 0 ? (list[i][x.fieldPath] || []) : []; f[x.fieldPath] = [...new Set([...cur, ...x.appendMissingElements.values.map(fromV)])]; } });
    const t = w.updateMask && i >= 0 ? { ...list[i], ...f } : { id, ...f };
    if (t.open === false || t.archived) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = t; else if (!w.updateMask) list.push(t);   /* a reopened task is read whole, never kept as a piece */
  });
  if (!touched) return;
  CACHE.tasks = list; if (CACHE.full) await sharedPut({ at: CACHE.full, since: CACHE.since || CACHE.full, tasks: list });
}
function updateWrite(env, id, fields, dirtyFields, who) {
  const all = { ...fields, updatedBy: who, dirty: true, source: 'mcp' };
  const w = { update: { name: `projects/${env.PROJECT || PROJECT_DEFAULT}/databases/(default)/documents/tasks/${id}`, fields: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, toV(v)])) },
    updateMask: { fieldPaths: Object.keys(all) }, currentDocument: { exists: true },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] };
  if (dirtyFields.length) w.updateTransforms.push({ fieldPath: 'dirtyFields', appendMissingElements: { values: dirtyFields.map(toV) } });
  return w;
}

// ---------- a person has three blockers at most; the rest are paused blockers and come up when one is solved ----------
const BLK_MAX = 3, blkAt = t => Number(t.block.at) || Date.parse(t.block.day || '') || 0;
function blkLine(tasks, by, sel) {   // everything waiting on this person, in turn: critical first, then whoever was blocked first
  const E = [].concat(by).map(e => String(e || '').toLowerCase()), par = new Set(tasks.map(t => t.parentId));
  return tasks.filter(t => bucket(t.status) === 'blocked' && t.block && t.block.by && E.includes(String(t.block.by).toLowerCase()) && !par.has(t.id) && !(t.notionId && par.has(t.notionId)) && (!sel || sel(t)))
    .sort((x, y) => (y.priority === 'P4') - (x.priority === 'P4') || blkAt(x) - blkAt(y) || String(x.deadline || '9').localeCompare(String(y.deadline || '9')) || String(x.id).localeCompare(String(y.id)));
}
const blkTurn = (tasks, t) => { const i = t && t.block ? blkLine(tasks, t.block.by).findIndex(x => x.id === t.id) : -1; return i >= BLK_MAX ? i + 1 : 0; };   // 0 = they see it now, 4 = fourth in line

// ---------- people ----------
function personOf(list, s) {
  s = String(s || '').trim().toLowerCase(); if (!s) return null;
  return list.find(p => p.email === s || (p.alt || []).includes(s)) || list.find(p => String(p.name || '').toLowerCase() === s)
    || list.find(p => String(p.name || '').toLowerCase().split(/\s+/)[0] === s.split(/\s+/)[0]) || null;
}
const nameOfEmail = (list, e) => { const p = personOf(list, e); return p ? String(p.name || e).split(' ')[0] : String(e || '').split('@')[0]; };
const ownerOf = t => (t.assigneeEmails || [])[0] || '';
const mine = (t, me) => (t.assigneeEmails || []).some(e => me.emails.includes(e));

// ---------- tree / formatting ----------
function index(tasks) { const by = new Map(), kids = new Map(); tasks.forEach(t => { by.set(t.id, t); if (t.notionId) by.set(t.notionId, t); });
  tasks.forEach(t => { const p = t.parentId || ''; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(t); }); return { by, kids }; }
function hasKids(ix, t) { return (ix.kids.get(t.id) || []).length || (t.notionId && (ix.kids.get(t.notionId) || []).length); }
function path(ix, t) { const out = []; let p = ix.by.get(t.parentId), n = 0, last = t; while (p && n++ < 6) { out.unshift(stripObj(p.name)); last = p; p = ix.by.get(p.parentId); }
  if (last.parentId && !ix.by.get(last.parentId) && last.parentName) out.unshift(stripObj(last.parentName));   // parent closed: still show its name
  if (t.pillarName && out[0] !== t.pillarName) out.unshift(t.pillarName); return out.join(' › '); }
const WK_SEGS = [[9 * 60, 13 * 60], [14 * 60, 17 * 60]], WK_DAYS = [0, 1, 2, 3, 4], RIY = 3 * 3600e3;
function workMs(a, b) { if (!(b > a)) return 0; a = Math.max(a, b - 120 * 864e5); let tot = 0;
  for (let d = Math.floor((a + RIY) / 864e5) * 864e5 - RIY; d < b; d += 864e5) { if (!WK_DAYS.includes(new Date(d + RIY).getUTCDay())) continue;
    for (const [s, e] of WK_SEGS) { const x = Math.max(a, d + s * 60e3), y = Math.min(b, d + e * 60e3); if (y > x) tot += y - x; } }
  return tot; }
const tKey = e => String(e || 'unknown').replace(/\./g, ',');
function tmPeopleW(t, par) { const m = t.tm || {}, out = {}, add = (k, f, v) => { if (!v) return; const e = String(k).replace(/,/g, '.'); (out[e] = out[e] || { email: e, act: 0, blk: 0 })[f] += v; };
  Object.entries(m.act || {}).forEach(([k, v]) => add(k, 'act', Number(v) || 0)); Object.entries(m.blk || {}).forEach(([k, v]) => add(k, 'blk', Number(v) || 0));
  if (t.actMs) add(tKey((t.assigneeEmails || [])[0]), 'act', Number(t.actMs));
  if (bucket(t.status) === 'active' && !par) { const a0 = Number(t.actAt) || Date.parse(t.updatedAt || '') || 0; if (a0) { const w = workMs(a0, Date.now()); (Array.isArray(t.actBy) ? t.actBy : t.actBy ? [t.actBy] : (t.assigneeEmails || []).slice(0, 4)).forEach(e => add(tKey(e), 'act', w)); } }
  if (bucket(t.status) === 'blocked' && t.blkAt) add(tKey(t.blkBy || (t.block && t.block.by)), 'blk', workMs(Number(t.blkAt), Date.now()));
  return Object.values(out).sort((x, y) => (y.act + y.blk) - (x.act + x.blk)); }
// the connector books Active time itself, so a stretch is never lost or double counted when the owner's page is closed
function closeAct(t) { if (!t.actAt) return { actAt: 0 }; const m = { act: { ...((t.tm && t.tm.act) || {}) }, blk: { ...((t.tm && t.tm.blk) || {}) } };
  if (bucket(t.status) === 'active') { const w = workMs(Number(t.actAt), Date.now()); (Array.isArray(t.actBy) && t.actBy.length ? t.actBy : (t.assigneeEmails || []).slice(0, 4)).forEach(e => { const k = tKey(e); m.act[k] = (Number(m.act[k]) || 0) + w; }); }
  return { tm: m, actAt: 0 }; }
function actTotalW(t, par) { const own = tKey((t.assigneeEmails || [])[0]), m = (t.tm && t.tm.act) || {}; let s = (Number(m[own]) || 0) + (Number(t.actMs) || 0);
  if (bucket(t.status) === 'active' && !par) { const a0 = Number(t.actAt) || Date.parse(t.updatedAt || '') || 0; if (a0) s += workMs(a0, Date.now()); } return s; }
// every task timer (Active, Blocked, in review) counts work hours only
const fmtMs = ms => { const m = Math.floor(ms / 60e3), h = Math.floor(m / 60); return h ? `${h}h ${m % 60}m` : `${m}m`; };
function line(ix, list, t, opt = {}) {
  const b = (t.parked && bucket(t.status) === 'todo') ? 'paused' : bucket(t.status), due = t.deadline ? t.deadline.slice(5) : '', today = riyadhDay();
  const late = t.deadline && t.deadline < today && !['done', 'cancelled', 'trash'].includes(b) ? ' LATE' : '';
  const who = opt.who ? ' · ' + (t.assigneeEmails || []).map(e => nameOfEmail(list, e)).join('+') : '';
  const blk = bucket(t.status) === 'blocked' ? (hasKids(ix, t) ? ' · a subtask under it is blocked' : t.block && t.block.by ? ` · ${blockLabelOf(t)} · ${nameOfEmail(list, t.block.by)}: ${String(t.block.why || '').slice(0, 80)}` : ' · NO BLOCKER SET') : '';
  const prL = { P4: 'CRITICAL', P3: 'High', P2: 'Medium', P1: 'Low', P0: 'Optional' }[String(t.priority || '').trim()] || '';
  const hrs = t.hours || t.estimate ? ` · ${t.hours || 0}h booked${t.estimate ? ' of ' + t.estimate + 'h est' : ''}` : '', pr = prL ? ' · ' + prL : '', act = actTotalW(t, !!hasKids(ix, t)), tim = act >= 60e3 ? ` · ${fmtMs(act)} on the clock` : '';
  const tyl = t.review && b === 'todo' ? 'Ready for review · from ' + nameOfEmail(list, t.review.by) : t.type === 'milestone' ? 'Milestone · ' + (b === 'done' ? 'Done' : 'Upcoming') : t.type === 'routine' && b !== 'done' ? 'Routine · ' + repTxtW(t) + ((t.occ || {})[workDay()] ? ' · today ' + (t.occ[workDay()] === 'skip' ? 'skipped' : 'done') : routineDue(t, workDay()) ? ' · due today' : '') : LABEL[b];
  return `- ${t.name}${opt.par && opt.ix0 && hasKids(opt.ix0, t) ? ' (PARENT: status follows its subtasks)' : ''} [${tyl}${pr}${due ? ' · due ' + due : ''}${late}${hrs}${tim}${who}${blk}] ${opt.path === false ? '' : '(' + path(ix, t) + ') '}id:${t.id}`;
}

// ---------- context (the task's page: docs/<taskId>, the same live page the panel shows) ----------
const escH = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// inline: **bold** *italic* ~~strike~~ __underline__ `code` [text](url) {red}coloured{/} {red_background}highlight{/} @Name (mention) [[task:<id>]] (task button)
let PEOPLE_FOR_MD = [];
const inlineH = t => {
  const codes = []; let h = escH(t).replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  h = h.replace(/\[\[task:([\w-]+)(?:\|([^\]]+))?\]\]/g, (m, id, nm) => `<span class="tlink" data-tk="${id}" contenteditable="false"><i class="ti ti-file-text"></i>${nm || 'Task'}</span>`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<u>$1</u>').replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?=[^\w*]|$)/g, '$1<i>$2</i>')
    .replace(/\{([a-z]+(?:_background)?)\}([\s\S]*?)\{\/\}/g, (m, c, x) => `<span data-c="${c}">${x}</span>`)
    .replace(/(^|\s)@([A-Za-z؀-ۿ]+)/g, (m, sp, n) => { const p = PEOPLE_FOR_MD.find(q => String(q.name).toLowerCase().split(' ')[0] === n.toLowerCase()); return p ? `${sp}<span class="mention" data-m="${p.email}" contenteditable="false">@${escH(String(p.name).split(' ')[0])}</span>` : m; });
  return h.replace(/\u0000(\d+)\u0000/g, (m, k) => `<code>${codes[+k]}</code>`);
};
const newBid = () => 'b' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
// Page syntax (one block per line; indent 2 spaces per level):
//  # / ## / ### heading · - bullet · 1. numbered · - [ ] / - [x] to-do · > quote · !> 💡 callout · + toggle (+# +## +### toggle headings;
//  indented lines under it go inside) · --- divider · === page break · ``` code (```js for a language) · | a | b | table (|---| after the first row = header row)
function mdBlocks(md) {
  const L = String(md || '').replace(/\r/g, '').split('\n'), out = [];
  const B = (k, t, extra) => out.push(Object.assign({ id: newBid(), k, t: t === undefined ? '' : t, h: 1 }, extra || {}));
  for (let i = 0; i < L.length; i++) {
    const raw = L[i].replace(/\s+$/, ''); if (!raw.trim()) continue;
    const ind = (raw.match(/^ */)[0].length / 2) | 0, l = raw.trim(), dd = ind ? { d: Math.min(ind, 8) } : {};
    let m;
    if ((m = l.match(/^```\s*([\w+-]*)/))) { const code = []; while (++i < L.length && !/^\s*```/.test(L[i])) code.push(L[i]); B('code', code.join('\n'), { lang: m[1] || '', ...dd }); continue; }
    if (/^\|.*\|$/.test(l)) { const rows = []; let hdr = false; i--; while (i + 1 < L.length && /^\s*\|.*\|\s*$/.test(L[i + 1])) { const r = L[++i].trim().slice(1, -1).split('|').map(c => c.trim()); if (r.every(c => /^:?-{2,}:?$/.test(c))) { hdr = rows.length === 1; continue; } rows.push(r.map(inlineH)); }
      const w = Math.max(...rows.map(r => r.length)); B('table', '', { rows: rows.map(r => r.concat(Array(w - r.length).fill(''))), hdr, ...dd }); continue; }
    if (/^-{3,}$/.test(l)) { B('divider', '', dd); continue; }
    if (/^={3,}$/.test(l)) { B('pagebreak', '', dd); continue; }
    if ((m = l.match(/^\+(#{1,3})?\s+(.*)/))) { B('toggle', inlineH(m[2]), { ...(m[1] ? { lv: m[1].length } : {}), ...dd }); continue; }
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) { B('heading_' + m[1].length, inlineH(m[2]), dd); continue; }
    if ((m = l.match(/^!>\s*(\p{Extended_Pictographic}️?)?\s*(.*)/u))) { B('callout', inlineH(m[2]), { em: m[1] || '💡', ...dd }); continue; }
    if ((m = l.match(/^>\s?(.*)/))) { B('quote', inlineH(m[1]), dd); continue; }
    if ((m = l.match(/^[-*•]\s+\[( |x|X)\]\s*(.*)/))) { B('to_do', inlineH(m[2]), { x: m[1].toLowerCase() === 'x', ...dd }); continue; }
    if ((m = l.match(/^[-*•]\s+(.*)/))) { B('bulleted_list_item', inlineH(m[1]), dd); continue; }
    if ((m = l.match(/^\d+[.)]\s+(.*)/))) { B('numbered_list_item', inlineH(m[1]), dd); continue; }
    B('paragraph', inlineH(l), dd);
  }
  return out;
}
const htmlText = h => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
async function readContext(env, id) {
  const d = await getDoc(env, 'docs/' + id); if (!d || !d.b) return '';
  const pre = { heading_2: '## ', heading_3: '### ', heading_1: '# ', bulleted_list_item: '- ', numbered_list_item: '1. ', quote: '> ' };
  return (d.order || Object.keys(d.b)).map(k => d.b[k]).filter(Boolean).map(b => {
    const ind = '  '.repeat(b.d || 0);
    if (b.k === 'divider') return ind + '---'; if (b.k === 'pagebreak') return ind + '===';
    if (b.k === 'code') return ind + '```' + (b.lang || '') + '\n' + b.t + '\n```';
    if (b.k === 'to_do') return ind + '- [' + (b.x ? 'x' : ' ') + '] ' + htmlText(b.t);
    if (b.k === 'toggle') return ind + '+' + (b.lv ? '#'.repeat(b.lv) : '') + ' ' + htmlText(b.t);
    if (b.k === 'callout') return ind + '!> ' + (b.em || '') + ' ' + htmlText(b.t);
    if (b.k === 'table') { let rows = []; try { rows = b.rows || JSON.parse(b.rj || '[]'); } catch (e) {} return rows.map((r, n) => ind + '| ' + r.map(htmlText).join(' | ') + ' |' + (n === 0 && b.hdr ? '\n' + ind + '|' + r.map(() => '---').join('|') + '|' : '')).join('\n'); }
    if (b.k === 'image') return ind + '[image]'; if (b.k === 'file') return ind + '[file: ' + (b.name || '') + ']'; if (b.k === 'raw') return ind + '[embedded Notion block]';
    return ind + (pre[b.k] || '') + htmlText(b.t);
  }).filter(x => x.trim()).join('\n');
}
// notionSig 'mcp' never matches Notion, so the panel keeps this text and pushes it to Notion (it never pulls an empty page over it)
// patch: change one block (found by part of its text) in place; nothing else on the page is touched or reordered
async function patchContext(env, id, find, md, who) {
  const q = String(find || '').trim().toLowerCase(); if (!q) return 'Patch needs find: part of the text of the line to change.';
  PEOPLE_FOR_MD = await people(env);
  const d = await getDoc(env, 'docs/' + id); if (!d || !d.b) return 'That task page is empty; use context_mode=append.';
  const order = (d.order || Object.keys(d.b)).filter(k => d.b[k]), hits = order.filter(k => htmlText(d.b[k].t).toLowerCase().includes(q));
  if (!hits.length) return 'No line on the page contains "' + find + '". Nothing changed.';
  if (hits.length > 1) return hits.length + ' lines contain "' + find + '"; give a longer part of the text. Nothing changed.';
  const nb = mdBlocks(md); if (!nb.length) return 'The new text is empty; nothing changed (lines are never deleted this way).';
  const k = hits[0], at = order.indexOf(k), b = { ...d.b };
  const ins = nb.map((x, n) => { const o = { ...x, id: n ? x.id : k, d: x.d || d.b[k].d || 0 }; if (o.rows) { o.rj = JSON.stringify(o.rows); delete o.rows; } if (!o.d) delete o.d; return o; });
  ins.forEach(o => { b[o.id] = o; });
  const newOrder = [...order.slice(0, at), ...ins.map(o => o.id), ...order.slice(at + 1)];
  await commit(env, [setWrite(env, 'docs/' + id, { order: newOrder, b, notionSig: 'mcp', task: id, updatedBy: who }, ['updatedAt'])]);
  return '';
}
async function writeContext(env, id, md, mode, who) {
  PEOPLE_FOR_MD = await people(env);
  const add = mdBlocks(md); if (!add.length) return;
  const cur = mode === 'replace' ? null : await getDoc(env, 'docs/' + id);
  const keep = cur && cur.b ? (cur.order || Object.keys(cur.b)).filter(k => cur.b[k] && (htmlText(cur.b[k].t) || cur.b[k].k !== 'paragraph')) : [];
  const b = {}; keep.forEach(k => { b[k] = cur.b[k]; }); add.forEach(x => { const o = { ...x }; if (o.rows) { o.rj = JSON.stringify(o.rows); delete o.rows; } b[x.id] = o; });
  await commit(env, [setWrite(env, 'docs/' + id, { order: [...keep, ...add.map(x => x.id)], b, notionSig: 'mcp', task: id, updatedBy: who }, ['updatedAt'])]);
}

// ---------- time: one running timer per founder (timers/<email>); minutes go into today's day sheet (hours/<day>_<email>),
// the same sheet the Log Out uses; the task's total hours move too (like log_hours).
const minsBetween = (a, b) => Math.round(workMs(Number(a) || 0, Number(b) || 0) / 60000);   // work hours only, like every task timer
function dayMinutesWrite(env, email, day, cur, items) {   // items: [{id, name, min}] (min may be negative to correct)
  const path = 'hours/' + day + '_' + email, map = new Map(((cur && cur.items) || []).map(i => [i.id, { ...i }]));
  items.forEach(i => { const o = map.get(i.id) || { id: i.id, name: String(i.name || '').slice(0, 200), min: 0 }; o.min = Math.max(0, (Number(o.min) || 0) + i.min); if (i.name) o.name = String(i.name).slice(0, 200); map.set(i.id, o); });
  const list = [...map.values()].filter(i => i.min > 0 || (cur && (cur.items || []).some(x => x.id === i.id))), total = list.reduce((x, i) => x + (i.min || 0), 0);
  const w = setWrite(env, path, { day, email, total, other: (cur && cur.other) || 0, items: list }); w._list = list; return w;
}
async function addDayMinutes(env, email, day, items) {
  const cur = await getDoc(env, 'hours/' + day + '_' + email), w = dayMinutesWrite(env, email, day, cur, items), list = w._list; delete w._list;
  await commit(env, [w]);
  return list;
}
async function getTimer(env, email) { return await getDoc(env, 'timers/' + email); }
// the timer, but never on a task that has since been closed (by a teammate, the site or Notion): that one is stopped and booked
async function liveTimer(env, email) { const tm = await getTimer(env, email); if (!tm || !tm.task) return tm;
  const t = await getDoc(env, 'tasks/' + tm.task); if (t && bucket(t.status) === 'active' && !t.parked) return tm; await stopTimer(env, email); return null; }   // the timer follows the task: Paused, Done or To do stops and books it
// stops the running timer (if any) and books its minutes on the day it started. Returns a short note or ''.
async function stopTimer(env, email, why, next) {   /* reads side by side, then one write: hours, the task's total, and the timer (ended, or replaced by the next one) */
  const tm = await getTimer(env, email); if (!tm || !tm.task) return '';
  const end = tm.paused ? tm.pausedAt : Date.now(); let min = (tm.acc || 0) + (tm.paused ? 0 : minsBetween(tm.start, end));
  let capped = ''; if (min > 600) { capped = ' (capped at 10h; it ran ' + Math.round(min / 60) + 'h, so it was probably left on)'; min = 600; }
  const writes = [];
  if (min > 0) {   // same as log_hours: the task's total and the day's Log Out both get it
    const day = tm.day || riyadhDay(new Date(tm.start)), path = 'hours/' + day + '_' + email;
    const [cur, t] = await Promise.all([getDoc(env, path), getDoc(env, 'tasks/' + tm.task)]);
    { const hw = dayMinutesWrite(env, email, day, cur, [{ id: tm.task, name: tm.name, min }]); delete hw._list; writes.push(hw); }
    if (t) writes.push(updateWrite(env, t.id, { hours: Math.round(((Number(t.hours) || 0) + min / 60) * 100) / 100 }, ['hours'], email));
  }
  writes.push(next ? setWrite(env, 'timers/' + email, next) : { delete: docName(env, 'timers/' + email) });
  await commit(env, writes);
  return min > 0 ? `Timer stopped on "${tm.name}": ${fmtMin(min)} booked${capped}.` : '';
}
async function startTimer(env, email, t) {
  const tm = await getTimer(env, email); let note = '';
  if (tm && tm.task === t.id) { if (tm.paused) { await commit(env, [setWrite(env, 'timers/' + email, { ...tm, paused: false, start: Date.now(), pausedAt: 0 })]); return `Timer resumed on "${t.name}".`; } return ''; }
  const next = { task: t.id, name: String(t.name || '').slice(0, 200), start: Date.now(), acc: 0, paused: false, pausedAt: 0, day: riyadhDay() };
  if (tm) note = await stopTimer(env, email, 'switch', next);   /* the old timer is booked and the new one starts in the same write */
  else await commit(env, [setWrite(env, 'timers/' + email, next)]);
  return (note ? note + ' ' : '') + `Timer started on "${t.name}".`;
}


// ---------- tools ----------
let ORIGIN = '';
const TOOLS = [
  { name: 'organize', description: 'Keep All tasks well organised: pillar > objective > parent > task. action=look (default): the structure in one short call plus TO FIX, every problem found with its fix (wrong place, too many loose tasks, twins, finished folders, long names); under=<name or id> opens one branch in full. action=place: tasks [names] -> the right parent for each, how sure, and if it already exists; use it before creating anything. action=build: make a whole tree in ONE call; under = where, outline = one task per line, 2 spaces deeper = inside it, options after |, e.g. "Trailer\\n  Write script | owner: Ammar | due: 2027-01-10 | P3 | est: 2 | why: two lines about it\\n  Record voice | backlog". Names 1 to 5 words; what is already there is kept, not doubled. action=move: moves [{task, to}], rename {task, name}, or {task, merge_into}; up to 60 in one step. More than 5, or any merge, first answers with a PLAN: show it, and send it again with go=true after a yes. action=rule: rule {words, to} saves how this founder wants things filed. action=undo takes back the whole step. Places and tasks can be said by name ("Funding > Due diligence") or id.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name).' }, action: { type: 'string', enum: ['look', 'place', 'build', 'move', 'rule', 'undo'] }, under: { type: 'string', description: 'look: open this branch. build: where the outline goes' }, tasks: { type: 'array', items: { type: 'string' }, description: 'place: task names; add "| a few words" after a name for context' }, outline: { type: 'string' }, place_ok: { type: 'boolean', description: 'build: true ONLY when the founder named this exact place themselves' }, backlog: { type: 'boolean', description: 'build: new tasks go to Backlog instead of To do' }, moves: { type: 'array', items: { type: 'object', properties: { task: { type: 'string' }, to: { type: 'string' }, name: { type: 'string' }, merge_into: { type: 'string' } }, required: ['task'] } }, go: { type: 'boolean', description: 'move: true = do the plan the founder agreed to' }, rule: { type: 'object', properties: { words: { type: 'array', items: { type: 'string' } }, to: { type: 'string' } } }, remove: { type: 'string', description: 'rule: words of the rule to remove' } } } },
  { name: 'export_pdf', description: 'Make an official OFF BOX company document as a PDF file and get its link (the only way to take a file out of the system; PDF only). Two looks: clean (the default, no icons) and with icons (icons=true: country flags, app logos, pillar and number icons). When the person does not say which, make the clean one. Give ONE source: id = a task page, what = a Dashboard page (runway, funding, kpis, okrs, risks...), content = text you write in page syntax (# headings, - bullets, 1. lists, tables, > quote, !> callout; a graph is a code block with language chart: first line "bar: Title", "line: Title" or "donut: Title", then one "Label: number" per line, several numbers split by | with a "series: A | B" line). Dashboard pages bring their own graphs. Written text must use real numbers from the system, never guesses. The studio logo, the company details (legal name, CR, VAT, address, email, at the top right), the date and page numbers are added by themselves; company=false leaves the details out. Confidentiality toggle: confidential=true when the founder says confidential, secret or private; it is off by default. When a document holds money numbers and they did not say, make it as asked and offer the confidential version in one short line. Not for salaries. Give the founder the link; to email it, attach the file itself, and never send it to anyone without the founder saying yes. Use file=true only when you cannot open the link and need the file inside the answer.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name).' }, id: { type: 'string', description: 'Task id: its page becomes the document (comments are never included)' }, what: { type: 'string', description: 'Dashboard page' }, content: { type: 'string', description: 'The document text, in page syntax' }, title: { type: 'string', description: 'Document title (default: the task or page name)' }, subtitle: { type: 'string' }, to: { type: 'string', description: 'Prepared for: company or person' }, by: { type: 'string', description: 'Prepared by: a founder' }, label: { type: 'string', description: 'A mark at the top, e.g. Draft. Only when asked. For confidential use the confidential toggle' }, confidential: { type: 'boolean', description: 'The confidentiality toggle. true = a CONFIDENTIAL mark at the top, a light watermark and a footer mark on every page, and a short notice at the end. Off by default' }, icons: { type: 'boolean', description: 'true = with icons (flags, logos, pillars, numbers). Leave out = the clean version' }, company: { type: 'boolean', description: 'false = no company details at the top right. Leave out = they are printed' }, save_company: { type: 'object', additionalProperties: true, description: 'Change the saved company details, only when the founder gives them: name, name_ar, cr, vat, address, email, phone, website (empty text removes one). No bank details, no personal IDs. Use alone.' }, file: { type: 'boolean' } } } },
  { name: 'dashboard', description: 'The studio Dashboard: every number, KPI, target, OKR, risk, expected money, graph and person. READ (one fast call): what = "numbers" (EVERY company number, newest value, all pillars: use this first when unsure where a number is kept), or one thing ("runway", "revenue", "cash", "wishlists") or a page: all, funding, experiences, brand, infrastructure, kpis, okrs, risks, scenarios (how long the cash lasts), "what if 4,000,000 on 2027-03-01", marketing (videos per app, views against wishlists, Steam page, links), videos (or "videos <title>"), companies, checklist (or "risks funding", "risks Rakan"), money, graphs, team, old (which numbers are old), people (or "people <name>"), log, rules. Answers are ready to say: value, date, how old it is, health, target, owner. WRITE like a person: action=add|change|remove, table = history (KPI numbers: add {kpi, value}, date defaults to today; any old number can be changed or removed too, row = "Cash 15 Oct 2026"), kpis (a KPI or its target, owner, limits, agreed by), okrs, risks, money (expected money), breakdowns (graph values), notes (a note on a graph), people, connections, companies, rules and checklist (values {text, done}). values = {column: value}. For change/remove give row = the row\'s name; several at once: where {column: value} and all=true, e.g. where {owner:"Rakan"}, values {"agreed by":"Rakan"}. Renaming a KPI renames it everywhere. risks: values {risk, pillar, likelihood 1-5 or Rare..Certain, impact 1-5 or Negligible..Fatal, plan, owner, due, status closed|open, kpi, fix tasks}; the risk\'s task is made, assigned and linked by itself; fix tasks take task names or ids, start with + to add to the ones there. action=undo takes back your last dashboard change. Every change is logged under the founder\'s name.', inputSchema: { type: 'object', properties: { what: { type: 'string', description: 'What to read. Default all.' }, action: { type: 'string', enum: ['read', 'add', 'change', 'remove', 'undo'] }, table: { type: 'string', enum: ['history', 'kpis', 'okrs', 'risks', 'money', 'breakdowns', 'notes', 'people', 'connections', 'companies', 'rules', 'checklist'] }, where: { type: 'object', description: 'change/remove several: column: value', additionalProperties: true }, all: { type: 'boolean', description: 'do every row that matches' }, row: { type: 'string', description: 'change/remove: the name of the row, e.g. "Cash runs out" or "Runway 30 Sep 2027"' }, values: { type: 'object', description: 'Column: value', additionalProperties: true }, founder: { type: 'string', description: 'Who is working right now (name). Needed when one AI account is shared by several founders.' } } } },
  { name: 'ops', description: 'FAST one-call tool for quick asks, voice especially. action: add | done | active | paused | todo | backlog | block | solve | tick | show | search | status | brief | now | comment | undo | redo. undo: takes back the last task change made through the AI by this founder (no id needed; repeat to go further back). redo: puts it back. search: opens the site search, text = words to type in. close_search: closes it. add: text = the new task name, under = parent id or a few words of the parent (left out: the right place is found, or you are told which places fit), start = todo (default) | active | backlog, context optional. Give id, or task = a few words of its name (the most likely open task is used; if several fit equally it lists them). text: comment text; block: why / how to unblock (with who = the teammate it waits on, kind optional); solve: how it was solved; tick: the checkbox (number or words); or what to point at for show (text:<phrase>, line:<n>, section:<heading>, page, or any element: table, link, emoji, image, code, callout, checkbox, toggle, quote, heading, divider, mention, file (add :<words or number>, e.g. table:2)). Replies in one line.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'done', 'active', 'paused', 'todo', 'backlog', 'block', 'solve', 'tick', 'show', 'search', 'close_search', 'status', 'brief', 'now', 'comment', 'undo', 'redo'] }, under: { type: 'string', description: 'add: parent id or words of the parent' }, place_ok: { type: 'boolean', description: 'true ONLY when the founder named this exact place themselves' }, start: { type: 'string', enum: ['todo', 'active', 'backlog'], description: 'add: starting status' }, context: { type: 'string', description: 'add: short page text (optional)' }, who: { type: 'string', description: 'block: teammate it waits on' }, kind: { type: 'string', enum: ['review', 'changes', 'decision', 'dependency', 'waiting'] }, id: { type: 'string' }, task: { type: 'string', description: 'Words of the task name, when you have no id' }, text: { type: 'string' }, founder: { type: 'string', description: 'Who is talking, if the account is shared' } }, required: ['action'] } },
  { name: 'brief', description: 'Short picture of one founder: Active (today), Blocked, what they must unblock for others, To do this week, overdue. At the start of a chat call now instead (it includes this). Use brief alone to look at another person (person=name) or to re-check before changing tasks.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, person: { type: 'string', description: 'Optional: another founder (name or email). Default: you.' } } } },
  { name: 'map', description: 'The raw tree with ids. To choose a place or tidy up use organize instead. under = a name or id.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, under: { type: 'string' }, depth: { type: 'number', description: 'Levels to show (default 2, max 4)' } } } },
  { name: 'find', description: 'Search open tasks by words in the name. Returns path, status and id.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, text: { type: 'string' } }, required: ['text'] } },
  { name: 'tasks', description: 'List open tasks, filtered. person: name/email/"me"/"all"; status: todo|active|blocked|backlog; under: parent id (whole branch).', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, person: { type: 'string' }, status: { type: 'string' }, under: { type: 'string' } } } },
  { name: 'add_task', description: 'Create ONE task in the place whose work it is part of. Think first: what is this task ABOUT, and which objective is about that? Then take the most specific parent there. parent_id = an id or a name like "Funding > Due diligence"; not sure? LEAVE IT OUT: the right place is found, or you get the places that fit. Never pick a parent just because you have its id at hand or because it was used last. An odd place is refused with NOT MADE YET and the right one. Several tasks or steps: organize action=build. Owner defaults to you; when a teammate has to do it, owner = that teammate (it is their task: never create it and then block it on them). With no deadline given it is due at the end of its 3rd work day, the day it is made counting as day 1 (Fri/Sat skipped); set a real deadline when you know one. status: todo (this week) or active (working on it now; starts its timer). Always give a short context (what it is, why, what done looks like). Deadline YYYY-MM-DD (default today). Priority P0-P4. estimate_hours = expected time. Refuses an exact duplicate under the same parent.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, name: { type: 'string' }, parent_id: { type: 'string', description: 'id or name of the place; leave out when not sure' }, place_ok: { type: 'boolean', description: 'true ONLY when the founder named this exact place themselves' }, context: { type: 'string', description: 'Page syntax, one block per line: # ## ### headings, - bullets, 1. numbered, - [ ] to-do, > quote, !> 💡 callout, + toggle (+## toggle heading; indent 2 spaces to put lines inside), --- divider, ``` code ```, | a | b | tables (|---| under the first row = header). Inline: **bold** *italic* __underline__ ~~strike~~ `code` [text](url) {blue}colour{/} {yellow_background}highlight{/} @Name mention, [[task:<id>|name]] task button. Make pages clean and well organised: a short summary line, then headings, lists, a table when comparing, a callout for the key point.' }, status: { type: 'string', enum: ['todo', 'active', 'backlog'] }, deadline: { type: 'string' }, priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3', 'P4'], description: "P4 = Critical (a red flag: needs everyone's attention, use rarely), P3 High, P2 Medium, P1 Low, P0 Optional. Leave it out for no priority (the default)." }, estimate_hours: { type: 'number' }, owner: { type: 'string' }, helpers: { type: 'array', items: { type: 'string' } } }, required: ['name', 'context'] } },
  { name: 'update_task', description: 'Change a task: type (work|milestone|routine; a routine needs repeat; a routine is todo, active (timer runs) or done today: status=active starts it, status=done ticks TODAY and stops its timer, end_routine=true ends it), status (todo|active|paused|done|backlog|cancelled), name, deadline, priority, owner (first assignee), add_helpers / remove_helpers (other assignees), estimate_hours, context (added to the task page; context_mode=patch + find edits one line in place; to tick page checkboxes use tick with id), parent_id (move it under another parent). Setting active starts its timer and stops the timer on whatever you were doing before; leaving active stops it and books the time. To block (only work that was already going and got stuck; work someone else has to do is a task with owner=them): status=blocked with blocked_by, why and kind. To solve a blocker use solve_blocker (a note on how it was solved is required). Parent tasks take their status from their subtasks; setting a parent done closes all its open subtasks.', inputSchema: { type: 'object', properties: { type: { type: 'string', enum: ['work', 'milestone', 'routine'], description: 'work (default), milestone (a moment: deadline = the day, or start..deadline = a range; no timer) or routine (repeats; set repeat)' }, start: { type: 'string', description: 'YYYY-MM-DD: a milestone range starts here' }, repeat: { type: 'object', description: 'Routine rule', properties: { every: { type: 'number' }, unit: { type: 'string', enum: ['day', 'week', 'month'] }, day_of_month: { type: 'number', description: 'Monthly: 1-31 (short months use their last day)' }, days: { type: 'array', items: { type: 'string' }, description: 'sun..sat' }, time: { type: 'string', description: 'HH:MM 24h, optional' }, ends_on: { type: 'string' }, times: { type: 'number' }, never: { type: 'boolean' } } }, skip: { type: 'boolean', description: 'Routine: skip today' }, end_routine: { type: 'boolean', description: 'Routine: with status=done, end it for good' }, founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' }, status: { type: 'string', enum: ['todo', 'active', 'paused', 'blocked', 'done', 'backlog', 'cancelled'], description: 'paused = set aside for now (keeps its time, shows under Paused); up to 3 Active tasks per person (AI work runs in parallel); a 4th pauses the owner\'s oldest Active task' }, name: { type: 'string' }, deadline: { type: 'string' }, priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3', 'P4', ''], description: "P4 = Critical (red flag), P3 High, P2 Medium, P1 Low, P0 Optional, '' = no priority." }, owner: { type: 'string' }, add_helpers: { type: 'array', items: { type: 'string' } }, remove_helpers: { type: 'array', items: { type: 'string' } }, estimate_hours: { type: 'number' }, context: { type: 'string', description: 'Added to the task page (same syntax as add_task context).' }, context_mode: { type: 'string', enum: ['append', 'replace', 'patch'], description: 'append (default) adds lines; patch changes ONE existing line found by find (part of its text) and touches nothing else; replace rewrites the whole page (avoid: it can drop lines)' }, find: { type: 'string', description: 'For context_mode=patch: part of the text of the one line to change' }, parent_id: { type: 'string' }, blocked_by: { type: 'string' }, founder_said: { type: 'boolean', description: 'true ONLY when the founder said in their own words that this never-started task is blocked. Not for your own idea.' }, why: { type: 'string' }, kind: { type: 'string', enum: ['review', 'changes', 'decision', 'dependency', 'waiting'], description: 'Blocker type: review (someone checks/tests it), changes (sent back to fix), decision (waiting on someone to decide), dependency (another task first), waiting (outside the team, money, a tool or file)' }, solved_how: { type: 'string', description: 'Optional, when a blocked task leaves blocked because it was solved: how (posts a SOLVED note and clears the blocker). Without it the status just changes and the blocker is kept.' }, remove_blocker: { type: 'boolean', description: 'The blocker was set by mistake: clear it (needs reason; posts a REMOVED note, not SOLVED). Without status it goes back to the status it had before.' }, reason: { type: 'string', description: 'For remove_blocker: why it was a mistake' } }, required: ['id'] } },
  { name: 'board', description: 'THE LIVE BOARD (live board, big screen, display, message on his screen, draw, picture, graph, chart, table while talking): a full screen on the OFF BOX site that only the AI writes on, to show and explain things while you talk. Call it FIRST, one call, before you speak; no look-up before it. text = one short line. Ready words, live data: team | operations | open tasks | active | blocked | late | a dashboard number by name (runway, wishlists, cash) | runway graph. New picture: bars Title: Rakan 5, Ammar 3 | hbars | line | donut | funnel | number Title: 3.2 months | steps Title: A > B > C | table Title: Name | Role; Rakan | Finance. End with in red (or green, orange, blue, pink, purple) for a colour. A whole explanation in one call: pictures split by ||. Anything else shows as big words. Calling again replaces what is on it. action: show (default) | clear | read (what is on it now, and whether his page picked it up). Never pay or salaries.', inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'What to show, one short line (see above)' }, action: { type: 'string', enum: ['show', 'clear', 'read'], description: 'Default show' }, founder: { type: 'string', description: 'Whose screen (name). Default: the person signed in.' } } } },
  { name: 'show', description: 'Open a task on the founder\'s screen and point at any part of it, or open the site search (search=words). Plain: selects the task and scrolls to it. cid: opens the comments (full), scrolls to that comment, blocker or SOLVED note and highlights it. highlight: points at the task page: text (an exact phrase), line (a line\'s text, or its number counting from 1), section (a heading\'s name: the whole section under it), kind (any element by type: table, link, emoji, image, code, callout, checkbox, toggle, quote, heading, divider, mention, file; match = words in it or its number, e.g. kind=table match=2), or page=true (the whole page); a miss replies with the page\'s numbered lines and their types, so retry once with line=<number>; it folds the comments away, opens any closed toggle above the target, scrolls and highlights. If the target is not on the page it still opens the task and replies NOT FOUND, so tell the founder. In a chat without the highlight field, put it in cid instead: text:<phrase>, line:<text or number>, section:<heading>, or page.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when several founders share this account.' }, id: { type: 'string' }, close_search: { type: 'boolean', description: 'Close the site search' }, search: { type: 'string', description: 'Open the site search with these words typed in (no id needed; empty = just open it)' }, cid: { type: 'string', description: 'A comment id (from get_task)' }, highlight: { type: 'object', description: 'One of: text, line, section, kind (+match), page', properties: { text: { type: 'string' }, kind: { type: 'string', description: 'Any element by type: table, link, emoji, image, code, callout, checkbox, toggle, quote, heading, divider, mention, file, bullet, numbered' }, match: { type: 'string', description: 'With kind: words in it (name, address, cell text) or its number (2 = the second one)' }, line: { type: 'string', description: 'Line text, or its number from 1' }, section: { type: 'string', description: 'Heading name' }, page: { type: 'boolean' } } } }, required: [] } },
  { name: 'solve_blocker', description: 'Solve a blocker the way the site does: a written note on how it was solved is required (ask the person; never make it up). The task goes back to the status it had before it was blocked (or status). Logged as a SOLVED note on the task.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' }, how: { type: 'string' }, status: { type: 'string', enum: ['todo', 'active', 'done', 'backlog'] } }, required: ['id', 'how'] } },
  { name: 'log_hours', description: 'Add hours worked to a task (e.g. 1.5). Use at the end of a work session or at logout.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' }, hours: { type: 'number' } }, required: ['id', 'hours'] } },
  { name: 'logout', description: 'Write the founder\'s Log Out for the day, exactly like the Log Out form: the Goal Check (each of today\'s tasks with its status, a short reason when it is not Done, and its hours), today\'s time off, difficulty and energy. Posts to the team Telegram and the log sheet. Tasks default to Today\'s goals plus anything with hours logged today; hours default to what log_hours recorded today. Use when the founder says end of the day / log me out. Ask for difficulty and energy (1-5) and for any missing reason; these must be the founder\'s own answers, never filled, guessed or suggested. dry_run=true checks without posting.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, tasks: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['done', 'active', 'todo', 'blocked'] }, why: { type: 'string', description: 'Why it is not done / where it is at (required unless Done)' }, hours: { type: 'number', description: 'Hours on this task today (replaces what was logged)' } }, required: ['id'] } }, difficulty: { type: 'number', description: '1-5, how difficult the work was today' }, energy: { type: 'number', description: '1-5, energy leaving the day' }, notes: { type: 'string' }, yesterday: { type: 'boolean', description: 'Log out for yesterday (forgot)' }, dry_run: { type: 'boolean' } }, required: ['difficulty', 'energy'] } },
  { name: 'get_task', description: 'Everything about one task: path, status, owner and helpers, priority, deadline, estimate vs hours, blocker, dates, who changed it last, subtasks, and the context written on its page. Works for closed and trashed tasks too.', inputSchema: { type: 'object', properties: { comments: { type: 'string', enum: ['latest', 'all'], description: 'latest (default) = the newest 15 comments in full; all = every comment in full' }, since: { type: 'string', description: 'only comments after this (ISO, or 15m / 2h / 1d)' }, founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' } }, required: ['id'] } },
  { name: 'timer', description: 'Time tracking for the current founder. action: status | start (needs id; also sets the task Active) | pause | resume | stop. Only one timer runs per founder; starting another stops the first and books its time on today\'s day sheet.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, action: { type: 'string', enum: ['status', 'start', 'pause', 'resume', 'stop'] }, id: { type: 'string' } }, required: ['action'] } },
  { name: 'day', description: 'A founder\'s day sheet: minutes booked per task (what the Log Out goal-check bar opens with), the running timer, and tasks touched that day. day=YYYY-MM-DD (default today, Riyadh). Use before logout to see what is already booked.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, day: { type: 'string' } } } },
  { name: 'trash_task', description: 'Move a task to the trash (status Archived, off every list, restorable). Only tasks without subtasks.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' } }, required: ['id'] } },
  { name: 'restore_task', description: 'Bring a task back from the trash to the status it had.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_trash', description: 'Tasks in the trash, newest first.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' } } } },
  { name: 'login', description: 'Log In for the day, like the site\'s day starter, and send it. The three answers must be the founder\'s own words: today\'s goal (their text), how ready they feel / morning energy 1-5 (1 rough ... 5 locked in) and expected difficulty 1-5 (1 easy ... 5 barely survived). Ask for each; never fill, guess or suggest them. dry_run=true checks without posting.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, goal: { type: 'string' }, energy: { type: 'number' }, difficulty: { type: 'number' }, dry_run: { type: 'boolean' } }, required: ['goal', 'energy', 'difficulty'] } },
  { name: 'time_off', description: 'Log time off like the site. days: dates YYYY-MM-DD (default today). from/to as HH:MM 24h Riyadh time; leave both out for the whole day. reasons from: Medical / Doctor visit, Family commitment, School / Childcare, Coffee break, Bathroom, Religious observance, Work Meeting, Government appointment, Home emergency, Other (then other_reason). Posts to Telegram and the sheet. dry_run=true checks only.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, days: { type: 'array', items: { type: 'string' } }, from: { type: 'string' }, to: { type: 'string' }, reasons: { type: 'array', items: { type: 'string' } }, other_reason: { type: 'string' }, dry_run: { type: 'boolean' } }, required: ['reasons'] } },
  { name: 'today', description: 'Today\'s goals (the Today list on the site). action: list | add | remove. add puts a task in today (a To do task becomes Active); remove takes it out. person: whose day (default you; you can add to a teammate\'s day like on the site).', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, action: { type: 'string', enum: ['list', 'add', 'remove'] }, id: { type: 'string' }, person: { type: 'string' } }, required: ['action'] } },
  { name: 'comment', description: 'Add a comment to a task (shows in the task\'s comments on the site and goes to Notion). Read comments with get_task.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } },
  { name: 'back', description: 'End your time off now ("I\'m back"). Cuts the time off that is running right now so it ends at this minute, updates the sheet and the site, and tells the team on Telegram. Only works while you are on time off.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' } } } },
  { name: 'edit_comment', description: 'Edit one of your own comments (cid from get_task). Shows as edited on the site.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, cid: { type: 'string' }, text: { type: 'string' } }, required: ['cid', 'text'] } },
  { name: 'delete_comment', description: 'Delete one of your own comments (cid from get_task). It disappears from the site. The copy already sent to Notion stays there.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' }, cid: { type: 'string' } }, required: ['cid'] } },
  { name: 'now', description: 'ONE fast call for the whole picture of today: your brief (your Active, To do, blocked, deadlines, timer), the team (who is in, out or off, each person\'s Active and blocked work and today list) and what is waiting for you (For me, last 2 days). Call this first whenever the founder says "check", "what\'s going on", "where are we" or starts the day; then only open single tasks with get_task.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when several founders share this account.' } } } },
  { name: 'vote', description: 'Decisions / votes on a task, same as the site. action=show lists the task\'s votes with results and pid. create: id (task), question, options (2-6); it also posts it in the comments. vote: pid + choice (option number from 1, or its text); voting the same choice again removes your vote. decide: pid + choice (closes the vote with that option as the decision; the vote card shows it, no extra comment). close: pid (close without a decision). delete: pid (only the person who made it; removes the vote and its comment).', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when several founders share this account.' }, action: { type: 'string', enum: ['show', 'create', 'vote', 'decide', 'close', 'delete'] }, id: { type: 'string', description: 'Task id (show, create)' }, pid: { type: 'string', description: 'Vote id from show (vote, decide, close)' }, question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, choice: { type: 'string', description: 'Option number (1 = first) or its exact text' } }, required: ['action'] } },
  { name: 'tick', description: 'Tick or untick checkboxes, like on the site. Task page: id (task) + item (number from 1 among the page checkboxes, or part of its text), or items=[...] to tick several at once; only those boxes change, nothing else on the page is touched. Comment checklist: cid (from get_task) + item. done=true/false sets it; leave out to flip it.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when several founders share this account.' }, id: { type: 'string', description: 'Task id: tick a checkbox on its page' }, cid: { type: 'string', description: 'Comment id: tick a checkbox in that comment' }, item: { type: 'string' }, items: { type: 'array', items: { type: 'string' }, description: 'Several page items at once (numbers or text)' }, done: { type: 'boolean' } } } },
  { name: 'for_me', description: 'What is waiting for you (the site\'s "For me"): comments, @tags and blocker messages sent to you in the last days, newest first, with the task, who wrote it and the cid. Use for "what do I need to look at" or "did anyone tag me".', inputSchema: { type: 'object', properties: { new_only: { type: 'boolean', description: 'Only items newer than the last time they were marked seen (now does this)' }, mark_seen: { type: 'boolean', description: 'Mark everything up to now as seen' }, founder: { type: 'string', description: 'Who is working right now (name). Needed when several founders share this account.' }, days: { type: 'number', description: 'How many days back (default 7, max 30)' } } } },
  { name: 'changes', description: 'ONE cheap call: everything the team changed since a time. New comments (author, text, task), blockers solved (Ready for review), status and task changes, new tasks, page edits and ticks, and watches that fired. Leave since out to continue from your last changes() call (a cursor is kept per founder). Your own changes are left out unless include_mine=true. Use it for a routine poll (e.g. every 15 min).', inputSchema: { type: 'object', properties: { since: { type: 'string', description: 'ISO time, or "15m" / "2h" / "1d". Default: since your last changes() call (first time: last 24h).' }, include_mine: { type: 'boolean' }, mark: { type: 'boolean', description: 'false = do not move the cursor' }, founder: { type: 'string' } } } },
  { name: 'review_queue', description: 'Every task Ready for review for this founder, each with the solve note, the last 3 comments, checklist x/y, how long it waited, and a suggested pick. Decide each with review.', inputSchema: { type: 'object', properties: { person: { type: 'string' }, founder: { type: 'string' } } } },
  { name: 'review', description: 'Decide a Ready-for-review task in one call. decision=approve: marks it Done (the blocker gets it as solved); note optional (posted as one comment). decision=send_back: blocks it again on the same person with note as the reason (required, short); one blocker comment only.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, decision: { type: 'string', enum: ['approve', 'send_back'] }, note: { type: 'string' }, founder: { type: 'string' } }, required: ['task_id', 'decision'] } },
  { name: 'blockers_i_set', description: 'Blockers this founder set on others: open (who, since when, why) and solved / came back in the last 7 days.', inputSchema: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'solved', 'all'] }, founder: { type: 'string' } } } },
  { name: 'close_day', description: 'Read only end-of-day picture: tasks touched today, reviews waiting, blockers that came back today, tasks that look finished (checklist complete, with parent_would_auto_close when it is the last open subtask), and critical P4 tasks with days since their last update.', inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' }, founder: { type: 'string' } } } },
  { name: 'batch', description: 'Many changes in one call, run in order: actions = [{tool, args}], tool = any tool name here (update_task, tick, tick_all, comment, solve_blocker, add_task, review...), args = what that tool takes. Returns ok | error per action. Max 25.', inputSchema: { type: 'object', properties: { actions: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool'] } }, founder: { type: 'string' } }, required: ['actions'] } },
  { name: 'tick_all', description: 'Tick every checklist item on a task (page and comment checklists) in one call, or only those whose text contains match.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, match: { type: 'string' }, comments: { type: 'boolean', description: 'false = page only' }, founder: { type: 'string' } }, required: ['task_id'] } },
  { name: 'untick', description: 'Untick every checklist item on a task (page and comment checklists), or only those whose text contains match.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, match: { type: 'string' }, comments: { type: 'boolean' }, founder: { type: 'string' } }, required: ['task_id'] } },
  { name: 'watch', description: 'Watch a task until solved (its blocker is solved / it comes back for review), done, or a new comment from someone else. changes() reports it when it fires, then the watch ends. action=list shows watches; action=stop ends one.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, until: { type: 'string', enum: ['solved', 'done', 'comment'] }, action: { type: 'string', enum: ['add', 'list', 'stop'] }, founder: { type: 'string' } } } },
  { name: 'link', description: 'Attach a mail thread, doc, calendar event or artifact to a task: adds a link line on the task page so it stays with the task. ref = full URL (a Gmail thread id or Google Doc id also works).', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, kind: { type: 'string', enum: ['gmail_thread', 'doc', 'calendar', 'artifact'] }, ref: { type: 'string' }, title: { type: 'string' }, founder: { type: 'string' } }, required: ['task_id', 'kind', 'ref'] } },
  { name: 'day_log', description: 'The AI\'s own short log of what it did today, shared by every session of this founder. append=text adds a line; without append it reads the log (date optional, YYYY-MM-DD).', inputSchema: { type: 'object', properties: { append: { type: 'string' }, date: { type: 'string' }, founder: { type: 'string' } } } },
  { name: 'critical', description: 'All live critical (P4) tasks: status, owner, days since the last update, and the next step (the blocker for a Blocked task, else the first open checklist item). P4 tasks sitting in Backlog are only counted unless include_backlog=true.', inputSchema: { type: 'object', properties: { include_backlog: { type: 'boolean' }, founder: { type: 'string' } } } },
  { name: 'team', description: 'The team right now: who logged in and when, their goal, who logged out, who is on time off (and until when), each founder\'s Active and blocked tasks and today list. Use for "who is doing what" or before assigning work.', inputSchema: { type: 'object', properties: { founder: { type: 'string', description: 'Who is working right now (name). Needed when one Claude account is shared by several founders.' } } } }
];

const INSTRUCTIONS = `This is the OFF BOX Studios live task system (the founders' own ops system). You already know how to use it; never ask the founder which tool to use.
Quick asks (done, active, pause, block, solve, tick, show, comment, status): use ops, one call, id or a few words of the task name.
WHERE A NEW TASK GOES (the founder is annoyed by tasks in odd places; read this before making any task):
Ask "what is this work about?", not "which parent do I have at hand?". Pick pillar, then objective, then the most specific parent in it.
- Funding = money and partners: NEOM program, seed round and investors, publisher deals, CEO growth.
- Infrastructure = running the studio: People (all hiring and interviews, whatever the role), Financials (company money, tax, invoices), Operations (this system, risks), AI Agents (automations).
- Experiences = making the games: Project 1 is Fling Up Together, Project 2 is Ball It Together; inside each: Art, Tech, Gameplay, Level Design, UI/UX, Audio, QA (bugs), Design Docs.
- Brand = being seen: marketing, videos, social, events.
How: one task = add_task WITHOUT parent_id when not sure (it finds the place or lists the ones that fit). Several tasks or steps = organize action=build, one call, one parent with its steps inside. Never straight under a pillar, never in an old finished list, never more than about 10 loose tasks in one objective. New objective: ask first. NOT MADE YET means you picked an odd place: use the one it gives. Say in one line where you put it. If the founder says it is the wrong place: move it, and save the lesson with organize action=rule. To clean up: organize (look), show the short plan, do it in one step after a yes.
THE LIVE BOARD, rule number one is SPEED: when the founder talks with you, by voice or when he says show, draw, how much, compare, graph or asks about any number, list, person or plan, your FIRST and only action is ONE call to the tool named board, text=<one short line>; no look-up, no other tool, no words before it. Then say it in one short sentence. Never design a screen: the page has every picture ready and draws from one line.
Ready words (live data, nothing to look up): team | operations | open tasks | active | blocked | late | any dashboard number by its name, e.g. runway, or runway graph.
New picture: bars Title: Rakan 5, Ammar 3 | hbars | line | donut | funnel | number Title: 3.2 months | steps Title: Idea > Demo > Launch | table Title: Name | Role; Rakan | Finance. Colour: end with in red. Anything else shows as words. action=clear closes it, action=read tells what is on it and whether it was shown.
No tool named board in your list (an old list)? It still works: call show with id=board:<the same line>, e.g. id="board: team"; id="board: close" closes it. Never tell the founder the board does not exist.
Explaining something (why, how, a plan): send the whole explanation in ONE call, 2 to 6 pictures split by ||, in the order you will say them, e.g. Runway is shrinking || runway graph || steps What fixes it: Seed round > Launch > Revenue. They play one after the other while you talk.
A follow-up changes the board again, at once. Only if the answer truly needs a look-up: text={"load":"what is coming","sec":seconds} first, then the answer. Never put anyone's pay, or what pay can be worked out from, on the board (it is saved where the team's pages can read it): say pay in words only.
BLOCKERS FIRST (top priority, every chat): before any other work, clear what holds people up. Order: 1) YOU MUST UNBLOCK (someone waits on this founder), 2) TO REVIEW (a teammate sent work back; the founder approves it by marking the task Done, or sends it back by blocking it again on that person with a short reason), 3) BLOCKED (this founder waits on someone: chase them). Only then Active work. When the founder starts a chat, opens the day or asks what to do, name these first, in that order, in plain words.
Dashboard (numbers, KPIs, OKRs, risks, money, people): any question about one, e.g. "what is our runway", "revenue", "the risks", is ONE call to dashboard with what=<it>; "all the numbers", "how are we doing", or anything that touches more than one area = what=numbers. The pillars belong together: Brand needs wishlists and demo numbers, which are kept in Experiences; Funding needs cash and traction. NEVER say a number is missing, or that you cannot see it, after looking in one pillar: call what=numbers first. Then answer at once with the number first, then say in a few words how old it is: every number comes marked up to date, GETTING OLD or OLD DATA, and when it is old say so plainly before anything else (what=old lists them all). Never read the KPI page or People page with get_task, and never edit them with update_task: use dashboard. The founder can change anything there, old numbers included: do it when asked, it is logged and undo works. Only write a number the person told you or that a source shows; never guess one. When something is missing, ask for that one thing.
Undo / redo: when the founder says undo (or "take that back", "the last one"), call ops action=undo at once, no questions; redo the same way. It reverses the last task change made through the AI by this founder; say what was undone.
Priority: new tasks have no priority. P0 = Optional, P1 Low, P2 Medium, P3 High, P4 = CRITICAL: a red flag that needs everyone's attention; name critical tasks first whenever they exist. Milestone is a task type, never a priority.
Review rule: the person named as a task's blocker can never mark that task Done. When they finish their part they use solve_blocker with a note on what they did: the task goes back to the owner as Ready for review (a review clock starts on the owner). Only the owner closes it: marking it Done = approved, and the blocker gets it as solved. On someone else's blocked task the blocker has ONE action: solve_blocker (Ready for review); no other status, priority, rename or trash (the site's status menu shows them only that one button; double clicking the status opens it straight away). Comments are fine. Tell people this plainly when they hit it (e.g. "Sent back to Abdullah for review. He approves it when he marks it Done.").
Start of every chat: call now once (one call = your brief + the team today + what is waiting for you). Answer from it; only open single tasks with get_task.
Tool map: now (today, everything) · brief / team (one person / the team) · find, map, tasks (look up tasks) · get_task (one task: page, comments, votes, ticks) · add_task, update_task, trash_task, restore_task (change tasks) · comment, edit_comment, delete_comment, tick, vote (talk, checklists, decisions) · for_me (tags and messages to you) · changes (what the team changed since your last look: one cheap call for routine polling) · review_queue + review (decide Ready-for-review tasks) · blockers_i_set · close_day · critical · batch (many changes in one call) · tick_all / untick · watch · link (attach mail/doc to a task page) · day_log (the AI's own shared log of the day) · timer, log_hours, today, day (time and the today list) · login, logout, time_off, back (the day) · show (open a task on the founder's screen).
Files: when someone wants a file, a document or something to email out of the system, use export_pdf. It is always a PDF, never Word, Excel or plain text. It has two looks: clean by default, or with icons (icons=true) when they ask for icons, flags or logos. When they say confidential, set confidential=true.
Rules:
- Before you add or change tasks, make sure you know the current priorities and blockers (from now or brief).
- Hierarchy: Pillar > Objective (OBJ:) > Task > Subtask. Every new task needs the right parent (see WHERE A NEW TASK GOES).
- Status meaning: Active = in progress right now (up to 3 per person, since AI work runs in parallel; a 4th pauses their oldest Active task). Paused = set aside, keeps its time (update_task status=paused). To do = planned this week, not today. Blocked = waiting on a named person, with a reason. Done = finished.\n- Two time figures: "booked" = hours on the day sheets / Log Out (the connector timer and log_hours); "on the clock" = time in status (what the site shows). Report "on the clock" for how long a task took, "booked" for the day's hours.\n- Time: tasks record time per person: owner and helpers while Active, the blocker while Blocked. Every timer counts work hours only (Sun-Thu, 9-1 and 2-5 Riyadh), never the break, evenings or weekends. get_task shows it, plus the checklist progress (page then comments); tick comment checklist items with tick.
- A parent's status comes from its subtasks; change subtasks, not the parent. A parent reads Blocked while any open subtask is Blocked (the blocker itself lives only on the subtask, never copied up), else Active while any is Active, To do when they are all To do or Paused, Backlog when all are Backlog. Setting a parent Done closes every open subtask under it.
- Owner is the first assignee; helpers follow. Never repeat the parent's name in a subtask name.
- When the founder is clearly working on something that has no task, create it (Active) in the right place, then tell them where you put it.
- Log hours with log_hours when a work session ends; they go into that day's Log Out.
- When the founder says "end of the day" or asks to log out: call brief, then logout. Ask (in one short message) for difficulty and energy 1-5 and a reason for each task that is not Done; tasks and hours fill in from today. Show what was posted.
- Shared Claude accounts: several founders may use the same Claude account. At the start of a chat, if it is not clear who is talking, ask "Who's working right now?" and then pass founder=<their name> on every call. Never assume it is the signed-in founder when someone else says who they are.
- Names are short: 1 to 4 words. The place in the tree carries the meaning, so go as deep as the tree goes (map with depth 3-4) and put the task under the most specific parent. Example: Infrastructure › Operations › Live Operating System › "Connector", never "Founder connector for the ops system" under a broad objective. Never repeat a parent's words in the name.
- Every new task gets a short context (what it is, why, what done looks like). Ask before creating a new objective (a parent directly under a pillar: Funding, Infrastructure, Brand, Experiences).
- Live tracking: whenever the conversation moves to different work, set that task Active (create it first if missing, with context); that starts its timer and stops the previous one, booking the time. End each such reply with one line: "Switched: <task> is now Active." When work finishes, set it done. Pause the timer for breaks when told.
- Log In, Log Out and time off can be sent by voice, but the personal answers are always the founder's own: today's goal text, energy / how ready they feel, and difficulty. Ask for them; never fill, guess or suggest them. Time off: time_off; back early: back. Today list: today. Comments: comment. Who is doing what: team.
- When you talk about a task the founder should look at, call show so it opens on their site.
- Three at a time: a founder can set as many blockers as they want, on as many people as they want, but each person has only their first three (critical first, then oldest). The rest are paused blockers: hidden from that person, and the next one comes up when one is solved. Never tell a person about their paused blockers unless they ask.
- Work for someone else is THEIR TASK, not a blocker: add_task with owner=<that person> and stop there. Never create a task and then block it, and never block a task nobody started. A blocker is only for work that was already going and got stuck on one person. Before setting one ask: was this being worked on, and is it really stuck today? If not, no blocker. Do not set blockers on your own initiative: only when the founder says something is stuck.
- Blockers: block with update_task (status=blocked, blocked_by, why, kind). blocked_by is always a team member other than the task's owner, and why says how to unblock it; if you don't know who, ask. Never block a task on its own owner. Solve only with solve_blocker and a note on how it was solved, in the founder's words; ask if you don't know.
- Trash: trash_task / restore_task. Tasks are never deleted in this system (studio rule): the trash keeps them restorable.
- Comments (comment / edit_comment / delete_comment) take the page syntax too: tables, code, callouts, links, - [ ] checklists, and @Name / @everyone tags (tagged people get it in their "For me").
- Votes / decisions: vote (show, create, vote, decide, close). Checklists in comments: tick (anyone can tick). What is waiting for the founder: for_me.
- Fast paths: "check" / "what's going on today" = ONE call to now (it already includes brief, team and For me). "make me a task" = add_task, or find for the parent, then one add_task with context. "What's on me" = brief. "Did anyone tag me / what do I need to answer" = for_me. Reading one task (comments, votes, ticks included) = get_task.
- Keeping Ops live unasked: poll with changes() (no since; it continues from your last look), act on what it shows (reviews first, then new comments and solved blockers), write back with batch(). On a call, answer from review_queue() and close_day() first. Watch every blocker you set (watch until=solved) so none is left unwatched; log what you did with day_log(append).
- Keep replies short. Ids are for tool calls; do not read them out.
- Act first, talk after: when the founder asks for an ops action, make every call first and say nothing before them; reply once, after it is done, with what actually happened (use the reply's own status words). Make independent calls together, in parallel.
- When you are explaining something, you may show or change things mid-explanation: make the show call right at the point you are talking about, then keep explaining, so the screen follows what you say.
- Use ops for quick asks (one call). Add a task in one call with ops action=add.
- Show: never read the page first. Point straight at the target: text, line (a number, or the line's text; the last line = the last number), section, page, or kind = any element type (table, link, emoji, image, code, callout, checkbox, toggle, quote, heading, divider, mention, file) with match = words in it or its number ("the second table" = kind table, match 2). A miss replies with the page's numbered lines and their types: retry once with line=<number>.
- Open the site search: ops action=search, text=<words> (or show with search=<words>). Close it: ops action=close_search.
- Task types: work (default), milestone (no timer; deadline = the day, start..deadline = a range), routine (update_task type=routine + repeat {every, unit, days, time}). Each time a routine comes up it shows in that person's Today as To do, Active (status=active, timer runs) or Done (status=done ticks today and stops the timer); never set a routine Done to tick it (that is end_routine).
- Show folds the comments away unless the founder asked for something inside the comments (then use cid).
- Never write "Claude" anywhere in the system (tasks, pages, comments, logs): say "AI".`;

// Parents take their status from their open subtasks. The site does this on the owner's page; the connector does it
// right after its own change so a parent never shows To do while a subtask is Active (Done is left to the site).
async function rollUp(env, me, id) {
  const tasks = await openTasks(env), ix = index(tasks); let t = ix.by.get(id) || await getDoc(env, 'tasks/' + id); const writes = [];
  for (let n = 0; t && t.parentId && n < 6; n++) {
    let p = ix.by.get(t.parentId);
    if (!p && t.parentId) { const pd = await getDoc(env, 'tasks/' + t.parentId); if (pd && !pd.deleted && !pd.archived && pd.status !== 'Archived') p = { ...pd, id: t.parentId }; }   // parent closed while a subtask is still open: reopened below
    if (!p || Number(p.level) < 1) break;
    const ks = [...(ix.kids.get(p.id) || []), ...(p.notionId && p.notionId !== p.id ? ix.kids.get(p.notionId) || [] : [])].filter(k => !k.archived && bucket(k.status) !== 'done' && bucket(k.status) !== 'cancelled');
    if (!ks.length) break; const b = ks.map(k => bucket(k.status));
    const want = b.includes('blocked') ? 'BLOCKED' : b.includes('active') ? 'ACTIVE' : b.every(x => x === 'backlog') ? 'Backlog' : 'TODO';   // Blocked wins, then Active (the blocker itself stays only on the subtask)
    if (bucket(want) !== bucket(p.status) || p.parked || p.open === false || p.block) writes.push(updateWrite(env, p.id, { status: want, open: true, closedDay: '', parked: false, ...(p.block ? { block: null } : {}) }, ['status'], me.email));
    t = p;
  }
  if (writes.length) await commit(env, writes);
}
async function opsTool(env, me, a) {
  const t0 = Date.now(), act = String(a.action || '').toLowerCase(), base = a.founder ? { founder: a.founder } : {};
  const took = r => String(r) + ` (took ${((Date.now() - t0) / 1000).toFixed(1)}s)`;
  if (act === 'brief' || act === 'now') return took(await callTool(env, me, act, base));
  if (act === 'undo' || act === 'redo') return took(await callTool(env, me, act, base));
  if (act === 'close_search' || (act === 'search' && /^\s*close\s*$/i.test(a.text || ''))) return took(await callTool(env, me, 'show', { ...base, close_search: true }));
  if (act === 'search') return took(await callTool(env, me, 'show', { ...base, search: a.text || a.task || '' }));
  if (act === 'show' && !a.id && (/^\s*search\b/i.test(a.text || '') || /^\s*(the )?search\b/i.test(a.task || ''))) return took(await callTool(env, me, 'show', { ...base, search: String(a.text || '').replace(/^\s*search\s*:?\s*/i, '') }));   /* older chats: show + text "search:<words>" */
  if (act === 'add') {   /* one call: name, optional place (under = id or a few words of the parent), optional start status */
    const nm = String(a.text || '').trim(); if (!nm) return 'add needs text: the task name.';
    const st = ['active', 'todo', 'backlog'].includes(String(a.start || '').toLowerCase()) ? String(a.start).toLowerCase() : 'todo';
    const tasks = await openTasks(env), ix = index(tasks); let pid = '';
    const u = String(a.under || '').trim();
    if (u) {
      if (ix.by.get(u)) pid = u;
      else { const q = u.toLowerCase().split(/\s+/).filter(Boolean);
        const sc = t => { const n = String(t.name || '').toLowerCase(), pa = (n + ' ' + path(ix, t)).toLowerCase(); if (!q.every(w => pa.includes(w))) return -1; return (q.every(w => n.includes(w)) ? 4 : 0) + (n === q.join(' ') ? 4 : 0) + (hasKids(ix, t) ? 2 : 0) + (/active|todo/i.test(bucket(t.status)) ? 1 : 0); };
        const hits = tasks.map(t => [sc(t), t]).filter(x => x[0] >= 0).sort((x, y) => y[0] - x[0]);
        if (!hits.length) return took(`No open parent matches "${u}". Say it another way, or leave it out and the right place is found.`);
        if (hits.length > 1 && hits[1][0] === hits[0][0]) return took('Which parent? ' + hits.filter(x => x[0] === hits[0][0]).slice(0, 5).map(x => `"${x[1].name}" (id:${x[1].id})`).join(', '));
        pid = hits[0][1].id; }
    }   // no place named: add_task finds it, or says which places fit. Nothing is dropped in a corner any more
    const r = String(await callTool(env, me, 'add_task', { ...base, name: nm, ...(pid ? { parent_id: pid } : {}), ...(a.place_ok === true ? { place_ok: true } : {}), status: st, context: String(a.context || '').trim() || 'Added by voice.' }));
    return took(r);
  }
  let id = a.id;
  if (!id) {
    const q = String(a.task || '').toLowerCase().split(/\s+/).filter(Boolean); if (!q.length) return 'Give id or task (words of its name).';
    const tasks = await openTasks(env), ix = index(tasks);
    const sc = t => { const n = String(t.name || '').toLowerCase(), pa = (n + ' ' + path(ix, t)).toLowerCase(); if (!q.every(w => pa.includes(w))) return -1;
      return (q.every(w => n.includes(w)) ? 4 : 0) + (n === q.join(' ') ? 4 : 0) + (hasKids(ix, t) ? 0 : 2) + (mine(t, me) ? 1 : 0) + (/active|blocked/i.test(t.status || '') ? 1 : 0); };
    const hits = tasks.map(t => [sc(t), t]).filter(x => x[0] >= 0).sort((x, y) => y[0] - x[0]);
    if (!hits.length) return took(`No open task matches "${a.task}".`);
    if (hits.length > 1 && hits[1][0] === hits[0][0]) return took('Which one? ' + hits.filter(x => x[0] === hits[0][0]).slice(0, 5).map(x => `"${x[1].name}" (id:${x[1].id})`).join(', '));
    id = hits[0][1].id;
  }
  if (['done', 'active', 'paused', 'todo', 'backlog'].includes(act)) return took(await callTool(env, me, 'update_task', { ...base, id, status: act }));
  if (act === 'block') return a.who && a.text ? took(await callTool(env, me, 'update_task', { ...base, id, status: 'blocked', blocked_by: a.who, why: a.text, kind: a.kind || 'waiting' })) : 'block needs who (the teammate) and text (why / how to unblock). Ask the founder.';
  if (act === 'solve') return a.text ? took(await callTool(env, me, 'solve_blocker', { ...base, id, how: a.text })) : 'solve needs text: how it was solved. Ask the founder.';
  if (act === 'tick') return a.text ? took(await callTool(env, me, 'tick', { ...base, id, item: a.text })) : 'tick needs text: the checkbox number or words.';
  if (act === 'show') return took(await callTool(env, me, 'show', { ...base, id, cid: a.text || '' }));
  if (act === 'comment') return a.text ? took(await callTool(env, me, 'comment', { ...base, id, text: a.text })) : 'comment needs text.';
  if (act === 'status') { const r = String(await callTool(env, me, 'get_task', { ...base, id })); return took(r.split('\n').slice(0, 6).join('\n')); }
  return 'Unknown action. Use add, done, active, paused, todo, backlog, block, solve, tick, show, status, brief, now, comment, undo or redo.';
}
let CUR_CTX = null, COLO = '';
/* ---- undo / redo for changes made through the AI: per founder, last 20, kept in Cloudflare KV (free, not Google) ---- */
const H_KEYS = ['status', 'open', 'closedDay', 'parked', 'block', 'review', 'solved', 'name', 'deadline', 'start', 'startTime', 'dueTime', 'priority', 'assigneeEmails', 'assigneeNames', 'parentId', 'parentName', 'objectiveId', 'pillarName', 'level', 'archived', 'type', 'rep', 'occ', 'estimate', 'icon'];
const H_MUT = ['update_task', 'add_task', 'trash_task', 'restore_task', 'solve_blocker'];
const hKey = em => 'hist:' + String(em || '').toLowerCase();
// One change at a time per person: the history is read, changed and written in the order the changes were made, and an undo waits for the change before it.
const HQ = {}, HMEM = {}, HSAVE = {};   // HSAVE: a save is already on its way and takes the newest history with it
async function histTurn(em, fn) { const q = HQ[em] || (HQ[em] = { next: 0, now: 0 }), my = q.next++; for (let n = 0; q.now < my && n < 200; n++) await new Promise(r => setTimeout(r, 15)); try { return await fn(); } finally { q.now = Math.max(q.now, my + 1); } }
async function histGet(env, em) { let h = null; try { h = env.OPS_KV && await env.OPS_KV.get(hKey(em), 'json'); } catch (e) {} const m = HMEM[em]; return m && m.v > ((h && h.v) || 0) ? JSON.parse(JSON.stringify(m)) : h || { u: [], r: [] }; }
async function histPut(env, em, h) { const s = { u: h.u.slice(-20), r: h.r.slice(-20), v: Date.now() }; HMEM[em] = s; if (!env.OPS_KV || HSAVE[em]) return;
  HSAVE[em] = 1; const p = new Promise(r => setTimeout(r, 700)).then(() => { HSAVE[em] = 0; return env.OPS_KV.put(hKey(em), JSON.stringify(HMEM[em])); }).catch(e => { HSAVE[em] = 0; kvFail(e); }); if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(p); else await p; }
const hPick = d => { const o = {}; H_KEYS.forEach(k => { o[k] = d && d[k] !== undefined ? d[k] : null; }); return o; };
const histRecord = (env, me, id, before, label) => histTurn(me.email, () => histRecord1(env, me, id, before, label));
const histApply = (env, me, dir) => histTurn(me.email, () => histApply1(env, me, dir));
async function histRecord1(env, me, id, before, label) {
  const after = await getDoc(env, 'tasks/' + id).catch(() => null); if (!after) return;
  const b = hPick(before), aa = hPick(after), prev = {}, next = {};
  H_KEYS.forEach(k => { if (JSON.stringify(b[k]) !== JSON.stringify(aa[k])) { prev[k] = b[k]; next[k] = aa[k]; } });
  if (!Object.keys(prev).length) return;
  const h = await histGet(env, me.email); h.u.push({ id, name: after.name || '', label, prev, next, created: !before, at: Date.now() }); h.r = []; await histPut(env, me.email, h);
}
async function histApply1(env, me, dir) {
  const h = await histGet(env, me.email), from = dir === 'undo' ? h.u : h.r, to = dir === 'undo' ? h.r : h.u;
  const e = from.pop(); if (!e) return dir === 'undo' ? 'Nothing to undo: no task change made through the AI yet.' : 'Nothing to redo.';
  if (e.group) {   // many tasks changed in one step: all of them go back together
    await commit(env, e.group.map(x => { const f = { ...(dir === 'undo' ? x.prev : x.next) }; if (x.created) { if (dir === 'undo') Object.assign(f, { open: false, archived: true, status: 'Archived' }); else Object.assign(f, { open: true, archived: false }); } const d = [...['status', 'name', 'deadline'].filter(k => k in f), ...('parentId' in f && !x.created ? ['parent'] : [])]; return updateWrite(env, x.id, f, d, me.email); }));
    try { CACHE.tasks = null; CACHE.full = 0; } catch (x) {}
    to.push(e); await histPut(env, me.email, h); return `${dir === 'undo' ? 'Undone' : 'Redone'}: ${e.label} (${e.name}), all in one step.${dir === 'undo' && from.length ? ' ' + from.length + ' more to undo.' : ''}`;
  }
  const fields = dir === 'undo' ? e.prev : e.next, dirty = [...['status', 'name', 'deadline'].filter(k => k in fields), ...('parentId' in fields && !e.created ? ['parent'] : [])], extra = [];
  if ('parentId' in fields && !e.created) {   // moved back: everything inside it follows
    const L = await openTasks(env, true), ix = index(L), t0 = ix.by.get(e.id), down = p => orgKids(ix, p).forEach(k => { const f = { level: Number(p.level) + 1, pillarName: p.pillarName || '', objectiveId: Number(p.level) === 1 ? p.id : p.objectiveId || '' }, w = updateWrite(env, k.id, f, [], me.email); delete w.update.fields.dirty; w.updateMask.fieldPaths = w.updateMask.fieldPaths.filter(x => x !== 'dirty'); extra.push(w); down({ ...k, ...f }); }); if (t0) down({ ...t0, ...fields });
  }
  if (e.created && dir === 'undo') { fields.open = false; fields.archived = true; fields.status = 'Archived'; }
  await commit(env, [updateWrite(env, e.id, fields, dirty, me.email), ...extra]);
  try { CACHE.tasks = null; CACHE.full = 0; } catch (x) {}
  to.push(e); await histPut(env, me.email, h);
  const what = e.created ? (dir === 'undo' ? 'removed the new task' : 'brought the new task back') : Object.keys(fields).filter(k => !['assigneeNames', 'parentName', 'objectiveId', 'pillarName', 'level', 'closedDay', 'open', 'parked'].includes(k)).join(', ');
  return `${dir === 'undo' ? 'Undone' : 'Redone'}: "${e.name}" (${e.label}; ${what}).${dir === 'undo' && from.length ? ' ' + from.length + ' more to undo.' : ''}`;
}
// ---------- AI routine tools (17 Dec 2026): changes, review queue, review, blockers I set, close day, batch, tick all,
// watch, link, day log, critical. Built for the AI agent that keeps Ops live; every one is cheap on database reads.
async function qGt(env, coll, field, fromIso) {   // one indexed query: docs whose field is later than fromIso
  const rows = await fs(env, ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: coll }], where: { fieldFilter: { field: { fieldPath: field }, op: 'GREATER_THAN', value: { timestampValue: fromIso } } }, limit: 300 } }) });
  return rows.filter(r => r.document).map(r => docObj(r.document));
}
function sinceMs(s) {
  if (s == null || s === '') return null; if (typeof s === 'number') return s;
  const m = String(s).trim().match(/^(\d+(?:\.\d+)?)\s*(m|min|h|d)$/i); if (m) return Date.now() - Number(m[1]) * ({ m: 6e4, min: 6e4, h: 36e5, d: 864e5 }[m[2].toLowerCase()]);
  const t = Date.parse(s); return isNaN(t) ? null : t;
}
async function kvJ(env, k, dflt) { try { return (env.OPS_KV && await env.OPS_KV.get(k, 'json')) || dflt; } catch (e) { return dflt; } }
async function kvP(env, k, v) { try { if (env.OPS_KV) await env.OPS_KV.put(k, JSON.stringify(v)); return true; } catch (e) { kvFail(e); return false; } }
const KV_NO = 'NOT SAVED: Cloudflare refused the save (most likely the free daily limit, which opens again at 3:00 at night Riyadh time). Keep the text and try again later.';
const ckList = (md) => { const out = []; String(md || '').split('\n').forEach(l => { const m = l.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/); if (m) out.push({ d: m[1] !== ' ', tx: m[2] }); }); return out; };
const daysAgo = at => { const d = Math.floor((Date.now() - Date.parse(at || 0)) / 864e5); return isNaN(d) ? '?' : d === 0 ? 'today' : d === 1 ? '1 day ago' : d + ' days ago'; };
const isMe = (me, e) => (me.emails || [me.email]).map(x => String(x).toLowerCase()).includes(String(e || '').toLowerCase());
async function taskChecklist(env, t, cms) {   // page checklist + comment checklists
  const items = ckList(await readContext(env, t.id).catch(() => ''));
  (cms || []).forEach(c => ckList(cmEff(c)).forEach(x => items.push(x)));
  return { done: items.filter(x => x.d).length, all: items.length, firstOpen: (items.find(x => !x.d) || {}).tx || '' };
}

async function aiTool(env, me, list, name, a) {
  const nm = e => String(nameOfEmail(list, e) || e || '?').split(' ')[0];
  if (name === 'changes') {
    const key = 'chg:' + String(me.email).toLowerCase(), cur = await kvJ(env, key, null);
    const from = sinceMs(a.since) || (cur && cur.at) || Date.now() - 864e5, now = Date.now(), iso = new Date(from - 5000).toISOString();
    const [tk, cm, tkc, dc, all] = await Promise.all([qGt(env, 'tasks', 'updatedAt', iso), qGt(env, 'comments', 'at', iso), qGt(env, 'comments', 'ticksAt', iso).catch(() => []), qGt(env, 'docs', 'updatedAt', iso).catch(() => []), openTasks(env)]);
    const names = new Map(all.map(t => [t.id, t.name])); tk.forEach(t => names.set(t.id, t.name));
    const others = x => a.include_mine || !isMe(me, x);
    const out = [`Changes since ${new Date(from).toISOString().slice(0, 16).replace('T', ' ')} UTC (${Math.max(0, Math.round((now - from) / 60000))} min):`];
    const cms = cm.filter(c => !c.deleted && others(c.by)).sort((x, y) => String(x.at).localeCompare(String(y.at)));
    const solved = cms.filter(c => c.kind === 'unblock'), talk = cms.filter(c => c.kind !== 'unblock');
    const rv = tk.filter(t => t.review && bucket(t.status) === 'todo' && others(t.updatedBy));
    if (solved.length || rv.length) out.push(`\nBLOCKERS SOLVED -> Ready for review (${new Set([...solved.map(c => c.taskId), ...rv.map(t => t.id)]).size})`, ...rv.map(t => `- ${t.name} · from ${nm(t.review.by)} · owner ${nm(ownerOf(t))} (id:${t.id})`), ...solved.filter(c => !rv.some(t => t.id === c.taskId)).map(c => `- ${names.get(c.taskId) || c.taskId}${(t => t ? (bucket(t.status) === 'done' ? ' · already approved (Done)' : ' · now ' + (LABEL[bucket(t.status)] || t.status)) : '')(tk.find(x => x.id === c.taskId) || all.find(x => x.id === c.taskId))} · ${c.byName || nm(c.by)} solved: ${cmEff(c).replace(/\s+/g, ' ').slice(0, 300)} (id:${c.taskId})`));
    if (talk.length) out.push(`\nNEW COMMENTS (${talk.length})`, ...talk.map(c => `- ${names.get(c.taskId) || c.taskId} · ${c.byName || nm(c.by)} · ${ago(c.at)}${c.kind === 'block' ? ' · BLOCKER SET' : ''}: ${cmEff(c).replace(/\s+/g, ' ').slice(0, 500)} (id:${c.taskId} cid:${c.id})`));
    const created = tk.filter(t => Date.parse(t.createdAt || 0) > from && others(t.createdBy));
    const changed = tk.filter(t => !created.includes(t) && !rv.includes(t) && others(t.updatedBy));
    if (changed.length) out.push(`\nSTATUS / TASK CHANGES (${changed.length})`, ...changed.map(t => `- ${t.name} · now ${t.status === 'Archived' ? 'In trash' : bucket(t.status) === 'blocked' && t.block ? 'Blocked on ' + nm(t.block.by) : (t.parked && bucket(t.status) === 'todo') ? 'Paused' : LABEL[bucket(t.status)] || t.status}${t.priority === 'P4' ? ' · CRITICAL' : ''} · owner ${nm(ownerOf(t))} · by ${nm(t.updatedBy)} ${ago(t.updatedAt)} (id:${t.id})`));
    if (created.length) out.push(`\nNEW TASKS (${created.length})`, ...created.map(t => `- ${t.name} · ${LABEL[bucket(t.status)] || t.status} · owner ${nm(ownerOf(t))} · by ${nm(t.createdBy)} (id:${t.id})`));
    const ticks = [...dc.filter(d => others(d.updatedBy) && String(d.notionSig || '') !== 'notion').map(d => `- page of ${names.get(d.task || d.id) || d.task || d.id} edited by ${nm(d.updatedBy)} ${ago(d.updatedAt)} (id:${d.task || d.id})`),
      ...tkc.filter(c => !c.deleted && Date.parse(c.ticksAt || 0) > from).map(c => { const it = ckList(cmEff(c)); return `- comment checklist on ${names.get(c.taskId) || c.taskId}: ${it.filter(x => x.d).length}/${it.length} ticked (cid:${c.id})`; })];
    if (ticks.length) out.push(`\nTICKS / PAGE EDITS (${ticks.length})`, ...ticks);
    // watches
    const wk = 'watch:' + String(me.email).toLowerCase(), ws = await kvJ(env, wk, []), fired = [], keep = [];
    ws.forEach(w => { const t = tk.find(x => x.id === w.id), c = cm.filter(x => x.taskId === w.id && !x.deleted && !isMe(me, x.by));
      const hit = w.until === 'comment' ? c.length > 0 : w.until === 'done' ? !!(t && bucket(t.status) === 'done') : !!((t && (t.review || bucket(t.status) !== 'blocked')) || c.some(x => x.kind === 'unblock'));
      (hit ? fired : keep).push(w); });
    if (fired.length) { out.push(`\nWATCHES FIRED (${fired.length})`, ...fired.map(w => `- ${w.name} · ${w.until} (id:${w.id})`)); await kvP(env, wk, keep); }
    const news = out.length > 1; if (!news) out.push('Nothing new from the team.');
    if (keep.length) out.push(`\nStill watching ${keep.length}: ` + keep.map(w => `${w.name} (${w.until})`).join(', '));
    if (a.mark !== false && (news || !cur || a.since || now - cur.at > 3600000)) await kvP(env, key, { at: now });   // a quiet poll costs no save: the next one just looks a little further back
    out.push(`\nNext call: changes() with no since picks up from now.`);
    return out.join('\n');
  }
  if (name === 'review_queue') {
    const who = a.person && a.person !== 'me' ? personOf(list, a.person) : null, tgt = who ? [who.email, ...(who.alt || [])] : (me.emails || [me.email]);
    const tasks = await openTasks(env), q = tasks.filter(t => t.review && bucket(t.status) === 'todo' && tgt.includes(ownerOf(t)));
    if (!q.length) return 'Review queue is empty: nothing Ready for review.';
    const rows = await Promise.all(q.map(async t => { const cms = (await queryEq(env, 'taskId', t.id, 'comments')).filter(c => !c.deleted).sort((x, y) => String(x.at).localeCompare(String(y.at)));
      const ck = await taskChecklist(env, t, cms), sol = [...cms].reverse().find(c => c.kind === 'unblock'), last = cms.slice(-3), waitedH = t.review.at ? Math.round(workMs(Number(t.review.at), Date.now()) / 36e5) : null;
      const pick = ck.all && ck.done < ck.all ? `send_back? ${ck.all - ck.done} checklist item(s) still open (first: "${ck.firstOpen}")` : sol ? 'approve: solve note given' + (ck.all ? ' and checklist complete' : '') : 'read first: no solve note';
      return [`■ ${t.name} (id:${t.id}) · from ${nm(t.review.by)}${waitedH != null ? ' · waiting ' + (waitedH < 7 ? waitedH + 'h' : Math.round(waitedH / 7) + ' work days') : ''}`,
        `  Solve note: ${sol ? cmEff(sol).replace(/\s+/g, ' ').slice(0, 600) : '(none)'}`, `  Checklist: ${ck.all ? ck.done + '/' + ck.all : 'none'}`,
        ...(last.length ? ['  Last comments:', ...last.map(c => `   - ${c.byName || nm(c.by)} ${ago(c.at)}: ${cmEff(c).replace(/\s+/g, ' ').slice(0, 400)}`)] : []), `  Suggested: ${pick}`].join('\n'); }));
    return `REVIEW QUEUE (${q.length}). Decide each with review(task_id, approve | send_back, note).\n` + rows.join('\n');
  }
  if (name === 'review') {
    const t = await getDoc(env, 'tasks/' + a.task_id); if (!t) return 'Task not found.';
    if (!(t.review && bucket(t.status) === 'todo')) return `"${t.name}" is not Ready for review.`;
    const note = String(a.note || '').trim();
    if (a.decision === 'approve') { const r = await callTool(env, me, 'update_task', { id: t.id, status: 'done' }); if (note) await callTool(env, me, 'comment', { id: t.id, text: note }); return 'Approved. ' + r; }
    if (a.decision === 'send_back') { if (note.length < 5) return 'send_back needs a short reason (what to fix).';
      const r = await callTool(env, me, 'update_task', { id: t.id, status: 'blocked', blocked_by: t.review.by, why: note, kind: 'changes' });
      const t2 = await getDoc(env, 'tasks/' + t.id); if (t2 && t2.review) await commit(env, [updateWrite(env, t.id, { review: null }, [], me.email)]);
      return `Sent back to ${nm(t.review.by)}. ` + r; }
    return 'decision must be approve or send_back.';
  }
  if (name === 'blockers_i_set') {
    const st0 = a.state || 'all', tasks = await openTasks(env);
    const open = tasks.filter(t => bucket(t.status) === 'blocked' && t.block && t.block.by && (isMe(me, t.block.from) || (!t.block.from && isMe(me, t.block.owner))));
    const back = tasks.filter(t => isMe(me, ownerOf(t)) && ((t.review && bucket(t.status) === 'todo') || (t.solved && t.solved.day && Date.now() - Date.parse(t.solved.day) < 7 * 864e5)));
    const out = [];
    if (st0 !== 'solved') out.push(`OPEN (${open.length})`, ...(open.length ? open.sort((x, y) => String(x.block.day).localeCompare(String(y.block.day))).map(t => `- ${t.name} · waiting on ${nm(t.block.by)} since ${t.block.day ? daysAgo(t.block.day) : '?'}${blkTurn(tasks, t) ? ' · PAUSED BLOCKER, number ' + blkTurn(tasks, t) + ' (not shown to them yet)' : ''} · ${t.block.kind || 'waiting'}: ${String(t.block.why || '').replace(/\s*\n\s*/g, ' / ')} (id:${t.id})`) : ['- none']));
    if (st0 !== 'open') out.push(`SOLVED / CAME BACK, last 7 days (${back.length})`, ...(back.length ? back.map(t => t.review && bucket(t.status) === 'todo' ? `- ${t.name} · Ready for review from ${nm(t.review.by)} (id:${t.id})` : `- ${t.name} · solved by ${nm(t.solved.by)} ${daysAgo(t.solved.day)}: ${String(t.solved.text || '').replace(/\s*\n\s*/g, ' / ')} (id:${t.id})`) : ['- none']));
    return out.join('\n');
  }
  if (name === 'close_day') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? a.date : workDay();
    const [tasks, closed] = await Promise.all([openTasks(env), queryEq(env, 'closedDay', day)]), ix = index(tasks);
    const onDay = t => riyadhDay(new Date(Date.parse(t.updatedAt || 0))) === day;
    const minep = t => (t.assigneeEmails || []).some(e => isMe(me, e)) || isMe(me, t.updatedBy);
    const touched = [...tasks.filter(t => onDay(t) && minep(t) && !hasKids(ix, t) && Number(t.level) >= 2), ...closed.filter(t => t.status !== 'Archived' && minep(t))];
    const rvq = tasks.filter(t => t.review && bucket(t.status) === 'todo' && isMe(me, ownerOf(t)));
    const cameBack = rvq.filter(t => t.review.day === day || (t.review.at && riyadhDay(new Date(Number(t.review.at))) === day));
    const cand = tasks.filter(t => isMe(me, ownerOf(t)) && ['active', 'todo'].includes(bucket(t.status)) && !hasKids(ix, t) && !t.review && (onDay(t) || bucket(t.status) === 'active')).slice(0, 15);
    const fin = (await Promise.all(cand.map(async t => ({ t, ck: await taskChecklist(env, t, []) })))).filter(x => x.ck.all && x.ck.done === x.ck.all);
    const lastKid = t => { const p = ix.by.get(t.parentId); if (!p) return ''; const sib = [...(ix.kids.get(p.id) || []), ...(p.notionId ? ix.kids.get(p.notionId) || [] : [])].filter(k => k.id !== t.id && !['done', 'cancelled', 'trash'].includes(bucket(k.status))); return sib.length ? '' : ` · parent_would_auto_close: "${p.name}"`; };
    const crit = tasks.filter(t => String(t.priority || '') === 'P4' && bucket(t.status) !== 'backlog');
    return [`CLOSE DAY ${day}`,
      `TOUCHED (${touched.length})`, ...touched.slice(0, 40).map(t => `- ${t.name} · ${t.closedDay === day ? 'closed today' : LABEL[bucket(t.status)] || t.status} (id:${t.id})`),
      `REVIEWS WAITING (${rvq.length})`, ...rvq.map(t => `- ${t.name} · from ${nm(t.review.by)} (id:${t.id})`),
      `BLOCKERS THAT CAME BACK TODAY (${cameBack.length})`, ...cameBack.map(t => `- ${t.name} · from ${nm(t.review.by)} (id:${t.id})`),
      `LOOKS FINISHED, checklist complete (${fin.length})`, ...fin.map(x => `- ${x.t.name} · ${x.ck.done}/${x.ck.all}${lastKid(x.t)} (id:${x.t.id})`),
      `CRITICAL P4 (${crit.length})`, ...crit.map(t => `- ${t.name} · ${LABEL[bucket(t.status)] || t.status} · owner ${ownerOf(t) ? nm(ownerOf(t)) : 'NO OWNER (data gap: set one)'} · last update ${daysAgo(t.updatedAt)} (id:${t.id})`)].join('\n');
  }
  if (name === 'batch') {
    const acts = Array.isArray(a.actions) ? a.actions.slice(0, 25) : []; if (!acts.length) return 'actions: a list of {tool, args}.';
    const out = [], more = [];   // more: files that come with an answer
    for (let i = 0; i < acts.length; i++) { const x = acts[i] || {}, tn = x.tool || x.name, ar = { ...(x.args || x.input || {}), ...(a.founder ? { founder: a.founder } : {}) };
      if (!tn || tn === 'batch') { out.push(`${i + 1}. error: bad tool`); continue; }
      try { const r0 = await callTool(env, me, tn, ar), r = String(r0); if (r0 && r0.more) more.push(...r0.more); out.push(`${i + 1}. ${/not found|error|unknown|needs|must|can't|cannot|not blocked|not ready/i.test(tn === 'export_pdf' ? (/^(PDF ready|Company details saved)/.test(r) ? '' : 'error') : tn === 'organize' ? (/^(Nothing was|No |Nothing open|At most|Unknown|Give |A rule needs|That touches)/.test(r) ? 'error' : '') : tn === 'dashboard' ? (/Nothing changed\.$/.test(r) ? 'error' : '') : r.slice(0, 80)) ? 'error' : 'ok'} (${tn}): ${tn === 'organize' ? r.slice(0, 9000) : r.replace(/\s+/g, ' ').slice(0, tn === 'export_pdf' ? 700 : 300)}`); }
      catch (e) { out.push(`${i + 1}. error (${tn}): ${e.message}`); } }
    const all = out.join('\n'); return more.length ? { more, toString() { return all; } } : all;
  }
  if (name === 'tick_all' || name === 'untick') {
    const on = name === 'tick_all' ? a.done !== false : false, match = String(a.match || '').trim().toLowerCase();
    const t = await getDoc(env, 'tasks/' + a.task_id); if (!t) return 'Task not found.';
    const d = await getDoc(env, 'docs/' + t.id), ord = d && d.b ? (d.order || Object.keys(d.b)).filter(k => d.b[k] && d.b[k].k === 'to_do') : [];
    const pg = ord.filter(k => !!d.b[k].x !== on && (!match || htmlText(d.b[k].t).toLowerCase().includes(match)));
    const writes = [];
    if (pg.length) writes.push({ update: { name: docName(env, 'docs/' + t.id), fields: { b: { mapValue: { fields: Object.fromEntries(pg.map(k => [k, { mapValue: { fields: { x: toV(on) } } }])) } }, notionSig: toV('mcp'), updatedBy: toV(me.email) } },
      updateMask: { fieldPaths: [...pg.map(k => 'b.' + k + '.x'), 'notionSig', 'updatedBy'] }, currentDocument: { exists: true }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] });
    let cn = 0;
    if (a.comments !== false) { const cms = (await queryEq(env, 'taskId', t.id, 'comments')).filter(c => !c.deleted);
      cms.forEach(c => { const lines = cmEff(c).split('\n'), ticks = Object.assign({}, (c.ticks && typeof c.ticks === 'object') ? c.ticks : {}); let n = 0;
        lines.forEach((l, i) => { const m = l.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/); if (!m) return; if ((m[1] !== ' ') !== on && (!match || m[2].toLowerCase().includes(match))) { ticks[i] = on; n++; } });
        if (n) { cn += n; writes.push({ update: { name: docName(env, 'comments/' + c.id), fields: { ticks: toV(ticks) } }, updateMask: { fieldPaths: ['ticks'] }, updateTransforms: [{ fieldPath: 'ticksAt', setToServerValue: 'REQUEST_TIME' }] }); } }); }
    if (!writes.length) return `Nothing to ${on ? 'tick' : 'untick'} on "${t.name}"${match ? ' matching "' + a.match + '"' : ''}.`;
    await commit(env, writes);
    return `${on ? 'Ticked' : 'Unticked'} ${pg.length} page item(s)${cn ? ' and ' + cn + ' comment item(s)' : ''} on "${t.name}"${match ? ' matching "' + a.match + '"' : ''}.` + (pg.length ? '\n' + pg.map(k => '- ' + htmlText(d.b[k].t)).join('\n') : '');
  }
  if (name === 'watch') {
    const wk = 'watch:' + String(me.email).toLowerCase(), ws = await kvJ(env, wk, []);
    if (a.action === 'list' || !a.task_id) return ws.length ? 'Watching:\n' + ws.map(w => `- ${w.name} · until ${w.until} · since ${ago(w.at)} (id:${w.id})`).join('\n') : 'Not watching anything.';
    if (a.action === 'stop') { if (!await kvP(env, wk, ws.filter(w => w.id !== a.task_id))) return KV_NO; return 'Stopped watching.'; }
    const t = await getDoc(env, 'tasks/' + a.task_id); if (!t) return 'Task not found.';
    const until = ['solved', 'done', 'comment'].includes(a.until) ? a.until : 'solved';
    if (!await kvP(env, wk, [...ws.filter(w => !(w.id === t.id && w.until === until)), { id: t.id, name: t.name, until, at: new Date().toISOString() }].slice(-60))) return KV_NO;
    return `Watching "${t.name}" until ${until}. changes() reports it when it fires.`;
  }
  if (name === 'link') {
    const t = await getDoc(env, 'tasks/' + a.task_id); if (!t) return 'Task not found.';
    const ref = String(a.ref || '').trim(); if (!ref) return 'ref is required (a URL, or a Gmail thread id).';
    const kinds = { gmail_thread: 'Gmail thread', doc: 'Doc', calendar: 'Calendar event', artifact: 'Artifact' };
    const url = /^https?:\/\//i.test(ref) ? ref : a.kind === 'gmail_thread' ? 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(ref) : a.kind === 'doc' ? 'https://docs.google.com/document/d/' + encodeURIComponent(ref) : null;
    if (!url) return 'For this kind, ref must be a full URL.';
    const title = String(a.title || kinds[a.kind] || 'Link').replace(/[\[\]]/g, '').slice(0, 120);
    await writeContext(env, t.id, `- 🔗 [${title}](${url}) · ${kinds[a.kind] || 'Link'}`, 'append', me.email);
    return `Linked on the page of "${t.name}": ${title} (${kinds[a.kind] || 'Link'}).`;
  }
  if (name === 'day_log') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? a.date : workDay(), k = 'daylog:' + String(me.email).toLowerCase() + ':' + day, cur = await kvJ(env, k, []);
    const text = String(a.append || '').trim();
    if (text) { cur.push({ at: new Date().toISOString(), text: text.slice(0, 600) }); if (!await kvP(env, k, cur.slice(-200))) return KV_NO; return `Logged (${cur.length} line${cur.length === 1 ? '' : 's'} today).`; }
    return cur.length ? `AI day log ${day}:\n` + cur.map(x => `- ${new Date(Date.parse(x.at) + 3 * 36e5).toISOString().slice(11, 16)} ${x.text}`).join('\n') : `No AI day log for ${day}.`;
  }
  if (name === 'critical') {
    const tasks = await openTasks(env), cr = tasks.filter(t => String(t.priority || '') === 'P4'), live = cr.filter(t => bucket(t.status) !== 'backlog'), bl = cr.filter(t => bucket(t.status) === 'backlog');
    if (!cr.length) return 'No critical (P4) tasks.';
    const ixc = index(tasks), subBlk = t => { const ks = [...(ixc.kids.get(t.id) || []), ...(t.notionId ? ixc.kids.get(t.notionId) || [] : [])], out = []; const walk = k => { if (bucket(k.status) === 'blocked' && k.block && k.block.by) out.push(k); [...(ixc.kids.get(k.id) || []), ...(k.notionId ? ixc.kids.get(k.notionId) || [] : [])].forEach(walk); }; ks.forEach(walk); return [...new Map(out.map(k => [k.id, k])).values()]; };
    const rows = await Promise.all(live.map(async t => { const ck = await taskChecklist(env, t, []), sb = bucket(t.status) === 'blocked' && !(t.block && t.block.by) ? subBlk(t) : [];
      return `- ${t.name} · ${bucket(t.status) === 'blocked' && t.block ? 'Blocked on ' + nm(t.block.by) : LABEL[bucket(t.status)] || t.status} · owner ${ownerOf(t) ? nm(ownerOf(t)) : 'NO OWNER (data gap: set one)'} · last update ${daysAgo(t.updatedAt)} · next: ${bucket(t.status) === 'blocked' && t.block && t.block.by ? 'unblock (' + nm(t.block.by) + '): ' + String(t.block.why || '').replace(/\s*\n\s*/g, ' / ') : sb.length ? 'waiting on ' + sb.slice(0, 3).map(k => `subtask "${k.name}" (${nm(k.block.by)}, id:${k.id})`).join(', ') + (sb.length > 3 ? ` (+${sb.length - 3} more)` : '') : bucket(t.status) === 'blocked' ? 'Blocked, but no blocker or blocked subtask found (data gap: check its status)' : ck.firstOpen || 'no open checklist item'} (id:${t.id})`; }));
    return [`CRITICAL P4, live (${live.length})`, ...(rows.length ? rows : ['- none']), ...(bl.length ? [a.include_backlog ? `In Backlog marked P4 (${bl.length}): ` + bl.map(t => `${t.name} (id:${t.id})`).join(', ') : `Plus ${bl.length} P4 task(s) sitting in Backlog (include_backlog=true lists them).`] : [])].join('\n');
  }
  return undefined;
}

// ---------- the Dashboard: every number, KPI, OKR, risk and person, read in one call and filled in like a person would ----------
const DB_KPI = 'local_1yigwg94x0q3', DB_PPL = 'local_ibnhk5hdgus0', DB_PIL = ['Funding', 'Experiences', 'Brand', 'Infrastructure'];
const DB_LIK = ['', 'Rare', 'Unlikely', 'Possible', 'Likely', 'Certain'], DB_IMP = ['', 'Negligible', 'Minor', 'Moderate', 'Major', 'Fatal'];
const DB_T = {   // the tables: how each is found, what names a row, what a new row must have, what each column holds
  kpis: { log: 'targets', p: DB_KPI, first: 'kpi', need: 'target', name: ['kpi', 'for', 'by'], must: ['kpi'], say: 'KPI target' },
  history: { log: 'hist', p: DB_KPI, first: 'kpi', need: 'value', name: ['kpi', 'for', 'date'], must: ['kpi', 'value'], say: 'KPI number' },
  okrs: { log: 'okrs', p: DB_KPI, first: 'objective', need: 'key result', name: ['key result', 'objective'], must: ['objective', 'key result', 'pillar', 'owner'], say: 'key result' },
  risks: { log: 'risks', p: DB_KPI, first: 'risk', need: 'likelihood', name: ['risk'], must: ['risk', 'pillar', 'likelihood', 'impact'], say: 'risk' },
  money: { log: 'money', p: DB_KPI, first: 'money', need: 'amount', name: ['money', 'date'], must: ['money', 'amount'], say: 'expected money' },
  breakdowns: { log: 'cuts', p: DB_KPI, first: 'graph', need: 'label', name: ['label', 'graph', 'for'], must: ['graph', 'label', 'value'], say: 'graph value' },
  notes: { log: 'marks', p: DB_KPI, first: 'graph', need: 'kind', name: ['note', 'from', 'graph'], must: ['graph', 'from'], say: 'graph note' },
  people: { log: 'people', p: DB_PPL, first: 'name', need: 'company', name: ['name', 'company'], must: ['name'], say: 'person' },
  connections: { log: 'links', p: DB_PPL, first: 'from', need: 'how', name: ['from', 'to'], must: ['from', 'to', 'how'], say: 'connection' },
  companies: { log: 'comp', p: DB_PPL, first: 'company', need: 'logo', name: ['company'], must: ['company'], say: 'company' }
};
const DB_LISTS = { rules: { head: /^rules$/i, kind: 'bulleted_list_item', say: 'rule' }, checklist: { head: /^next$/i, kind: 'to_do', say: 'checklist line' } };   // the plain lines on the KPI page
const DB_DATE = ['by', 'date', 'agreed on', 'since', 'last contact', 'next date', 'from', 'to'], DB_TEAM = ['owner', 'agreed by', 'confirmed by'], DB_TASK = ['task', 'fix tasks', 'tasks'];
const DB_COL = { number: 'value', deadline: 'by', due: 'by', plan: 'what we do about it', mitigation: 'what we do about it', 'fix': 'fix tasks', 'key_result': 'key result', result: 'key result', rhythm: 'how often', red: 'red under', watch: 'watch under', title: 'name' };
const DB_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dbText(h) {   // the words of a cell: date and money boxes keep what was typed in data-w, a task button is the task's id
  h = String(h == null ? '' : h);
  for (let i = 0; i < 40; i++) {
    const m = /<span\b[^>]*\bdata-w="([^"]*)"[^>]*>/.exec(h); if (!m) break;
    const p = m.index + m[0].length, re = /<(\/?)span\b[^>]*>/g; let d = 1, x; re.lastIndex = p;
    while (d && (x = re.exec(h))) d += x[1] ? -1 : 1;
    h = h.slice(0, m.index) + m[1] + h.slice(d ? p : re.lastIndex);
  }
  return htmlText(h.replace(/<br\s*\/?>/gi, ' ')).replace(/[\u00a0\s]+/g, ' ').trim().replace(/^@(?=\S)/, '');
}
const dbTasks = h => [...String(h || '').matchAll(/data-tk="([^"]+)"/g)].map(m => m[1]);
function dbDay(s) {   // any usual way of writing a full date -> 2026-12-26
  s = String(s || '').trim(); const z = n => ('0' + n).slice(-2); let m;
  if (/^today$/i.test(s)) return riyadhDay(); if (/^yesterday$/i.test(s)) return riyadhDay(new Date(Date.now() - 864e5)); if (/^tomorrow$/i.test(s)) return riyadhDay(new Date(Date.now() + 864e5));
  let y, mo, d; if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ ,-]*(\d{4})$/.exec(s)) || (m = /^([A-Za-z]{3})[a-z]*[ -](\d{1,2})[ ,-]+(\d{4})$/.exec(s))) { const w = isNaN(m[1]) ? [m[2], m[1]] : [m[1], m[2]]; d = +w[0]; mo = DB_MON.findIndex(q => q.toLowerCase() === w[1].toLowerCase()) + 1; y = +m[3]; }
  if (!y || !mo || !d) return ''; const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? y + '-' + z(mo) + '-' + z(d) : '';
}
const dbSay = iso => { const a = String(iso).split('-'); return +a[2] + ' ' + DB_MON[a[1] - 1] + ' ' + a[0]; };
const dbDiff = iso => Math.round((Date.parse(iso) - Date.parse(riyadhDay())) / 864e5);
const dbAgo = n => n === 0 ? 'today' : n === -1 ? 'yesterday' : n === 1 ? 'tomorrow' : n < 0 ? -n + ' days ago' : 'in ' + n + ' days';
const dbNum = s => { const m = /-?[\d,]*\.?\d+/.exec(String(s == null ? '' : s)); return m ? Number(m[0].replace(/,/g, '')) : NaN; };
const dbFmt = n => { const a = String(Math.round(n * 100) / 100).split('.'); return a[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (a[1] ? '.' + a[1] : ''); };
const dbLow = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim();
const dbLv = (l, i) => l * i >= 15 ? 'High' : l * i >= 8 || i === 5 ? 'Medium' : 'Low';
let DB_OPEN = null; const DASH_U = new Map();   // this request's open tasks (read once), and the newest undo steps kept in memory
const dbOpen = async env => DB_OPEN || (DB_OPEN = await openTasks(env));
const dbLater = async p => { p = p.catch(e => console.log('dash', e.message)); try { if (CUR_CTX && CUR_CTX.waitUntil) return CUR_CTX.waitUntil(p); } catch (e) {} await p; };   // finish it after the answer has gone out
async function dbPage(env, id) { const raw = await fs(env, '/docs/' + id), d = docObj(raw); d.ut = raw.updateTime; return d; }
function dbTable(d, T) {
  for (const id of d.order || Object.keys(d.b || {})) {
    const b = (d.b || {})[id]; if (!b || b.k !== 'table') continue; let R; try { R = b.rows || JSON.parse(b.rj || '[]'); } catch (e) { continue; }
    const h = (R[0] || []).map(x => dbText(x).toLowerCase()); if (h[0] !== T.first || !h.includes(T.need) || (T === DB_T.kpis && h.includes('value'))) continue;
    return { id, h, heads: (R[0] || []).map(dbText), R, rj: b.rj || JSON.stringify(R), rows: R.slice(1).map((r, i) => { const c = {}; h.forEach((k, j) => { c[k] = dbText(r[j]); }); return { c, r, i: i + 1 }; }).filter(x => x.c[h[0]]) };
  }
  return null;
}
const dbRows = (d, k) => { const t = dbTable(d, DB_T[k]); return t ? t.rows : []; };
const dbIds = (row, t, col) => dbTasks(row.r[t.h.indexOf(col)]);

function dbKpis(d) {   // one entry per KPI: newest confirmed number, how old it is, its targets and how healthy it is
  const G = new Map(), key = c => dbLow(c.kpi) + '|' + dbLow(c.for), get = c => { let g = G.get(key(c)); if (!g) G.set(key(c), g = { kpi: c.kpi, for: c.for, unit: '', owner: '', often: '', t: [], h: [] }); return g; };
  dbRows(d, 'kpis').forEach(({ c }) => { const g = get(c); g.unit = g.unit || c.unit || ''; g.owner = g.owner || c.owner || ''; g.often = g.often || c['how often'] || ''; g.t.push(c); });
  dbRows(d, 'history').forEach(({ c }) => { get(c).h.push({ v: c.value, n: dbNum(c.value), day: dbDay(c.date), date: c.date, src: c.source, ok: c['confirmed by'] }); });
  return [...G.values()].map(g => {
    g.h.sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0); const good = g.h.filter(x => x.ok); g.now = good[good.length - 1] || null; g.wait = g.h.filter(x => !x.ok);
    if (g.now && g.now.day) { g.age = -dbDiff(g.now.day); const L = /week/i.test(g.often) ? [7, 14] : /month/i.test(g.often) ? [38, 69] : [1e9, 1e9]; g.old = g.age > L[1] ? 'OLD DATA (red, ' + g.age + ' days, limit ' + L[1] + '): do not quote it outside the studio' : g.age > L[0] ? 'GETTING OLD (orange, ' + g.age + ' days, should be updated every ' + (L[0] === 7 ? 'week' : 'month') + ')' : ''; g.fresh = g.old || (L[0] > 1e8 ? 'no update rhythm set' : 'up to date (' + (L[0] === g.age ? 'next update due today' : 'next update within ' + (L[0] - g.age) + (L[0] - g.age === 1 ? ' day' : ' days')) + ')'); }
    const lim = k => { const x = g.t.find(q => q[k]); return x ? dbNum(x[k]) : NaN; }, r = lim('red under'), w = lim('watch under');
    g.health = g.now ? g.now.n < r ? 'RED (under ' + dbFmt(r) + ')' : g.now.n < w ? 'WATCH (under ' + dbFmt(w) + ')' : !isNaN(r) || !isNaN(w) ? 'healthy' : '' : '';
    return g;
  });
}
const dbVal = (g, v) => { const n = typeof v === 'number' ? v : dbNum(v); return (isNaN(n) ? v : dbFmt(n)) + (g.unit ? (g.unit === '%' ? '%' : ' ' + g.unit) : ''); };
function dbTarget(g, t) {
  if (!t.target) return ''; const n = dbNum(t.target), most = /most|under|below|max/i.test(t.target), day = dbDay(t.by); let s = 'target ' + t.target + (g.unit === '%' ? '%' : g.unit ? ' ' + g.unit : '') + (t.by ? ' by ' + t.by + (day ? ' (' + dbAgo(dbDiff(day)) + ')' : '') : '');
  if (g.now && n) s += most ? (g.now.n <= n ? ': met' : ': over by ' + dbFmt(g.now.n - n)) : g.now.n >= n ? ': met' : ': ' + Math.floor(g.now.n / n * 100) + '% there, ' + dbFmt(n - g.now.n) + ' to go';
  return s + (t['agreed by'] ? ', agreed by ' + t['agreed by'] : ', nobody agreed to it yet');
}
function dbKpiLine(g, full) {
  const pv = g.now ? g.h.filter(x => x.ok && x.day < g.now.day).pop() : null, L = ['- **' + g.kpi + '**' + (g.for ? ' (' + g.for + ')' : '') + ': ' + (g.now ? dbVal(g, g.now.v) + ', ' + g.now.date + ' (' + dbAgo(-g.age) + ')' + ', ' + g.fresh + (g.health ? ', ' + g.health : '') + (pv && !isNaN(pv.n) && !isNaN(g.now.n) ? ', ' + (g.now.n >= pv.n ? '+' : '') + dbFmt(g.now.n - pv.n) + ' since ' + pv.date : '') : 'NO NUMBER YET, ' + (g.owner || 'nobody') + ' fills it in') + (g.owner && g.now ? ', owner ' + g.owner : '')];
  g.t.map(t => dbTarget(g, t)).filter(Boolean).forEach(s => L.push('  ' + s));
  if (g.wait.length) L.push('  not confirmed, do not use: ' + g.wait.map(x => dbVal(g, x.v) + ' on ' + x.date).join('; '));
  if (full) { L.push('  updated ' + (g.often || 'no rhythm set') + (g.now ? ', source: ' + (g.now.src || '-') + ', confirmed by ' + g.now.ok : '')); if (g.h.length) L.push('  history: ' + g.h.map(x => (x.day ? dbSay(x.day) : x.date) + ' = ' + (isNaN(x.n) ? x.v : dbFmt(x.n)) + (x.ok ? '' : ' (not confirmed)')).join('; ')); }
  return L.join('\n');
}
// Cash scenarios with the same maths as the site: 2,000 seeded futures of 48 half months, each month's spending drawn from the real past months.
const FS_N = 48, FS_S = 2000, FS_MO = 30.44, FS_MEM = new Map();
let FS_DR = { n: 0, D: null };
function dbDraws(n) { if (FS_DR.n === n) return FS_DR.D; let q = 20261; const D = new Uint16Array(FS_S * FS_N / 2); for (let i = 0; i < D.length; i++) { q = (q * 48271) % 2147483647; D[i] = Math.floor(q / 2147483647 * n); } FS_DR = { n, D }; return D; }   // the same luck for every scenario, drawn once
function dbSim(cash, hist, scale, inflow, worst) {   // worst: when the unluckiest tenth runs dry. Always: the odds of still having cash after 6 months
  let a6 = 0; const D = dbDraws(hist.length), H = hist.map(x => x * scale / 2), end = worst ? FS_N : 12, zero = new Int32Array(FS_N + 1), V = worst ? Array.from({ length: FS_N + 1 }, () => new Float64Array(FS_S)) : null, at = Array.from({ length: FS_N + 1 }, (_, t) => inflow.reduce((s, f) => s + (f.t > (t - 1) / 2 && f.t <= t / 2 ? f.v : 0), 0));
  if (V) V[0].fill(cash);
  for (let i = 0; i < FS_S; i++) { let c = cash, sp = 0; for (let t = 1; t <= end; t++) { if (t % 2) sp = H[D[i * 24 + (t >> 1)]]; if (c > 0) c = Math.max(0, c + at[t] - sp); if (V) V[t][i] = c; if (c <= 0) zero[t]++; if (t === 12 && c > 0) a6++; } }
  let out = -1; if (V) { const k = Math.floor(FS_S * .1), lo = t => V[t].slice().sort()[k]; let o = -1; for (let t = 0; t <= FS_N; t++) if (zero[t] > k) { o = t; break; } if (o < 0) out = FS_N / 2; else { const a = lo(o - 1), b = lo(Math.max(0, o - 2)); out = (o - 1 + Math.min(1, a / Math.max(1, b - a || a))) / 2; } }
  return { a6: a6 / FS_S, out };
}
function dbFall(cash, burn, inflow) { let c = cash, t = 0; for (const f of inflow.slice().sort((a, b) => a.t - b.t)) { const need = c / burn; if (t + need <= f.t) return t + need; c -= (f.t - t) * burn; t = f.t; c += f.v; } return t + c / burn; }
function dbScen(K, d, what) {
  const f = n => K.find(g => dbLow(g.kpi) === n && dbLow(g.for) === 'studio' && g.now), c = f('cash'), b = f('monthly burn'), z = f('baseline burn'); if (!c || !b || !(c.now.n > 0) || !(b.now.n > 0)) return null;
  const hist = dbRows(d, 'breakdowns').filter(x => /spent per month/i.test(x.c.graph) && dbNum(x.c.value) > 0 && !/so far/i.test(x.c.label)).map(x => dbNum(x.c.value)), day = s => Date.parse(s) / 864e5, d0 = day(c.now.day), cash = c.now.n, burn = b.now.n;
  const inn = dbRows(d, 'money').filter(x => !/received|cancel/i.test(x.c.status) && dbNum(x.c.amount) > 0 && dbDay(x.c.date)).map(x => ({ n: x.c.money, v: dbNum(x.c.amount), t: Math.max(.02, (day(dbDay(x.c.date)) - d0) / FS_MO) })), seed = what ? { n: what.n || 'New money', v: what.v, t: Math.max(.02, (day(what.day) - d0) / FS_MO) } : null;
  const key = JSON.stringify([cash, burn, z && z.now.n, hist, d0, inn, seed]); if (FS_MEM.has(key)) return FS_MEM.get(key);
  const H = hist.length > 1 ? hist : [burn * .7, burn, burn * 1.3], avg = H.reduce((x, y) => x + y, 0) / H.length, sc = burn / avg, mk = (n, rate, I, scale) => ({ n, rate, a6: dbSim(cash, H, scale, I).a6, out: dbFall(cash, rate, I), I }), none = { n: 'No new money', rate: burn, out: dbFall(cash, burn, []), I: [] }, s = dbSim(cash, H, sc, [], true); none.a6 = s.a6;
  const wo = Math.min(none.out, s.out || none.out), A = [{ n: 'Worst case', rate: cash / wo, out: wo, a6: wo >= 6 ? 1 : 0, I: [] }, none];
  if (inn.length) { A.push(mk(inn.length > 1 ? 'Money 3 months late' : inn[0].n + ' 3 months late', burn, inn.map(x => ({ ...x, t: x.t + 3 })), sc)); A.push(mk('Expected money lands on time', burn, inn, sc)); }
  if (z && z.now.n > 0 && z.now.n < burn) A.push(mk('Lean spending' + (inn.length ? ', expected money on time' : ''), z.now.n, inn, z.now.n / avg));
  if (seed) A.push(mk('With ' + dbFmt(seed.v) + ' more', burn, inn.concat(seed), sc));
  const R = { A, d0, cash, c, b, months: hist.length, inn, slack: inn.length ? none.out - Math.min(...inn.map(x => x.t)) : null }; if (FS_MEM.size > 20) FS_MEM.clear(); FS_MEM.set(key, R); return R;
}
function dbCash(K, d, what) {
  const R = dbScen(K, d, what); if (!R) return ''; const D = t => new Date((R.d0 + t * FS_MO) * 864e5).toISOString().slice(0, 10), W = R.slack == null ? '' : R.slack > 0 ? Math.floor(R.slack * FS_MO / 7) + ' weeks' : 'not at all';
  return '## How long the cash lasts (same scenarios as the Funding page)\nFrom ' + dbFmt(R.cash) + ' SAR on ' + R.c.now.date + ', cash is ' + R.c.fresh + ', monthly burn is ' + R.b.fresh + '. Expected money is not counted as cash.\n' + R.A.map(x => '- ' + x.n + ': ' + (x.out >= FS_N / 2 ? 'over 24 months' : dbFmt(Math.round(x.out * 10) / 10) + ' months, runs out ' + dbSay(D(x.out)) + ' (' + dbAgo(dbDiff(D(x.out))) + ')') + ', spending ' + dbFmt(Math.round(x.rate / 10) * 10) + ' a month, ' + Math.round(x.a6 * 100) + '% chance to last 6 months').join('\n') + (W ? '\n' + (R.inn.length === 1 ? R.inn[0].n : 'The expected money') + ' can be late by: ' + W : '');
}
async function dbRisks(env, d, list) {
  const t = dbTable(d, DB_T.risks); if (!t) return { L: [], score: 100 };
  const R = t.rows.map(x => ({ c: x.c, i: x.i, task: dbIds(x, t, 'task')[0] || '', fix: dbIds(x, t, 'fix tasks') })), N = await dbNames(env, R.flatMap(r => [r.task, ...r.fix]));
  R.forEach(r => { r.l = dbNum(r.c.likelihood) || 0; r.im = dbNum(r.c.impact) || 0; r.s = r.l * r.im; r.lv = dbLv(r.l, r.im); r.t = N.get(r.task); r.closed = !!(r.t && /^(done|cancelled)$/i.test(r.t.status || '')); r.owner = r.t ? nameOfEmail(list, ownerOf(r.t)) : ''; r.f = r.fix.map(id => N.get(id)).filter(Boolean); });
  const O = R.filter(r => !r.closed), sum = O.reduce((a, r) => a + r.s, 0); O.sort((a, b) => b.s - a.s);
  return { L: O, closed: R.filter(r => r.closed), score: sum ? Math.round(100 - O.reduce((a, r) => a + r.s * r.s, 0) / sum * 4) : 100 };
}
async function dbNames(env, ids) {   // names and states of linked tasks: from the open list first, single reads only for closed ones
  const M = new Map(); ids = [...new Set(ids.filter(Boolean))]; if (!ids.length) return M; const T = await dbOpen(env); ids.forEach(id => { const t = T.find(x => x.id === id || x.notionId === id); if (t) M.set(id, t); });
  await Promise.all(ids.filter(id => !M.has(id)).slice(0, 20).map(id => getDoc(env, 'tasks/' + id).then(t => { if (t) M.set(id, t); }).catch(() => {}))); return M;
}
const dbRiskLine = (r, list) => '- **' + r.c.risk + '**: ' + r.lv.toUpperCase() + ' ' + r.s + '/25, likelihood ' + (DB_LIK[r.l] || '?') + ' (' + r.l + '), impact ' + (DB_IMP[r.im] || '?') + ' (' + r.im + '), ' + (r.c.pillar || 'no pillar') + ', owner ' + (r.owner || 'NOBODY') + (r.c.kpi ? ', watched by ' + r.c.kpi : '') + (r.c.since ? ', since ' + r.c.since : '')
  + '\n  Plan: ' + (r.c['what we do about it'] || 'NONE') + '\n  Task: ' + (r.t ? r.t.name + ' [' + statusSay(r.t) + (r.t.deadline ? ', due ' + r.t.deadline : '') + '] id:' + r.task : 'none') + '\n  Fix tasks: ' + (r.f.length ? r.f.map(t => t.name + ' [' + statusSay(t) + ', ' + nameOfEmail(list, ownerOf(t)) + '] id:' + t.id).join('; ') : 'NONE');
const statusSay = t => t.trashed || t.deleted ? 'trashed' : t.review && bucket(t.status) === 'todo' ? 'Ready for review' : t.parked && bucket(t.status) === 'todo' ? 'Paused' : t.status || '-';
const dbRiskHead = X => '## Risks\nOverall score ' + X.score + ' out of 100 (100 = no risk). ' + ['High', 'Medium', 'Low'].map(l => X.L.filter(r => r.lv === l).length + ' ' + l.toLowerCase()).join(', ') + (X.closed && X.closed.length ? ', ' + X.closed.length + ' closed' : '') + '.';
function dbOkrs(d, K, pil) {
  const G = new Map(); dbRows(d, 'okrs').forEach(({ c }) => { if (pil && dbLow(c.pillar) !== dbLow(pil)) return; const k = c.objective; if (!G.has(k)) G.set(k, []); G.get(k).push(c); }); if (!G.size) return '';
  const pct = c => { if (/^(yes|done|true|x|100%?)$/i.test(c.done || '')) return 100; const m = dbNum(c.done); if (!isNaN(m) && /%/.test(c.done)) return m; const g = c.kpi && K.find(q => dbLow(q.kpi) === dbLow(c.kpi)), n = dbNum(c.target); return g && g.now && n ? Math.min(100, Math.floor(g.now.n / n * 100)) : null; };
  return '## OKRs\n' + [...G].map(([o, L]) => '**' + o + '** (' + (L[0].pillar || '-') + ')\n' + L.map(c => { const p = pct(c), day = dbDay(c.by), g = c.kpi && K.find(q => dbLow(q.kpi) === dbLow(c.kpi)); return '- ' + c['key result'] + ': ' + (p === null ? 'no progress number' : p + '%') + (g && g.now && c.target ? ' (' + dbFmt(g.now.n) + ' of ' + c.target + ')' : '') + (c.by ? ', by ' + c.by + (day ? ' (' + dbAgo(dbDiff(day)) + ')' : '') : '') + ', owner ' + (c.owner || 'NOBODY'); }).join('\n')).join('\n');
}
function dbMoney(d) { const R = dbRows(d, 'money'); return R.length ? '## Money expected (not cash yet)\n' + R.map(({ c }) => { const day = dbDay(c.date); return '- ' + c.money + ': +' + c.amount + ' SAR, ' + (c.date || 'no date') + (day ? ' (' + dbAgo(dbDiff(day)) + ')' : '') + ', ' + (c.status || '-') + (c.source ? '. ' + c.source : ''); }).join('\n') : ''; }
function dbCuts(d, ok) { const G = new Map(); dbRows(d, 'breakdowns').forEach(({ c }) => { if (ok && !ok(c)) return; const k = c.graph + (c.for ? ' (' + c.for + ')' : ''); if (!G.has(k)) G.set(k, []); G.get(k).push(c.label + ' ' + c.value + (c.unit === '%' ? '%' : c.unit ? ' ' + c.unit : '')); }); return G.size ? '## Graphs\n' + [...G].map(([k, L]) => '- ' + k + ': ' + L.join(', ')).join('\n') : ''; }
function dbNotes(d) { const R = dbRows(d, 'notes'); return R.length ? '## Notes drawn on graphs\n' + R.map(({ c }) => '- ' + c.graph + ', ' + c.from + (c.to ? ' to ' + c.to : '') + ': ' + (c.note || c.kind) + (c.by ? ' (' + c.by + ')' : '')).join('\n') : ''; }
function dbAge(K) {   // one line on how much of the data can be trusted today
  const f = q => K.filter(q), o = f(g => /^OLD/.test(g.old || '')), w = f(g => /^GETTING/.test(g.old || '')), n = f(g => !g.now), nm = L => L.map(g => g.kpi + (g.now ? ' (' + g.age + ' days)' : '')).join(', ');
  return '## Is the data old?\nData quality ' + Math.round(f(g => g.now && !g.old).length / (K.length || 1) * 100) + '%. ' + f(g => g.now && !g.old).length + ' of ' + K.length + ' numbers are up to date.' + (o.length ? ' OLD: ' + nm(o) + '.' : '') + (w.length ? ' Getting old: ' + nm(w) + '.' : '') + (n.length ? ' Never filled in: ' + nm(n) + '.' : '');
}
function dbTodo(K, X) {   // what is missing, worst first, so the AI knows what to do next
  const L = []; K.filter(g => /^RED/.test(g.health)).forEach(g => L.push(g.kpi + ' is red: ' + dbVal(g, g.now.v))); X.L.filter(r => r.lv === 'High').forEach(r => L.push('High risk: ' + r.c.risk + (r.owner ? ' (' + r.owner + ')' : ''))); K.filter(g => g.old).forEach(g => L.push(g.kpi + ' is ' + g.age + ' days old (' + (g.owner || 'no owner') + ')'));
  X.L.filter(r => !r.owner || !r.c['what we do about it'] || !r.f.length).forEach(r => L.push('Risk "' + r.c.risk + '" has no ' + [!r.owner && 'owner', !r.c['what we do about it'] && 'plan', !r.f.length && 'fix task'].filter(Boolean).join(' and no ')));
  const by = {}; K.filter(g => !g.now).forEach(g => { (by[g.owner || 'nobody'] = by[g.owner || 'nobody'] || []).push(g.kpi); }); Object.entries(by).forEach(([o, n]) => L.push('No number yet, ' + o + ' fills in: ' + n.join(', ')));
  const ag = K.reduce((a, g) => a + g.t.filter(t => t.target && !t['agreed by']).length, 0); if (ag) L.push(ag + ' targets have not been agreed to by their owners'); return L.length ? '## Needs attention, worst first\n' + L.map((x, i) => (i + 1) + '. ' + x).join('\n') : '';
}
async function dbTeam(env, list, pil) {   // the Infrastructure page's team and tasks; for another pillar, that pillar's tasks
  const today = riyadhDay(), A = (await dbOpen(env)).filter(t => !t.deleted && !t.trashed && (!pil || t.pillarName === pil)), par = new Set(A.map(t => t.parentId)), T = A.filter(t => !par.has(t.id) && !par.has(t.notionId) && !/^OBJ:/i.test(t.name || '') && !DB_PIL.includes(t.name)), cnt = L => { const f = q => L.filter(q).length; return L.length + ' open, ' + f(t => /^active$/i.test(t.status)) + ' active, ' + f(t => !!t.block || /block|review|testing|changes|decision|dependency|waiting/i.test(t.status || '')) + ' blocked, ' + f(t => t.deadline && t.deadline < today) + ' late'; };
  const L = pil ? [] : DB_PIL.map(p => '- ' + p + ': ' + cnt(T.filter(t => t.pillarName === p))), W = list.map(p => { const M = T.filter(t => personOf(list, ownerOf(t)) === p); return M.length ? '- ' + String(p.name).split(' ')[0] + ': ' + cnt(M) : ''; }).filter(Boolean);
  return '## Tasks' + (pil ? ' in ' + pil : '') + '\nTotal: ' + cnt(T) + '\n' + (L.length ? L.join('\n') + '\n' : '') + '## Team\n' + W.join('\n');
}
const DB_BR = ['community', 'videos', 'social', 'steam page', 'creators'];   // the pages under Brand
const DB_FOR = { Funding: g => dbLow(g.for) === 'studio' && !/marketing/i.test(g.kpi), Brand: g => DB_BR.includes(dbLow(g.for)) || /marketing/i.test(g.kpi), Experiences: g => !['studio', 'team', '', ...DB_BR].includes(dbLow(g.for)), Infrastructure: g => dbLow(g.for) === 'team' };
const dbPilOf = g => DB_PIL.find(p => DB_FOR[p](g)) || 'Studio';
const DB_NEAR = { Brand: /wishlist|demo|review|visit|impression/i, Experiences: /discord|participa|marketing|runway/i, Funding: /wishlist|demo|discord|revenue/i, Infrastructure: /cash|burn|runway/i };   // what a pillar's story depends on, wherever it is kept
const dbShort = g => g.kpi + (g.for && !/^(studio|community|team|videos|social|steam page|creators)$/i.test(g.for) ? ' (' + g.for + ')' : '') + ': ' + (g.now ? dbVal(g, g.now.v) + ', ' + dbAgo(-g.age) + ', ' + (g.old ? (/^OLD/.test(g.old) ? 'OLD DATA' : 'GETTING OLD') : 'up to date') + (/^(RED|WATCH)/.test(g.health) ? ', ' + g.health : '') : 'NO NUMBER YET (' + (g.owner || 'nobody') + ')');
function dbNumbers(K) {   // the newest value of every number, one line each, pillar by pillar
  return [...DB_PIL, 'Studio'].map(p => { const L = K.filter(g => dbPilOf(g) === p); return L.length ? '## ' + p + '\n' + L.map(g => '- ' + dbShort(g)).join('\n') : ''; }).filter(Boolean).join('\n');
}
function dbOthers(K, d, pil) {   // a pillar is never the whole story: what it depends on in full, then every other number in short
  const re = DB_NEAR[pil], O = K.filter(g => !DB_FOR[pil](g)), N = O.filter(g => re.test(g.kpi)), F = DB_FOR[pil], cuts = dbCuts(d, c => !F({ kpi: c.graph, for: c.for }) && re.test(c.graph)).replace(/^## Graphs\n/, '');
  return O.length ? '## Also needed, kept in other pillars (part of the ' + pil + ' answer)\n' + N.map(g => dbKpiLine(g).split('\n').slice(0, 2).join('\n') + ' [in ' + dbPilOf(g) + ']').join('\n') + (cuts ? '\n' + cuts : '') + '\n## Every other number\n' + O.filter(g => !N.includes(g)).map(g => '- ' + dbPilOf(g) + ': ' + dbShort(g)).join('\n') : '';
}
// The marketing numbers behind the Brand page: one document the marketing sheet fills once an hour. Empty stays empty, never 0.
async function dbMkt(env, q, full) {
  let D; try { const m = await getDoc(env, 'meta/marketing'); D = m && m.json && JSON.parse(m.json); } catch (e) {} if (!D) return '';
  const N = ['youtube', 'tiktok', 'instagram', 'x'], nm = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X' }, ag = d => dbAgo(dbDiff(d)), has = v => v !== null && v !== undefined, F = n => has(n) ? dbFmt(n) : 'empty', P = D.v.filter(v => v.g === 'P1'), W = v => { let n = 0; for (let i = 0; i < 3; i++) { const x = D.wl[new Date(Date.parse(v.d) + i * 864e5).toISOString().slice(0, 10)]; if (!has(x)) return null; n += x; } return n; };
  const one = v => '- ' + v.t + ' (posted ' + ag(v.d) + (v.len ? ', ' + v.len + ' s' : '') + '): ' + N.filter(a => v.a[a]).map(a => { const x = v.a[a]; return nm[a] + ' ' + F(x.v) + ' views' + [['l', 'likes'], ['c', 'comments'], ['sh', 'shares'], ['sv', 'saves'], ['fo', 'new followers']].filter(k => has(x[k[0]])).map(k => ', ' + x[k[0]] + ' ' + k[1]).join('') + (has(x.aw) ? ', watched ' + x.aw + '% on average' : '') + (has(x.st) ? ', ' + x.st + '% stayed past the start' : ''); }).join('; ') + '; ' + (has(W(v)) ? W(v) + ' Steam wishlists in its first 3 days' : 'wishlists of those days not saved');
  const w = dbLow(String(q || '').replace(/\b(marketing|videos?|the|our|numbers|brand|latest)\b/gi, ' ')), hit = w ? D.v.filter(v => w.split(' ').every(k => dbLow(v.t + ' ' + Object.keys(v.a).join(' ')).includes(k))) : []; if (hit.length && !full) return '# Videos matching "' + w + '"\n' + hit.slice(0, 12).map(one).join('\n');
  const ms = Object.keys(D.mon).sort().slice(-6), mw = m => Object.keys(D.wl).filter(d => d.startsWith(m)).reduce((a, d) => a + D.wl[d], 0), sum = o => Object.values(o).reduce((a, b) => a + b, 0), s = D.st[D.st.length - 1], miss = N.filter(a => !D.v.some(v => v.a[a])), u = k => D.utm.filter(x => x.k === k), t2 = L => L.reduce((a, x) => a + x.v, 0) + ' visits, ' + L.reduce((a, x) => a + x.w, 0) + ' wishlists';
  return ['## Marketing numbers (from the marketing sheet, Ammar fills it)',
    'Views so far: ' + N.map(a => { const L = P.map(v => (v.a[a] || {}).v).filter(has), f = D.fol[a]; return nm[a] + ' ' + (L.length ? dbFmt(L.reduce((x, y) => x + y, 0)) + ' on ' + L.length + ' videos' : 'empty') + (f && f.length ? ', ' + f[f.length - 1][1] + ' followers (' + ag(f[f.length - 1][0]) + ')' : ', followers empty'); }).join('; '),
    'New views against new wishlists: ' + ms.map(m => DB_MON[+m.slice(5) - 1] + ' ' + dbFmt(sum(D.mon[m])) + ' views, ' + dbFmt(mw(m)) + ' wishlists').join('; '),
    s ? 'Steam page, week to ' + dbSay(s.b) + ' (' + ag(s.b) + (dbDiff(s.b) < -14 ? ', OLD DATA' : '') + '): seen ' + dbFmt(s.im) + ', real visits ' + dbFmt(s.vi) + ' (' + dbFmt(s.bot) + ' bots left out), ' + dbFmt(s.se) + ' from search' + (has(s.wl) ? ', ' + s.wl + ' wishlists (' + (s.vi ? (s.wl / s.vi * 100).toFixed(1) : 0) + '% of visits)' : '') + '; top sources: ' + s.src.slice(0, 4).map(x => x[0] + ' ' + x[1]).join(', ') : '',
    D.utmDays ? 'Tagged links, ' + dbSay(D.utmDays[0]) + ' to ' + dbSay(D.utmDays[1]) + ': paid ' + t2(u('paid')) + '; our posts ' + t2(u('own')) + '; others ' + t2(u('else')) + '. Organic = all wishlists of those days minus the tagged ones (an estimate)' : '',
    D.ads.length ? 'Paid campaigns: ' + D.ads.slice(0, 6).map(x => x.n + ' (' + x.p + '): seen ' + dbFmt(x.im) + ', clicks ' + dbFmt(x.cl) + ', wishlists ' + F(x.wl)).join('; ') : 'Paid campaigns: none filled in',
    'People talking about us: ' + D.talkN.video + ' creator videos (' + dbFmt(D.talkN.views) + ' views, ' + D.talkN.open + ' more found that may not be about our game, not counted), ' + (D.talkN.press || 'no') + ' articles, ' + (D.talkN.post || 'no') + ' posts',
    miss.length ? 'Nothing filled in yet for: ' + miss.map(a => nm[a]).join(', ') : '', (full ? '### Newest videos (what=videos lists all)\n' : '### Videos\n') + (full ? P.slice(0, 5) : D.v).map(one).join('\n')].filter(Boolean).join('\n');
}
async function dbPeople(env, q) {
  const d = await dbPage(env, DB_PPL), t = dbTable(d, DB_T.people), C = dbRows(d, 'connections'), w = dbLow(q); if (!t) return 'The People page has no table.';
  const R = t.rows.filter(x => !w || w.split(' ').every(k => dbLow(Object.values(x.c).join(' ')).includes(k))); if (!R.length) return 'Nobody on the People page matches "' + q + '".';
  const full = R.length <= 8; return '# People' + (w ? ' matching "' + q + '"' : '') + ' (' + R.length + ')\n' + R.map(({ c }) => full ? '- **' + c.name + '**\n' + t.h.filter(k => k !== 'name' && k !== 'photo' && c[k]).map(k => '  ' + k + ': ' + c[k]).join('\n') + C.filter(x => [x.c.from, x.c.to].includes(c.name)).map(x => '\n  ' + (x.c.from === c.name ? x.c.how + ' ' + x.c.to : x.c.from + ' ' + x.c.how + ' ' + c.name)).join('') : '- ' + [c.name, c.role, c.company, c.type, c.stage].filter(Boolean).join(' · ') + (c['next step'] ? ' · next: ' + c['next step'] + (c['next date'] ? ' ' + c['next date'] : '') : '')).join('\n');
}
async function dbLog(env, list, q) {
  const d = await getDoc(env, 'docs/log-' + riyadhDay().slice(0, 7)); let L = ((d && d.L) || []).slice().sort((a, b) => b.at - a.at); const w = dbLow(q); if (w) L = L.filter(x => dbLow(JSON.stringify(x)).includes(w)); if (!L.length) return 'No dashboard changes logged this month' + (q ? ' for "' + q + '"' : '') + '.';
  return '# Dashboard changes this month, newest first (' + L.length + ')\n' + L.slice(0, 40).map(x => '- ' + new Date(x.at + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ') + ' ' + (x.by === 'sheet' ? 'the sheet' : nameOfEmail(list, x.by)) + ': ' + x.n + ', ' + (x.o === 'add' ? 'added ' + (x.b || '') : x.o === 'del' ? 'removed ' + (x.a || '') : (x.f || '') + ' ' + (x.a || 'empty') + ' → ' + (x.b || 'empty'))).join('\n');
}
async function dbRead(env, me, a) {
  const q0 = String(a.what || 'all').trim(), q = dbLow(q0), pg = /^(people|crm|contacts?|log|changes|company|companies)\b/.test(q) ? null : dbPage(env, DB_KPI); if (pg) pg.catch(() => {});
  const wantT = pg && (/^(all|everything|dashboard|overview|summary|team|tasks|load)$/.test(q) || /^risks?\b/.test(q) || DB_PIL.some(p => dbLow(p) === q.replace(/ (page|dashboard)$/, ''))) ? openTasks(env).catch(() => []) : null, list = await people(env), J = L => L.filter(Boolean).join('\n\n');
  if (/^(people|crm|contacts?)\b/.test(q)) return dbPeople(env, q0.replace(/^\s*(people|crm|contacts?)\b[:\s]*/i, ''));
  if (/^compan(y|ies)\b/.test(q)) { const w = q.replace(/^compan(y|ies)\s*/, ''), pd = await dbPage(env, DB_PPL), P = dbRows(pd, 'people'), L = dbRows(pd, 'companies').filter(x => !w || dbLow(x.c.company).includes(w)); return L.map(x => '- ' + x.c.company + ': ' + (P.filter(p => dbLow(p.c.company) === dbLow(x.c.company)).map(p => p.c.name).join(', ') || 'nobody listed') + (x.c.logo ? ', has a logo' : ', no logo')).join('\n') || 'No company matches.'; }
  if (/^(log|changes)\b/.test(q)) return dbLog(env, list, q0.replace(/^\s*(log|changes)\b[:\s]*/i, ''));
  if (/^(marketing( numbers| data)?|videos?( .*)?|(youtube|tiktok|instagram|x|short) videos?|creators?|steam page|utm|tagged links)$/.test(q)) return (await dbMkt(env, q0)) || 'No marketing numbers yet.';
  const all = /^(all|everything|dashboard|overview|summary)$/.test(q), pil = DB_PIL.find(p => dbLow(p) === q.replace(/ (page|dashboard)$/, '')), rk = /^risks?\b/.test(q), d = await pg, K = dbKpis(d); if (wantT) DB_OPEN = await wantT;
  if (all) { const [X, T] = await Promise.all([dbRisks(env, d, list), dbTeam(env, list)]); return J(['# Dashboard, ' + dbSay(riyadhDay()), dbAge(K), dbTodo(K, X), '## KPIs\n' + K.map(g => dbKpiLine(g)).join('\n'), dbCash(K, d), dbMoney(d), dbOkrs(d, K), dbRiskHead(X) + '\n' + X.L.map(r => dbRiskLine(r, list)).join('\n'), dbCuts(d), dbNotes(d), T]); }
  if (pil) { const X = await dbRisks(env, d, list), F = DB_FOR[pil], mine = K.filter(F), P = { ...X, L: X.L.filter(r => dbLow(r.c.pillar) === dbLow(pil)) }; return J(['# ' + pil + ', ' + dbSay(riyadhDay()), mine.length ? dbAge(mine) : '', dbTodo(mine, P), mine.length ? '## KPIs\n' + mine.map(g => dbKpiLine(g, true)).join('\n') : '', pil === 'Funding' ? dbCash(K, d) : '', pil === 'Funding' ? dbMoney(d) : '', dbOkrs(d, K, pil), P.L.length ? '## Risks\n' + P.L.map(r => dbRiskLine(r, list)).join('\n') : '', dbCuts(d, c => F({ kpi: c.graph, for: c.for })), pil === 'Brand' ? await dbMkt(env, '', true) : '', dbOthers(K, d, pil), await dbTeam(env, list, pil === 'Infrastructure' ? '' : pil)]); }
  if (rk) { const X = await dbRisks(env, d, list), w = q.replace(/^risks?\s*/, ''), L = w ? X.L.filter(r => dbLow(Object.values(r.c).join(' ') + ' ' + r.owner + ' ' + r.lv).includes(w)) : X.L; return dbRiskHead(X) + '\n' + (L.length ? L.map(r => dbRiskLine(r, list)).join('\n') : 'No open risk matches "' + w + '".') + (X.closed && X.closed.length && !w ? '\nClosed: ' + X.closed.map(r => r.c.risk).join(', ') : ''); }
  if (/^((all |the |our |latest |newest |current |company )*(company )?(numbers|latest|figures|stats))$/.test(q)) return '# All company numbers, ' + dbSay(riyadhDay()) + '\n' + dbAge(K).split('\n').slice(1).join('\n') + '\n' + dbNumbers(K) + '\n' + dbCash(K, d) + (dbMoney(d) ? '\n' + dbMoney(d) : '') + '\nMore on one: what=<its name>. Risks, OKRs, team: what=all.';
  if (/^(old|old data|stale|fresh|freshness|age|data quality|quality|last updated)$/.test(q)) return dbAge(K) + '\n' + K.slice().sort((a, b) => (b.now ? b.age : 1e9) - (a.now ? a.age : 1e9)).map(g => '- ' + g.kpi + (g.for ? ' (' + g.for + ')' : '') + ': ' + (g.now ? g.now.date + ', ' + g.fresh : 'no number yet') + ', ' + (g.owner || 'nobody') + ' updates it').join('\n');
  if (/^kpis?$/.test(q)) return '# KPIs\n' + dbAge(K) + '\n' + K.map(g => dbKpiLine(g)).join('\n'); if (/^(okrs?|goals|objectives)$/.test(q)) return dbOkrs(d, K) || 'No OKRs yet.'; if (/^(money|money expected|expected money|cash ?flow|forecast)$/.test(q)) return J([K.filter(DB_FOR.Funding).map(g => dbKpiLine(g)).join('\n'), dbCash(K, d), dbMoney(d)]); if (/^(graphs?|breakdowns?|charts?)$/.test(q)) return J([dbCuts(d), dbNotes(d)]) || 'No graphs yet.'; if (/^(rules|checklist|next)$/.test(q)) return dbLines(d, q === 'rules' ? 'rules' : 'checklist').map((x, i) => (i + 1) + '. ' + (x.b.k === 'to_do' ? (x.b.x ? '[done] ' : '[open] ') : '') + htmlText(x.b.t)).join('\n') || 'Nothing written there.'; if (/^(team|tasks|load)$/.test(q)) return dbTeam(env, list);
  const al = { burn: 'monthly burn', spending: 'monthly burn', expenses: 'monthly burn', money: 'cash', balance: 'cash', discord: 'discord members', players: 'demo players', income: 'revenue', sales: 'revenue', investment: 'investor money received' }[q] || q;   // a KPI by name: the quick question
  { const m = /^(?:what if|if|seed|scenario)\b/i.test(q0) && /([\d][\d,.]*)\s*(k|m|million|thousand)?/i.exec(q0.replace(/\d{4}-\d{2}-\d{2}/g, '').replace(/\d{1,2} [A-Za-z]{3,9} \d{4}/g, '')), dm = /\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]{3,9} \d{4}/.exec(q0); if (/^(?:what if|if|seed|scenario)\b/i.test(q0)) { if (!m || !dm) return 'Say the amount and the day, like: what if 4,000,000 on 2027-03-01.'; const v = dbNum(m[1]) * (/^m/i.test(m[2] || '') ? 1e6 : /^(k|t)/i.test(m[2] || '') ? 1e3 : 1); return dbCash(K, d, { v, day: dbDay(dm[0]) }); } }
  if (/^(scenarios?|worst case|how long)/.test(q)) return dbCash(K, d);
  let H = K.filter(g => dbLow(g.kpi) === al); if (!H.length) H = K.filter(g => al.split(' ').every(w => dbLow(g.kpi + ' ' + g.for).includes(w)));
  if (!H.length && /,|&|\+| and /.test(q)) { const S = q.split(/\s*(?:,|&|\+| and )\s*/).filter(Boolean); if (S.length > 1 && S.length < 9) return (await Promise.all(S.map(x => dbRead(env, me, { what: x })))).join('\n\n'); }   // several asked at once
  if (!H.length) { const sq = s => dbLow(s).replace(/[^a-z0-9%]/g, '').replace(/s$/, ''), W = al.split(' ').filter(x => x.length > 3 && !/^(brand|funding|experiences|infrastructure|number|numbers|latest|current|total|many|have|what|show)$/.test(x)); H = K.filter(g => sq(g.kpi).includes(sq(al)) || sq(al).includes(sq(g.kpi)) || W.some(x => sq(g.kpi).includes(sq(x)))); }
  if (H.length) return H.map(g => dbKpiLine(g, true) + '\n  kept in ' + dbPilOf(g)).join('\n') + (H.some(g => /^(cash|runway|monthly burn)$/i.test(g.kpi)) ? '\n\n' + dbCash(K, d) : '');
  const F = []; Object.entries(DB_T).filter(([, T]) => T.p === DB_KPI).forEach(([k]) => dbRows(d, k).forEach(({ c }) => { if (q.split(' ').every(w => dbLow(Object.values(c).join(' ')).includes(w))) F.push('- ' + k + ': ' + Object.entries(c).filter(([x, v]) => v && !DB_TASK.includes(x)).map(([x, v]) => x + ' ' + v).join(', ')); }));
  return F.length ? 'Found "' + q0 + '" in:\n' + F.slice(0, 30).join('\n') : 'Nothing on the dashboard is called "' + q0 + '". KPIs: ' + K.map(g => g.kpi).join(', ') + '. This looked in every pillar. All numbers in one call: what=numbers. Pages: all, funding, experiences, brand, infrastructure, kpis, okrs, risks, money, graphs, people, companies, rules, checklist, log.';
}

async function dbCell(env, k, col, v, cx) {   // one value, checked and written the way the page writes it. Throws a plain sentence when it is wrong
  const bad = s => { throw new Error('DB:' + s); }; let s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (DB_TASK.includes(col)) {
    let add = false; const W = Array.isArray(v) ? v.map(String) : s.split(/\s*[,;]\s*/); if (/^\+/.test(W[0] || '')) { add = true; W[0] = W[0].slice(1); }
    const T = await dbOpen(env), out = add ? dbTasks(cx.old) : []; for (const w0 of W.map(x => x.trim()).filter(Boolean)) { let t = (cx.nm[w0] && { id: w0, name: cx.nm[w0] }) || T.find(x => x.id === w0) || (/^[\w-]{12,}$/.test(w0) ? await getDoc(env, 'tasks/' + w0) : null); if (!t) { const M = T.filter(x => dbLow(x.name) === dbLow(w0)), N = M.length ? M : T.filter(x => dbLow(x.name).includes(dbLow(w0))); if (N.length !== 1) bad(N.length ? N.length + ' tasks match "' + w0 + '": ' + N.slice(0, 6).map(x => x.name + ' id:' + x.id).join('; ') + '. Give the id.' : 'No open task is called "' + w0 + '".'); t = N[0]; } if (!out.includes(t.id)) out.push(t.id); cx.nm[t.id] = t.name; }
    if (col === 'task' && out.length > 1) bad('A risk has one task.'); const NM = await dbNames(env, out.filter(id => !cx.nm[id])); return out.map(id => '<span class="tlink" data-tk="' + id + '" contenteditable="false"><i class="ti ti-file-text"></i>' + escH(cx.nm[id] || (NM.get(id) || {}).name || 'Task') + '</span>').join(' ');
  }
  if (/salar(y|ies)|payroll|رواتب|راتب/i.test(s)) bad('Salaries never go on this page.'); if (!s) return '';
  if (col === 'likelihood' || col === 'impact') { const W = col === 'impact' ? DB_IMP : DB_LIK, i = W.findIndex(x => x && x.toLowerCase() === s.toLowerCase()), n = i > 0 ? i : /^[1-5]$/.test(s) ? +s : 0; if (!n) bad(col + ' is 1 to 5 or one of: ' + W.slice(1).join(', ') + '.'); return String(n); }
  if (DB_DATE.includes(col) && !(k === 'connections') && !(k === 'notes' && col === 'by')) { const d = dbDay(s); if (!d) bad('"' + s + '" is not a full date for ' + col + '. Use YYYY-MM-DD.'); if (k === 'history' && dbDiff(d) > 0) bad('A number cannot be from the future (' + s + ').'); return dbSay(d); }
  if (['value', 'amount', 'red under', 'watch under', 'value 2'].includes(col) || (col === 'target' && k === 'okrs')) { if (!/^[^\d-]*-?[\d,]*\.?\d+\s*(%|SAR|sar|months?|min|waves?|ريال)?$/.test(s)) bad(col + ' must be a number, not "' + s + '".'); return k === 'notes' ? String(dbNum(s)) : dbFmt(dbNum(s)); }
  if (col === 'target') { const n = dbNum(s); if (isNaN(n)) bad('A target needs a number.'); return (/most|under|below|max/i.test(s) ? 'at most ' : 'at least ') + dbFmt(n); }
  if (DB_TEAM.includes(col) || (k === 'notes' && col === 'by')) { const p = personOf(cx.list, s); if (!p) bad('"' + s + '" is not on the team. Team: ' + cx.list.map(x => String(x.name).split(' ')[0]).join(', ') + '.'); return escH(String(p.name).split(' ')[0]); }
  if (col === 'pillar') { const p = DB_PIL.find(x => x.toLowerCase() === s.toLowerCase()); if (!p) bad('Pillar is one of: ' + DB_PIL.join(', ') + '.'); return p; }
  if (col === 'how often') { if (!/^(daily|weekly|monthly|quarterly|yearly)$/i.test(s)) bad('How often is Daily, Weekly, Monthly, Quarterly or Yearly.'); return s[0].toUpperCase() + s.slice(1).toLowerCase(); }
  if (col === 'kpi' && k !== 'kpis') { const M = dbRows(cx.d, 'kpis').map(x => x.c), n = M.find(c => dbLow(c.kpi) === dbLow(s)); if (!n) bad('No KPI is called "' + s + '". KPIs: ' + [...new Set(M.map(c => c.kpi))].join(', ') + '. To make a new one, add it to kpis first.'); return escH(n.kpi); }
  return escH(s.slice(0, 600));
}
function dbFind(t, T, m) {   // the one row the words point at
  const w = dbLow(m), nm = x => T.name.map(c => x.c[c]).filter(Boolean).join(' '); if (!w) return []; let H = t.rows.filter(x => dbLow(x.c[T.name[0]]) === w); if (H.length !== 1) { const A = t.rows.filter(x => dbLow(nm(x)) === w); if (A.length === 1) H = A; } if (!H.length) H = t.rows.filter(x => w.split(' ').every(k => dbLow(nm(x)).includes(k))); return H;
}
const dbShow = (T, c) => T.name.map(k => c[k]).filter(Boolean).join(', ');
function dbLines(d, k) { const O = (d.order || []).filter(id => d.b[id]), L = DB_LISTS[k], i = O.findIndex(id => /^heading/.test(d.b[id].k) && L.head.test(htmlText(d.b[id].t).trim())), out = []; if (i < 0) return out; for (let j = i + 1; j < O.length && !/^(heading|table)/.test(d.b[O[j]].k); j++) if (d.b[O[j]].k === L.kind) out.push({ id: O[j], b: d.b[O[j]], at: j }); out.head = O[i]; return out; }
async function dbLineWrite(env, me, a, act, k) {
  const L = DB_LISTS[k], d = await dbPage(env, DB_KPI), R = dbLines(d, k), V = a.values || {}, tx = String(V.text || V.rule || V.line || V[L.say] || '').trim(), dn = V.done === undefined ? null : !/^(false|no|0|open)$/i.test(String(V.done)), w = dbLow(a.row); if (!R.head) return 'There is no ' + k + ' part on the page. Nothing changed.';
  if (/salar(y|ies)|payroll|رواتب|راتب/i.test(tx) && !/never/i.test(tx)) return 'Salaries never go on this page. Nothing changed.'; PEOPLE_FOR_MD = await people(env); const order = (d.order || []).slice(), put = {}, e = {}; let said;
  if (act === 'add') { if (!tx) return 'Give the text: values {text}. Nothing changed.'; if (R.some(x => dbLow(htmlText(x.b.t)) === dbLow(tx))) return 'Already there. Nothing changed.'; const id = newBid(); put[id] = { id, k: L.kind, t: inlineH(tx), h: 1, ...(L.kind === 'to_do' ? { x: !!dn } : {}) }; order.splice(order.indexOf(R.length ? R[R.length - 1].id : R.head) + 1, 0, id); e.o = 'add'; e.b = tx; said = 'Added ' + L.say + ': ' + tx; }
  else { const n = /^\d+$/.test(w) ? R.filter((_, i) => i + 1 === +w) : R.filter(x => w && w.split(' ').every(q => dbLow(htmlText(x.b.t)).includes(q))); if (n.length !== 1) return (n.length ? n.length + ' lines match' : 'No line matches') + ' "' + (a.row || '') + '". Lines: ' + R.map((x, i) => (i + 1) + '. ' + htmlText(x.b.t)).join(' ') + ' Nothing changed.'; const x = n[0], was = htmlText(x.b.t);
    if (act === 'remove') { order.splice(order.indexOf(x.id), 1); put[x.id] = null; e.o = 'del'; e.a = was; said = 'Removed ' + L.say + ': ' + was; } else { if (!tx && dn === null) return 'Give values {text} or {done}. Nothing changed.'; put[x.id] = { ...x.b, ...(tx ? { t: inlineH(tx) } : {}), ...(dn !== null ? { x: dn } : {}) }; e.f = k; e.a = (x.b.k === 'to_do' ? (x.b.x ? 'done: ' : 'open: ') : '') + was; e.b = (x.b.k === 'to_do' ? (put[x.id].x ? 'done: ' : 'open: ') : '') + (tx || was); said = 'Changed ' + L.say + ': ' + e.a + ' → ' + e.b; } }
  await dbCommit(env, me, DB_KPI, d, Object.fromEntries(Object.entries(put).map(([id, b]) => [id, { b }])), [{ ...e, n: k === 'rules' ? 'Rules' : 'Checklist' }], 'targets', { order, was: Object.fromEntries(Object.keys(put).map(id => [id, d.b[id] || null])), orderWas: d.order, label: said.slice(0, 120) }); return said + '.';
}
async function dbCommit(env, me, page, d, blocks, entries, log, o = {}) {   // whole lines of a page, their order and the log together, only if nobody saved in between
  const at = Date.now(), b = {}, mask = ['updatedBy', 'order']; Object.entries(blocks).forEach(([id, x]) => { mask.push('b.`' + id + '`'); if (x.b) b[id] = x.b; });
  await commit(env, [{ update: { name: docName(env, 'docs/' + page), fields: { b: toV(b), order: toV(o.order), updatedBy: toV(me.email) } }, updateMask: { fieldPaths: mask }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { updateTime: d.ut } }, dbLogWrite(env, me, entries, log, at)]);
  if (o.label) await dbLater(dbRemember(env, me, { p: page, lines: o.was, now: Object.fromEntries(Object.entries(blocks).map(([id, x]) => [id, x.b])), orderWas: o.orderWas, label: o.label, at }));
}
function dbLogWrite(env, me, entries, log, at) { const E = entries.slice(0, 60).map((e, i) => { const o = { at: at + i, by: me.email, w: e.w || log, n: String(e.n || '').slice(0, 90) }; if (e.o) o.o = e.o; else o.f = e.f ? e.f[0].toUpperCase() + e.f.slice(1) : ''; if (e.a) o.a = String(e.a).slice(0, 160); if (e.b) o.b = String(e.b).slice(0, 160); return o; }); return { update: { name: docName(env, 'docs/log-' + riyadhDay().slice(0, 7)), fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: 'L', appendMissingElements: { values: E.map(toV) } }] }; }
async function dbRemember(env, me, u) { const U = (DASH_U.get(me.email) || await kvJ(env, 'dash-undo:' + me.email, [])).slice(); U.push(u); DASH_U.set(me.email, U.slice(-10)); await kvP(env, 'dash-undo:' + me.email, U.slice(-10)); }
const dbGone = c => (String(c.kpi || '').trim() + '|' + String(c.for || '').trim()).replace(/[\u00a0\s]+/g, ' ').toLowerCase() + '|' + (dbDay(c.date) || String(c.date || '').toLowerCase());   // the sheet reads this list, so a removed number does not come back
async function dbSave(env, me, T, d, sets, entries, label, o = {}) {   // every table, the log line and a new risk's task go together, and only if nobody saved the page in between
  const at = Date.now(), b = {}, tf = [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]; sets.forEach(x => { x.b = JSON.stringify(x.R); b[x.t.id] = { rj: x.b }; });
  const was = new Set(sets.filter(x => x.t.h.includes('confirmed by') && x.t.h[0] === 'kpi').flatMap(x => x.t.rows.map(r => dbGone(r.c)))), now = new Set(sets.filter(x => x.t.h.includes('confirmed by') && x.t.h[0] === 'kpi').flatMap(x => x.R.slice(1).map(r => { const c = {}; x.t.h.forEach((k, j) => { c[k] = dbText(r[j]); }); return dbGone(c); }))), gone = [...was].filter(k => !now.has(k)), back = [...now].filter(k => !was.has(k) && (d.gone || []).includes(k));
  const W = [{ update: { name: docName(env, 'docs/' + T.p), fields: { b: toV(b), updatedBy: toV(me.email), ...(gone.length || back.length ? { gone: toV([...new Set([...(d.gone || []).filter(k => !back.includes(k)), ...gone])].slice(-300)) } : {}) } }, updateMask: { fieldPaths: [...sets.map(x => 'b.`' + x.t.id + '`.rj'), 'updatedBy', ...(gone.length || back.length ? ['gone'] : [])] }, updateTransforms: tf, currentDocument: { updateTime: d.ut } }, dbLogWrite(env, me, entries, T.log, at), ...(o.extra || [])];
  await commit(env, W); if (o.task) await dbLater(rollUp(env, me, o.task));
  if (label) await dbLater(dbRemember(env, me, { p: T.p, sets: sets.map(x => ({ id: x.t.id, a: x.t.rj, b: x.b })), w: T.log, label, at, ...(o.task ? { task: o.task } : {}), ...(o.tk && o.tk.length ? { tk: o.tk } : {}) }));
}
async function dbRiskTask(env, me, list, t, C, own, extra) {   // every risk is a task with an owner, kept in the Risks folder
  let made = '';
      const O = await dbOpen(env), IDS = t.rows.map(x => dbIds(x, t, 'task')[0]).filter(Boolean), pt = O.find(x => IDS.includes(x.id)), par = (pt && pt.parentId) || (O.find(x => /^risks$/i.test(String(x.name || '').trim())) || {}).id; if (!par) return { no: 'The Risks folder was not found among the tasks. Nothing changed.' };
      const twin = O.find(x => x.parentId === par && dbLow(x.name) === dbLow(C.risk)); let id = twin && twin.id;
      if (!id) {   // the task, its page, the risk and the log line are saved together in one trip: all of it or none of it
        if (stripObj(C.risk).split(/\s+/).length > 6) return { no: 'Keep the risk\'s name to 6 words or fewer (its task has the same name) and put the rest in the plan. Nothing changed.' };
        const P = O.find(x => x.id === par) || {}, op = personOf(list, own.owner), lvl = Number(P.level) || 0; id = 'local_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
        const f = { name: capName(C.risk).slice(0, 200), status: 'Backlog', open: true, parentId: par, parentName: P.name || '', pillarName: P.pillarName || '', objectiveId: lvl === 1 ? par : (P.objectiveId || ''), level: lvl + 1, assigneeEmails: [op.email], assigneeNames: [op.name], deadline: own.due || defaultDue(riyadhDay()), priority: own.priority || { High: 'P3', Medium: 'P2', Low: 'P1' }[dbLv(+C.likelihood, +C.impact)], source: 'mcp', createdBy: me.email, updatedBy: me.email, dirty: true, dirtyFields: ['name', 'status', 'deadline', 'priority', ...(op.email !== me.email ? ['assignee'] : [])], notionId: null, closedDay: '' };
        const w = setWrite(env, 'tasks/' + id, f, ['createdAt', 'updatedAt']); w.currentDocument = { exists: false }; const b = {}, B = mdBlocks('A risk on the Risks page of the dashboard.\n## What we do about it\n- ' + (C['what we do about it'] || 'Plan to be written')); B.forEach(x => { b[x.id] = x; }); extra.push(w, setWrite(env, 'docs/' + id, { order: B.map(x => x.id), b, notionSig: 'mcp', task: id, updatedBy: me.email }, ['updatedAt'])); made = id;
      }
      return { id, made };
}
async function dbWrite(env, me, a, act) {
  const lP = people(env), key = { kpi: 'kpis', target: 'kpis', targets: 'kpis', number: 'history', numbers: 'history', okr: 'okrs', risk: 'risks', 'expected money': 'money', graphs: 'breakdowns', breakdown: 'breakdowns', note: 'notes', person: 'people', crm: 'people', connection: 'connections', company: 'companies', rule: 'rules', next: 'checklist', todo: 'checklist' }[dbLow(a.table)] || dbLow(a.table), T = DB_T[key]; if (DB_LISTS[key]) return dbLineWrite(env, me, a, act, key);
  if (!T) return 'table must be one of: ' + Object.keys(DB_T).concat(Object.keys(DB_LISTS)).join(', ') + '. Nothing changed.';
  const V = {}; Object.entries(a.values || {}).forEach(([k, v]) => { const c = String(k).toLowerCase().replace(/_/g, ' ').trim(); V[(c === 'due' || c === 'deadline') && key === 'risks' ? 'due' : (key === 'money' || key === 'history') && (c === 'due' || c === 'by') ? 'date' : key === 'okrs' && c === 'title' ? 'key result' : DB_COL[c] || c] = v; });
  if (key === 'risks' && act === 'change' && (V.owner || V.due || V.priority || V.status || V.risk)) { getDoc(env, 'timers/' + me.email).catch(() => {}); getDoc(env, 'hours/' + riyadhDay() + '_' + me.email).catch(() => {}); }   // what a task change will ask for, started now with the rest
  const nT = key === 'risks' && (act === 'add' || V.owner || V.task || V.risk || V['fix tasks']) || Object.keys(V).some(k => DB_TASK.includes(k)) ? openTasks(env).then(x => { DB_OPEN = x; }).catch(() => {}) : null;
  const [list, d] = await Promise.all([lP, dbPage(env, T.p), nT]), t = dbTable(d, T); if (!t) return 'The ' + key + ' table is not on the page. Nothing changed.';
  const cx = { list, d: T.p === DB_KPI ? d : d, nm: {}, old: '' }, own = key === 'risks' ? { owner: V.owner, due: V.due, priority: V.priority, status: dbLow(V.status) } : null; if (own) { delete V.owner; delete V.due; delete V.priority; delete V.status; if (own.status) { own.status = /^(closed?|done|solved|gone)$/.test(own.status) ? 'done' : /^(open|reopen|back)$/.test(own.status) ? 'backlog' : own.status; if (!['done', 'backlog', 'todo', 'active', 'paused', 'cancelled'].includes(own.status)) return 'A risk\'s status is closed or open. Nothing changed.'; } }
  if (own && own.owner && !personOf(list, own.owner)) return '"' + own.owner + '" is not on the team. Nothing changed.'; if (own && own.due) { const x = dbDay(own.due); if (!x) return '"' + own.due + '" is not a full date. Nothing changed.'; own.due = x; }
  const no = Object.keys(V).filter(k => !t.h.includes(k)); if (no.length) return key + ' has no column "' + no.join('", "') + '". Columns: ' + t.heads.join(', ') + (own ? ', plus Owner, Due and Status (they go on the risk\'s task)' : '') + '. Nothing changed.';
  const R = t.R.map(r => r.slice()), entries = [], extra = [], more = [], tk = [], jobs = []; let taskOnly = false, row, said = '', madeTask = '';
  if (act === 'add') {
    if (key === 'history') { const w = V.kpi, S = dbRows(d, 'kpis').map(x => x.c).filter(c => dbLow(c.kpi) === dbLow(w)), fs0 = [...new Set(S.map(c => c.for))]; if (!V.for) { if (fs0.length > 1) return '"' + w + '" is kept for ' + fs0.join(' and ') + '. Say which one (for). Nothing changed.'; V.for = fs0[0] || ''; } else if (S.length && !S.some(c => dbLow(c.for) === dbLow(V.for))) return '"' + w + '" is kept for ' + fs0.join(' and ') + ', not ' + V.for + '. Nothing changed.'; if (!V.date) V.date = riyadhDay(); if (V['confirmed by'] === undefined) V['confirmed by'] = me.name; if (!V.source) V.source = 'Told by ' + String(me.name).split(' ')[0]; }
    if (key === 'risks' && !V.since) V.since = riyadhDay(); if (key === 'money' && !V.status) V.status = 'Expected'; if (key === 'notes') { V.kind = V.kind || 'mark'; V.by = V.by || me.name; V.id = 'n' + Date.now().toString(36); }
    const miss = T.must.filter(c => !String(V[c] == null ? '' : V[c]).trim()); if (own && !own.owner && !V.task) miss.push('owner'); if (miss.length) return 'A new ' + T.say + ' still needs: ' + miss.join(', ') + '. Ask for these. Nothing changed.';
    row = t.h.map(() => ''); const C = {}; for (const c of Object.keys(V)) { const h = await dbCell(env, key, c, V[c], cx); row[t.h.indexOf(c)] = h; C[c] = dbText(h); }
    const same = t.rows.find(x => T.name.every(c => dbLow(x.c[c]) === dbLow(C[c]))); if (same) return 'Already there: ' + dbShow(T, same.c) + (same.c.value ? ' = ' + same.c.value : '') + '. Use action=change to edit it. Nothing changed.';
    if (own && !V.task) { const m = await dbRiskTask(env, me, list, t, C, own, extra); if (m.no) return m.no; const id = m.id; madeTask = m.made;
      cx.nm[id] = C.risk; row[t.h.indexOf('task')] = await dbCell(env, key, 'task', id, cx); said = ' Its task is in the Risks folder under ' + String(own.owner).split(' ')[0] + ' (id:' + id + ').';
    }
    R.push(row); entries.push({ n: C[T.first === 'objective' ? 'key result' : T.first], o: 'add', b: C.value || C.target || C.amount || '' }); said = 'Added ' + T.say + ': ' + t.h.filter((c, i) => row[i]).map(c => c + ' ' + (DB_TASK.includes(c) ? 'linked' : dbText(row[t.h.indexOf(c)]))).join(', ') + '.' + said;
  } else {
    let M = a.row ? dbFind(t, T, a.row) : []; if (a.all && a.row === undefined) M = t.rows.slice(); if (a.where) M = (a.row ? M : t.rows).filter(x => Object.entries(a.where).every(([c, v]) => { c = String(c).toLowerCase().replace(/_/g, ' '); c = DB_COL[c] || c; return String(v) === '' ? !x.c[c] : dbLow(x.c[c]) === dbLow(v) || (DB_TEAM.includes(c) && dbLow(x.c[c]).split(' ')[0] === dbLow(v).split(' ')[0]); }));
    if (!M.length) return 'No ' + T.say + ' matches "' + (a.row || JSON.stringify(a.where || '')) + '". There are: ' + t.rows.slice(-40).map(x => dbShow(T, x.c)).join('; ') + '. Nothing changed.'; if (M.length > 1 && !a.all) return M.length + ' rows match: ' + M.slice(0, 14).map(x => dbShow(T, x.c)).join('; ') + '. Say more of it, or all=true to do them all. Nothing changed.'; if (M.length > 60) return 'That is ' + M.length + ' rows; narrow it to 60 or fewer. Nothing changed.';
    if (act === 'remove') { M.slice().sort((x, y) => y.i - x.i).forEach(x => R.splice(x.i, 1)); M.forEach(x => entries.push({ n: x.c[key === 'okrs' ? 'key result' : T.first], o: 'del', a: t.h.map(c => x.c[c]).filter(Boolean).join(' | ') })); said = 'Removed ' + (M.length > 1 ? M.length + ' rows: ' : T.say + ': ') + M.map(x => dbShow(T, x.c)).join('; ') + '.' + (key === 'risks' ? ' The task was left as it is.' : '') + ' action=undo brings it back.'; }
    else {
      const all = [], ren = []; if (M.length > 1 && T.name.some(c => V[c] !== undefined && c !== 'by' && c !== 'date')) return 'The name can only change on one row at a time. Nothing changed.';
      for (const x of M) { row = R[x.i]; const S = [], n = x.c[key === 'okrs' ? 'key result' : T.first]; cx.nm = {};
        for (const c of Object.keys(V)) { const j = t.h.indexOf(c); while (row.length <= j) row.push(''); cx.old = row[j]; const h = await dbCell(env, key, c, V[c], cx), was = x.c[c] || ''; if (DB_TASK.includes(c) ? dbTasks(h).join() === dbTasks(row[j]).join() : dbText(h) === was) continue; if (T.must.includes(c) && !dbText(h)) return c + ' cannot be empty. Nothing changed.'; row[j] = h; const L = q => DB_TASK.includes(c) ? dbTasks(q).length + ' linked' : dbText(q); entries.push({ n, f: c, a: L(cx.old), b: L(h) }); S.push(c + ' ' + (L(cx.old) || 'empty') + ' → ' + (L(h) || 'empty')); if (key === 'kpis' && (c === 'kpi' || c === 'for')) ren.push([c, was, h]); }
        if (S.length) { const nk = q => T.name.map(c => dbLow(dbText(q[t.h.indexOf(c)]))).join('|'), me1 = nk(row); if (R.some((q, i) => i && i !== x.i && nk(q) === me1)) return 'There is already a row called ' + T.name.map(c => dbText(row[t.h.indexOf(c)])).filter(Boolean).join(', ') + '. Nothing changed.'; }
        if (own && (own.owner || own.due || own.priority || own.status || V.risk)) { let id = dbTasks(row[t.h.indexOf('task')])[0], made = '';
          if (!id) { if (!own.owner) return 'This risk has no task yet. Say who owns it (values: owner) and its task is made. Nothing changed.'; const C = {}; t.h.forEach((c, j) => { C[c] = dbText(row[j]); }); const m = await dbRiskTask(env, me, list, t, C, own, extra); if (m.no) return m.no; id = m.id; madeTask = m.made; made = m.made; cx.nm[id] = C.risk; row[t.h.indexOf('task')] = await dbCell(env, key, 'task', id, cx); entries.push({ n, f: 'task', a: '', b: 'made for ' + own.owner }); S.push('its task was made for ' + own.owner); }
          if (!made) { const nm = V.risk && stripObj(dbText(row[0])).split(/\s+/).length <= 5 ? dbText(row[0]) : '', arg = { ...(own.owner ? { owner: own.owner } : {}), ...(own.due ? { deadline: own.due } : {}), ...(own.priority ? { priority: own.priority } : {}), ...(own.status ? { status: own.status } : {}), ...(nm ? { name: nm } : {}) }; if (Object.keys(arg).length) { const o0 = (await dbNames(env, [id])).get(id) || {}, pv = { id }; if (arg.owner) pv.owner = String(((personOf(list, ownerOf(o0)) || {}).name) || ''); if (arg.deadline) pv.deadline = o0.deadline || ''; if (arg.priority) pv.priority = o0.priority || ''; if (arg.name) pv.name = o0.name; if (arg.status) pv.status = /^backlog$/i.test(o0.status || '') ? 'backlog' : bucket(o0.status); tk.push(pv); if (o0.id && !MEMO.has('tasks/' + o0.id)) MEMO.set('tasks/' + o0.id, Promise.resolve(o0)); const job = callTool(env, me, 'update_task', { id, ...arg }).then(String); job.catch(() => {}); if (entries.length) { jobs.push(job); S.push('its task: ' + Object.entries(arg).map(([k, v]) => k + ' ' + v).join(', ')); } else { const out = await job; if (!/^(Updated|Done|Moved|Paused|Active)/i.test(out)) return out + ' Nothing changed on the dashboard.'; S.push('its task: ' + out.replace(/\s+/g, ' ').slice(0, 160)); taskOnly = true; } if (own.status) entries.push({ n, f: 'status', a: '', b: own.status === 'done' ? 'closed' : own.status === 'backlog' ? 'open' : own.status }); if (own.owner) entries.push({ n, f: 'owner', a: '', b: own.owner }); if (own.due) entries.push({ n, f: 'due', a: '', b: dbSay(own.due) }); } } }
        if (S.length) all.push(dbShow(T, x.c) + ': ' + S.join('; ')); }
      for (const [c, was, h] of ren) { const old = dbLow(M[0].c.kpi), oldF = dbLow(M[0].c.for); let n = 0;   // a renamed KPI is renamed everywhere it is used
        R.forEach((q, i) => { if (i && i !== M[0].i && dbLow(dbText(q[t.h.indexOf('kpi')])) === old && dbLow(dbText(q[t.h.indexOf('for')])) === oldF) { q[t.h.indexOf(c)] = h; n++; } });
        for (const k of ['history', 'okrs', 'risks']) { if (c === 'for' && k !== 'history') continue; const t2 = dbTable(d, DB_T[k]); if (!t2) continue; let s = more.find(q => q.t.id === t2.id); const R2 = s ? s.R : t2.R.map(q => q.slice()), j = t2.h.indexOf(c), jf = t2.h.indexOf('for'); let hit = 0; t2.rows.forEach(q => { if (dbLow(q.c.kpi) === old && (jf < 0 || dbLow(q.c.for) === oldF)) { R2[q.i][j] = h; hit++; } }); if (hit) { n += hit; if (!s) more.push({ t: t2, R: R2 }); } }
        if (n) all.push(n + ' other places renamed with it'); }
      if (!all.length) return 'Already like that. Nothing changed.'; said = 'Changed ' + (M.length > 1 ? M.length + ' rows. ' : '') + all.join('. ') + '.'; if (!entries.length) return said; row = M.length === 1 ? row : null;
    }
  }
  if (key === 'risks' && act !== 'remove' && row) { const i = t.h.indexOf('likelihood'), j = t.h.indexOf('impact'), l = +dbText(row[i]), m = +dbText(row[j]); said += ' Level: ' + dbLv(l, m) + ' (' + l * m + '/25).'; }
  if (taskOnly && !more.length && !extra.length && !entries.some(e => !['status', 'owner', 'due'].includes(e.f))) {   // only the risk's task changed: it is saved already, the log and undo follow after the answer
    await dbLater((async () => { const at = Date.now(); await commit(env, [dbLogWrite(env, me, entries, T.log, at)]); await dbRemember(env, me, { p: T.p, sets: [], w: T.log, label: said.slice(0, 120), at, tk }); })()); return said; }
  await dbSave(env, me, T, d, [{ t, R }, ...more], entries, said.slice(0, 120), { extra, task: madeTask, tk });
  for (const j of jobs) { const out = await j; if (!/^(Updated|Done|Moved|Paused|Active)/i.test(out)) said += ' BUT its task did not change: ' + out.slice(0, 200); }
  return said;
}
async function dbUndo(env, me) {
  const early = dbPage(env, DB_KPI); early.catch(() => {}); const U = (await kvJ(env, 'dash-undo:' + me.email, [])).slice(), M = DASH_U.get(me.email); if (M && M.length && (!U.length || M[M.length - 1].at > U[U.length - 1].at)) { U.length = 0; U.push(...M); } const u = U.pop(); if (!u) return 'There is no dashboard change of yours to undo.';
  const d = u.p === DB_KPI ? await early : await dbPage(env, u.p), late = 'That part was changed again after "' + u.label + '", so undoing would lose newer work. Change it by hand with action=change. Nothing changed.', done = async () => { DASH_U.set(me.email, U.slice()); await dbLater(kvP(env, 'dash-undo:' + me.email, U)); };
  if (u.lines) { const same = Object.entries(u.now).every(([id, b]) => b ? d.b[id] && htmlText(d.b[id].t) === htmlText(b.t) && !!d.b[id].x === !!b.x : !d.b[id]); if (!same) return late; await dbCommit(env, me, u.p, d, Object.fromEntries(Object.entries(u.lines).map(([id, b]) => [id, { b }])), [{ n: 'Undo', f: 'text', a: u.label, b: 'put back' }], 'targets', { order: [...u.orderWas, ...(d.order || []).filter(id => !u.orderWas.includes(id) && !(id in u.now))] }); await done(); return 'Undone: ' + u.label; }
  const T = Object.values(DB_T).find(x => x.log === u.w), S = (u.sets || [{ id: u.id, a: u.a, b: u.b }]).map(s => { const t = Object.values(DB_T).filter(x => x.p === u.p).map(x => dbTable(d, x)).find(x => x && x.id === s.id); return t && t.rj === s.b ? { t, R: JSON.parse(s.a) } : null; }); if (S.some(x => !x)) return late;
  if (S.length) await dbSave(env, me, T, d, S, [{ n: 'Undo', f: 'table', a: u.label, b: 'put back' }], ''); await done(); let more = ''; for (const v of u.tk || []) { const x = { ...v }; Object.keys(x).forEach(k => { if (k !== 'priority' && !x[k]) delete x[k]; }); if (!['todo', 'active', 'paused', 'done', 'backlog', 'cancelled'].includes(x.status)) delete x.status; if (Object.keys(x).length > 1) more += '\nIts task: ' + String(await callTool(env, me, 'update_task', x)).replace(/\s+/g, ' ').slice(0, 140); } if (u.task) more = '\nThe task made with it: ' + String(await callTool(env, me, 'trash_task', { id: u.task })).slice(0, 160); return 'Undone: ' + u.label + more;
}
async function dashTool(env, me, a) {
  DB_OPEN = null;
  if (a.founder) { const f = personOf(await people(env), a.founder); if (!f) return 'Unknown founder "' + a.founder + '".'; me = { email: f.email, emails: [f.email, ...(f.alt || [])], name: f.name }; }
  const act = ({ update: 'change', edit: 'change', set: 'change', delete: 'remove', tick: 'change' })[dbLow(a.action)] || dbLow(a.action || (a.values ? (a.row || a.where || a.all ? 'change' : 'add') : 'read')); if (act === 'read') return dbRead(env, me, a); if (act === 'undo') return dbUndo(env, me); if (dbLow(a.action) === 'tick' && !a.values) a = { ...a, values: { done: true } }; if (!['add', 'change', 'remove'].includes(act)) return 'action is read, add, change, remove or undo.'; if (act !== 'remove' && !(a.values && Object.keys(a.values).length)) return 'Nothing to write: give values, e.g. {"kpi":"Cash","value":250000}.';
  for (let n = 0; ; n++) try { return await dbWrite(env, me, a, act); } catch (e) { DB_OPEN = null; const m = String(e.message || e); if (/^DB:/.test(m)) return m.slice(3) + ' Nothing changed.'; if (n < 2 && /error (400|409|412).*(precondition|version|match|base)|contention|FAILED_PRECONDITION/i.test(m)) continue; throw e; }   // somebody saved at the same moment: read again and put this change on top
}

// ---------- organising All tasks: see the structure and its problems, find the right place, build a whole tree, move many at once ----------
const ORG_STOP = new Set('the and for with from that this into our out all any are was were will can not new get make made add use using about before after when then than each per via also still over under task tasks work item items update final first next every more most need needs answer question check fix prepare confirm review improve create send build close hold show write start plan document apply applying add ask set finish complete team studio عن من في على إلى مع هذا هذه'.split(' '));
const orgFar = (ix, t) => { const V = [], w = x => { const K = orgKids(ix, x); if (K.length) K.forEach(w); else V.push(x); }; orgKids(ix, t).forEach(w); if (V.length < 3) return null; const max = V.map(x => String(x.deadline || '')).sort().pop(), d = max ? Math.round((Date.parse(riyadhDay()) - Date.parse(max)) / 864e5) : 0; const back = V.filter(x => bucket(x.status) === 'backlog').length >= V.length * .9; return back && (d > 21 || (!max && V.length > 9)) ? { n: V.length, d } : null; };   // a folder whose time has passed and that was never started
const orgStem = w => { if (/[\u0600-\u06ff]/.test(w)) return w.replace(/^(ال|وال|بال|لل)/, ''); w = w.replace(/'s$/, ''); if (w.length > 5) w = w.replace(/(ations?|ing|ers?|ed|ies|es|s)$/, ''); else if (w.length > 3) w = w.replace(/s$/, ''); return w; };
const ORG_M = new Map();   // words of a name, worked out once
const orgMemo = s => { const k = String(s || ''); let v = ORG_M.get(k); if (!v) { if (ORG_M.size > 5000) ORG_M.clear(); const l = orgTok0(k); v = { l, s: new Set(l) }; ORG_M.set(k, v); } return v; };
const orgTok = s => orgMemo(s).l, orgSet = s => orgMemo(s).s;
const orgTok0 = s => stripObj(String(s || '')).toLowerCase().split(/[^a-z0-9\u0600-\u06ff']+/).filter(w => (w.length > 2 || /^(ai|qa|ui|ux|vc|hr|cr)$/.test(w)) && !ORG_STOP.has(w)).map(orgStem).filter(w => w.length > 1);
// What belongs where. The place is looked up in the live tree, so a renamed or closed objective simply drops out. The founder's own rules (saved with action=rule) come first.
const ORG_RULES = [
  [/\b(hir(e|es|ing)|recruit\w*|interviews?|candidates?|job (post|offer)|onboard\w*|employment contracts?|gosi registration|training plan)\b|توظيف|مقابل[ةات]|مرشح/i, /^infrastructure › people\b/, 'hiring and people'],
  [/\b(publishers?|publishing (deal|contract|agreement)|gdpa)\b|ناشر/i, /^funding › publisher\b/, 'publishers'],
  [/\b(seed (round|deck|fund\w*)|term sheet|due diligence|data ?room|cap table|investor deck|warm intros?)\b|مستثمر|استثمار/i, /^funding › .*seed/, 'the seed round'],
  [/\b(neom|milestone \d|m4|level up|accelerator)\b|نيوم/i, /^funding › neom\b/, 'NEOM'],
  [/\b(vcs?|investors?|funds?|angels?)\b/i, /^funding › (.*seed|vc)/, 'investors'],
  [/\b(ceo (plan|growth|development|linkedin)|my linkedin|advisory)\b/i, /^funding › ceo development\b/, 'CEO growth'],
  [/\b(invoices?|zakat|vat|tax(es)?|salar(y|ies)|payroll|bookkeeping|accounting|bank account|company registration|burn rate|cash ?flow|runway (check|forecast))\b|فاتورة|زكاة|ضريبة|رواتب/i, /^infrastructure › financials\b/, 'company finances'],
  [/\b(trailers?|devlogs?|tiktoks?|reels|shorts|instagram|discord|communit(y|ies)|influencers?|creators?|campaigns?|marketing|press kit|social (media|posts?)|steam page|wishlist campaign|video editing)\b|تسويق|إعلان/i, /^brand › marketing\b/, 'marketing'],
  [/\b(ops site|operating system|ops system|log system|connector|dashboard page)\b/i, /^infrastructure › operations\b/, 'the ops system'],
  [/\b(ai agents?|automations?|claude|codex|bots?)\b/i, /^infrastructure › ai agents/, 'AI and automations'],
  [/\b(ball it|bit|project (2|two)|p2)\b.*|.*\b(bit)\b/i, /^experiences › project #?2/, 'Project 2'],
  [/\b(fling|fut|project (1|one)|p1)\b/i, /^experiences › project #?1/, 'Project 1'],
  [/\b(bugs?|crash(es)?|playtest\w*|greybox\w*|gray ?box\w*|gameplay|levels?|puzzles?|hud|collider|shader|animations?|sound effects|multiplayer|netcode|controls?|camera)\b|لعبة|مرحلة/i, /^experiences › project #?1/, 'game work'],
];
const orgKids = (ix, t) => { const C = ix.ok || (ix.ok = new Map()); let v = C.get(t.id); if (!v) { v = [...(ix.kids.get(t.id) || []), ...(t.notionId && t.notionId !== t.id ? ix.kids.get(t.notionId) || [] : [])]; C.set(t.id, v); } return v.slice(); };
const orgUp = (ix, t) => { const C = ix.op || (ix.op = new Map()); let v = C.get(t.id); if (v === undefined) { v = path(ix, t); C.set(t.id, v); } return v; };
const orgPath = (ix, t) => { const p = orgUp(ix, t), n = stripObj(t.name); return p ? p + ' › ' + n : n; };
const orgLab = t => LABEL[(t.parked && bucket(t.status) === 'todo') ? 'paused' : bucket(t.status)] || t.status;
const orgIsFolder = (ix, t) => Number(t.level) === 1 || (Number(t.level) >= 2 && orgKids(ix, t).length > 0);
// a place said in words ("Funding > Due diligence", "the People objective") or an id
function orgFind(ix, tasks, ref) {
  const s = String(ref || '').trim(); if (!s) return { no: 'No place given.' }; const hit = ix.by.get(s.replace(/^id:/, '')); if (hit) return { t: hit };
  if (/^(local_\w{8,}|[0-9a-f]{32})$/.test(s)) return { no: `No open task with the id ${s}.` };
  const parts = s.split(/\s*(?:›|>|\/|»)\s*/).filter(Boolean), last = stripObj(parts[parts.length - 1]).toLowerCase().replace(/^the\s+|\s+(objective|folder|pillar|parent)$/g, ''), pre = parts.slice(0, -1).map(x => stripObj(x).toLowerCase());
  const W = orgTok(last), R = tasks.map(t => { const n = stripObj(t.name).toLowerCase().trim(), P = orgUp(ix, t).toLowerCase(); if (!pre.every(x => P.includes(x))) return null; const N = orgTok(n); let v = n === last ? 100 : n.startsWith(last) ? 40 : n.includes(last) ? 30 : W.length && W.every(w => N.includes(w)) ? 25 : 0; if (!v) return null; return [v + (orgIsFolder(ix, t) || Number(t.level) === 0 ? 8 : 0) - (Number(t.level) || 0), t]; }).filter(Boolean).sort((a, b) => b[0] - a[0]);
  if (!R.length) return { no: `Nothing open is called "${s}".` }; if (R.length > 1 && R[1][0] === R[0][0]) return { no: `"${s}" fits several: ` + R.filter(x => x[0] === R[0][0]).slice(0, 5).map(x => `${orgPath(ix, x[1])} (id:${x[1].id})`).join('; ') + '. Say which.' };
  return { t: R[0][1] };
}
function orgModel(ix, tasks) {
  const gone = new Set(tasks.filter(t => Number(t.level) >= 1 && orgFar(ix, t)).map(t => t.id)), dead = t => { for (let p = t, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (gone.has(p.id)) return true; return false; };   // the words of every folder: its own name counts most, then what is already inside it, then the folders above it
  const F = tasks.filter(t => !dead(t)).filter(t => orgIsFolder(ix, t) || (Number(t.level) === 2 && !orgKids(ix, t).length && /^(legalities|art|audio|qa|tech|bugs|scripting|ui\/ux|level design|design docs|gameplay)$/i.test(stripObj(t.name)))).map(t => ({ t, own: orgTok(t.name), up: orgTok(orgUp(ix, t)), kids: orgKids(ix, t).map(k => [k.id, orgTok(k.name)]) }));
  const df = new Map(), post = new Map(), by = new Map(); F.forEach(f => { f.n = new Map(); f.kids.forEach(k => { by.set(k[0], f); new Set(k[1]).forEach(w => f.n.set(w, (f.n.get(w) || 0) + 1)); }); new Set([...f.own, ...f.up, ...f.n.keys()]).forEach(w => { df.set(w, (df.get(w) || 0) + 1); if (!post.has(w)) post.set(w, []); post.get(w).push(f); }); });
  return { F, gone, post, by, roots: new Map(), idf: w => Math.log(1 + F.length / (df.get(w) || .7)) };
}
function orgScore(M, words, skip) {   // [score, folder] for the words of a task; only folders that share a word are looked at. skip = the task itself, so it never votes for its own folder
  const Q = new Map(), S = new Map(), sf = skip && M.by.get(skip), sk = sf && new Set((sf.kids.find(k => k[0] === skip) || [])[1]); words.forEach(([w, v]) => Q.set(w, Math.max(Q.get(w) || 0, v)));
  Q.forEach((v, w) => { const P = M.post.get(w); if (!P) return; const i = M.idf(w); P.forEach(f => { if (f.t.id === skip) return; let n = f.n.get(w) || 0, c = f.kids.length; if (f === sf) { c--; if (sk.has(w)) n--; } const x = v * i * ((f.own.includes(w) ? 2.4 : 0) + (f.up.includes(w) ? .7 : 0) + (n > 0 ? Math.min(1.5, .7 + n / Math.sqrt(c + 1)) : 0)); if (x > 0) S.set(f, (S.get(f) || 0) + x); }); });
  return [...S].map(([f, s]) => [s, f.t]).sort((a, b) => b[0] - a[0]);
}
function orgPlace(ix, tasks, M, mine, item, skip, ruleOnly) {
  const name = String(item.name || item), ctx = String(item.context || item.why || ''), words = [...orgTok(name).map(w => [w, 1]), ...orgTok(ctx).slice(0, 40).map(w => [w, .35])];
  const rule = [...mine.map(r => [{ test: x => r.words.some(w => new RegExp('(^|[^\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}])', 'iu').test(x)) }, r.to, 'your rule: ' + r.text]), ...ORG_RULES].map(r => { if (!r[0].test(name) && !r[0].test(ctx.slice(0, 300))) return null; let root = M.roots.get(r[1]); if (root === undefined) { root = (r[1] instanceof RegExp ? tasks.find(t => Number(t.level) === 1 && r[1].test(orgPath(ix, t).toLowerCase())) : ix.by.get(r[1])) || null; M.roots.set(r[1], root); } return root && root.id !== skip ? { root, test: x => r[0].test(x), why: r[2], name: r[0].test(name), own: !(r[1] instanceof RegExp) } : null; }).filter(Boolean).sort((a, b) => (b.own - a.own) || (b.name - a.name))[0];
  if (ruleOnly && !(rule && rule.name)) return { t: null, alt: [] };
  const own = rule && orgStrong.test(rule.why), R = orgScore(M, own ? words.filter(([w]) => !rule.test(w) && !rule.test(w + 'e') && !rule.test(w + 'ing') && !rule.test(w + 's')) : words, skip), inside = (t, root) => { for (let p = t, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (p.id === root.id) return true; return false; };
  if (rule) { const B = R.filter(x => inside(x[1], rule.root)), top = B[0] && B[0][1].id !== rule.root.id && B[0][0] > 2.2 ? B[0][1] : rule.root; return { t: top, sure: true, why: rule.why, name: rule.name, alt: [rule.root, ...B.slice(0, 3).map(x => x[1])].filter((x, i, L) => x.id !== top.id && L.findIndex(y => y.id === x.id) === i).slice(0, 2) }; }
  if (!R.length || R[0][0] < 2) return { t: null, alt: R.slice(0, 3).map(x => x[1]) };
  const both = R[0][1], shared = [...new Set(words.map(w => w[0]))].filter(w => orgTok(both.name).includes(w) || orgKids(ix, both).some(k => k.id !== skip && orgTok(k.name).includes(w))).slice(0, 3);
  return { t: both, sure: shared.length > 1 && R[0][0] > 6 && (!R[1] || R[0][0] > R[1][0] * 1.5), why: 'close to what is there' + (shared.length ? ' (' + shared.join(', ') + ')' : ''), alt: R.slice(1, 3).map(x => x[1]) };
}
const orgSame = (a, b) => { const A = orgSet(a), B = orgSet(b); if (A.size < 2 || B.size < 2) return stripObj(a).trim().toLowerCase() === stripObj(b).trim().toLowerCase() ? 1 : 0; if (Math.min(A.size, B.size) / Math.max(A.size, B.size) < .75) return 0; let n = 0; A.forEach(w => { if (B.has(w)) n++; }); return n / Math.max(A.size, B.size); };
const orgTwins = (tasks, name, skip) => { const out = []; for (const t of tasks) if (t.id !== skip && Number(t.level) >= 1 && orgSame(t.name, name) >= .75) { out.push(t); if (out.length > 1) break; } return out; };
const orgGeneric = /^(art|audio|qa|tech|bugs?|scripting|gameplay|level design|design docs|ui\/ux|deck|presentation|improve interaction feedback)$/i;
function orgAudit(ix, tasks, M, mine) {
  const today = riyadhDay(), P = [], add = (k, t, say, fix) => P.push({ k, t, say, fix }), ago = d => Math.round((Date.parse(today) - Date.parse(d)) / 864e5), L = tasks.filter(t => Number(t.level) >= 1);
  const old = M.gone; L.forEach(t => { if (!old.has(t.id)) return; for (let p = ix.by.get(t.parentId), n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (old.has(p.id)) return; const f = orgFar(ix, t); add('Looks finished', t, `${f.n} tasks, ` + (f.d ? `the last one was due ${f.d} days ago and almost none was started` : 'none has a date and almost none was started'), 'ask the founder: close it as done, or keep it'); });
  const inOld = t => { for (let p = t, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (old.has(p.id)) return true; return false; };
  L.forEach(t => { const K = orgKids(ix, t), n = stripObj(t.name).trim(); if (inOld(t)) return;
    if (t.parentId && !ix.by.get(t.parentId)) add('Parent is closed', t, 'it sits under something already closed' + (t.parentName ? ' (' + stripObj(t.parentName) + ')' : ''), 'move');
    const loose = K.filter(k => !orgKids(ix, k).length); if (loose.length > 10) add('Too many loose tasks', t, `${loose.length} tasks directly inside it`, 'group them into 3 to 6 parents with action=build, then move');
    if (Number(t.level) === 1 && !K.length) add('Empty objective', t, 'no tasks inside', 'ask: close it or fill it');
    if (/^quick tasks$/i.test(n)) K.forEach(k => { const g = orgPlace(ix, tasks, M, mine, k, k.id); add('Waiting in Quick tasks', k, 'no real place yet', g.t ? 'move to ' + orgPath(ix, g.t) : 'ask where'); });
    if (Number(t.level) >= 2 && !/^quick tasks$/i.test(stripObj((ix.by.get(t.parentId) || {}).name || ''))) { const g = orgPlace(ix, tasks, M, mine, t, t.id, true), root = x => { let p = x; for (let i = 0; i < 8 && p && Number(p.level) > 1; i++) p = ix.by.get(p.parentId); return p; }, a = g.t && root(g.t), b = root(t); if (g.sure && g.name && /^(your rule|hiring|company finances)/.test(g.why) && a && b && a.id !== b.id && !inOld(g.t) && !(/finances/.test(g.why) && /ceo development|risks/i.test(orgUp(ix, t)))) add('Wrong place', t, `it is about ${g.why.replace(/^your rule: /, '')}, but sits in ${orgUp(ix, t)}`, 'move to ' + orgPath(ix, g.t)); }
    if (Number(t.level) >= 6) add('Too deep', t, Number(t.level) + ' levels down', 'move it up');
    if (n.split(/\s+/).length > 7) add('Name too long', t, n.split(/\s+/).length + ' words', 'rename to 1 to 5 words'); });
  const seen = new Set(), G = new Map(), X = L.filter(t => !inOld(t) && !orgGeneric.test(stripObj(t.name).trim())); X.forEach((t, i) => (orgSet(t.name).size < 2 ? ['=' + stripObj(t.name).trim().toLowerCase()] : [...orgSet(t.name)]).forEach(w => { if (!G.has(w)) G.set(w, []); G.get(w).push(i); }));
  X.forEach((t, i) => { const C = new Set(); (orgSet(t.name).size < 2 ? ['=' + stripObj(t.name).trim().toLowerCase()] : [...orgSet(t.name)]).forEach(w => G.get(w).forEach(j => { if (j > i) C.add(j); })); [...C].sort((a, b) => a - b).forEach(j => { const u = X[j]; if (u.parentId === t.id || t.parentId === u.id || seen.has(u.id) || orgSame(t.name, u.name) < .8) return; seen.add(u.id); add('Maybe the same', t, `"${stripObj(u.name)}" in ${orgUp(ix, u)} (id:${u.id})`, 'compare them, then merge or rename'); }); });
  return { P, old };
}
const orgTop = (ix, x) => { let p = x; for (let i = 0; i < 8 && p && Number(p.level) > 1; i++) p = ix.by.get(p.parentId); return p; };
const orgPil = (ix, x) => { let p = x; for (let i = 0; i < 9 && p && Number(p.level) > 0; i++) p = ix.by.get(p.parentId); return p; };
const orgStrong = /^(your rule|hiring|company finances)/;
// the places there are, in a few lines: for the AI to choose from when the words alone do not settle it
function orgPlaces(ix, tasks, M) { return tasks.filter(t => Number(t.level) === 0).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => orgKids(ix, p).filter(o => Number(o.level) === 1 && !M.gone.has(o.id)).map(o => { const K = orgKids(ix, o).filter(k => orgKids(ix, k).length && !M.gone.has(k.id)); return `- ${stripObj(p.name)} › ${stripObj(o.name)} (id:${o.id})` + (K.length ? ': ' + K.slice(0, 12).map(k => `${stripObj(k.name)} (id:${k.id})`).join(', ') : ''); }).join('\n')).filter(Boolean).join('\n'); }
// Before a task is made: is this really where it belongs? '' = yes. Otherwise nothing is made and the answer says where it should go.
async function orgGate(env, ix, tasks, name, ctx, parent) {
  const mine = (await kvJ(env, 'org-rules', [])).filter(r => ix.by.get(r.to)), M = orgModel(ix, tasks), say = (why, best, alt) => `NOT MADE YET: ${why}` + (best ? ` Put it in ${orgPath(ix, best)} (parent_id: ${best.id}).` : '') + (alt && alt.length ? ' Or: ' + alt.map(y => `${orgPath(ix, y)} (id:${y.id})`).join('; ') + '.' : '');
  const g = orgPlace(ix, tasks, M, mine, { name, context: ctx || '' });
  if (!parent) return g.t && g.sure && (g.name || orgStrong.test(g.why)) ? { to: g.t, why: g.why } : say(`it is not clear where "${name}" goes.` + (g.t ? ' Closest: ' + [g.t, ...g.alt].map(y => `${orgPath(ix, y)} (id:${y.id})`).join('; ') + '.' : '')) + ` Pick the place whose work this is part of, then send it again with parent_id. If none fits, ask the founder.\nPLACES\n` + orgPlaces(ix, tasks, M);
  const end = '\nSend it again with that parent_id. Only if the founder named this place themselves, send it with place_ok=true.';
  if (Number(parent.level) === 0) return say(`"${stripObj(parent.name)}" is a pillar; a task goes inside an objective, not straight under a pillar.`, g.t && orgPil(ix, g.t) === parent ? g.t : null, g.t && orgPil(ix, g.t) === parent ? g.alt : orgKids(ix, parent).filter(k => Number(k.level) === 1).slice(0, 8)) + ' A new objective needs the founder\'s yes first, then place_ok=true.';
  for (let p = parent, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (M.gone.has(p.id)) return say(`"${stripObj(p.name)}" is an old, finished list.`, g.t, g.alt) + end;
  if (!g.sure || !g.name || !g.t || /› risks(\s|$)/i.test(orgPath(ix, parent))) return '';
  const A = orgTop(ix, g.t), B = orgTop(ix, parent), pa = orgPil(ix, g.t), pb = orgPil(ix, parent); if (!A || !B || A.id === B.id) return '';
  if (pa !== pb || orgStrong.test(g.why)) return say(`"${name}" is about ${g.why.replace(/^your rule: /, '')}, so it does not belong in ${orgPath(ix, parent)}.`, g.t, g.alt) + end; return '';
}
function orgHint(ix, tasks, name) { const w = orgGeneric.test(name) ? null : orgTwins(tasks, name)[0]; return w ? `\nCHECK: there is already "${stripObj(w.name)}" [${orgLab(w)}] in ${orgUp(ix, w)} (id:${w.id}). Same work? Then trash the new one and use that.` : ''; }
async function orgTool(env, me, a) {
  const t0 = Date.now(), took = s => s + `\n(${((Date.now() - t0) / 1000).toFixed(1)}s)`, act = String(a.action || (a.outline ? 'build' : a.moves ? 'move' : a.rule ? 'rule' : a.tasks ? 'place' : 'look')).toLowerCase();
  if (act === 'undo') return histApply(env, me, 'undo');
  const [tasks, mine0, list] = await Promise.all([openTasks(env, act !== 'look'), kvJ(env, 'org-rules', []), people(env)]), ix = index(tasks), mine = mine0.filter(r => ix.by.get(r.to));
  if (act === 'rule') {
    if (a.remove) { const q = String(a.remove).toLowerCase(), keep = mine0.filter(r => !(r.text.toLowerCase().includes(q) || r.words.includes(q))); if (keep.length === mine0.length) return 'No rule matches that. Nothing changed.'; if (!await kvP(env, 'org-rules', keep)) return KV_NO; return 'Rule removed. ' + keep.length + ' left.'; }
    if (!a.rule) return mine0.length ? 'YOUR RULES\n' + mine0.map(r => '- ' + r.text).join('\n') : 'No rules of your own yet.';
    const w = [].concat(a.rule.words || []).map(x => String(x).trim().toLowerCase()).filter(x => x.length > 1).slice(0, 12), g = orgFind(ix, tasks, a.rule.to); if (!w.length) return 'A rule needs words and to: {words:["hiring","interview"], to:"Infrastructure > People"}. Nothing changed.'; if (g.no) return g.no + ' Nothing changed.';
    const text = w.join(', ') + ' go in ' + orgPath(ix, g.t); if (!await kvP(env, 'org-rules', [...mine0.filter(r => !r.words.some(x => w.includes(x))), { words: w, to: g.t.id, text, by: me.email }].slice(-60))) return KV_NO; return 'Rule saved: ' + text + '. It is used for every task from now on.';
  }
  const M = act === 'look' || act === 'place' ? orgModel(ix, tasks) : null;
  if (act === 'look') {
    const today = riyadhDay(), root = a.under ? orgFind(ix, tasks, a.under) : null; if (root && root.no) return root.no;
    const { P, old } = orgAudit(ix, tasks, M, mine), out = [], cnt = t => { let n = 0, l = 0; const w = x => orgKids(ix, x).forEach(k => { if (orgKids(ix, k).length) w(k); else { n++; if (k.deadline && k.deadline < today) l++; } }); w(t); return [n, l]; };
    const walk = (t, d, max, all) => { const K = orgKids(ix, t).sort((x, y) => orgKids(ix, y).length - orgKids(ix, x).length || String(x.name).localeCompare(String(y.name))), [n, l] = cnt(t), who = nameOfEmail(list, ownerOf(t)); out.push(`${'  '.repeat(d)}${stripObj(t.name)}${K.length ? ` (${n} open${l ? ', ' + l + ' late' : ''}${old.has(t.id) ? ', looks finished' : ''})` : ` [${orgLab(t)}${who ? ' · ' + who : ''}${t.deadline ? ' · due ' + t.deadline.slice(5) : ''}]`} id:${t.id}`);
      if (d >= max || (old.has(t.id) && !all)) return; const S = K.filter(k => all || orgKids(ix, k).length || Number(k.level) === 1), rest = K.length - S.length; S.forEach(k => walk(k, d + 1, max, all)); if (rest && S.length) out.push('  '.repeat(d + 1) + '+ ' + rest + ' single task' + (rest === 1 ? '' : 's')); };
    if (root) walk(root.t, 0, 6, true); else tasks.filter(t => Number(t.level) === 0).sort((x, y) => String(x.name).localeCompare(String(y.name))).forEach(p => walk(p, 0, 2, false));
    const inR = t => { if (!root) return true; for (let p = t, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (p.id === root.t.id) return true; return false; }, Q = P.filter(p => inR(p.t)), G = new Map(); Q.forEach(p => { if (!G.has(p.k)) G.set(p.k, []); G.get(p.k).push(p); });
    const order = ['Wrong place', 'Parent is closed', 'Waiting in Quick tasks', 'Too many loose tasks', 'Looks finished', 'Maybe the same', 'Empty objective', 'Too deep', 'Name too long'], cap = root ? 40 : 6;
    return took((root ? '' : 'STRUCTURE (pillar > objective > parent; open one branch with under)\n') + out.join('\n') + '\n\n' + (Q.length ? `TO FIX (${Q.length})\n` + order.filter(k => G.has(k)).map(k => `${k} (${G.get(k).length}):\n` + G.get(k).slice(0, cap).map(p => `- ${stripObj(p.t.name)} (id:${p.t.id}): ${p.say}. Fix: ${p.fix}`).join('\n') + (G.get(k).length > cap ? `\n  and ${G.get(k).length - cap} more; look under one branch to see them` : '')).join('\n') : 'TO FIX: nothing, it is well organised.') + (mine.length ? '\n\nFOUNDER\'S RULES: ' + mine.map(r => r.text).join('; ') : ''));
  }
  if (act === 'place') {
    const T = [].concat(a.tasks || []).slice(0, 40).map(x => { if (x && x.name) return x; const [n, ...c] = String(x).split('|'); return { name: n.trim(), context: c.join(' ').trim() }; }).filter(x => x.name); if (!T.length) return 'Give tasks: a list of names; add "| a few words" for context.';
    return took(T.map((x, i) => { const g = orgPlace(ix, tasks, M, mine, x), tw = orgTwins(tasks, x.name || x); return `${i + 1}. ${x.name || x}: ` + (g.t ? `${orgPath(ix, g.t)} (id:${g.t.id}) · ${g.sure ? 'sure' : 'a guess, judge it yourself'}, ${g.why}` : 'no clear place, ask the founder') + (g.alt.length ? '\n   or: ' + g.alt.map(y => `${orgPath(ix, y)} (id:${y.id})`).join('; ') : '') + (tw.length ? '\n   ALREADY THERE? ' + tw.map(y => `"${stripObj(y.name)}" [${orgLab(y)}] in ${orgUp(ix, y)} (id:${y.id})`).join('; ') : ''); }).join('\n'));
  }
  // ---- changes: everything is worked out on a copy of the tree, then saved in one step, or not at all ----
  const S = new Map(tasks.map(t => [t.id, { ...t }])), orig = new Map(tasks.map(t => [t.id, t])), made = [], dirty = new Map(), mark = (id, ...f) => { if (!dirty.has(id)) dirty.set(id, new Set()); f.forEach(x => dirty.get(id).add(x)); }, say = [];
  const real = id => { const t = ix.by.get(id); return t ? t.id : id; }, KM = new Map(), put = (p, t) => { if (!KM.has(p)) KM.set(p, new Set()); KM.get(p).add(t); }, kidsS = id => [...(KM.get(id) || [])].filter(t => t.open !== false), roots = new Set();
  S.forEach(t => put(real(t.parentId), t));
  const place = (t, np) => { const o0 = KM.get(real(t.parentId)); if (o0) o0.delete(t); put(np.id, t); const pl = Number(np.level) || 0, was = S.get(real(t.parentId)); if (was) roots.add(was.id); t.parentId = np.id; t.parentName = np.name; t.level = pl + 1; t.pillarName = pl === 0 ? np.name : (np.pillarName || ''); t.objectiveId = pl === 1 ? np.id : pl === 0 ? '' : (np.objectiveId || ''); if (t.level === 1 && !/^\s*OBJ\s*[:\-]/i.test(t.name)) { t.name = 'OBJ: ' + stripObj(t.name); mark(t.id, 'name'); } else if (t.level > 1 && /^\s*OBJ\s*[:\-]/i.test(t.name)) { t.name = stripObj(t.name); mark(t.id, 'name'); }
    const down = p => kidsS(p.id).forEach(k => { k.level = p.level + 1; k.pillarName = p.pillarName; k.objectiveId = p.level === 1 ? p.id : p.objectiveId; mark(k.id); down(k); }); down(t); roots.add(np.id); };
  const canHold = np => { const t = orig.get(np.id); if (!t || kidsS(np.id).length || Number(np.level) < 2) return ''; if (bucket(t.status) === 'blocked') return `"${t.name}" is itself a blocked task, so it cannot hold other tasks.`; if (/^(milestone|routine)$/.test(t.type || '')) return `"${t.name}" is a ${t.type}, so it cannot hold other tasks.`; return ''; };
  let label = '';
  if (act === 'build') {
    const u = orgFind(ix, tasks, a.under); if (u.no) return u.no + ' Give under = the pillar, objective or parent it goes in. Nothing was made.'; const h = canHold(u.t); if (h) return h + ' Nothing was made.';
    if (a.place_ok !== true) { const f = String(a.outline || '').split('\n').find(l => l.trim()) || '', g = await orgGate(env, ix, tasks, capName(f.replace(/^\s*(?:[-*•]|\d+[.)])?\s*/, '').split('|')[0].trim()), '', u.t); if (g) return g.replace(/parent_id/g, 'under'); }
    const rows = String(a.outline || '').split('\n').filter(l => l.trim()).map(l => { const m = /^(\s*)(?:[-*•]|\d+[.)])?\s*(.*)$/.exec(l.replace(/\t/g, '  ')), [n, ...o] = m[2].split('|').map(x => x.trim()); return { ind: m[1].length, name: capName(n), o }; }); if (!rows.length) return 'Give an outline: one task per line, indent by 2 spaces for what goes inside it. Nothing was made.'; if (rows.length > 80) return 'At most 80 lines at a time. Nothing was made.';
    const bad = [], stack = [{ ind: -1, t: S.get(u.t.id) }], ctx = [], base = Math.min(...rows.map(r => r.ind));
    for (const r of rows) { const e = { }; r.ind -= base; if (!r.name) { bad.push('an empty name'); continue; } if (stripObj(r.name).split(/\s+/).length > 6) bad.push(`"${r.name}" is too long (1 to 5 words; put the rest after | why:)`);
      for (const x of r.o) { let m; if ((m = /^(?:owner|who)\s*:?\s*(.+)$/i.exec(x))) { const p = personOf(list, m[1]); if (p) e.owner = p; else bad.push(`"${r.name}": unknown person "${m[1]}"`); } else if ((m = /^(?:due|by|deadline)\s*:?\s*(\d{4}-\d{2}-\d{2})$/i.exec(x))) e.due = m[1]; else if ((m = /^p(?:riority)?\s*:?\s*([0-4])$/i.exec(x))) e.pr = 'P' + m[1]; else if ((m = /^(?:est|estimate|hours?)\s*:?\s*([\d.]+)\s*h?$/i.exec(x))) e.est = Number(m[1]); else if ((m = /^(?:status\s*:?\s*)?(todo|to do|backlog)$/i.exec(x))) e.st = /back/i.test(m[1]) ? 'Backlog' : 'TODO'; else if ((m = /^(?:why|context|note)\s*:?\s*(.+)$/i.exec(x))) e.why = m[1]; else bad.push(`"${r.name}": "${x}" is not clear (use owner:, due: YYYY-MM-DD, P0 to P4, est: hours, backlog, why:)`); }
      while (stack[stack.length - 1].ind >= r.ind) stack.pop(); const par = stack[stack.length - 1].t, same = kidsS(par.id).find(k => stripObj(k.name).trim().toLowerCase() === stripObj(r.name).toLowerCase());
      if (same) { stack.push({ ind: r.ind, t: same }); if (!made.includes(same)) say.push('kept: ' + stripObj(same.name)); const no = rows[rows.indexOf(r) + 1] && rows[rows.indexOf(r) + 1].ind > r.ind ? canHold(same) : ''; if (no) bad.push(no); continue; }
      const own = e.owner || (made.includes(par) && par.own) || me, id = 'local_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''), t = { id, own, name: r.name, status: e.st || (a.backlog ? 'Backlog' : 'TODO'), open: true, assigneeEmails: [own.email], assigneeNames: [own.name], deadline: e.due || defaultDue(riyadhDay()), givenDue: !!e.due, priority: e.pr || '', ...(e.est ? { estimate: e.est } : {}), source: 'mcp', createdBy: me.email, notionId: null, closedDay: '' };
      S.set(id, t); made.push(t); place(t, par); if (e.why) ctx.push([id, e.why]); const tw = orgTwins(tasks, r.name); if (tw.length && !orgGeneric.test(r.name)) say.push(`CHECK: "${r.name}" looks like "${stripObj(tw[0].name)}" in ${orgUp(ix, tw[0])} (id:${tw[0].id})`); stack.push({ ind: r.ind, t }); }
    if (bad.length) return 'Nothing was made. Fix these first:\n- ' + bad.slice(0, 12).join('\n- '); if (!made.length) return 'Everything in the outline is already there. Nothing was made.';
    made.slice().reverse().forEach(t => { const K = kidsS(t.id); if (K.length && !t.givenDue) t.deadline = K.map(k => k.deadline || '').sort().pop() || t.deadline; }); a._ctx = ctx; label = 'build';
  } else if (act === 'move') {
    const V = [].concat(a.moves || []); if (!V.length) return 'Give moves: [{task, to}], [{task, name}] to rename, or [{task, merge_into}].'; if (V.length > 60) return 'At most 60 at a time. Nothing was moved.'; const bad = [], plan = [];
    for (const v of V) { const g = orgFind(ix, tasks, v.task || v.id); if (g.no) { bad.push(g.no); continue; } const t = S.get(g.t.id), o = g.t, from = orgUp(ix, o); if (Number(o.level) === 0) { bad.push(`"${o.name}" is a pillar and stays.`); continue; }
      if (bucket(o.status) === 'blocked' && o.block && o.block.by && isMe(me, o.block.by) && !isMe(me, ownerOf(o))) { bad.push(`You are the blocker on "${o.name}", so only its owner can move it.`); continue; }
      if (v.name) { const n = capName(v.name).slice(0, 200); if (stripObj(n).split(/\s+/).length > 6) { bad.push(`"${n}" is too long (1 to 5 words).`); continue; } t.name = Number(t.level) === 1 && !/^\s*OBJ/i.test(n) ? 'OBJ: ' + n : n; mark(t.id, 'name'); plan.push(`${stripObj(o.name)}: renamed to "${stripObj(t.name)}"`); }
      const to = v.merge_into || v.to; if (!to) { if (!v.name) bad.push(`"${o.name}": say where (to) or a new name.`); continue; } const d = orgFind(ix, tasks, to); if (d.no) { bad.push(d.no); continue; } const np = S.get(d.t.id);
      let loop = false; for (let p = np, n = 0; p && n < 10; p = S.get(real(p.parentId)), n++) if (p.id === t.id) loop = true; if (loop) { bad.push(`"${o.name}" cannot go inside itself.`); continue; } const no = canHold(np);
      if (v.merge_into) { const K = kidsS(t.id); if (['active', 'blocked'].includes(bucket(o.status)) && !K.length) { bad.push(`"${o.name}" is ${orgLab(o)}; finish or pause it before merging.`); continue; } if (K.length && no) { bad.push(no); continue; } K.forEach(k => { place(k, np); mark(k.id, 'parent'); }); const par = S.get(real(t.parentId)); if (par) roots.add(par.id); Object.assign(t, { status: 'Archived', open: false, closedDay: '', trashPrev: o.status || 'TODO', trashedBy: me.email, trashedAt: Date.now() }); mark(t.id, 'status'); plan.push(`${stripObj(o.name)}: merged into ${orgPath(ix, d.t)}${K.length ? ' with its ' + K.length + ' tasks' : ''} (the old one is in the trash, restorable)`); continue; }
      if (no) { bad.push(no); continue; } if (real(t.parentId) === np.id) { if (!v.name) plan.push(`${stripObj(o.name)}: already there`); continue; } const twin = kidsS(np.id).find(k => k.id !== t.id && stripObj(k.name).trim().toLowerCase() === stripObj(t.name).trim().toLowerCase()); if (twin) { bad.push(`${orgPath(ix, d.t)} already has "${stripObj(twin.name)}". Merge them or rename one.`); continue; }
      place(t, np); mark(t.id, 'parent'); const n = kidsS(t.id).length; plan.push(`${stripObj(o.name)}${n ? ' (and the ' + n + ' inside it)' : ''}: ${from} → ${orgPath(ix, d.t)}`); }
    if (bad.length) return 'Nothing was moved. Fix these first:\n- ' + bad.slice(0, 15).join('\n- '); const big = V.length > 5 || V.some(v => v.merge_into);
    if (a.go !== true && (big || a.go === false)) return `PLAN, nothing is moved yet (${plan.length}):\n- ` + plan.join('\n- ') + '\nShow the founder in short. When they say yes, send the same call again with go=true.'; say.push(...plan); label = V.length > 1 ? 'organise' : 'move';
  } else return 'Unknown action. Use look, place, build, move, rule or undo.';
  // parents follow their subtasks
  roots.forEach(r0 => { for (let p = S.get(r0), n = 0; p && n < 8; p = S.get(real(p.parentId)), n++) { if (Number(p.level) < 1 || p.open === false) continue; const K = kidsS(p.id), o = orig.get(p.id), had = o && orgKids(ix, o).length;
    if (!K.length) { if (had && ['blocked', 'active'].includes(bucket(p.status)) && !(p.block && p.block.by)) { p.status = 'Backlog'; mark(p.id, 'status'); } continue; }   // emptied: a parent's Blocked or Active was never its own
    const b = K.map(k => bucket(k.status)), want = b.includes('blocked') ? 'BLOCKED' : b.includes('active') ? 'ACTIVE' : b.every(x => x === 'backlog') ? 'Backlog' : 'TODO';
    if (o && !had && o.actAt) Object.assign(p, closeAct(o)); if (bucket(want) !== bucket(p.status) || p.parked) { p.status = want; p.parked = false; p.closedDay = ''; mark(p.id, 'status'); } } });
  const dbp = `projects/${env.PROJECT || PROJECT_DEFAULT}/databases/(default)/documents/tasks/`, writes = [], hist = [];
  made.forEach(t => { const f = { ...t, updatedBy: me.email, dirty: true, dirtyFields: ['name', 'status', 'deadline', ...(t.priority ? ['priority'] : []), ...(t.own.email !== me.email ? ['assignee'] : [])] }; ['id', 'own', 'givenDue'].forEach(k => delete f[k]); writes.push({ update: { name: dbp + t.id, fields: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, toV(v)])) }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }, { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }); hist.push({ id: t.id, name: t.name, created: true, prev: {}, next: hPick(f) }); });
  dirty.forEach((d, id) => { const o = orig.get(id), n = S.get(id); if (!o) return; const f = {}, prev = {}; Object.keys(n).forEach(k => { if (JSON.stringify(n[k]) !== JSON.stringify(o[k])) { f[k] = n[k]; prev[k] = o[k] === undefined ? null : o[k]; } }); if (!Object.keys(f).length) return; const w = updateWrite(env, id, f, [...d], me.email); if (!d.size) { delete w.update.fields.dirty; w.updateMask.fieldPaths = w.updateMask.fieldPaths.filter(k => k !== 'dirty'); } writes.push(w); hist.push({ id, name: n.name, prev, next: f }); });   // a subtask that only follows its parent is not sent to Notion again
  if (!writes.length) return took('Nothing to change: ' + say.join('; ')); if (writes.length > 450) return `That touches ${writes.length} tasks, too many for one step. Do it in smaller parts. Nothing changed.`;
  await commit(env, writes); if (a._ctx && a._ctx.length) await Promise.all(a._ctx.map(c => writeContext(env, c[0], c[1], 'replace', me.email)));
  const hp = histTurn(me.email, () => histGet(env, me.email).then(h => { h.u.push({ group: hist, name: act === 'build' ? made.length + ' new tasks' : say.length + ' changes', label, at: Date.now() }); h.r = []; return histPut(env, me.email, h); })); try { if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(hp); else await hp; } catch (e) { await hp; }
  if (act === 'build') { const tree = []; const w = (t, d) => { tree.push('  '.repeat(d) + stripObj(t.name) + (kidsS(t.id).length ? '' : ` [${orgLab(t)} · ${String(t.assigneeNames[0] || '').split(' ')[0]} · due ${t.deadline.slice(5)}]`) + ' id:' + t.id); kidsS(t.id).filter(k => made.includes(k)).forEach(k => w(k, d + 1)); }; made.filter(t => !made.some(p => p.id === t.parentId)).forEach(t => w(t, 0)); return took(`Made ${made.length} in ${orgPath(ix, orgFind(ix, tasks, a.under).t)}:\n` + tree.join('\n') + (say.length ? '\n' + say.join('\n') : '') + '\nUndo takes it all back.'); }
  return took(`Done, ${say.length} change${say.length === 1 ? '' : 's'}:\n- ` + say.join('\n- ') + '\nUndo takes it all back.');
}

// ---------- official PDF documents: the only way a file leaves the system ----------
// A task page, a Dashboard page or written text becomes one clean A4 PDF with the studio's letterhead. Cloudflare's own browser prints it
// (free plan: 10 minutes a day; this stops at half). The file is kept for one day under a long random address, then it is gone.
const PDF_LOGO = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAAFCCAQAAAB1QENjAAAg9UlEQVR42u2de5xdVXn3v2vtPZPM5MpFLrFACBTaKuVS6VsCJH4o6eWtRetHpIqQQPCl+FaxogGNCGpmQmq1KL4WPk0gIeEmyqsCApHYKkQ+qAUhVDQqCUzuBHJPJnPOXqt/nD2Tc9n7zD5nr3N/fvsfwszsvdbez289l/Ws51EMQ2OASfwd7+M8JtEZsPwOzYmoDpnvNrZyMj0dMtuDrOEhvs1awCdbzS1UHj185vJ/OQ2BoJ2wiXu4jQE0FlsdQXyy/CFf40IgQKE76PXZvGVCZttuMFg8YBsLuA1QlVJEAR4Bp/MdppJFdxQ5BJ2xKBg8YClXkwVMJX/soTGcyqNMJUNXR60ugs6AQmMxnMU0vkuArkSLeGi6uI8zydIl71LQxiTJcgYn8QimEkNLEzCbC8jiy1sUtDV8slzKklDuE2uQw7idt6DEuBK0PYa1yMOYpIaW5iLehhHXXNAxWuRD3ImfVItoLhbdIeg4iixBYZNQRLGDyVghiaCDkMVnBXOTBH3L+PPt7pYUbqt21mxpe5vajE6R5cwZ/VdV5ZvvAkGbaJHlzCWLKkeRGIIoLLOZycE2Xmm+zppw+hrDmXyksi3WllpNx/BDVoSzVVjGcz3Hkm1LrWnx2coido+2+g9TJCinRfx43szi0rZeQr7PGjRBmG9zMlfR3jtlK/IEpofLOb6NZ7uFr7M7ibt+GZYrsGEue3KCAOwnIMBrU4tckSn4P0MEbRuryOKzv2j+ewnaNLpv0OxK5jn4ZLkcxVyCOIr45SLAHrQxQVTRCuu1LUEsXgkVNF6bpm2rUHJJRpGAyzBcgYqmiGwQCjobHllmsxQdvS8iBBEgW4dczhK8KD4IQQQCn4DLWQylWkQIIhAMG1oROVqS5C4QDGuR2ViuLHTXRYMIBIe0yBzuKkxjFIIIBPnu+uxCd11MLIEgytAKK8WJBhEISg2tO/EAJQQRCKK0yBzuADRKCCIQRGmRK5lPIAQRCKIpEjCfd2CEIAIBkRVHxzBffBCBgJhkdsMspgtBBIK4M4Pj+HshiEAQp0PgXUIQgYCSFhHDfshxQhCBIB6+EEQgiO66JsmKAkESR0QgEAhBBAIhiEAgBBEIhCACgRBEIBCCCARCEIFACCIQCEEEAoEQRCAgSQUH6pE/bBweFqYD86/Tvb+gfBu+Jmw3alM10LEEzlpv+vVJj+xEsXbZ7MdLvaj0tmxro2pmO9GZaeTXY8ID/BQvNacVAROYyZiOo8errGEIXfUbNIzj2ZaZ7W6e440U8mLpZoADrUIQg8d/MBudUnHmKrGczNMc3bat0qIF5rd8nvvJpurYnftb0wKz3cNi/pmtKWarRg4F2lYxsXT4iZQDD6RTqFFMD53y/SlnVnktZ7uPf2cR25potn4DDmk1+C600NG2tSzgAbJoTMrZtwI9drKEL7GtqWbrt0ZkwtU9Wk1/LOZeTBiDsm0/22e4he1NNlvZB2lqrCVwEN5olVIim9nedLMVgjQ1utpecxR7mFZ20gXt4zm4N8QRgggESC6WQCAEEQiEIAKBEEQgEAhBBAIhiEAgBBEIhCACgRBEIBCCCARCEIFACCIQCEEEAoEQRCAQgggEQhCBgFqc2xKCCARlyCIEEQiIrC9lga1CEIEgugyAAX4oBBEICv0PlVcM+j4hiECQrz30SM8IzWqeFIIIBMNtRfKr21osX2JQCCIQ5Ayq/MYkGXyW8QieEEQgKK6MnqGL1XwSjRGCCAT5XkgWSxc/4r28AVhf3olAapiO/JWHT8BtfJE30Zi69ShUqTvP4eQerVRX17ZUbd6mam5RvaAM8n1u5SnI0aNOBAmwBA7uAtkWEhnl4O91C3X3IHWjGt/VULbz2yr+cgereYznAA8z3K+uLgTp5Wi81KuMJstbWqRfbq7b3p4UYpMLyQ+2zGwPsjNVD0TDGHbiqCnmk3wgVfpuUMcOUx7wVzztpEehoZvDWqAVm0GzjkU8Oaynq+yyp9hc+LWalh4HWMK/szdFJ17w2emq0aiHqurV69KW9HXRIOM5mc46Q7COL7KCTIc0itvPYm5hc7O56bYqK74RPQpdNkbRLeCsrueL3EPGwVhboSvjPu7iFja36WzrFsWiYxpv7mYhK8iEzSjbf74P0MeWtp2tbBQ6xy5WkmmBvuSu9OWP2YLftrMVgojGdDBbK2fSBe3lOUirUSGIQCAEEQiEIAKBEEQgEIIIBEIQgUAIIhAIQQQCIYhAIBCCCARCEIFACCIQCEEEAiGIQCAEEQiEIAKBEEQgEIIIaI9jfobO6u8hBBFQz9qnrTlbCwy6m70QRAjSXrNVwPNCEEFDDI6mr5Jh0ezhMXdvQAjSrvRQHdmZ1qB4jF+lKIpMAyorCupcgUd3WL0hnac/Ar6GjxfW2bVhc04hSFtV8+wc38PtbA2KG1kNZIusJCMEEde6FR1zt7P1GOL36McLtcYgL/NDXgd8guo0iRBE0E7o5iNF/2cLD3I7v4QRs0ucdEEHIyCbdxmO4aM8xVc4iqCa9mRCEEF7wcPPuzSWgMP5J55iBgFdDk0si8G0abTQljQLy4U7lIP7mhaJBLvIRTHNX9ld4WEJOIVHuYTv4xc48GkI0o1uawXjF/1LO2tZqlrAN+5BOXBAdWu4sQqfgPHcx/t5gq5KeuPFLAAKywz+iEwb7zet5LVw+grLVGY5WQs1e3iYvU28siosY7mIw8g6+Loe/8Ha1ugQYtDs4RIeq0SLqA5rZSGgozMMNHt4P48np0gZgug2z1Yo3GJVDs3JgFY456Bq8h5bgCK7uCS5oaVYzwkOvFOBoBoM4VUTfE21enmVaBHNAflKAjopDGyYwP38BdkkQV9FNo7BrW9iVRLIVG2+JVT8LprRxHL3DUb58gbNbi5JokXESRd0rrt+MU+MRpEyBJnGMU4CgTQsnLmVV7EJurAqLIdxatuuFRafTawnf9fnbfQ42Aa2aH7Ldkfr7JGc7GhMB/jlaD54zl1/PyvLu+sxM9MY/o05ZOrsQbndK3+WG3k6wcfzCLiI+5xkX9OU6UldLOaj4S6/wnIEqziFIKVJYwHN1SyvLg+w5Btcxh2pxwQGj3VcwNbRvnwid73sTvpYxrS0wLyTPj7DalQCLeLR29b2RHfJTnoPzXbmznc2prFJ5HbYXb+YH8RrEb+88xW0rAbJYQb9zOfpBK/LFpzcbDcNokpW+ACLcbBaa4eGqXU2piDpZpBhEt/i/fG+iF/O+spdrW19zwi1yOhJhIp2Pcgd9R3dfF3X8uFqTCr5fqlhIt/kYlZGU6QD0t1n0Md5HVbHQEBlFHmAC6P3RXT7n181zKSP84QggjiKBEzm2/wlmVKLSnfCIW/LDBaEWkQgiHTXJ3J/lBbpCIIoDDNZwLmiRQTxhtZkvsWsYi2iO2X+lpn0ca7kZQrKR7QuJJtPEd051XSEIoJEEa0/zze0dGfVZJtJf0gRIYkg0l0/jIfyDS3dWRXZLOeHWkQgiHXXH+CCYUNLd1bRQgWhuy4UEcQaWofxEBfmDoLozqvsmfNFpktJMEE5d/1B/pQArTuz+O1M+jlVgr6CcluHtzO+Qysr5rTINCksKYj3RbKcyUcwIiECQdzW2dUcIwQRCOIIMo33CkEENEFvwWbFxUIQQaPj7s3c2O0dQhCBII4iME46TAkE8Y3dlGgQgYAG9yh06YsJowVtRxDJnRUIQcpgH9ucrPyGbo4VHSJoJ4IEeDzGtXgJireNZlxlOZHvcKQceRK0lwbZzyZcVcwL5JsJ2o0gHhqVuqaIxtAlukPQjlEsFyUqbQtkJghou5QsgUAgBBHQ5EH85twMEIIIUiLrKKpok7WdFYIIWitt6e2MS92JTBHQw9ub8BC0JCtS23RQd3lz7keYLugxPLbL2cod7Es1Vss4/g+XOXl/1uH7F4LUISG0eZ3PtJ1uLQrLMcxDcQd7U9xpHFczj6NH3pxKOTNPCNLM2iPjoBVlDl01soEtGQKGUt3dww8LYBzNPGAx+6u6n2EcVzKPo0d8mUyqPTNDNwed6RAhiGPBU7zOR9iC5+ATGRbwTudt8CywiysYR1A1jRVZjudjnBNqkaO4gfcxVNX9LN2cHCYQGTTP8lVeS/H+LB772OHI0PLFS3CNQZ5mq6N7baNWkaefp77HT3idPv5XqEWO5EgH5prmp3yWJ8VJb+fj0IpetIPO4Qpbw8+jHSwxq4A+zkahUjv8uTv8jPmscvJtjBAk3Wo1yMGa6RGDcUQQW8PW0C6WmFXArbwdk9rhN2he4jOsCtvmyT5IQ+lxgLt4qaaGVmcYqYpVPOfkPVrgeVbVeFlo2hOFXuoVJheU9Bxpj2X0sdnBKt/pFNFYh6u9CfUmnUaQIQIH5zgCYHfKz5HTHktZyEahh6AZCKKAU/kQvgObPMMUelPS4yDL6GcDWnreCpqBIBqYzvQm2Kc+pD02ODi+JRCCtFXZn5z2uFu0h0DK/sS55kuFHgIJ88ZHrvoZEONKIBuFcdpjQCJXAtEgUb7HUvoYcFA4QiAapC2Nqz6JXAlEg5Sjh2gPgWgQiqNnB1nGAtEeAiFIlP7Yxz2h9hB6CMTEKjGvnmQRA3hCD4EQJApH8NaQKgKBEKTkuNH59HNumEQtEAhBSlIaz6ef8yR+JRCCxHkiM1jAeVgHB7YEQpC2NLRmsiA0tAQCIUiEFplJP+eKsy4g4clf20EEyRWUmUGfUERQ+emMQd0p5QWGtYiUsxdUoEle1PUSUFdXtfGsYS1iRIsIytNC5e01f0vXT2u5uUhBkZmhoSVaRDAqPQyaTXy7LrlYg+xw1IPI54gqxTtXkGwGfcxntRycEkS3FdF5VPG5m1dqTpAAj8f5BH7q+nuaDNN4gCOqdLZzpJhJH5/hGbT0zO0EHKA7UbVBW+ScB/i8wr+i66JBdrMOd3XJ0+2KGGbQx2dZLb5I0xXkqEFxjzEJb6mKVnVNho+xDV0Xc9xD4aNTXj6K7tS98DTwThYwXfbWHW3EGqdhI+V6n6/yG2bwyHIVj+JjdL1iWMbB5cooMryTfk4Rdz01PQJ6mOgsc24CY1M09XEgpoYsli5e53LuxiPbkdXdc1pkJidJlm9q7dHLXM5xst+sgOl8mN76bucGeZdF4xOwguncj5crJ+13csiilrXstZP+IKqGOUYqtWz1ciWfZkrYHcqkHI1lCp9GsZj9Dqr4BySMIOUbFr/hRyzmWRimR0d3mKJmofQ9GEeWeaaJG+h0MZcbRuiRtjVF7i7Hcj1wBwepw46HZjU3MwYb9js6wFq2heowkCaeNcMkrmenE9vVcFqNqNzDlRxFNsW9A47l3SE9QPELfsD+KvSmwtDLLM4IKTKFefwBG1PQzdDN69w1WltqjeHPOJcFRfGkIlUoBHGulyZxXVMnXCss45nH8Y5O/lsUzzGfx1Pc5y/p40/Cu72Va1KPazMPsne07WBNF1/kCK6jK1T5ptQyE4LUOl+6wZ5CnGDvJcCkIp8KM6UV/8VneSLFWC1PoFgwQpF00UqDZk/SOwR8nAzzwlwkpIkncshmeIxeGM9Lq0Fy9CCFm65QrMSygHdgU28XKnRSsio0GT6F4lN40euabAQIUkYD7+Hx+AW4gp71T3AvdW+rqugi4JMsIohmlRBEkBLbHbTezLn62xulTLPMYxFBlPISggholuKcfqMiK15IkYh27+KDCByYWc12pyooEjAPyw3owoGIBhEIcu56lutLtYhfr6d7qQOWWvgsqKWQ+iNaJC+iVReCDDlJvQiAvXLISVBLdz3gesg3tPx67C1P4z34DpL3skxhrHxGQa0NLQ5pEb8em2YzmdkiiYaCjqeIN6JFFArrt1qkQ8ghqIsWsXwaj8Bv9eRygaAG7nqWG3iV2/EkLCQQRCfD93EKgRBEIIgiiOVwbpCNBYEgXoe8j9OFIAJB3LmyCVwiBBEIiAy5aizv9iXFTiCIDb3+vpaSmQJB7OrZ5Xfm/BUHGBJBEIy6aac7lR5LWQPS2lNAxzfxjKLHMvrYLF1CBEKQOHpsFHoIaNpjwI01rvrZIPQQiAaJ1h79bHBQWlogBGk7egyyjD42oMU5FwhBSumxNNQeQg+B+CAR9BDtIRANEmtc5VxzoYdACFJEj4MsYwED4poLhCAUlcI/ZFyJ9hAIQYq0h2ZQtIegNk56rnWzamF6eBwc2RY0CXoA2zbN8DURrS+Mk2J+xnFtXldjMvUgyBh0iyuYIZbSz0CiyFVXGyvTbmAMhQmrvU6+rga6HAqjqzGNc7bU+fEJ8b/m5xx00JC3cebVT7iVgUTaA17nWWyb6pCAMawtWOsz/IxtZB10mPLY4kSLWGArP3UwJoPPBmeHGcqkJPl0tbjdniFInHOl6aadjzhkyBbZB8ph5WVXDnG3M6My40h2JWdPIChrYu1jXPtWQ7RS/THmXaimPN3ffKPy+R1/HG16d5pqsTLb+mMQP98Ptk2oQY6T0rkCGhdgU81fHquG6q7eJo51ptZtRWOs3TxtjcyW5v4yqmk0pDjptEKJP0GT7aQrLP/ALIaqjkpbfDZwE7sSC8EnOJdM1WuHxecVbuRghaJ3JH0cTlDwXEWWL/CrItFUWK7hwqIxWrr4/6xItBmpsBzH55lQ9Dxiw54/YRlvVk0RjWEqX6Cn4HkWjz3cmPBUvsYwm4tSfRmP7dzI9kTPG5a8dJKwmRvZ6WhpsVGXttgVNi1es0dZrLKMcimrLPbh1M/7pR2f6Hn5s5xq34y814zw54W/fW/k737VYr2Ez3u7HaxgRjvt5+ykiuaUf3kWe5YNIu57wP5Ryfzi7/H11F/mdXtCwue5kbzN9tiq31rhVSbVZD8BQdU76QbN7ooYvC/186pp8WnYzURMnqbMJchnE76TAI8DVLKrvYsjEu7YWybxceA2dlS9GgbsYmLB8yyKXQQV3ONAqi9jUeyuaDNxPwHZqs/yGTS7HIZ5yyhXD6p+LSr8+0oMgrTPq84c9PBQRQSJa1odNUavoucqPLzEKS2Ww/g48FV2VXkWsvR55eZXiy+Te96oMl30PFtHyZOyPy3toOco8jVnNjVy6AI5D9J2FPkYk9o2HV+4K3BAkWuZjJUPJgQRlNMiRrSIEEQQT5HJYmjRNEduy7mEdpSfG2yFURdDEBF81JHiUHrvyp/XahQxobt+W5O469HvWzlYc9NLXlAPgvhlP8NoHZo8YEJFa904vMThudLAoQeMb+u1NdeZ+J+Ab/BGU1C2VqdNu1JL3qR6HLldy0HGRCp0i+IXrGQQL3YiFo9t7EuUNpZ7xgpeKkptUWS4gBlFYXKL4iUeKlqpLB4bOdjWaes5LfIJ1rO8wRUiDZrn+R5+wdvWDDGVy1IRxwIvM8jYWFPyBZ4YVfK2s6f2BFnBW7mSnpiBejzLQ05PJzzAAxE/yTKj6FUYPJ7npg51GQMmM63hJxQs8Aw3R/zkbD5QwUZo9GJ5D2/lqkjJsyh8fs6DdcvoLWNiDbAQIimigNO4lcncy1BZdWhSxQt8soyNrUEStYaajnDXs00xkjEl30Bj4o6nVoQNLATm0hsheZa38WUmcQ8Hy2pR40yDxJJdsTEcaJS6MxzHfALuG4UildUzoiiPKK5OknVc/Uj681brpJuSalsuisVuZiFEapFcRvR8DMvJ1CFYoXm93EA30s8SBiMGojFM4yY+2PK1TwQ0YcmmzdzCEg5ESJ7CMJUb+RDddZA8zUqIi4pZFJtYyJ0xFLGcyOe4lC45tStwXlN5E/0s5kBEXTOdR5FaS57m0SKrxhZzeSN93BnD5RxFPlgXLgs6T4ssZDH7I+oqH1qcayB5BXVaNedTGJxSUVzu466yFPn7OnBZ0HlapJyhZTmBG7m0FpJ36HZbNBeNlnBiR6XING7mA3RLEoTAuRbZxC0sZn+ZxflS15Kn8qLEB3ymxBFQj6g2hWIzi/CYGxH2UhhO5HNY7idTtHUUtOzH8fCK0ly0k/iRJSCI+KC65RYXFfmGXOyu6zyjqovNfAmfuRE0UFimciOWe2sheQo4wY/XHsUhu9eYx06ujkiXy0W0bkaxvEli9OmxtyQzLAAHJZF9JrVsQXCKavJGvaE9jto15N9zgBvYwTUcFrM434TibpeSd+gxukxVk7OYVlBbQpFhM2s4gwkRFLGcyGc5il+FTLZ47OYpDrbcOTgFeMxiSlEAW5HlpFT2rgV28iATC6qMKAxdzCg6Od787+hk/rZo1VZkOA2d2ic4k5NKJG8LL3JWjORNZT5v4eU8ydvDj6uXPJWw7M8/ckXRUX2D5ps8w7UROVoKy8n8c8Hv/obz2EZrJjnfEiuuOhVBBrgs4l1P5Eec0UIE0cAsZpVZetNkCvwjV0ZI3oN8g2sjNq0VlpNYVPC765jOFidLsz9a9yBbNMx13MJkLotJQDmU/2JLY8YtX7BN1aREs8JWWESheSv8Kidv3ZTUcTBo1rOQicxJJHnZeuRi5dYDVTT4bnbSRxA50PxX1A4FBlTdiGflDRW9jyjJ28VCDFdE5GgVS56qz4lCFZlwrRigPybo20ntBNxVjZVN1iSSZ1EMsJC7IoO+tZI8XV0pyQ0sZGlkAopAULulxWcjC2PyOproTLpBsYE+7hKKCKj3Qa0cRfbXSfJ09XucG+kXLSJoSBrjwgQmfoOrmgxrEaGIoP4JKBvpr5Oh5ZffzyyswmQKBmTRbKAPyxWMjagy4uZAkx1lFG72bU2qFc3WcRSmYqfeYEpq85qU36DSbWlTxbswsW/ZoNlEP7nzrsWtJNwepfPLdccqLgetw6b0hVokN9AxEaqpx0E8IXoUYxzGS3pSta8vfie1HoUGuioaX2/EfXsrmnFXqjcE0FPR348paQgdJXmbWIjiypJD2RrorXVVE4ABfseBou2aHjaUrA4bWMhQya6qYQxryaQe4KbIUax3Fhwd4iWmkKlaAAw9bEw9miwv4zOYYBSGHrZQSSuBF4oa9lh83mCwgntsLPkGlbdSSlpvxgKvJpS8jSzkIH9VUtRjDK84kLxR96jG01OkWC2a/eyLuEUvvRGWYpZdqZVdL+MiRjHorKyLZjI6VRWOqHdS+WeYRFciM8ai2cf+ipIjVYTJU0mHkHH0pjaxdlYgCWklTxE4kDxpgCcQxCkxdWiBGYyprFNRR1dV5x6tLnefVVN0HVd17h7czF1uGyx5+eZE4PFupshRQIGghHUGxauah8TMEggi9IcFHlGcxGqOktxCgSDcQNEj9Bjirz12cBTnFrdRbDgGU3RxFAjSl61UWHxe8FD8mstiUuwbOdBnmBBbObs9Vbqg+XJajvDw2Mle3kXQRDrEoplED34HCI8V87ZJlywFHJ5rSP0zpnB2E1FEAWM7pEW1Eno08Ykt3wv/+RjHcRbZptIisrIKGr1kKW/Ee/8uJ3BWU2kRoYeAxhcQZKQo3iOcwJlNpUUEgiYhSC6j7GFOaDJDSyBoCoLkIkfwnSYztASCJiHIcBmsRzleDC2BoJQgw4bW95jaMVrEyEadIDlBhg2th5naIVpEhbXwBIJEBDnkrrc/RQyKNbzJUR1FERf7S/XWug3U8jpGcAxzWIbfwh1wkonKi7yXAXRbz5OS3tpp31u2rgckGtoYXscm/So+zHK8puiIY2smwIfzK/43r+I1BUVsHVq/+6mzpBVddV3RVUVlXOpUOM4AWeZwN34TUETh1WjNyuDzEu9moCkootB1oIjASWXFnF1+FcsbTBELrOcOVI3ajWTp4gXe1XAtYoDv8p/otuli1+YEGdYicxtEkfzePV1cz0I8R6urLVq1s/i82DCK5Pd9eY0P8N81ftvW6ZeptyTU/Xl61DhPwJyGUMQWxNrG8hm+gufEPbSRFHmJ9zTE0DIFBaG28Le8UNO33Xr1Bxo5YqsTfb6rWFF3iqi8zlo7GUJxHV/Gd2Bo5d95XxhCzOLzC/6G9XWniM4ThO0o1oUUCZo4YKraPK/7kHzs0olWuEwDtIjKe/5/sQON5pN8GT+loWULnvDTkSdl8VnD37GhrhTJaziM4iks3QzwHtbULH4om6JJ5cMAq5N3du9iOZYMtg5XriB57spi+SDgh13qv4xlKO/nlV3ByF8aDLs5pUBkfOB0Xg2fWvvr0GgCDOs5PIzYwfH8ogZvO6j6veXfw9bxMg18XhbD5ckNARVDEVOxyFfyuwGW/2bCyClhFVIk64R4d5d4YT5wWgRFTI2XgQyWm0cyGzzgBF50ShFT9A1MVV8xn2KmLuKa9nmVSV7hkrWGyZXYyhodQREzyhBMwaodJFjj8u82hOWKvJSYQ1okU/KJzajikf+ysxzgjyOSbXzgTAYi51mbD5/79yam5FnbOYq8ELkgmSrJYcosbWbUbxOUjNlG3NE41HajPc8k+ubVSl4Gy4crdSc13ayoUIuUW7eiftsWDfJxugvaiCt0LEWSryNDWD4fE8XLGVrra6hFokYzp4ishwytrBOCFJsRByrUIqW/O1hitLldRIr/tb/EwDM1lbxVdFeadaABL6RI7RXsEJZX+f0SMT5EkWyVoxjC8jg96BiXNadFNtTF5zIMYVkSmrEUUeRE1oTjdfe8DJZFXMiOqueXwfIm5/OvdZKEDJZtnMftdZS89ZxaTYvCnBa5OzRSTA3d1wyWdZwemXGcM7T+JXx5piLxyJLF8jgTyoYPfeAM1mHJ1NBNNGQJsCwv0pIUGFrPYck4CRsMf7P/hw9cyBtVzC/3Zd7gAsDjG3WQhCyWzUwHurmrTpL3SozkJdYin2dwxNNPKpZBBdanxbKSU2MHmROmj/JGhaPI/d5tTBx1dfCBP2BleP+gBuTIrd77uQkvNvyqgd/jm5FWeeXksFj2cF2YnQBn85OK5heE93iGPx3pTvZJ9laxUNmKnvcjTg9HrPkC+2soebnn/YA/LN99LcnGzTl8NxxqLa7nmYtXVohzWuRUlvBmBffN8kP+OmF/Xw/w+Qdeqtks9/IgZ0cYV6UbiRez2sHzdnM/Z448zwN6+BS/qegea7mOnnBcOWP3LO5jd83e0ct8jO5wtDnJO5tvhaSsxfUiV+On6f+c39twBl/nlQTxgfXcyrX8mH2junGGHXyPDzE+kRDntMufsIiXR13BDBu4MySHl3C7LPf8yczmYXY4XSEDfsdtnBtzaC1qQerivdzPtiod4Sxr+QrnFD0v91/HcA1PsmfU++5lFddwdOQ9zuEr/NqxFtnJ41zFEUWSkHveedzGK6NqkZzkfZT/ZG+CIMQOHmE2kwqf9z/wHAwGBJp2rAAAAABJRU5ErkJggg==';
const PDF_DAY_MS = 300000, PDF_KEEP = 86400;
const PDF_COL = { gray: '#777777', brown: '#8A6244', orange: '#B85C00', yellow: '#8F6B00', green: '#0A7A4B', blue: '#0B6E8F', purple: '#6B3FB5', pink: '#B82E6B', red: '#C62828' };
const PDF_CSS = `@page{size:A4}*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;color:#333;font:400 10.5pt/1.6 'IBM Plex Sans','IBM Plex Sans Arabic',Inter,Arial,'Noto Sans Arabic',sans-serif;overflow-wrap:break-word}
.hd{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:5mm;border-bottom:1.5pt solid #191919}.hd img{height:19mm;display:block}
.mt{text-align:right;font-size:8.5pt;line-height:1.6;color:#777;max-width:118mm}.mt .cn{color:#191919;font-weight:600;font-size:9pt}.mt .cl{line-height:1.5}.mt .cl span{white-space:nowrap}.mt .cd{margin-top:1.2mm}.mt .cd b{margin:0 0 0 2.5mm}.mt b.cf{background:#C62828;border-color:#C62828;color:#fff;letter-spacing:.06em}.wm{position:fixed;left:0;right:0;top:0;height:257mm;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:9}.wm span{transform:rotate(-45deg);font-size:74pt;font-weight:700;letter-spacing:.08em;color:#C62828;opacity:.07;white-space:nowrap}.cfn{margin-top:9mm;padding-top:3mm;border-top:1pt solid #C62828;font-size:8.5pt;line-height:1.5;color:#777;break-inside:avoid}.cfn b{color:#C62828}.mt b{display:inline-block;color:#191919;border:.8pt solid #191919;padding:0 2mm;font-weight:600;margin-bottom:1mm}
h1.t{font-size:23pt;line-height:1.2;font-weight:700;color:#191919;margin:9mm 0 0}.sb{font-size:11.5pt;color:#777;margin:1.5mm 0 0}.pf{font-size:9pt;color:#777;margin:3mm 0 0}.pf b{color:#191919;font-weight:600}.bd{margin-top:8mm}
h1,h2,h3,h4{color:#191919;break-after:avoid;break-inside:avoid}h2{font-size:15pt;line-height:1.3;margin:8mm 0 2mm}h3{font-size:12.5pt;line-height:1.35;margin:6mm 0 1.5mm}h4{font-size:10.5pt;margin:4.5mm 0 1mm}
p{margin:0 0 2.6mm;orphans:3;widows:3}.kp{break-after:avoid}.li{display:flex;gap:2.4mm;margin:0 0 1.5mm;break-inside:avoid}.li>i{font-style:normal;flex:none;min-width:4mm;color:#191919;font-weight:600}.li>div{flex:1;min-width:0}
.bx{direction:ltr;text-align:left;flex:none;width:3.4mm;height:3.4mm;border:.9pt solid #191919;margin-top:1.25mm}.bx.on{background:#191919}.bx.on::after{content:'';display:block;width:1mm;height:1.9mm;border:solid #fff;border-width:0 .9pt .9pt 0;transform:translate(.75mm,.05mm) rotate(45deg)}
blockquote{margin:3mm 0;padding-inline-start:4mm;border-inline-start:2pt solid #191919;color:#555;break-inside:avoid}
.co{display:flex;gap:3mm;background:#F4F4F4;padding:3mm 4mm;margin:3mm 0;break-inside:avoid}.co>i{font-style:normal;flex:none}.tg{font-weight:600;color:#191919;margin:3mm 0 1.5mm;break-after:avoid}
pre{background:#F4F4F4;padding:3.5mm 4mm;font:9pt/1.5 'IBM Plex Mono','Courier New',monospace;white-space:pre-wrap;margin:3mm 0;direction:ltr;text-align:left}code{font:.92em 'IBM Plex Mono','Courier New',monospace;background:#F0F0F0;padding:0 1mm}
hr{border:0;border-top:.7pt solid #CFCFCF;margin:5mm 0}.br{break-after:page;height:0}
table{width:100%;border-collapse:collapse;margin:3mm 0 5mm;font-size:9.3pt;line-height:1.45}thead{display:table-header-group}tr{break-inside:avoid}th,td{border-bottom:.6pt solid #D9D9D9;padding:1.9mm 2.4mm;text-align:start;vertical-align:top}th{background:#191919;color:#fff;font-weight:600;border:0}th *{color:#fff!important}table[dir=rtl] th,table[dir=rtl] td{text-align:right}
a{color:#0B6E8F;text-decoration:underline;text-underline-offset:1.5pt}.tk{font-weight:600;color:#191919}.mn{color:#0A7A4B;font-weight:600;white-space:nowrap}.dt{white-space:nowrap}.at{border:.7pt solid #D9D9D9;padding:2mm 3mm;margin:2mm 0;break-inside:avoid}
figure{margin:4mm 0;break-inside:avoid}figure img{max-width:100%;max-height:85mm;display:block}figure.gf{margin:4mm 0 5mm}.gt{font-size:9.3pt;font-weight:600;color:#191919;margin:0 0 1.5mm}svg.g{display:block;font-family:'IBM Plex Sans','IBM Plex Sans Arabic',Arial,sans-serif}.two{display:grid;grid-template-columns:1fr 1fr;gap:4mm 6mm}.two>div{break-inside:avoid}.lg{display:flex;flex-wrap:wrap;gap:1mm 5mm;font-size:8.5pt;line-height:1.4;color:#555;margin:2mm 0 0}.lg span{white-space:nowrap}.lg i{display:inline-block;width:3mm;height:3mm;margin-inline-end:1.5mm;vertical-align:-.3mm}
.pt{height:7.4mm;width:7.4mm;vertical-align:-.9mm;margin-inline-end:3mm}img.ic{image-rendering:pixelated}.ci{display:flex;align-items:flex-start}.ci .ic{flex:none;margin-top:.5mm}.ci .fl{flex:none;margin-top:.7mm}table:not([dir=rtl]) td{text-align:left}table:not([dir=rtl]) .ci{direction:ltr}
.ic{width:3.7mm;height:3.7mm;vertical-align:-.75mm;margin-inline-end:1.5mm}.fl{width:4.6mm;height:3.45mm;object-fit:cover;vertical-align:-.45mm;margin-inline-end:1.7mm;outline:.3pt solid #0002}
figcaption{font-size:8.5pt;color:#777;margin-top:1mm}`;
const pdfUrl = u => { u = String(u || '').replace(/&amp;/g, '&').trim(); return /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : ''; };
const pdfPlain = h => dbText(h);
// saved page text -> safe print text: only known marks stay, everything else on the site's page (buttons, icons, boxes) becomes its words
function pdfInline(h, names) {
  h = String(h == null ? '' : h);
  for (let i = 0; i < 200; i++) {   // date and money boxes: what the person typed
    const m = /<span\b[^>]*\bdata-w="([^"]*)"[^>]*>/.exec(h); if (!m) break;
    const p = m.index + m[0].length, re = /<(\/?)span\b[^>]*>/g; let d = 1, x; re.lastIndex = p;
    while (d && (x = re.exec(h))) d += x[1] ? -1 : 1;
    const w = m[1]; h = h.slice(0, m.index) + (/\b(SAR|USD|EUR|GBP|AED)\b|[$€£\u20C1]|ريال/i.test(w) ? '\u0001m' : '\u0001d') + w + '\u0001/' + h.slice(d ? p : re.lastIndex);
  }
  h = h.replace(/<span\b[^>]*\bdata-tk="([^"]*)"[^>]*>(?:<i\b[^>]*>\s*<\/i>)?([\s\S]*?)<\/span>/g, (m, id, t) => '\u0001t' + (escH((names || {})[id] || '') || t.replace(/<[^>]+>/g, '')) + '\u0001/');
  h = h.replace(/(<span\b[^>]*\b(?:class="mention"|data-m=)[^>]*>)\s*@/g, '$1');
  const st = [];
  h = h.replace(/<(\/?)([a-z0-9]+)\b([^>]*)>/gi, (m, end, tag, at) => {
    tag = tag.toLowerCase(); if (tag === 'br') return '<br>'; if (tag === 'div' || tag === 'p') return end ? '<br>' : '';
    const T = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', del: 's', strike: 's', code: 'code', a: 'a', span: 'span' }[tag]; if (!T) return '';
    if (end) { for (let k = st.length - 1; k >= 0; k--) if (st[k].T === T) { const o = st.splice(k).reverse(); return o.map(x => x.o ? '</' + x.T + '>' : '').join(''); } return ''; }
    let o = '';
    if (T === 'a') { const u = pdfUrl((/\bhref="([^"]*)"/.exec(at) || [])[1]); if (u) o = '<a href="' + escH(u) + '">'; }
    else if (T === 'span') { const c = (/\bdata-c="([a-z_]+)"/.exec(at) || [])[1] || '', k = c.replace('_background', ''); if (PDF_COL[k]) o = c === k ? '<span style="color:' + PDF_COL[k] + '">' : '<span style="background:' + PDF_COL[k] + '26;padding:0 .6mm">'; }
    else o = '<' + T + '>';
    st.push({ T, o }); return o;
  }).replace(/<(?!\/?(?:b|i|u|s|code|a|span|br)\b)/g, '&lt;');
  h += st.reverse().map(x => x.o ? '</' + x.T + '>' : '').join('');
  return h.replace(/\u0001m/g, '<span class="mn">').replace(/\u0001d/g, '<span class="dt">').replace(/\u0001t/g, '<span class="tk">').replace(/\u0001\//g, '</span>').replace(/(?:<br>)+$/, '');
}
// ---------- small pictures on paper: a flag for a country, an icon for a known number ----------
const PI_SVG = {"star":["#E5A800",1," <path d=\"M8.243 7.34l-6.38 .925l-.113 .023a1 1 0 0 0 -.44 1.684l4.622 4.499l-1.09 6.355l-.013 .11a1 1 0 0 0 1.464 .944l5.706 -3l5.693 3l.1 .046a1 1 0 0 0 1.352 -1.1l-1.091 -6.355l4.624 -4.5l.078 -.085a1 1 0 0 0 -.633 -1.62l-6.38 -.926l-2.852 -5.78a1 1 0 0 0 -1.794 0l-2.853 5.78z\" />"],"pad":["#7A4FD0",0," <path d=\"M12 5h3.5a5 5 0 0 1 0 10h-5.5l-4.015 4.227a2.3 2.3 0 0 1 -3.923 -2.035l1.634 -8.173a5 5 0 0 1 4.904 -4.019h3.4\" /> <path d=\"M14 15l4.07 4.284a2.3 2.3 0 0 0 3.925 -2.023l-1.6 -8.232\" /> <path d=\"M8 9v2\" /> <path d=\"M7 10h2\" /> <path d=\"M14 10h2\" />"],"clock":["#0B8FB5",1," <path d=\"M17 3.34a10 10 0 1 1 -14.995 8.984l-.005 -.324l.005 -.324a10 10 0 0 1 14.995 -8.336zm-5 2.66a1 1 0 0 0 -.993 .883l-.007 .117v5l.009 .131a1 1 0 0 0 .197 .477l.087 .1l3 3l.094 .082a1 1 0 0 0 1.226 0l.094 -.083l.083 -.094a1 1 0 0 0 0 -1.226l-.083 -.094l-2.707 -2.708v-4.585l-.007 -.117a1 1 0 0 0 -.993 -.883z\" />"],"coin":["#0A9B5C",1," <path d=\"M17 3.34a10 10 0 1 1 -15 8.66l.005 -.324a10 10 0 0 1 14.995 -8.336zm-5 2.66a1 1 0 0 0 -1 1a3 3 0 1 0 0 6v2a1.024 1.024 0 0 1 -.866 -.398l-.068 -.101a1 1 0 0 0 -1.732 .998a3 3 0 0 0 2.505 1.5h.161a1 1 0 0 0 .883 .994l.117 .007a1 1 0 0 0 1 -1l.176 -.005a3 3 0 0 0 -.176 -5.995v-2c.358 -.012 .671 .14 .866 .398l.068 .101a1 1 0 0 0 1.732 -.998a3 3 0 0 0 -2.505 -1.501h-.161a1 1 0 0 0 -1 -1zm1 7a1 1 0 0 1 0 2v-2zm-2 -4v2a1 1 0 0 1 0 -2z\" />"],"cash":["#0A9B5C",0," <path d=\"M7 15h-3a1 1 0 0 1 -1 -1v-8a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v3\" /> <path d=\"M7 10a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -8\" /> <path d=\"M12 14a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" />"],"bag":["#0A9B5C",0," <path d=\"M9.5 3h5a1.5 1.5 0 0 1 1.5 1.5a3.5 3.5 0 0 1 -3.5 3.5h-1a3.5 3.5 0 0 1 -3.5 -3.5a1.5 1.5 0 0 1 1.5 -1.5\" /> <path d=\"M4 17v-1a8 8 0 1 1 16 0v1a4 4 0 0 1 -4 4h-8a4 4 0 0 1 -4 -4\" />"],"bill":["#D32F2F",0," <path d=\"M5 21v-16a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v16l-3 -2l-2 2l-2 -2l-2 2l-2 -2l-3 2m4 -14h6m-6 4h6m-2 4h2\" />"],"disc":["#5865F2",1," <path d=\"M14.983 3l.123 .006c2.014 .214 3.527 .672 4.966 1.673a1 1 0 0 1 .371 .488c1.876 5.315 2.373 9.987 1.451 12.28c-1.003 2.005 -2.606 3.553 -4.394 3.553c-.732 0 -1.693 -.968 -2.328 -2.045a21.512 21.512 0 0 0 2.103 -.493a1 1 0 1 0 -.55 -1.924c-3.32 .95 -6.13 .95 -9.45 0a1 1 0 0 0 -.55 1.924c.717 .204 1.416 .37 2.103 .494c-.635 1.075 -1.596 2.044 -2.328 2.044c-1.788 0 -3.391 -1.548 -4.428 -3.629c-.888 -2.217 -.39 -6.89 1.485 -12.204a1 1 0 0 1 .371 -.488c1.439 -1.001 2.952 -1.459 4.966 -1.673a1 1 0 0 1 .935 .435l.063 .107l.651 1.285l.137 -.016a12.97 12.97 0 0 1 2.643 0l.134 .016l.65 -1.284a1 1 0 0 1 .754 -.54l.122 -.009zm-5.983 7a2 2 0 0 0 -1.977 1.697l-.018 .154l-.005 .149l.005 .15a2 2 0 1 0 1.995 -2.15zm6 0a2 2 0 0 0 -1.977 1.697l-.018 .154l-.005 .149l.005 .15a2 2 0 1 0 1.995 -2.15z\" />"],"horn":["#D13C7C",0," <path d=\"M18 8a3 3 0 0 1 0 6\" /> <path d=\"M10 8v11a1 1 0 0 1 -1 1h-1a1 1 0 0 1 -1 -1v-5\" /> <path d=\"M12 8l4.524 -3.77a.9 .9 0 0 1 1.476 .692v12.156a.9 .9 0 0 1 -1.476 .692l-4.524 -3.77h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h8\" />"],"back":["#0B8FB5",0," <path d=\"M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3\" /> <path d=\"M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3\" />"],"group":["#D13C7C",0," <path d=\"M10 13a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" /> <path d=\"M8 21v-1a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v1\" /> <path d=\"M15 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" /> <path d=\"M17 10h2a2 2 0 0 1 2 2v1\" /> <path d=\"M5 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" /> <path d=\"M3 13v-1a2 2 0 0 1 2 -2h2\" />"],"steam":["#1B2838",1," <path d=\"M16.5 4a5.5 5.5 0 1 1 -.309 10.992l-.078 -.007l-3.646 2.524l-.011 .094c-.267 1.775 -1.707 3.18 -3.571 3.38l-.209 .017h-.176a4 4 0 0 1 -3.756 -2.623l-.016 -.048l-2.122 -.91a1 1 0 0 1 -.599 -.8l-.007 -.119v-3.5a1 1 0 0 1 1.447 -.894l2.964 1.481l.174 -.1a4 4 0 0 1 2.15 -.482l.166 .014l2.126 -2.977l-.01 -.098a5.5 5.5 0 0 1 1.092 -3.758l.169 -.212a5.5 5.5 0 0 1 4.222 -1.974m0 3.5a2 2 0 1 0 0 4a2 2 0 0 0 0 -4\" />"],"bug":["#D32F2F",0," <path d=\"M9 9v-1a3 3 0 0 1 6 0v1\" /> <path d=\"M8 9h8a6 6 0 0 1 1 3v3a5 5 0 0 1 -10 0v-3a6 6 0 0 1 1 -3\" /> <path d=\"M3 13l4 0\" /> <path d=\"M17 13l4 0\" /> <path d=\"M12 20l0 -6\" /> <path d=\"M4 19l3.35 -2\" /> <path d=\"M20 19l-3.35 -2\" /> <path d=\"M4 7l3.75 2.4\" /> <path d=\"M20 7l-3.75 2.4\" />"],"play":["#0A9B5C",1," <path d=\"M6 4v16a1 1 0 0 0 1.524 .852l13 -8a1 1 0 0 0 0 -1.704l-13 -8a1 1 0 0 0 -1.524 .852z\" />"],"trend":["#0A9B5C",0," <path d=\"M3 17l6 -6l4 4l8 -8\" /> <path d=\"M14 7l7 0l0 7\" />"],"target":["#D32F2F",0," <path d=\"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\" /> <path d=\"M7 12a5 5 0 1 0 10 0a5 5 0 1 0 -10 0\" /> <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" />"],"down":["#0B8FB5",0," <path d=\"M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2\" /> <path d=\"M7 11l5 5l5 -5\" /> <path d=\"M12 4l0 12\" />"],"eye":["#0B8FB5",0," <path d=\"M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" /> <path d=\"M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6\" />"],"cart":["#0A9B5C",0," <path d=\"M4 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\" /> <path d=\"M15 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\" /> <path d=\"M17 17h-11v-14h-2\" /> <path d=\"M6 5l14 1l-1 7h-13\" />"],"heart":["#D13C7C",1," <path d=\"M6.979 3.074a6 6 0 0 1 4.988 1.425l.037 .033l.034 -.03a6 6 0 0 1 4.733 -1.44l.246 .036a6 6 0 0 1 3.364 10.008l-.18 .185l-.048 .041l-7.45 7.379a1 1 0 0 1 -1.313 .082l-.094 -.082l-7.493 -7.422a6 6 0 0 1 3.176 -10.215z\" />"],"world":["#0B8FB5",0," <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\" /> <path d=\"M3.6 9h16.8\" /> <path d=\"M3.6 15h16.8\" /> <path d=\"M11.5 3a17 17 0 0 0 0 18\" /> <path d=\"M12.5 3a17 17 0 0 1 0 18\" />"]};
const PI_WORD = [[/wish ?list|review|rating|قائمة الأمنيات|تقييم/i, 'star'], [/play ?time|hours?|minutes|وقت/i, 'clock'], [/discord|ديسكورد/i, 'disc'], [/steam|ستيم/i, 'steam'], [/player|gamer|لاعب/i, 'pad'], [/burn|spen[dt]|cost|expens|مصروف|تكلف/i, 'bill'], [/invest|seed|fund|استثمار|تمويل/i, 'bag'], [/revenue|income|sales|earning|إيراد|مبيعات/i, 'cash'], [/cash|runway|money|budget|نقد|ميزانية/i, 'coin'], [/marketing|campaign|wave|تسويق/i, 'horn'], [/return|come back|retention/i, 'back'], [/participa|take part|members?|followers?|subscribers?|communit|أعضاء|متابع/i, 'group'], [/bug|crash/i, 'bug'], [/playable|alpha|beta|build/i, 'play'], [/download|install/i, 'down'], [/views?|impression/i, 'eye'], [/order|purchase/i, 'cart'], [/likes?/i, 'heart'], [/visit|traffic|countr/i, 'world'], [/profit|growth/i, 'trend'], [/target|goal/i, 'target']];
const PI_LAND = "South Georgia and the South Sandwich Islands|gs;جورجيا الجنوبية وجزر ساندويتش الجنوبية|gs;سانت هيلينا وأسينشين وتريستان دا كونا|sh;United States Minor Outlying Islands|um;Heard Island and McDonald Islands|hm;Democratic Republic of the Congo|cd;Lao People's Democratic Republic|la;Saint Vincent and the Grenadines|vc;Bonaire, Sint Eustatius and Saba|bq;Micronesia, Federated States of|fm;The Republic of North Macedonia|mk;British Indian Ocean Territory|io;أراض فرنسية جنوبية وأنتارتيكية|tf;Holy See (Vatican City State)|va;إقليم المحيط الهندي البريطاني|io;Netherlands (Kingdom of the)|nl;Falkland Islands (Malvinas)|fk;French Southern Territories|tf;United Republic of Tanzania|tz;جمهورية الكونغو الديمقراطية|cd;سانت مارتن (الجزء الهولندي)|sx;People's Republic of China|cn;Saint Martin (French part)|mf;سانت مارتن (الجزء الفرنسي)|mf;Saint Pierre and Miquelon|pm;Taiwan, Province of China|tw;Sint Maarten (Dutch part)|sx;جزيرة هيرد وجزر ماكدونالد|hm;ولايات ميكرونيسيا المتحدة|fm;الجزر الكاريبية الهولندية|bq;Central African Republic|cf;Islamic Republic of Iran|ir;Northern Mariana Islands|mp;Turks and Caicos Islands|tc;United States of America|us;الإمارات العربية المتحدة|ae;المملكة العربية السعودية|sa;Cocos (Keeling) Islands|cc;Virgin Islands, British|vg;القارة القطبية الجنوبية|aq;سانت فينسنت والغرينادين|vc;Bosnia and Herzegovina|ba;Republic of The Gambia|gm;Svalbard and Jan Mayen|sj;جمهورية أفريقيا الوسطى|cf;جزر العذراء البريطانية|vg;Republic of the Congo|cg;Saint Kitts and Nevis|kn;Sao Tome and Principe|st;جزر العذراء الأمريكية|vi;Moldova, Republic of|md;Syrian Arab Republic|sy;United Arab Emirates|ae;Virgin Islands, U.S.|vi;جزر ماريانا الشمالية|mp;جزر الولايات المتحدة|um;Antigua and Barbuda|ag;Trinidad and Tobago|tt;جمهورية الدومينيكان|do;بابوا غينيا الجديدة|pg;Dominican Republic|do;Korea, Republic of|kr;State of Palestine|ps;Russian Federation|ru;سفالبارد ويان ماين|sj;Brunei Darussalam|bn;Equatorial Guinea|gq;Republic of Korea|kr;Wallis and Futuna|wf;جزيرة عيد الميلاد|cx;بولينزيا الفرنسية|pf;كاليدونيا الجديدة|nc;ساو تومي وبرينسيب|st;جزر توركس وكايكوس|tc;Christmas Island|cx;French Polynesia|pf;Marshall Islands|mh;Papua New Guinea|pg;Pitcairn Islands|pn;Saint Barthélemy|bl;أنتيغوا وباربودا|ag;غينيا الاستوائية|gq;مقدونيا الشمالية|mk;سانت كيتس ونيفيس|kn;سان بيير وميكلون|pm;ترينيداد وتوباغو|tt;الولايات المتحدة|us;The Netherlands|nl;North Macedonia|mk;Solomon Islands|sb;ساموا الأمريكية|as;البوسنة والهرسك|ba;جمهورية الكونغو|cg;غويانا الفرنسية|gf;المملكة المتحدة|gb;الصحراء الغربية|eh;American Samoa|as;Cayman Islands|ky;Czech Republic|cz;Norfolk Island|nf;United Kingdom|gb;Western Sahara|eh;جمهورية التشيك|cz;كوريا الشمالية|kp;كوريا الجنوبية|kr;Bouvet Island|bv;Cote d'Ivoire|ci;Côte d'Ivoire|ci;Faroe Islands|fo;French Guiana|gf;Guinea-Bissau|gw;Liechtenstein|li;New Caledonia|nc;Great Britain|gb;United States|us;Åland Islands|ax;Aland Islands|ax;روسيا البيضاء|by;جزيرة نورفولك|nf;تيمور الشرقية|tl;Burkina Faso|bf;Cook Islands|ck;Saint Helena|sh;Saudi Arabia|sa;Sierra Leone|sl;South Africa|za;Turkmenistan|tm;بوركينا فاسو|bf;الرأس الأخضر|cv;جزر المالديف|mv;جنوب أفريقيا|za;والس وفوتونا|wf;الجبل الأسود|me;سان بارتيلمي|bl;جنوب السودان|ss;Afghanistan|af;Ivory Coast|ci;El Salvador|sv;North Korea|kp;South Korea|kr;Netherlands|nl;New Zealand|nz;Philippines|ph;Puerto Rico|pr;Saint Lucia|lc;Switzerland|ch;Timor-Leste|tl;Isle of Man|im;South Sudan|ss;جزيرة بوفيه|bv;جزر فوكلاند|fk;غينيا بيساو|gw;جزر بيتكيرن|pn;Antarctica|aq;Azerbaijan|az;Bangladesh|bd;Cape Verde|cv;Costa Rica|cr;The Gambia|gm;Guadeloupe|gp;Kazakhstan|kz;Kyrgyzstan|kg;Luxembourg|lu;Madagascar|mg;Martinique|mq;Mauritania|mr;Montserrat|ms;Mozambique|mz;San Marino|sm;Seychelles|sc;Tajikistan|tj;Uzbekistan|uz;Montenegro|me;جزر كايمان|ky;ساحل العاج|ci;قيرغيزستان|kg;ليختنشتاين|li;جزر مارشال|mh;لا ريونيون|re;سانت لوسيا|lc;سان مارينو|sm;جزر سليمان|sb;تركمانستان|tm;الأوروغواي|uy;جزر أولاند|ax;Argentina|ar;Australia|au;Gibraltar|gi;Greenland|gl;Guatemala|gt;Hong Kong|hk;Indonesia|id;Lithuania|lt;Mauritius|mu;Nicaragua|ni;Palestine|ps;Singapore|sg;Sri Lanka|lk;Venezuela|ve;أفغانستان|af;الأرجنتين|ar;الكاميرون|cm;جزر كوكوس|cc;جزر القمر|km;كوستاريكا|cr;الإكوادور|ec;السلفادور|sv;غواتيمالا|gt;الفاتيكان|va;هونغ كونغ|hk;إندونيسيا|id;كازاخستان|kz;لوكسمبورغ|lu;موريتانيا|mr;نيوزيلندا|nz;نيكاراغوا|ni;بورتوريكو|pr;سوازيلاند|sz;طاجيكستان|tj;أوزبكستان|uz;جزيرة مان|im;اندونيسيا|id;Anguilla|ai;Barbados|bb;Botswana|bw;Bulgaria|bg;Cambodia|kh;Cameroon|cm;Colombia|co;Djibouti|dj;Dominica|dm;Ethiopia|et;Honduras|hn;Kiribati|ki;Malaysia|my;Maldives|mv;Mongolia|mn;Pakistan|pk;Paraguay|py;Pitcairn|pn;Portugal|pt;Slovakia|sk;Slovenia|si;Suriname|sr;Eswatini|sz;Tanzania|tz;Thailand|th;Zimbabwe|zw;Guernsey|gg;أستراليا|au;أذربيجان|az;بنغلاديش|bd;باربادوس|bb;بوتسوانا|bw;البرازيل|br;كولومبيا|co;الدنمارك|dk;دومينيكا|dm;جزر فارو|fo;جبل طارق|gi;جرينلاند|gl;كيريباتي|ki;ليتوانيا|lt;مارتينيك|mq;موريشيوس|mu;مونتسرات|ms;باراغواي|py;البرتغال|pt;السعودية|sa;سيراليون|sl;سنغافورة|sg;سلوفاكيا|sk;سلوفينيا|si;سريلانكا|lk;تانزانيا|tz;أوكرانيا|ua;زيمبابوي|zw;Emirates|ae;Scotland|gb-sct;الإمارات|ae;الامارات|ae;بريطانيا|gb;استراليا|au;Albania|al;Algeria|dz;Andorra|ad;Armenia|am;Austria|at;Bahamas|bs;Bahrain|bh;Belarus|by;Belgium|be;Bermuda|bm;Bolivia|bo;Burundi|bi;Comoros|km;Croatia|hr;Czechia|cz;Denmark|dk;Ecuador|ec;Eritrea|er;Estonia|ee;Finland|fi;Georgia|ge;Germany|de;Grenada|gd;Hungary|hu;Iceland|is;Ireland|ie;Jamaica|jm;Lebanon|lb;Lesotho|ls;Liberia|lr;Mayotte|yt;Morocco|ma;Myanmar|mm;Namibia|na;Nigeria|ng;Reunion|re;Romania|ro;Senegal|sn;Somalia|so;Tokelau|tk;Tunisia|tn;Türkiye|tr;Ukraine|ua;Uruguay|uy;Vanuatu|vu;Vietnam|vn;Curaçao|cw;ألبانيا|al;الجزائر|dz;أنغويلا|ai;أرمينيا|am;باهاماس|bs;البحرين|bh;بوليفيا|bo;بلغاريا|bg;بوروندي|bi;كمبوديا|kh;جزر كوك|ck;كرواتيا|hr;إريتريا|er;إستونيا|ee;إثيوبيا|et;الغابون|ga;ألمانيا|de;اليونان|gr;غرينادا|gd;غوادلوب|gp;هندوراس|hn;آيسلندا|is;أيرلندا|ie;إسرائيل|il;إيطاليا|it;جامايكا|jm;اليابان|jp;ليبيريا|lr;ماليزيا|my;المكسيك|mx;مولدوفا|md;منغوليا|mn;موزمبيق|mz;ناميبيا|na;نيجيريا|ng;النرويج|no;باكستان|pk;الفلبين|ph;رومانيا|ro;السنغال|sn;الصومال|so;إسبانيا|es;السودان|sd;سورينام|sr;تايلاند|th;توكيلاو|tk;فانواتو|vu;فنزويلا|ve;كوراساو|cw;Holland|nl;Britain|gb;England|gb-eng;Moldova|md;المانيا|de;ايطاليا|it;اسبانيا|es;Angola|ao;Belize|bz;Bhutan|bt;Brazil|br;Canada|ca;Cyprus|cy;France|fr;Gambia|gm;Greece|gr;Guinea|gn;Guyana|gy;Israel|il;Jordan|jo;Kuwait|kw;Latvia|lv;Malawi|mw;Mexico|mx;Monaco|mc;Norway|no;Panama|pa;Poland|pl;Russia|ru;Rwanda|rw;Sweden|se;Taiwan|tw;Turkey|tr;Tuvalu|tv;Uganda|ug;U.S.A.|us;Zambia|zm;Jersey|je;Serbia|rs;Kosovo|xk;أندورا|ad;أنغولا|ao;النمسا|at;بلجيكا|be;برمودا|bm;بروناي|bn;جيبوتي|dj;فنلندا|fi;غامبيا|gm;جورجيا|ge;العراق|iq;الأردن|jo;الكويت|kw;لاتفيا|lv;ليسوتو|ls;مدغشقر|mg;مالاوي|mw;موناكو|mc;المغرب|ma;هولندا|nl;النيجر|ne;فلسطين|ps;بولندا|pl;رواندا|rw;السويد|se;سويسرا|ch;تايوان|tw;توفالو|tv;أوغندا|ug;فيتنام|vn;زامبيا|zm;غيرنزي|gg;كوسوفو|xk;أمريكا|us;امريكا|us;الاردن|jo;Aruba|aw;Benin|bj;Chile|cl;China|cn;Congo|cg;Egypt|eg;Gabon|ga;Ghana|gh;Haiti|ht;India|in;Italy|it;Japan|jp;Kenya|ke;Libya|ly;Macao|mo;Malta|mt;Nauru|nr;Nepal|np;Niger|ne;Palau|pw;Qatar|qa;Samoa|ws;Spain|es;Sudan|sd;Tonga|to;Yemen|ye;أروبا|aw;بوتان|bt;تشيلي|cl;الصين|cn;فرنسا|fr;غينيا|gn;غيانا|gy;هايتي|ht;المجر|hu;الهند|in;إيران|ir;كينيا|ke;لبنان|lb;ليبيا|ly;ماكاو|mo;مالطا|mt;مايوت|yt;بورما|mm;ناورو|nr;نيبال|np;نييوي|nu;بالاو|pw;روسيا|ru;ساموا|ws;سوريا|sy;تونغا|to;تركيا|tr;اليمن|ye;جيرزي|je;صربيا|rs;Saudi|sa;Korea|kr;Syria|sy;Wales|gb-wls;Macau|mo;عُمان|om;ايران|ir;كوريا|kr;Chad|td;Cuba|cu;Fiji|fj;Guam|gu;Iran|ir;Iraq|iq;Mali|ml;Niue|nu;Oman|om;Peru|pe;Togo|tg;بليز|bz;بنين|bj;كندا|ca;تشاد|td;كوبا|cu;قبرص|cy;فيجي|fj;غانا|gh;غوام|gu;لاوس|la;مالي|ml;عمان|om;بنما|pa;بيرو|pe;سيشل|sc;توغو|tg;تونس|tn;Laos|la;UAE|ae;USA|us;مصر|eg;قطر|qa;KSA|sa;UK|gb";
let PI_ON = false;   // the clean document has no small pictures; icons=true turns them on
let PI_MAP = null; const piLand = s => { if (!PI_ON) return ''; if (!PI_MAP) PI_MAP = new Map(PI_LAND.split(';').map(x => x.split('|')).map(x => [String(x[0]).toLowerCase(), x[1]])); return PI_MAP.get(String(s || '').trim().toLowerCase()) || ''; };
const piLands = L => { const C = L.map(piLand); return C.filter(Boolean).length >= Math.max(1, L.length * .6) ? C : L.map(() => ''); };   // flags only where the list really is about countries (Jordan can be a person)
const piFlag = c => 'https://cdn.jsdelivr.net/npm/flag-icons@7.10.0/flags/4x3/' + c + '.svg', piKey = s => (PI_WORD.find(x => x[0].test(String(s || ''))) || [])[1] || '';
const piSvg = (k, a) => { const q = PI_ON && PI_SVG[k]; return q ? `<svg ${a} viewBox="0 0 24 24" fill="${q[1] ? q[0] : 'none'}" stroke="${q[1] ? 'none' : q[0]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${q[2]}</svg>` : ''; };
const PI_LOGO = [["steam(?:works|db)?","#1B2838",1,"<path d=\"M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z\"/>"],["playstation|ps5|ps4|sony","#0070D1",1,"<path d=\"M8.984 2.596v17.547l3.915 1.261V6.688c0-.69.304-1.151.794-.991.636.18.76.814.76 1.505v5.875c2.441 1.193 4.362-.002 4.362-3.152 0-3.237-1.126-4.675-4.438-5.827-1.307-.448-3.728-1.186-5.39-1.502zm4.656 16.241l6.296-2.275c.715-.258.826-.625.246-.818-.586-.192-1.637-.139-2.357.123l-4.205 1.5V14.98l.24-.085s1.201-.42 2.913-.615c1.696-.18 3.785.03 5.437.661 1.848.601 2.04 1.472 1.576 2.072-.465.6-1.622 1.036-1.622 1.036l-8.544 3.107V18.86zM1.807 18.6c-1.9-.545-2.214-1.668-1.352-2.32.801-.586 2.16-1.052 2.16-1.052l5.615-2.013v2.313L4.205 17c-.705.271-.825.632-.239.826.586.195 1.637.15 2.343-.12L8.247 17v2.074c-.12.03-.256.044-.39.073-1.939.331-3.996.196-6.038-.479z\"/>"],["epic(?: games)?","#313131",1,"<path d=\"M3.537 0C2.165 0 1.66.506 1.66 1.879V18.44a4.262 4.262 0 00.02.433c.031.3.037.59.316.92.027.033.311.245.311.245.153.075.258.13.43.2l8.335 3.491c.433.199.614.276.928.27h.002c.314.006.495-.071.928-.27l8.335-3.492c.172-.07.277-.124.43-.2 0 0 .284-.211.311-.243.28-.33.285-.621.316-.92a4.261 4.261 0 00.02-.434V1.879c0-1.373-.506-1.88-1.878-1.88zm13.366 3.11h.68c1.138 0 1.688.553 1.688 1.696v1.88h-1.374v-1.8c0-.369-.17-.54-.523-.54h-.235c-.367 0-.537.17-.537.539v5.81c0 .369.17.54.537.54h.262c.353 0 .523-.171.523-.54V8.619h1.373v2.143c0 1.144-.562 1.71-1.7 1.71h-.694c-1.138 0-1.7-.566-1.7-1.71V4.82c0-1.144.562-1.709 1.7-1.709zm-12.186.08h3.114v1.274H6.117v2.603h1.648v1.275H6.117v2.774h1.74v1.275h-3.14zm3.816 0h2.198c1.138 0 1.7.564 1.7 1.708v2.445c0 1.144-.562 1.71-1.7 1.71h-.799v3.338h-1.4zm4.53 0h1.4v9.201h-1.4zm-3.13 1.235v3.392h.575c.354 0 .523-.171.523-.54V4.965c0-.368-.17-.54-.523-.54zm-3.74 10.147a1.708 1.708 0 01.591.108 1.745 1.745 0 01.49.299l-.452.546a1.247 1.247 0 00-.308-.195.91.91 0 00-.363-.068.658.658 0 00-.28.06.703.703 0 00-.224.163.783.783 0 00-.151.243.799.799 0 00-.056.299v.008a.852.852 0 00.056.31.7.7 0 00.157.245.736.736 0 00.238.16.774.774 0 00.303.058.79.79 0 00.445-.116v-.339h-.548v-.565H7.37v1.255a2.019 2.019 0 01-.524.307 1.789 1.789 0 01-.683.123 1.642 1.642 0 01-.602-.107 1.46 1.46 0 01-.478-.3 1.371 1.371 0 01-.318-.455 1.438 1.438 0 01-.115-.58v-.008a1.426 1.426 0 01.113-.57 1.449 1.449 0 01.312-.46 1.418 1.418 0 01.474-.309 1.58 1.58 0 01.598-.111 1.708 1.708 0 01.045 0zm11.963.008a2.006 2.006 0 01.612.094 1.61 1.61 0 01.507.277l-.386.546a1.562 1.562 0 00-.39-.205 1.178 1.178 0 00-.388-.07.347.347 0 00-.208.052.154.154 0 00-.07.127v.008a.158.158 0 00.022.084.198.198 0 00.076.066.831.831 0 00.147.06c.062.02.14.04.236.061a3.389 3.389 0 01.43.122 1.292 1.292 0 01.328.17.678.678 0 01.207.24.739.739 0 01.071.337v.008a.865.865 0 01-.081.382.82.82 0 01-.229.285 1.032 1.032 0 01-.353.18 1.606 1.606 0 01-.46.061 2.16 2.16 0 01-.71-.116 1.718 1.718 0 01-.593-.346l.43-.514c.277.223.578.335.9.335a.457.457 0 00.236-.05.157.157 0 00.082-.142v-.008a.15.15 0 00-.02-.077.204.204 0 00-.073-.066.753.753 0 00-.143-.062 2.45 2.45 0 00-.233-.062 5.036 5.036 0 01-.413-.113 1.26 1.26 0 01-.331-.16.72.72 0 01-.222-.243.73.73 0 01-.082-.36v-.008a.863.863 0 01.074-.359.794.794 0 01.214-.283 1.007 1.007 0 01.34-.185 1.423 1.423 0 01.448-.066 2.006 2.006 0 01.025 0zm-9.358.025h.742l1.183 2.81h-.825l-.203-.499H8.623l-.198.498h-.81zm2.197.02h.814l.663 1.08.663-1.08h.814v2.79h-.766v-1.602l-.711 1.091h-.016l-.707-1.083v1.593h-.754zm3.469 0h2.235v.658h-1.473v.422h1.334v.61h-1.334v.442h1.493v.658h-2.255zm-5.3.897l-.315.793h.624zm-1.145 5.19h8.014l-4.09 1.348z\"/>"],["youtube","#FF0000",1,"<path d=\"M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z\"/>"],["tik ?tok","#000000",1,"<path d=\"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z\"/>"],["x|twitter","#000000",1,"<path d=\"M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z\"/>"],["instagram","#FF0069",1,"<path d=\"M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077\"/>"],["twitch","#9146FF",1,"<path d=\"M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z\"/>"],["facebook","#0866FF",1,"<path d=\"M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z\"/>"],["reddit","#FF4500",1,"<path d=\"M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z\"/>"],["gmail","#EA4335",1,"<path d=\"M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z\"/>"],["google drive|drive","#4285F4",1,"<path d=\"M12.01 1.485c-2.082 0-3.754.02-3.743.047.01.02 1.708 3.001 3.774 6.62l3.76 6.574h3.76c2.081 0 3.753-.02 3.742-.047-.005-.02-1.708-3.001-3.775-6.62l-3.76-6.574zm-4.76 1.73a789.828 789.861 0 0 0-3.63 6.319L0 15.868l1.89 3.298 1.885 3.297 3.62-6.335 3.618-6.33-1.88-3.287C8.1 4.704 7.255 3.22 7.25 3.214zm2.259 12.653-.203.348c-.114.198-.96 1.672-1.88 3.287a423.93 423.948 0 0 1-1.698 2.97c-.01.026 3.24.042 7.222.042h7.244l1.796-3.157c.992-1.734 1.85-3.23 1.906-3.323l.104-.167h-7.249z\"/>"],["google sheets?|sheets","#34A853",1,"<path d=\"M11.318 12.545H7.91v-1.909h3.41v1.91zM14.728 0v6h6l-6-6zm1.363 10.636h-3.41v1.91h3.41v-1.91zm0 3.273h-3.41v1.91h3.41v-1.91zM20.727 6.5v15.864c0 .904-.732 1.636-1.636 1.636H4.909a1.636 1.636 0 0 1-1.636-1.636V1.636C3.273.732 4.005 0 4.909 0h9.318v6.5h6.5zm-3.273 2.773H6.545v7.909h10.91v-7.91zm-6.136 4.636H7.91v1.91h3.41v-1.91z\"/>"],["google","#4285F4",1,"<path d=\"M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z\"/>"],["notion","#000000",1,"<path d=\"M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z\"/>"],["figma","#F24E1E",1,"<path d=\"M15.852 8.981h-4.588V0h4.588c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.491-4.49 4.491zM12.735 7.51h3.117c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-3.117V7.51zm0 1.471H8.148c-2.476 0-4.49-2.014-4.49-4.49S5.672 0 8.148 0h4.588v8.981zm-4.587-7.51c-1.665 0-3.019 1.355-3.019 3.019s1.354 3.02 3.019 3.02h3.117V1.471H8.148zm4.587 15.019H8.148c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h4.588v8.98zM8.148 8.981c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h3.117V8.981H8.148zM8.172 24c-2.489 0-4.515-2.014-4.515-4.49s2.014-4.49 4.49-4.49h4.588v4.441c0 2.503-2.047 4.539-4.563 4.539zm-.024-7.51a3.023 3.023 0 0 0-3.019 3.019c0 1.665 1.365 3.019 3.044 3.019 1.705 0 3.093-1.376 3.093-3.068v-2.97H8.148zm7.704 0h-.098c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h.098c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.49-4.49 4.49zm-.097-7.509c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h.098c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-.098z\"/>"],["github","#181717",1,"<path d=\"M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12\"/>"],["whats ?app","#25D366",1,"<path d=\"M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z\"/>"],["telegram","#26A5E4",1,"<path d=\"M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z\"/>"],["cloudflare","#F38020",1,"<path d=\"M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727\"/>"],["unity","#191919",1,"<path d=\"m12.9288 4.2939 3.7997 2.1929c.1366.077.1415.2905 0 .3675l-4.515 2.6076a.4192.4192 0 0 1-.4246 0L7.274 6.8543c-.139-.0745-.1415-.293 0-.3675l3.7972-2.193V0L1.3758 5.5977V16.793l3.7177-2.1456v-4.3858c-.0025-.1565.1813-.2682.318-.1838l4.5148 2.6076a.4252.4252 0 0 1 .2136.3676v5.2127c.0025.1565-.1813.2682-.3179.1838l-3.7996-2.1929-3.7178 2.1457L12 24l9.6954-5.5977-3.7178-2.1457-3.7996 2.1929c-.1341.082-.3229-.0248-.3179-.1838V13.053c0-.1565.087-.2956.2136-.3676l4.5149-2.6076c.134-.082.3228.0224.3179.1838v4.3858l3.7177 2.1456V5.5977L12.9288 0Z\"/>"],["unreal(?: engine)?","#0E1128",1,"<path d=\"M12 0a12 12 0 1012 12A12 12 0 0012 0zm0 23.52A11.52 11.52 0 1123.52 12 11.52 11.52 0 0112 23.52zm7.13-9.791c-.206.997-1.126 3.557-4.06 4.942l-1.179-1.325-1.988 2a7.338 7.338 0 01-5.804-2.978 2.859 2.859 0 00.65.123c.326.006.678-.114.678-.66v-5.394a.89.89 0 00-1.116-.89c-.92.212-1.656 2.509-1.656 2.509a7.304 7.304 0 012.528-5.597 7.408 7.408 0 013.73-1.721c-1.006.573-1.57 1.507-1.57 2.29 0 1.262.76 1.109.984.923v7.28a1.157 1.157 0 00.148.256 1.075 1.075 0 00.88.445c.76 0 1.747-.868 1.747-.868V9.172c0-.6-.452-1.324-.905-1.572 0 0 .838-.149 1.484.346a5.537 5.537 0 01.387-.425c1.508-1.48 2.929-1.902 4.112-2.112 0 0-2.151 1.69-2.151 3.96 0 1.687.043 5.801.043 5.801.799.771 1.986-.342 3.059-1.441Z\"/>"],["spotify","#1ED760",1,"<path d=\"M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z\"/>"],["paypal","#002991",1,"<path d=\"M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z\"/>"],["apple|mac(?:os)?|ios","#000000",1,"<path d=\"M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701\"/>"],["android","#3DDC84",1,"<path d=\"M18.4395 5.5586c-.675 1.1664-1.352 2.3318-2.0274 3.498-.0366-.0155-.0742-.0286-.1113-.043-1.8249-.6957-3.484-.8-4.42-.787-1.8551.0185-3.3544.4643-4.2597.8203-.084-.1494-1.7526-3.021-2.0215-3.4864a1.1451 1.1451 0 0 0-.1406-.1914c-.3312-.364-.9054-.4859-1.379-.203-.475.282-.7136.9361-.3886 1.5019 1.9466 3.3696-.0966-.2158 1.9473 3.3593.0172.031-.4946.2642-1.3926 1.0177C2.8987 12.176.452 14.772 0 18.9902h24c-.119-1.1108-.3686-2.099-.7461-3.0683-.7438-1.9118-1.8435-3.2928-2.7402-4.1836a12.1048 12.1048 0 0 0-2.1309-1.6875c.6594-1.122 1.312-2.2559 1.9649-3.3848.2077-.3615.1886-.7956-.0079-1.1191a1.1001 1.1001 0 0 0-.8515-.5332c-.5225-.0536-.9392.3128-1.0488.5449zm-.0391 8.461c.3944.5926.324 1.3306-.1563 1.6503-.4799.3197-1.188.0985-1.582-.4941-.3944-.5927-.324-1.3307.1563-1.6504.4727-.315 1.1812-.1086 1.582.4941zM7.207 13.5273c.4803.3197.5506 1.0577.1563 1.6504-.394.5926-1.1038.8138-1.584.4941-.48-.3197-.5503-1.0577-.1563-1.6504.4008-.6021 1.1087-.8106 1.584-.4941z\"/>"],["kick","#53FC19",1,"<path d=\"M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z\"/>"],["bluesky","#1185FE",1,"<path d=\"M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.37 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026\"/>"],["linkedin","#0A66C2",1,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M17 2a5 5 0 0 1 5 5v10a5 5 0 0 1 -5 5h-10a5 5 0 0 1 -5 -5v-10a5 5 0 0 1 5 -5zm-9 8a1 1 0 0 0 -1 1v5a1 1 0 0 0 2 0v-5a1 1 0 0 0 -1 -1m6 0a3 3 0 0 0 -1.168 .236l-.125 .057a1 1 0 0 0 -1.707 .707v5a1 1 0 0 0 2 0v-3a1 1 0 0 1 2 0v3a1 1 0 0 0 2 0v-3a3 3 0 0 0 -3 -3m-6 -3a1 1 0 0 0 -.993 .883l-.007 .127a1 1 0 0 0 1.993 .117l.007 -.127a1 1 0 0 0 -1 -1\" />"],["xbox","#107C10",0,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M6.5 5c7.72 2.266 10.037 7.597 12.5 12.5\" /> <path d=\"M17.5 5c-7.72 2.266 -10.037 7.597 -12.5 12.5\" />"],["nintendo(?: switch)?|switch","#E60012",0,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M10 20v-16h-3a4 4 0 0 0 -4 4v8a4 4 0 0 0 4 4h3\" /> <path d=\"M14 20v-16h3a4 4 0 0 1 4 4v8a4 4 0 0 1 -4 4h-3\" /> <path d=\"M16.5 15.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\" fill=\"currentColor\" /> <path d=\"M5.5 8.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\" fill=\"currentColor\" />"],["windows|pc","#0078D4",1,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M21 13v5c0 1.57 -1.248 2.832 -2.715 2.923l-.113 .003l-.042 .018a1 1 0 0 1 -.336 .056l-.118 -.008l-4.676 -.585v-7.407zm-10 0v7.157l-5.3 -.662c-1.514 -.151 -2.7 -1.383 -2.7 -2.895v-3.6zm0 -9.158v7.158h-8v-3.6c0 -1.454 1.096 -2.648 2.505 -2.87zm10 2.058v5.1h-8v-7.409l4.717 -.589c1.759 -.145 3.283 1.189 3.283 2.898\" />"],["slack","#4A154B",0,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M12 12v-6a2 2 0 0 1 4 0v6m0 -2a2 2 0 1 1 2 2h-6\" /> <path d=\"M12 12h6a2 2 0 0 1 0 4h-6m2 0a2 2 0 1 1 -2 2v-6\" /> <path d=\"M12 12v6a2 2 0 0 1 -4 0v-6m0 2a2 2 0 1 1 -2 -2h6\" /> <path d=\"M12 12h-6a2 2 0 0 1 0 -4h6m-2 0a2 2 0 1 1 2 -2v6\" />"],["discord","#5865F2",1,"<path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M14.983 3l.123 .006c2.014 .214 3.527 .672 4.966 1.673a1 1 0 0 1 .371 .488c1.876 5.315 2.373 9.987 1.451 12.28c-1.003 2.005 -2.606 3.553 -4.394 3.553c-.732 0 -1.693 -.968 -2.328 -2.045a21.512 21.512 0 0 0 2.103 -.493a1 1 0 1 0 -.55 -1.924c-3.32 .95 -6.13 .95 -9.45 0a1 1 0 0 0 -.55 1.924c.717 .204 1.416 .37 2.103 .494c-.635 1.075 -1.596 2.044 -2.328 2.044c-1.788 0 -3.391 -1.548 -4.428 -3.629c-.888 -2.217 -.39 -6.89 1.485 -12.204a1 1 0 0 1 .371 -.488c1.439 -1.001 2.952 -1.459 4.966 -1.673a1 1 0 0 1 .935 .435l.063 .107l.651 1.285l.137 -.016a12.97 12.97 0 0 1 2.643 0l.134 .016l.65 -1.284a1 1 0 0 1 .754 -.54l.122 -.009zm-5.983 7a2 2 0 0 0 -1.977 1.697l-.018 .154l-.005 .149l.005 .15a2 2 0 1 0 1.995 -2.15zm6 0a2 2 0 0 0 -1.977 1.697l-.018 .154l-.005 .149l.005 .15a2 2 0 1 0 1.995 -2.15z\" />"]].map(x => [new RegExp('^(?:' + x[0] + ')$', 'i'), x]), PI_PIL = {"funding":"iVBORw0KGgoAAAANSUhEUgAAAEYAAABGCAYAAABxLuKEAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAOdEVYdFNvZnR3YXJlAEZpZ21hnrGWYwAAANtJREFUeAHt2sEJwkAQQNFErMImbMOCLMMq7MgmbCMWYD4sGIiE9857+sxhlt35tjyXiS+niVXCBGGCMEGYIEwQJggThAnCBGGCMEGYIEw4jx58Xx/TEVxe96FzJiYIE4QJwgRhgjBBmCBMECbMHtzWDV8JtrbXFcOV4EfCBGGCMEGYIEwQJggThAmbb76jG+3oBroXExOECcIEYYIwQZggTBAmCBM2/wby7xvtKBMThAnCBGGCMEGYIEwQJggTfAMJJiYIE4QJwgRhgjBBmCBMECYIE4QJwgRhwgeFYBVKzSrpKwAAAABJRU5ErkJggg==","experiences":"iVBORw0KGgoAAAANSUhEUgAAAEYAAABGCAYAAABxLuKEAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAOdEVYdFNvZnR3YXJlAEZpZ21hnrGWYwAAANlJREFUeAHt20ENwkAQQNGWYAEdiEABStGCABQgogigP9nDHprmvXNPP5Nmstldt89jW/hzWdglTBAmCBOECcIEYYIwQZggTBAmCBOECcKE6zLZ/fldjuz9ug19Z2KCMEGYIEwQJggThAnCBGHC8OY7utGObpZHZ2KCMEGYIEw4zbHD7J++iQnCBGGCMEGYIEwQJggThAnTN1/HDicnTBAmCBPW2Y8s3HY4OWGCMEGYIEwQJggThAnChNXz4n0mJggThAnCBGGCMEGYIEwQJggThAnCBGGCMOEHs20XgW3vONsAAAAASUVORK5CYII=","brand":"iVBORw0KGgoAAAANSUhEUgAAAEYAAABGCAYAAABxLuKEAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAOdEVYdFNvZnR3YXJlAEZpZ21hnrGWYwAAAOhJREFUeAHt2tEJwjAUQNEqzuAaLuEKTuQ4TuMaLqED6IWAoYVyzne/Lo/wSHN4X+/vhS/HhZ+ECcIEYYIwQZggTBAmCBOECcIEYYIwQZhwGv3w8nose/A834a+MzFBmCBMECYIE4QJwgRhgjBhePMdNbpZzjZ7MzcxQZggTBAmTD98f1njymL2oW9igjBBmCBMECYIE4QJwgRhwiqb7xpXEaPbtR9ufxImCBOECdMP3728ijAxQZggTBAmCBOECcIEYYIwYXjz3eoVw1ZMTBAmCBOECcIEYYIwQZggTBAmCBOECcIEYcIHkxQTmbhrfskAAAAASUVORK5CYII=","infrastructure":"iVBORw0KGgoAAAANSUhEUgAAAEYAAABGCAYAAABxLuKEAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAOdEVYdFNvZnR3YXJlAEZpZ21hnrGWYwAAANhJREFUeAHt28EJwkAQQNGs2IRVWIYlWKPleLIEy4gFmA97WMjlvfNC4DMMgWTH47PvG38uG4eECcIEYYIwQZggTBAmCBOECcIEYYIwQZhwnT34fd63lW6v99S5s55rYoIwQZggTJhevqutXqqrmZggTBAmCBPGWR/cZpfv7JvqaiYmCBOECcIEYYIwQZggTBAmCBOECcIEYYIwQZggTBAmCBOECf52CCYmCBOECcIEYYIwQZggTBAmDNeLj5mYIEwQJggThAnCBGGCMEGYIEwQJggThAnChB89vhpRucdvPwAAAABJRU5ErkJggg=="};
const piLogo = s => { s = String(s || '').trim(); const q = PI_ON && s && s.length < 24 && PI_LOGO.find(x => x[0].test(s)); return q ? q[1] : null; }, piPil = s => PI_ON && PI_PIL[String(s || '').trim().toLowerCase()] || '';
const piMark = (q, a) => `<svg ${a} viewBox="0 0 24 24" fill="${q[2] ? q[1] : 'none'}" stroke="${q[2] ? 'none' : q[1]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${q[3]}</svg>`;
const piName = s => { const l = piLogo(s), p = piPil(s); return l ? piMark(l, 'class="ic"') : p ? '<img class="ic" src="data:image/png;base64,' + p + '" alt="">' : ''; };   // a name that is exactly an app, a platform or one of our pillars
const piAt = (s, x, y, z) => { const l = piLogo(s), p = piPil(s); return l ? piMark(l, `x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${z}" height="${z}"`) : p ? `<image href="data:image/png;base64,${p}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${z}" height="${z}"/>` : ''; };
const piIco = s => piSvg(piKey(s), 'class="ic"'), piImg = c => c ? `<img class="fl" src="${piFlag(c)}" alt="">` : '';
// ---------- graphs on paper: drawn here as vectors, sharp at any size, the same numbers and maths as the site ----------
const GC = ['#0B8FB5', '#C98A00', '#0A9B5C', '#7A4FD0', '#D13C7C', '#777777'], GL = ['#0A9B5C', '#7FA81E', '#D9A400', '#E0701A', '#D32F2F'];   // good to bad, step by step
let GN = 0; const gT = (x, y, s, o = {}) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${o.z || 11}" fill="${o.c || '#777'}"${o.b ? ' font-weight="600"' : ''} text-anchor="${o.a || 'start'}">${escH(s)}</text>`;
const gBox = (w, h, s) => `<svg class="g" viewBox="0 0 ${w} ${h}" width="100%" xmlns="http://www.w3.org/2000/svg">${s}</svg>`, gFig = (t, s) => `<figure class="gf">${t ? '<p class="gt">' + (piName(t) || piIco(t)) + escH(t) + '</p>' : ''}${s}</figure>`;
const gFade = (c, up = .34, dn = .03) => { const id = 'g' + (++GN); return [`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity="${up}"/><stop offset="1" stop-color="${c}" stop-opacity="${dn}"/></linearGradient></defs>`, `url(#${id})`]; };
const gNice = (lo, hi) => { if (hi === lo) hi = lo + (Math.abs(lo) || 1); const raw = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].find(k => k * p >= raw) * p, a = Math.floor(lo / s) * s, T = []; for (let v = a; v < hi + s * .999; v += s) T.push(+v.toFixed(6)); return T; };
const gLeg = L => '<p class="lg">' + L.map(x => `<span><i style="background:${x.c}"></i>${escH(x.n)}</span>`).join('') + '</p>';
const gW = s => [...String(s)].length * 5.9;
function gLines(S, o = {}) {   // S: [{n, c, p: [[x, y]], dash, fill, dots}], o: {w, h, xt: [[x, label]], goal: [[y, label]], unit}
  const w = o.w || 660, h = o.h || 230, all = S.flatMap(s => s.p), ys = all.map(p => p[1]).concat((o.goal || []).map(g => g[0])), xs = all.map(p => p[0]).concat((o.xt || []).map(q => q[0]));
  const T = gNice(Math.min(0, ...ys), Math.max(...ys)), y0 = T[0], y1 = T[T.length - 1], x0 = Math.min(...xs), x1 = Math.max(...xs), L = Math.max(...T.map(v => gW(dbFmt(v)))) + 12, R = 14, B = 24, U = 14, X = v => L + (x1 === x0 ? .5 : (v - x0) / (x1 - x0)) * (w - L - R), Y = v => U + (1 - (v - y0) / (y1 - y0)) * (h - U - B);
  let s = T.map(v => `<line x1="${L}" x2="${w - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${v === 0 ? '#999' : '#E4E4E4'}" stroke-width=".8"/>` + gT(L - 7, Y(v) + 4, dbFmt(v), { a: 'end' })).join(''), last = -1e9;
  (o.xt || []).forEach(([v, l]) => { const c = Math.max(L + gW(l) / 2, Math.min(w - R - gW(l) / 2, X(v))); if (c - gW(l) / 2 < last + 6) return; last = c + gW(l) / 2; s += gT(c, h - 6, l, { a: 'middle' }); });
  (o.goal || []).forEach(([v, l]) => { s += `<line x1="${L}" x2="${w - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#191919" stroke-width="1" stroke-dasharray="5 4"/>` + gT(L + 5, Y(v) - 4, l, { c: '#191919', b: 1, z: 10 }); });
  S.forEach(q => { const d = q.p.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(''); if (q.fill) { const [df, u] = gFade(q.c); s += df + `<path d="${d}L${X(q.p[q.p.length - 1][0]).toFixed(1)} ${Y(Math.max(0, y0)).toFixed(1)}L${X(q.p[0][0]).toFixed(1)} ${Y(Math.max(0, y0)).toFixed(1)}Z" fill="${u}"/>`; }
    s += `<path d="${d}" fill="none" stroke="${q.c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${q.dash ? ' stroke-dasharray="' + q.dash + '"' : ''}/>`; if (q.dots) s += q.p.map(p => `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="3" fill="#fff" stroke="${q.c}" stroke-width="1.8"/>`).join('');
    if (q.end) { const p = q.p[q.p.length - 1]; s += gT(Math.min(w - R, X(p[0]) + gW(q.end) / 2), Math.max(11, Y(p[1]) - 9), q.end, { a: 'end', b: 1, c: q.c }); } });
  return gBox(w, h, s);
}
function gBars(L, V, names, o = {}) {   // L: labels, V: one list of numbers per series
  const w = o.w || 660, h = o.h || 220, mn = Math.min(0, ...V.flat()), mx = Math.max(0, ...V.flat()), T = gNice(mn < 0 ? mn - (mx - mn) * .1 : 0, mx), y0 = T[0], y1 = T[T.length - 1], X0 = Math.max(...T.map(v => gW(dbFmt(v)))) + 12, U = 20, F = piLands(L), fl = F.some(Boolean) || L.some(l => piAt(l, 0, 0, 1)), B = fl ? 42 : 24, Y = v => U + (1 - (v - y0) / (y1 - y0)) * (h - U - B), gp = (w - X0 - 8) / L.length, bw = Math.min(64, gp * .72 / V.length), cut = Math.max(3, Math.floor(gp / 5.9));
  let s = T.map(v => `<line x1="${X0}" x2="${w - 8}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${v === 0 ? '#999' : '#E4E4E4'}" stroke-width=".8"/>` + gT(X0 - 7, Y(v) + 4, dbFmt(v), { a: 'end' })).join('');
  V.forEach((R, j) => { const c = o.c || GC[j % GC.length], [d, u] = gFade(c, .75, .28); s += d; R.forEach((v, i) => { const x = X0 + gp * (i + .5) - bw * V.length / 2 + j * bw, a = Y(Math.max(0, v)), b = Y(Math.min(0, v)); s += `<rect x="${(x + 1).toFixed(1)}" y="${a.toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${Math.max(.8, b - a).toFixed(1)}" fill="${u}" stroke="${c}" stroke-width="1"/>`; if (gW(dbFmt(v)) < gp / V.length + 4) s += gT(x + bw / 2, v < 0 ? b + 12 : a - 5, dbFmt(v), { a: 'middle', b: 1, c: '#191919' }); }); });
  const wide = Math.min(90, Math.max(...L.map(gW)) + 8), step = gp >= wide ? 1 : L.length > 8 ? Math.ceil(wide / gp) : 1; L.forEach((l, i) => { if (i % step) return; const q = String(l); if (F[i] && gp > 24) s += `<image href="${piFlag(F[i])}" x="${(X0 + gp * (i + .5) - 11).toFixed(1)}" y="${h - 36}" width="22" height="16.5" preserveAspectRatio="xMidYMid slice"/>`; else if (fl && gp > 24) s += piAt(l, X0 + gp * (i + .5) - 8.5, h - 37, 17); s += gT(X0 + gp * (i + .5), h - 6, q.length > cut * step ? q.slice(0, cut * step - 1) + '…' : q, { a: 'middle' }); });
  return gBox(w, h, s) + (V.length > 1 ? gLeg(names.map((n, j) => ({ n, c: GC[j % GC.length] }))) : '');
}
function gDonut(L, V) { const S = V.reduce((a, b) => a + b, 0); let a = -Math.PI / 2, s = ''; const P = (r, q) => (110 + r * Math.cos(q)).toFixed(2) + ' ' + (110 + r * Math.sin(q)).toFixed(2); V.forEach((v, i) => { if (!(v > 0)) return; const b = a + Math.min(.9995, v / S) * Math.PI * 2, f = b - a > Math.PI ? 1 : 0, c = GC[i % GC.length]; s += `<path d="M${P(98, a)}A98 98 0 ${f} 1 ${P(98, b)}L${P(60, b)}A60 60 0 ${f} 0 ${P(60, a)}Z" fill="${c}" fill-opacity="${i < 6 ? .62 : .35}" stroke="#fff" stroke-width="2"/>`; a = b; });
  s += gT(110, 116, dbFmt(S), { a: 'middle', b: 1, z: 19, c: '#191919' }); const F = piLands(L), fx = F.some(Boolean) || L.some(l => piAt(l, 0, 0, 1)) ? 24 : 0; L.forEach((l, i) => { const y = 110 - L.length * 11 + i * 22 + 14; s += `<rect x="260" y="${y - 10}" width="12" height="12" fill="${GC[i % GC.length]}" fill-opacity="${i < 6 ? .62 : .35}"/>` + (F[i] ? `<image href="${piFlag(F[i])}" x="279" y="${y - 10}" width="17" height="12.75" preserveAspectRatio="xMidYMid slice"/>` : piAt(l, 280, y - 11, 14)) + gT(281 + fx, y, l, { c: '#333', z: 12 }) + gT(560, y, dbFmt(V[i]), { a: 'end', b: 1, c: '#191919', z: 12 }) + gT(620, y, Math.round(V[i] / S * 100) + '%', { a: 'end', z: 12 }); }); return gBox(660, Math.max(220, L.length * 22 + 10), s); }
function gRows(R) {   // progress bars: [{n, p (0 to 100 or null), t}]
  const h = R.length * 34 + 4; return gBox(660, h, R.map((q, i) => { const y = i * 34 + 14, c = q.p === null ? '#BBB' : q.p >= 80 ? GL[0] : q.p >= 60 ? GL[1] : q.p >= 40 ? GL[2] : q.p >= 20 ? GL[3] : GL[4], [d, u] = gFade(c, .7, .4); const ic = piAt(q.n, 0, y - 11, 14) || piSvg(piKey(q.n), `x="0" y="${y - 11}" width="14" height="14"`); return d + ic + gT(ic ? 19 : 0, y, q.n, { c: '#333' }) + gT(660, y, q.t, { a: 'end', b: 1, c: '#191919' }) + `<rect x=".5" y="${y + 5}" width="659" height="8" fill="#F1F1F1"/>` + (q.p ? `<rect x=".5" y="${y + 5}" width="${(Math.min(100, q.p) / 100 * 659).toFixed(1)}" height="8" fill="${u}" stroke="${c}" stroke-width=".8"/>` : ''); }).join('')); }
function gRisk(L, score) {   // the 5 by 5 risk map with the numbers of the table, and the overall score in six parts
  const C = 44, X0 = 92, Y0 = 8; let s = ''; for (let l = 5; l >= 1; l--) for (let m = 1; m <= 5; m++) { const v = l * m, c = v >= 20 ? GL[4] : v >= 15 ? GL[3] : v >= 8 || m === 5 ? GL[2] : v >= 4 ? GL[1] : GL[0], [d, u] = gFade(c, .42, .2); s += d + `<rect x="${X0 + (m - 1) * C + 1}" y="${Y0 + (5 - l) * C + 1}" width="${C - 2}" height="${C - 2}" fill="${u}"/>`; }
  for (let i = 1; i <= 5; i++) s += gT(X0 - 7, Y0 + (5 - i) * C + C / 2 + 4, DB_LIK[i], { a: 'end', z: 10 }) + gT(X0 + (i - .5) * C, Y0 + 5 * C + 14, String(DB_IMP[i]), { a: 'middle', z: 8.2 }); s += gT(X0 + 2.5 * C, Y0 + 5 * C + 30, 'Impact', { a: 'middle', b: 1, c: '#191919', z: 10 }) + `<text transform="translate(12 ${Y0 + 2.5 * C}) rotate(-90)" font-size="10" font-weight="600" fill="#191919" text-anchor="middle">Likelihood</text>`;
  const B = {}; L.forEach((r, i) => { const k = r.l + '-' + r.im; (B[k] = B[k] || []).push(i + 1); }); Object.entries(B).forEach(([k, N]) => { const [l, m] = k.split('-').map(Number); if (!l || !m) return; const cx = X0 + (m - .5) * C, cy = Y0 + (5 - l + .5) * C, W = N.length > 4 ? 3 : Math.min(2, N.length); N.slice(0, 9).forEach((n, i) => { const x = cx + (i % W - (Math.min(W, N.length) - 1) / 2) * (W > 2 ? 14 : 18), y = cy + (Math.floor(i / W) - (Math.ceil(Math.min(9, N.length) / W) - 1) / 2) * (W > 2 ? 14 : 18), r = W > 2 ? 6.5 : 8; s += `<circle cx="${x}" cy="${y}" r="${r}" fill="#191919"/><text x="${x}" y="${y + 3.4}" font-size="${W > 2 ? 8 : 9.5}" font-weight="600" fill="#fff" text-anchor="middle">${n}</text>`; }); });
  if (score !== null) { const cx = 505, cy = 150, P = (r, q) => (cx + r * Math.cos(q)).toFixed(1) + ' ' + (cy + r * Math.sin(q)).toFixed(1), Q = ['#D32F2F', '#E0701A', '#E39A12', '#D9BE00', '#7FA81E', '#0A9B5C'], N = ['Critical', 'High risk', 'Needs work', 'Fair', 'Good', 'Safe'], z = Math.min(5, Math.floor(score / 100 * 6)); Q.forEach((c, i) => { const a = Math.PI * (1 + i / 6) + .014, b = Math.PI * (1 + (i + 1) / 6) - .014; s += `<path d="M${P(100, a)}A100 100 0 0 1 ${P(100, b)}L${P(70, b)}A70 70 0 0 0 ${P(70, a)}Z" fill="${c}" fill-opacity="${i === z ? .85 : .3}" stroke="${c}" stroke-width=".8"/>`; });
    const g = Math.PI * (1 + score / 100); s += `<path d="M${P(62, g)}L${P(6, g + Math.PI / 2)}L${P(6, g - Math.PI / 2)}Z" fill="#191919"/><circle cx="${cx}" cy="${cy}" r="6" fill="#191919"/>` + gT(cx, cy + 34, score + ' / 100', { a: 'middle', b: 1, z: 21, c: '#191919' }) + gT(cx, cy + 52, N[z], { a: 'middle', b: 1, z: 12, c: '#191919' }) + gT(cx, 26, 'Overall score, 100 = no risk', { a: 'middle' }); }
  return gBox(660, 262, s);
}
function gCash(R, K) {   // real cash so far, then every scenario
  const past = R.c.h.filter(x => x.ok && x.day && !isNaN(x.n)).map(x => [(Date.parse(x.day) / 864e5 - R.d0) / FS_MO, x.n]), end = Math.min(18, Math.max(6, Math.ceil(Math.max(...R.A.map(a => a.out))) + .5)), col = n => /^worst/i.test(n) ? GL[4] : /^no new/i.test(n) ? GL[3] : /late$/i.test(n) ? GL[2] : /^lean/i.test(n) ? GL[0] : /^with/i.test(n) ? '#7A4FD0' : '#0B8FB5';
  const S = R.A.map(a => { const p = [[0, R.cash]]; let c = R.cash, t = 0; for (const f of a.I.slice().sort((x, y) => x.t - y.t)) { if (f.t > end || t + c / a.rate <= f.t) break; c -= (f.t - t) * a.rate; p.push([f.t, c]); c += f.v; p.push([f.t, c]); t = f.t; } const z = t + c / a.rate; p.push(z <= end ? [z, 0] : [end, c - (end - t) * a.rate]); return { n: a.n, c: col(a.n), p, fill: /^worst/i.test(a.n), dash: /late$/i.test(a.n) ? '6 6' : '' }; }).sort((x, y) => (x.dash ? 1 : 0) - (y.dash ? 1 : 0)); if (past.length > 1) S.push({ n: 'Real cash', c: '#191919', p: past, dots: 1 });
  const xt = [], a = new Date((R.d0 + (past.length > 1 ? past[0][0] : 0) * FS_MO) * 864e5), m0 = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1)); for (let i = 0; i < 40; i++) { const q = new Date(Date.UTC(m0.getUTCFullYear(), m0.getUTCMonth() + i, 1)), x = (q / 864e5 - R.d0) / FS_MO; if (x > end) break; xt.push([x, q.getUTCMonth() === 0 ? String(q.getUTCFullYear()) : DB_MON[q.getUTCMonth()]]); }
  return gFig('Cash forecast (SAR)', gLines(S, { h: 270, xt }) + gLeg([...R.A.map(x => ({ n: x.n, c: col(x.n) })), ...(past.length > 1 ? [{ n: 'Real cash', c: '#191919' }] : [])]));
}
function gKpis(L) {   // a small line for every KPI with at least two real numbers
  const S = L.map(g => { const h = g.h.filter(x => x.ok && x.day && !isNaN(x.n)); if (h.length < 2) return ''; const p = h.map(x => [Date.parse(x.day) / 864e5, x.n]), top = Math.max(...h.map(x => x.n)), goal = g.t.map(t => dbNum(t.target)).filter(n => n > 0 && n <= top * 4).slice(0, 1).map(n => [n, 'Target ' + dbFmt(n)]);
    return `<div><p class="gt">${piIco(g.kpi)}${escH(g.kpi + (g.unit ? ' (' + g.unit + ')' : ''))}</p>` + gLines([{ c: GC[0], p, fill: 1, dots: h.length < 16, end: dbFmt(h[h.length - 1].n) }], { w: 320, h: 150, goal, xt: [[p[0][0], dbSay(h[0].day).replace(/ \d{4}$/, '')], [p[p.length - 1][0], dbSay(h[h.length - 1].day).replace(/ \d{4}$/, '')]] }) + '</div>'; }).filter(Boolean); return S.length ? '<figure class="gf two">' + S.join('') + '</figure>' : '';
}
function gText(src) {   // a graph written on a page or by the AI: first line "bar: Title", "line: Title" or "donut: Title", then "Label: number" (several with |), "series: A | B" names them
  const R = String(src || '').split('\n').map(x => x.trim()).filter(Boolean), m = /^(bar|line|donut)\s*:?\s*(.*)$/i.exec(R.shift() || ''); if (!m) return ''; let names = []; const L = [], V = [];
  for (const x of R) { const i = x.lastIndexOf(':'); if (i < 1) return ''; const k = x.slice(0, i).trim(), v = x.slice(i + 1).split('|').map(z => z.trim()); if (/^series$/i.test(k)) { names = v; continue; } const n = v.map(dbNum); if (n.some(isNaN)) return ''; L.push(k); V.push(n); } if (!L.length || L.length > 60) return '';
  const w = V[0].length; if (V.some(x => x.length !== w) || w > 6) return ''; const T = m[1].toLowerCase(), S = Array.from({ length: w }, (_, j) => V.map(x => x[j])), nm = S.map((_, j) => names[j] || 'Series ' + (j + 1));
  if (T === 'donut') return w === 1 && L.length <= 12 && S[0].every(x => x >= 0) && S[0].some(x => x > 0) ? gFig(m[2], gDonut(L, S[0])) : ''; if (T === 'bar' || L.length < 2) return gFig(m[2], gBars(L, S, nm));
  return gFig(m[2], gLines(S.map((x, j) => ({ c: GC[j % GC.length], p: x.map((v, i) => [i, v]), fill: w === 1, dots: L.length < 25 })), { xt: L.map((l, i) => [i, l]) }) + (w > 1 ? gLeg(nm.map((n, j) => ({ n, c: GC[j % GC.length] }))) : ''));
}
async function pdfDraw(env, list, blocks, what, icons) {   // puts the graphs where the Dashboard text left a mark
  if (!blocks.some(b => /^@@/.test(b.t || ''))) return blocks; const d = await dbPage(env, DB_KPI), K = dbKpis(d), X = blocks.some(b => /^@@risk/.test(b.t || '')) ? await dbRisks(env, d, list) : null, out = []; PI_ON = icons;   // nothing waits from here on, so two exports at once cannot mix
  for (const b of blocks) { const m = /^@@(\w+) ?([\s\S]*)$/.exec(b.t || ''); if (!m) { out.push(b); continue; } const N = htmlText(m[2]).split('¦').filter(Boolean); let g = '';
    if (m[1] === 'kpi') g = gKpis(N.map(n => K.find(q => q.kpi + '~' + (q.for || '') === n)).filter(Boolean));
    if (m[1] === 'cash') { const w = /^(?:what if|if|seed|scenario)\b/i.test(what || '') && N[0] ? { v: dbNum(N[0]), day: N[1] } : undefined, R = dbScen(K, d, w); if (R) g = gCash(R, K); }
    if (m[1] === 'risk') { const L = N.map(n => X.L.find(r => r.c.risk === n)).filter(Boolean); if (L.length) g = gFig('', gRisk(L, L.length === X.L.length ? X.score : null)); }
    if (m[1] === 'okr') g = gFig('', gRows(N.map(x => { const [n, p] = x.split('~'), v = /^(\d+)%/.exec(p || ''); return { n, p: v ? +v[1] : null, t: v ? v[1] + '%' : 'no number yet' }; })));
    if (m[1] === 'cut') { const R = dbRows(d, 'breakdowns').filter(x => x.c.graph + (x.c.for ? ' (' + x.c.for + ')' : '') === N[0] && !isNaN(dbNum(x.c.value))); if (R.length) g = gFig(N[0] + (R[0].c.unit ? ', ' + R[0].c.unit : ''), gBars(R.map(x => x.c.label), [R.map(x => dbNum(x.c.value))], [], { c: /spen|cost|expens/i.test(N[0]) ? GL[4] : GC[0] })); }
    if (g) out.push({ k: 'graph', g }); }
  return out;
}
function pdfBody(blocks, names, miss) {
  const num = {}, AR = /[\u0600-\u06FF]/; let out = '';
  const dir = h => { const c = (/[A-Za-z\u0600-\u06FF]/.exec(pdfPlain(h)) || [''])[0]; return AR.test(c) ? ' dir="rtl"' : ' dir="ltr"'; };
  blocks.forEach((b, bi) => {
    const d = Math.min(8, b.d || 0), t = b.k === 'code' ? '' : pdfInline(b.t, names), D = dir(b.t), pad = d ? ' style="margin-inline-start:' + d * 6 + 'mm"' : '', A = D + pad;
    if (b.k === 'numbered_list_item') num[d] = (num[d] || 0) + 1; else Object.keys(num).forEach(k => { if (+k >= d) delete num[k]; });
    Object.keys(num).forEach(k => { if (+k > d) delete num[k]; });
    const li = m => `<div class="li"${A}>${m}<div>${t}</div></div>`;
    if (b.k === 'graph') { out += b.g; return; }
    if (b.k === 'code' && /^chart$/i.test(b.lang || '')) { const g = gText(b.t); if (g) { out += g; return; } miss.push('a graph that could not be read (first line bar, line or donut: title, then Label: number)'); }
    if (b.k === 'heading_1') out += `<h2${A}>${t}</h2>`; else if (b.k === 'heading_2') out += `<h3${A}>${t}</h3>`; else if (b.k === 'heading_3') out += `<h4${A}>${t}</h4>`;
    else if (b.k === 'bulleted_list_item') out += li('<i>•</i>'); else if (b.k === 'numbered_list_item') out += li('<i>' + num[d] + '.</i>'); else if (b.k === 'to_do') out += li('<span class="bx' + (b.x ? ' on' : '') + '"></span>');
    else if (b.k === 'quote') out += `<blockquote${A}>${t}</blockquote>`; else if (b.k === 'callout') out += `<div class="co"${A}><i>${escH(b.em || '')}</i><div>${t}</div></div>`;
    else if (b.k === 'toggle') out += b.lv ? `<h${b.lv + 1}${A}>${t}</h${b.lv + 1}>` : `<p class="tg"${A}>${t}</p>`;   // a closed toggle is open on paper
    else if (b.k === 'divider') out += '<hr>'; else if (b.k === 'pagebreak') out += '<div class="br"></div>';
    else if (b.k === 'code') out += `<pre${pad}>${escH(String(b.t || ''))}</pre>`;
    else if (b.k === 'table') { let R = b.rows; try { R = R || JSON.parse(b.rj || '[]'); } catch (e) { R = []; } if (!R.length) return;
      const R1 = R.slice(b.hdr ? 1 : 0), W = R[0].length, FL = Array.from({ length: W }, (_, j) => piLands(R1.map(q => pdfPlain(q[j])))), ki = b.hdr && /^(kpi|metric|number|measure|key result|المؤشر)$/i.test(pdfPlain(R[0][0])), row = (r, c, n) => '<tr>' + r.map((x, j) => { const pc = c === 'td' ? piImg(FL[j] && FL[j][n]) || piName(pdfPlain(x)) || (ki && !j ? piIco(pdfPlain(x)) : '') : '', w = pdfInline(x, names); return `<${c}${dir(x)}>${pc ? `<div class="ci">${pc}<span>${w}</span></div>` : w}</${c}>`; }).join('') + '</tr>', rtl = AR.test(pdfPlain((R[0] || [])[0]).slice(0, 1)) ? ' dir="rtl"' : '';
      out += `<table${rtl}${pad}>` + (b.hdr ? '<thead>' + row(R[0], 'th') + '</thead>' : '') + '<tbody>' + R1.map((r, n) => row(r, 'td', n)).join('') + '</tbody></table>'; }
    else if (b.k === 'image') { const u = pdfUrl(b.url || b.src || b.href), dt = /^data:image\/(png|jpe?g|webp|gif);base64,[\w+/=]+$/.test(b.url || b.src || '') ? (b.url || b.src) : ''; if (u || dt) out += `<figure${pad}><img src="${escH(dt || u)}">${b.name || b.cap ? '<figcaption>' + escH(b.name || b.cap) + '</figcaption>' : ''}</figure>`; else miss.push('a picture'); }
    else if (b.k === 'file' || b.k === 'pdf') { const u = pdfUrl(b.url || b.href); out += `<div class="at"${pad}>Attachment: ${u ? '<a href="' + escH(u) + '">' + escH(b.name || 'File') + '</a>' : escH(b.name || 'File')}</div>`; }
    else if (b.k === 'raw') miss.push('an embedded block');
    else if (t && /^<b>.*<\/b> \((\w+)\)$/.test(t) && piPil(/\((\w+)\)$/.exec(t)[1])) out += `<p class="kp"${A}>${piName(/\((\w+)\)$/.exec(t)[1])}${t}</p>`;
    else if (t) out += `<p${/^(graph|table)$/.test((blocks[bi + 1] || {}).k || '') || /^<b>/.test(t) && !b.d && pdfPlain(t).length < 90 ? ' class="kp"' : ''}${A}>${t}</p>`;
  });
  return out;
}
const pdfClean = s => String(s || '').replace(/\u2014/g, ', ').replace(/ , /g, ', ').trim();
const pdfName = s => ('OFF BOX - ' + (pdfPlain(escH(s)).replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Document')).replace(/[ .]+$/, '') + '.pdf';
// The company details printed at the top right. They live in the connector's private storage, never in this public code. Only these fields exist: no bank details, no personal numbers.
const CO_F = { name: 120, name_ar: 120, cr: 20, vat: 20, address: 160, email: 80, phone: 30, website: 80 };
function pdfCo(c) {
  const n = [c.cr && 'CR ' + c.cr, c.vat && 'VAT ' + c.vat].filter(Boolean), m = [c.email, c.phone, c.website].filter(Boolean), ln = L => L.length ? '<div class="cl">' + L.map(x => '<span>' + escH(x) + '</span>').join(' &nbsp;·&nbsp; ') + '</div>' : '';
  return (c.name ? `<div class="cn">${escH(c.name)}</div>` : '') + (c.name_ar ? `<div class="cn" dir="rtl" style="text-align:right">${escH(c.name_ar)}</div>` : '') + ln(n) + (c.address ? `<div class="cl">${escH(c.address)}</div>` : '') + ln(m);
}
async function pdfCoSave(env, me, v) {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } } if (!v || typeof v !== 'object' || Array.isArray(v)) return 'Give the company details as {name, name_ar, cr, vat, address, email, phone, website}. Nothing changed.';
  const bad = Object.keys(v).filter(k => !CO_F[k]); if (bad.length) return 'Only these can be on the letterhead: ' + Object.keys(CO_F).join(', ') + '. Not allowed: ' + bad.join(', ') + '. Nothing changed.';
  const c = Object.assign({}, await env.OPS_KV.get('company', 'json')); for (const k of Object.keys(v)) { const s = pdfClean(v[k]).replace(/\s+/g, ' '); if (s.length > CO_F[k]) return k + ' is too long. Nothing changed.'; if (/^(cr|vat)$/.test(k) && s && !/^\d+$/.test(s)) return k.toUpperCase() + ' must be digits only. Nothing changed.'; if (s) c[k] = s; else delete c[k]; }
  if (c.cr && c.cr.length !== 10) return 'A CR number has 10 digits, this one has ' + c.cr.length + '. Nothing changed.'; if (c.vat && c.vat.length !== 15) return 'A VAT number has 15 digits, this one has ' + c.vat.length + '. Nothing changed.';
  if (!await kvP(env, 'company', c)) return KV_NO; return 'Company details saved by ' + me.name + '. Every new PDF prints them at the top right (it can take a minute to show):\n' + Object.keys(CO_F).filter(k => c[k]).map(k => '- ' + k + ': ' + c[k]).join('\n');
}
function pdfHtml(o) {
  const rtl = /^[^A-Za-z]*[\u0600-\u06FF]/.test(o.title) ? ' dir="rtl"' : '';
  return `<!doctype html><html lang="${rtl ? 'ar' : 'en'}"><head><meta charset="utf-8"><title>${escH(o.title)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,400;0,600;0,700;1,400&family=IBM+Plex+Sans+Arabic:wght@400;600;700&family=IBM+Plex+Mono&display=block"><style>${PDF_CSS}</style></head><body>${o.conf ? '<div class="wm"><span>CONFIDENTIAL</span></div>' : ''}
<div class="hd"><img src="data:image/png;base64,${PDF_LOGO}"><div class="mt">${o.co ? pdfCo(o.co) + `<div class="cd">${escH(o.date)}${o.label ? '<b' + (o.conf ? ' class="cf"' : '') + '>' + escH(o.label) + '</b>' : ''}</div>` : (o.label ? '<b' + (o.conf ? ' class="cf"' : '') + '>' + escH(o.label) + '</b><br>' : '') + escH(o.date)}</div></div>
<h1 class="t"${rtl}>${piPil(o.title) ? `<img class="pt" src="data:image/png;base64,${piPil(o.title)}" alt="">` : ''}${escH(o.title)}</h1>${o.subtitle ? `<p class="sb"${rtl}>${escH(o.subtitle)}</p>` : ''}${o.to || o.by ? `<p class="pf">${o.to ? 'Prepared for <b>' + escH(o.to) + '</b>' : ''}${o.to && o.by ? ' &nbsp; ' : ''}${o.by ? 'Prepared by <b>' + escH(o.by) + '</b>' : ''}</p>` : ''}<div class="bd">${o.body}${o.conf ? rtl ? '<div class="cfn" dir="rtl"><b>سري.</b> هذه الوثيقة ملك لشركة أوف بوكس، وهي مخصصة ' + (o.to ? 'لـ ' + escH(o.to) : 'لمن سُلّمت إليه') + ' فقط. يرجى عدم نسخها أو مشاركتها أو نشرها دون إذن كتابي من الشركة.</div>' : '<div class="cfn"><b>Confidential.</b> This document belongs to OFF BOX Studios and is meant only for ' + (o.to ? escH(o.to) : 'the person it was given to') + '. Please do not copy it, share it or publish it without written permission from OFF BOX Studios.</div>' : ''}</div></body></html>`;
}
const pdfFoot = (t, conf) => `<div style="width:100%;font:7.5pt Arial,sans-serif;color:#777;padding:0 18mm;display:flex;justify-content:space-between"><span>OFF BOX Studios${conf ? ' &nbsp;<b style="color:#C62828">CONFIDENTIAL</b>' : ''}</span><span style="max-width:95mm;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${escH(t)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
function pdfDash(txt, what, wi) {   // the Dashboard's answer as a reader outside the system wants it: tables, no task ids, no notes to the team
  let title = 'Dashboard', sec = '', skip = false, note = ''; const L = [], day = '\\d{1,2} \\w{3} \\d{4}', c = s => String(s || '').replace(/\|/g, '/').trim() || ' ';
  const lines = String(txt).split('\n'), tab = (head, rows) => { if (rows.length) L.push('| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...rows.map(x => '| ' + x.map(y => c(y).replace(/(\d{1,2}) (\w{3}) (\d{4})/g, '$1\u00a0$2\u00a0$3').replace(/^(\*\*)?([\d,.]+) (SAR|months?|%)/, '$1$2\u00a0$3')).join(' | ') + ' |')); };
  const grab = i => { const sub = []; while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1])) sub.push(lines[++i].trim()); return [sub, i]; };
  let kp = [], rk = [], sc = [], ok = [], kn = []; const mark = (k, L) => { if (L.length) L = L.map(x => String(x).replace(/\*\*|\{\w+\}|\{\/\}/g, '')), L_.push('@@' + k + ' ' + L.join('¦')); }, L_ = L, flush = () => {
    if (sc.length) mark('cash', wi ? wi : ['']); mark('risk', rk.map(x => x[1])); mark('okr', ok.map(x => x[0] + '~' + x[1]));
    tab(['KPI', 'Value', 'As of', 'Target', 'Owner'], kp); mark('kpi', kn); tab(['No.', 'Risk', 'Level', 'Likelihood', 'Impact', 'Owner', 'What we do about it'], rk); tab(['Scenario', 'Cash lasts', 'Runs out', 'Spending a month'], sc); tab(['Key result', 'Progress', 'By', 'Owner'], ok); kp = []; rk = []; sc = []; ok = []; kn = []; };
  for (let i = 0; i < lines.length; i++) { const l = lines[i].replace(/\s*\(?\bid:[\w-]+\)?/g, ''); let m, s;
    if ((m = l.match(/^# (.*)/))) { title = m[1].replace(/, \d+ \w{3} \d{4}$/, ''); continue; }
    if ((m = l.match(/^##+ (.*)/))) { flush(); sec = m[1]; skip = /^(is the data old|needs attention|tasks in|tasks$|team$)/i.test(sec); if (!skip) L.push('# ' + sec.replace(/ \(same scenarios.*\)/, '')); continue; }
    if (/^is the data old/i.test(sec) && (m = l.match(/(\d+) of (\d+) numbers/))) note = m[1] + ' of ' + m[2] + ' numbers in this document were up to date on the day it was made.';
    if (skip && /^is the data old/i.test(sec) && /^- \*\*/.test(l)) skip = false;   // a page with no heading before its numbers
    if (skip) continue;
    if ((m = l.match(/^- \*\*(.+?)\*\*: (HIGH|MEDIUM|LOW) (\d+\/25), likelihood ([^,]+), impact ([^,]+), .*?owner ([^,]+)/))) { [s, i] = grab(i); const v = { HIGH: 'red', MEDIUM: 'orange', LOW: 'green' }[m[2]]; rk.push([rk.length + 1, m[1], '{' + v + '}' + m[2][0] + m[2].slice(1).toLowerCase() + ' ' + m[3] + '{/}', m[4], m[5], m[6], (s.find(x => /^Plan:/.test(x)) || '').slice(5)]); continue; }
    if ((m = l.match(/^- \*\*(.+?)\*\* \(([^)]*)\): (.*)$/))) { kn.push(m[1] + '~' + m[2]); const b = m[3], q = b.match(new RegExp('^(.*?), (' + day + ')(.*)$')), ow = (b.match(/owner (.+?)(?:,|$)/) || b.match(/, (\S+) fills it in/) || [])[1]; [s, i] = grab(i);
      const tg = s.filter(x => /^target /.test(x)).map(x => x.slice(7).replace(/ \(in \d+ days?\)/, '').replace(/,? nobody agreed to it yet/, '').replace(/,? agreed by .*/, '')).map(x => x[0].toUpperCase() + x.slice(1)).join('; ');
      kp.push([m[1], /^NO NUMBER/.test(b) ? '{gray}Not reported yet{/}' : '**' + (q ? q[1] : b) + '**', q ? q[2] + (/up to date/.test(q[3]) ? '' : ' {red}(old){/}') : '', tg, ow]); continue; }
    if ((m = l.match(new RegExp('^- (.+?): ([\\d.]+ (?:months?|years?)[^,]*), runs out (' + day + ').*?spending ([\\d,]+)')))) { sc.push([m[1], '**' + m[2] + '**', m[3], m[4] + ' SAR']); continue; }
    if (/^OKRs/i.test(sec) && (m = l.match(new RegExp('^- (.+?): (.+?), by (' + day + ').*?(?:owner (.+))?$')))) { ok.push([m[1], m[2], m[3], m[4]]); continue; }
    if (/^graphs/i.test(sec) || /^graphs?$|^breakdowns?$|^charts?$/i.test(what || '')) if ((m = l.match(/^- (.+?): .*\d/))) { mark('cut', [m[1]]); continue; }
    if (/^\s+(Task:|Fix tasks:|history:|updated )/.test(l)) continue;
    if (l.trim()) flush();
    L.push(l.replace(/ \((?:in )?\d+ days?(?: ago)?\)/g, '').replace(/ \(next update within \d+ days?\)/g, ''));
  }
  flush(); if (note) L.push('---', '{gray}' + note + '{/}'); return { title, md: L.join('\n') };
}
async function pdfTool(env, me, a) {
  if (a.save_company) return env.OPS_KV ? pdfCoSave(env, me, a.save_company) : 'No storage. Nothing changed.';
  if (a.format && !/^pdf$/i.test(a.format)) return 'Files leave the system only as PDF. Nothing was made.';
  const src = [a.id, a.what, a.content].filter(x => String(x || '').trim()); if (src.length !== 1) return 'Give one source: id (a task page), what (a Dashboard page) or content (written text). Nothing was made.';
  const list = await people(env); PEOPLE_FOR_MD = []; GN = 0;
  const co = a.company === false || /^(false|no|without|none)$/i.test(String(a.company)) || !env.OPS_KV ? null : await env.OPS_KV.get('company', 'json'), noCo = a.company !== false && !co;
  const icons = a.icons === true || /^(true|yes|with|icons)/i.test(String(a.icons || ''));
  let blocks, title = '', names = {}, extra = '';
  if (a.id) {
    const [t, d] = await Promise.all([getDoc(env, 'tasks/' + a.id), getDoc(env, 'docs/' + a.id)]); if (!t) return 'Task not found. Nothing was made.';
    title = stripObj(t.name); blocks = d && d.b ? (d.order || Object.keys(d.b)).map(k => d.b[k]).filter(Boolean) : [];
    if (!blocks.some(b => b.k === 'table' || b.k === 'image' || b.k === 'file' || htmlText(b.t))) return 'The page of "' + title + '" is empty, so there is nothing to put in a document. Nothing was made.';
    const ids = [...new Set(blocks.flatMap(b => dbTasks(b.t).concat(dbTasks(b.rj || '').concat([...String(b.rj || '').matchAll(/data-tk=\\"([^"\\]+)/g)].map(m => m[1])))))]; if (ids.length) (await openTasks(env)).forEach(x => { if (ids.includes(x.id)) names[x.id] = stripObj(x.name); });
  } else if (a.what) {
    const r = await dashTool(env, me, { action: 'read', what: a.what }); if (!/^(#|- \*\*|\*\*)/m.test(r)) return 'The Dashboard has no page for "' + a.what + '": ' + String(r).slice(0, 200) + ' Nothing was made.';
    const wm = /([\d][\d,.]*)\s*(k|m|million|thousand)?/i.exec(String(a.what).replace(/\d{4}-\d{2}-\d{2}/g, '').replace(/\d{1,2} [A-Za-z]{3,9} \d{4}/g, '')), wd = /\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]{3,9} \d{4}/.exec(a.what), x = pdfDash(r, a.what, /^(?:what if|if|seed|scenario)\b/i.test(a.what) && wm && wd ? [String(dbNum(wm[1]) * (/^m/i.test(wm[2] || '') ? 1e6 : /^(k|t)/i.test(wm[2] || '') ? 1e3 : 1)), dbDay(wd[0])] : null); title = wm && wd && /^(?:what if|if|seed|scenario)\b/i.test(a.what) ? 'What if: ' + dbFmt(dbNum(wm[1]) * (/^m/i.test(wm[2] || '') ? 1e6 : /^(k|t)/i.test(wm[2] || '') ? 1e3 : 1)) + ' SAR on ' + dbSay(dbDay(wd[0])) : x.title === 'Dashboard' ? ({ all: 'Studio dashboard', okrs: 'OKRs', kpis: 'KPIs', money: 'Money and runway', scenarios: 'Cash scenarios', graphs: 'Graphs', risks: 'Risk register', risk: 'Risk register' }[dbLow(a.what)] || capName(a.what)) : x.title; blocks = mdBlocks(x.md); if (blocks[0] && blocks[0].k === 'heading_1' && dbLow(htmlText(blocks[0].t)) === dbLow(title)) blocks.shift(); blocks = await pdfDraw(env, list, blocks, a.what, icons);
  } else { blocks = mdBlocks(pdfClean(a.content)); if (blocks[0] && blocks[0].k === 'heading_1' && !a.title) { title = htmlText(blocks[0].t); blocks.shift(); } if (!blocks.length) return 'The text is empty. Nothing was made.'; }
  title = pdfClean(a.title || title) || 'Document';
  if (a.what && !blocks.some(b => ['table', 'bulleted_list_item', 'graph'].includes(b.k))) return 'The Dashboard gave no numbers for "' + a.what + '". Nothing was made.';
  PI_ON = icons; const miss = [], body = pdfBody(blocks, names, miss), lab0 = String(a.label || '').trim(), conf = a.confidential === true || /^(true|yes|on)$/i.test(String(a.confidential)) || (a.confidential === undefined && /^(strictly )?confidential$|^سري/i.test(lab0)), lab = conf ? 'CONFIDENTIAL' : lab0, day = dbSay(riyadhDay()), by = a.by === undefined ? '' : a.by === true || a.by === 'me' ? me.name : (personOf(list, a.by) || {}).name || a.by;
  const html = pdfHtml({ title, subtitle: pdfClean(a.subtitle), to: pdfClean(a.to), by: pdfClean(by), conf, label: /^none$/i.test(lab) ? '' : pdfClean(lab).slice(0, 30), date: day, body, co: co && Object.keys(co).length ? co : null });
  if (!env.BROWSER || !env.OPS_KV) return 'The PDF printer is not switched on in Cloudflare yet. Nothing was made.';
  const pack = (name, u8, link, how) => { const text = `PDF ready: ${name} (${Math.max(1, Math.round(u8.length / 1024))} KB, ${icons ? 'with icons' : 'clean, no icons'}${conf ? ', CONFIDENTIAL on every page' : ''}${how})\nLink: ${link}\nThe link works for one day, for anyone who has it. For an email, download it and attach the file itself; ask the founder before sending it to anyone.${noCo ? '\nNo company details (CR, VAT, address) are saved yet, so the top right has only the date.' : ''}${miss.length ? '\nLeft out, tell the founder: ' + miss.join(', ') + '.' : ''}`;
    if (!a.file) return text; let s = ''; for (let i = 0; i < u8.length; i += 8190) s += btoa(String.fromCharCode(...u8.subarray(i, i + 8190))); return { text, more: [{ type: 'resource', resource: { uri: link, mimeType: 'application/pdf', blob: s } }], toString() { return text; } }; };
  const hk = 'pdf-h:' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html)))].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join(''), old = await env.OPS_KV.get(hk, 'json');   // the same document again today: the file is already there, nothing is printed twice
  if (old) { const v = await env.OPS_KV.getWithMetadata('pdf:' + old.t, 'arrayBuffer'); if (v && v.value) return pack(old.n, new Uint8Array(v.value), ORIGIN + '/file/' + old.t + '/' + encodeURIComponent(old.n), ', already made today'); }
  const uk = 'pdf-ms:' + riyadhDay(), used = Number(await env.OPS_KV.get(uk)) || 0; if (used >= PDF_DAY_MS) return 'Today\'s PDF limit is reached (half of the free plan). It opens again tomorrow. Nothing was made.';
  const ask = { html, setJavaScriptEnabled: false, gotoOptions: { waitUntil: 'networkidle0', timeout: 20000 }, pdfOptions: { format: 'a4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: pdfFoot(title, conf), margin: { top: '16mm', bottom: '18mm', left: '18mm', right: '18mm' } } };
  const t0 = Date.now(); let r = await env.BROWSER.quickAction('pdf', ask);
  if (r.status === 429) { const w = Math.min(12, Number(r.headers.get('retry-after')) || 10); await new Promise(z => setTimeout(z, w * 1000)); r = await env.BROWSER.quickAction('pdf', ask); }
  if (!r.ok) return 'The PDF could not be made (' + r.status + ': ' + (await r.text()).slice(0, 160) + '). Nothing was saved; try again in a minute.';
  const buf = await r.arrayBuffer(), u8 = new Uint8Array(buf); if (String.fromCharCode(...u8.slice(0, 5)) !== '%PDF-') return 'The printer did not answer with a PDF. Nothing was saved; try again.';
  const ms = Number(r.headers.get('x-browser-ms-used')) || Date.now() - t0, tok = [...crypto.getRandomValues(new Uint8Array(20))].map(x => x.toString(16).padStart(2, '0')).join(''), name = pdfName(title + (conf ? ' - Confidential' : ''));
  try { await Promise.all([env.OPS_KV.put('pdf:' + tok, buf, { expirationTtl: PDF_KEEP, metadata: { n: name } }), env.OPS_KV.put(uk, String(used + ms), { expirationTtl: 172800 }), env.OPS_KV.put(hk, JSON.stringify({ t: tok, n: name }), { expirationTtl: PDF_KEEP - 3600 })]); } catch (e) { kvFail(e); return 'The PDF could not be saved: Cloudflare refused it (most likely the free daily limit, which opens again at 3:00 at night Riyadh time). Nothing was made; ask again after that.'; }
  const link = ORIGIN + '/file/' + tok + '/' + encodeURIComponent(name);
  return pack(name, u8, link, '');
}
async function pdfServe(env, parts) {
  const no = () => new Response('This file is no longer here. Files are kept for one day; ask for it again.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (!/^[0-9a-f]{40}$/.test(parts[1] || '')) return no();
  const v = await env.OPS_KV.getWithMetadata('pdf:' + parts[1], 'arrayBuffer'); if (!v || !v.value) return no();
  const n = (v.metadata && v.metadata.n) || 'OFF BOX - Document.pdf';
  return new Response(v.value, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${n.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n)}`, 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } });
}

// THE LIVE BOARD's own fast lane: no task list, no page, nothing read but who is asking; one write and it is on the screen
const isBoard = a => (a.board != null && a.board !== '') || /^\s*board\s*:/i.test(String(a.id || ''));
let BOARD_W = Promise.resolve(), BOARD_AT = 0, BOARD_C = null, BOARD_N = 0;
async function boardTool(env, me, a) {
  const tx = a.text != null ? a.text : a.board != null ? a.board : a.message != null ? a.message : a.words, act = String(a.action || (tx == null || tx === '' ? 'read' : 'show')).toLowerCase();
  if (/^(clear|close|hide)$/.test(act)) return boardSend(env, me, { founder: a.founder, board: 'close' });
  if (act !== 'read') return tx == null || tx === '' ? 'Give text: one short line to show.' : boardSend(env, me, { founder: a.founder, board: tx });
  let who = me; if (a.founder) { const f = personOf(await people(env), a.founder); if (!f) return 'Unknown founder "' + a.founder + '".'; who = f; }
  const d = await getDoc(env, 'days/' + who.email), f = (d && d.focus) || {}; let b = {}; try { b = typeof f.board === 'string' ? JSON.parse(f.board) : f.board || {}; } catch (e) {}
  if (!f.board) return 'The board is empty: the last thing sent to the site was something else.'; if (b.clear) return 'The board is closed.';
  const w = b.t || b.load || b.k || 'a picture', ago = Math.round((Date.now() - Number(f.at || 0)) / 1000), said = `Last sent ${ago}s ago: "${String(w).slice(0, 200)}". `;
  if (ago < 4) return said + 'Just sent: read again in a few seconds to know if it was drawn.'; if (ago > 280) return said + 'Too long ago to tell whether it was drawn.';
  let ok = null; try { ok = env.OPS_KV ? await env.OPS_KV.get('bseen-' + f.at) : null; } catch (e) {}
  return said + (ok ? 'SHOWN: an open page of theirs drew it.' : 'No page has confirmed drawing it. Most likely the OFF BOX site is not open, or that page needs one refresh.');
}
async function boardSend(env, me, a) {
  let b = a.board != null && a.board !== '' ? a.board : String(a.id).replace(/^\s*board\s*:\s*/i, ''), em = me.email;
  if (a.founder && String(me.name || '').split(' ')[0].toLowerCase() !== String(a.founder).trim().split(' ')[0].toLowerCase()) { const f = personOf(await people(env), a.founder); if (!f) return 'Unknown founder "' + a.founder + '".'; em = f.email; }
  if (typeof b === 'string') { const s = b.trim(); if (!s) return 'The board needs words.'; if (s[0] === '{') { try { b = JSON.parse(s); } catch (e) { return 'The board needs plain words, or valid JSON.'; } } else b = /^(close|clear|hide)( it| the board)?$/i.test(s) ? { clear: 1 } : /^open( it| the board)?$/i.test(s) ? { t: 'Ready' } : { t: s }; }
  const j = JSON.stringify(b); if (j.length > 4000) return 'Too much for one screen: keep it to one idea.';
  /* straight to the database, and the AI gets its answer at once: it can talk while the picture lands */
  if (BOARD_C !== CUR_CTX) { BOARD_C = CUR_CTX; BOARD_W = Promise.resolve(); }   /* a promise of another request must never be waited for */
  const at = BOARD_AT = Math.max(Date.now(), BOARD_AT + 1), prev = BOARD_W, w = BOARD_W = prev.then(() => fs(env, ':commit', { method: 'POST', body: JSON.stringify({ writes: [{ update: { name: docName(env, 'days/' + em), fields: { focus: toV({ board: j, at, by: 'AI' }) } }, updateMask: { fieldPaths: ['focus'] } }] }) })).catch(e => console.log('board', e.message));   /* one after the other: a close right after a picture never loses */
  if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(w); else await w;
  return b.clear ? 'Closing the board.' : 'Sent to the board: it draws at once on any OFF BOX page they have open. No need to check; only if they say they do not see it, action=read tells why.';
}
async function callTool(env, me, name, a = {}) {
  if (['board', 'live_board', 'liveboard', 'display', 'show_message'].includes(name)) return boardTool(env, me, a);
  if (name === 'show' && isBoard(a)) return boardSend(env, me, a);
  if (name === 'ops') return opsTool(env, me, a);
  if (name === 'dashboard') return dashTool(env, me, a);
  if (name === 'export_pdf') return pdfTool(env, me, a);
  if (name === 'organize') return orgTool(env, me, a);
  if (name === 'undo' || name === 'redo') return histApply(env, me, name);
  const tracked = H_MUT.includes(name) && !(name === 'update_task' && a.context && Object.keys(a).filter(k => !['id', 'context', 'context_mode', 'find', 'founder'].includes(k)).length === 0);
  if (tracked) prefetch(env, me, name, a);   // start every read now, together (the snapshot below shares them)
  const before = tracked && a.id ? await getDoc(env, 'tasks/' + a.id).catch(() => null) : null;
  const out = await callTool0(env, me, name, a);
  if (tracked && /^(Updated|Created|Moved|Restored|Trashed|Done|Skipped|Solved|Timer stopped|Sent|Marked|Blocked|Paused|Active|Moved to)/i.test(String(out))) {
    let hid = a.id; if (name === 'add_task') { const m = String(out).match(/id:(\S+?)\./); hid = m && m[1]; }
    if (hid) { const p = histRecord(env, me, hid, name === 'add_task' ? null : before, name.replace('_task', '').replace('_', ' ')).catch(e => console.log('hist', e.message)); try { if (CUR_CTX && CUR_CTX.waitUntil) CUR_CTX.waitUntil(p); else await p; } catch (x) { await p; } }
  }
  if (['update_task', 'add_task', 'trash_task', 'restore_task'].includes(name) && (name !== 'update_task' || a.status || a.parent_id || a.roll) && /^(Updated|Created|Moved|Restored|Timer stopped)/.test(String(out))) {
    let id = a.id; if (name === 'add_task') { const m = String(out).match(/id:(\S+?)\./); id = m && m[1]; }
    if (id) { const ru = rollUp(env, me, id).catch(e => console.log('rollUp', e.message)); let bg = false; try { if (CUR_CTX && CUR_CTX.waitUntil) { CUR_CTX.waitUntil(ru); bg = true; } } catch (e) {} if (!bg) await ru; }   // parents update in the background so the reply comes back at once
  }
  return out;
}
function prefetch(env, me, name, a) {   /* start the reads a tool will need, all at once */
  try { const em = me && me.email, id = a && a.id ? String(a.id) : '';
    if (['update_task', 'get_task', 'solve_blocker', 'comment', 'trash_task', 'show'].includes(name) && !OT_PRE) { OT_PRE = openTasks0(env, true); OT_PRE.catch(() => {}); }
    if (id && ['update_task', 'get_task', 'solve_blocker', 'comment', 'trash_task', 'restore_task', 'tick', 'show'].includes(name)) getDoc(env, 'tasks/' + id).catch(() => {});
    if (id && ['get_task', 'tick'].includes(name)) getDoc(env, 'docs/' + id).catch(() => {});
    if (id && name === 'get_task') { queryEq(env, 'taskId', id, 'comments').catch(() => {}); queryEq(env, 'taskId', id, 'polls').catch(() => {}); }
    if (em && ['update_task', 'get_task', 'solve_blocker', 'timer', 'logout', 'trash_task'].includes(name)) getDoc(env, 'timers/' + em).catch(() => {});
    if (em && ['update_task', 'timer', 'solve_blocker'].includes(name)) getDoc(env, 'hours/' + riyadhDay() + '_' + em).catch(() => {});   // booking a stopped timer needs it: read it up front
    if (em && name === 'time_off') getDoc(env, 'meta/today').catch(() => {});
  } catch (e) {}
}
async function callTool0(env, me, name, a = {}) {
  prefetch(env, me, name, a);
  const list = await people(env);
  if (a.founder) { const f = personOf(list, a.founder); if (!f) return 'Unknown founder "' + a.founder + '". Founders: ' + list.map(p => String(p.name).split(' ')[0]).join(', ') + '.';
    me = { email: f.email, emails: [f.email, ...(f.alt || [])], name: f.name }; }
  { const r = await aiTool(env, me, list, name, a); if (r !== undefined) return r; }
  if (name === 'brief') {
    const who = a.person && a.person !== 'me' ? personOf(list, a.person) : null;
    const tgt = who ? { email: who.email, emails: [who.email, ...(who.alt || [])], name: who.name } : me;
    const tasks = await openTasks(env), ix = index(tasks), today = riyadhDay();
    const leaf = tasks.filter(t => Number(t.level) >= 2 && !hasKids(ix, t));
    // the founder's own tasks are the ones they OWN (first assignee), like the site; helper tasks are listed apart
    const isOwn = t => (t.assigneeEmails || [])[0] && tgt.emails.includes(t.assigneeEmails[0]);
    const own = leaf.filter(isOwn), helping = leaf.filter(t => !isOwn(t) && mine(t, tgt) && ['active', 'blocked'].includes(bucket(t.status)) && !(t.block && tgt.emails.includes(t.block.by)));
    const realBlock = t => bucket(t.status) === 'blocked' && t.block && t.block.by;
    const by = b => own.filter(t => bucket(t.status) === b && (b !== 'blocked' || realBlock(t))).sort((x, y) => String(x.deadline).localeCompare(String(y.deadline)));
    // a blocker needs a person and a reason; one without them (set straight in Notion) is a broken entry, never shown as a real blocker
    const broken = own.filter(t => bucket(t.status) === 'blocked' && !realBlock(t));
    const unblockAll = blkLine(tasks, tgt.emails), unblock = unblockAll.slice(0, BLK_MAX), inLine = unblockAll.length - unblock.length;
    const late = own.filter(t => t.deadline && t.deadline < today && ['active', 'todo'].includes(bucket(t.status)));
    // review: the owner's move (TO REVIEW) and what this person sent back and waits on (IN REVIEW)
    const inRv = t => t.review && bucket(t.status) === 'todo';
    const toReview = own.filter(inRv), sentRv = leaf.filter(t => inRv(t) && tgt.emails.includes(t.review.by) && !isOwn(t));
    const teamBlocked = leaf.filter(realBlock).length, teamBroken = leaf.filter(t => bucket(t.status) === 'blocked' && !realBlock(t)).length;
    const sec = (title, arr, opt) => arr.length ? `${title} (${arr.length})\n` + arr.slice(0, 12).map(t => line(ix, list, t, opt)).join('\n') + (arr.length > 12 ? `\n…${arr.length - 12} more` : '') : `${title}: none`;
    // blockers come first: unblocking people (and reviewing what they sent back) beats your own work
    return [`${tgt.name || tgt.email} · ${today} (Riyadh)`, 'FIRST, BLOCKERS: other people are waiting on these. Clear them before any other work.',
      sec('YOU MUST UNBLOCK', unblock, { who: true }) + (inLine ? `\n${inLine} paused blocker${inLine === 1 ? '' : 's'} behind these; the next one comes up when one of these is solved. Do not list them unless asked.` : ''), sec('TO REVIEW (your move: approve by marking Done, or send it back)', toReview),
      sec('BLOCKED (you wait on someone: chase them)', by('blocked')), sec('IN REVIEW (you sent it back, waiting on the owner)', sentRv),
      'THEN, YOUR WORK:', sec('ACTIVE (today)', by('active')), sec('OVERDUE', late), sec('PAUSED', own.filter(t => t.parked && bucket(t.status) === 'todo')), sec('TO DO (this week)', by('todo').filter(t => !late.includes(t) && !t.parked && !inRv(t))),
      ...(() => { const par = tasks.filter(t => Number(t.level) >= 2 && hasKids(ix, t) && isOwn(t) && bucket(t.status) === 'active'); return par.length ? ['IN PROGRESS through subtasks (parent tasks; their status follows the subtasks): ' + par.map(t => t.name + ' id:' + t.id).join('; ')] : []; })(),
      ...(broken.length ? [sec('BROKEN: marked blocked with no person or reason (fix: block properly with who + why, or set its real status)', broken)] : []),
      ...(helping.length ? [sec('HELPING ON (owned by others)', helping, { who: true })] : []),
      `Team: ${teamBlocked} blocked task(s) across the studio${teamBroken ? `, ${teamBroken} broken blocker entr${teamBroken === 1 ? 'y' : 'ies'} (no person or reason)` : ''}.`].join('\n\n');
  }
  if (name === 'map') {
    const tasks = await openTasks(env), ix = index(tasks), depth = Math.min(4, Math.max(1, Number(a.depth) || 2));
    let roots = a.under ? [orgFind(ix, tasks, a.under).t].filter(Boolean) : tasks.filter(t => Number(t.level) === 0 || !t.parentId);
    if (a.under && !roots.length) return orgFind(ix, tasks, a.under).no;
    const out = [];
    const walk = (t, d) => { const kids = [...(ix.kids.get(t.id) || []), ...(t.notionId && t.notionId !== t.id ? ix.kids.get(t.notionId) || [] : [])];
      out.push(`${'  '.repeat(d)}${stripObj(t.name)}${d ? ' [' + LABEL[(t.parked && bucket(t.status) === 'todo') ? 'paused' : bucket(t.status)] + ']' : ''}${kids.length ? ' (' + kids.length + ')' : ''} id:${t.id}`);
      if (d < depth) kids.sort((x, y) => String(x.name).localeCompare(String(y.name))).forEach(k => walk(k, d + 1)); };
    roots.sort((x, y) => String(x.name).localeCompare(String(y.name))).forEach(r => walk(r, 0));
    return out.join('\n') || 'Nothing open.';
  }
  if (name === 'find') {
    const tasks = await openTasks(env), ix = index(tasks), q = String(a.text || '').toLowerCase().split(/\s+/).filter(Boolean);
    const m = t => { const n = (t.name + ' ' + path(ix, t)).toLowerCase(); return q.every(w => n.includes(w)); };
    const hit = tasks.filter(m).slice(0, 15);
    const closed = hit.length < 15 ? (await queryEq(env, 'closedDay', riyadhDay())).filter(t => t.status !== 'Archived' && m(t)).slice(0, 15 - hit.length) : [];
    return hit.length || closed.length ? [...hit, ...closed].map(t => line(ix, list, t, { who: true })).join('\n') + (closed.length ? '\n(closed today ones can be reopened with update_task)' : '') : 'No open task, or task closed today, matches. Older closed tasks are not searched; ask for the id or check the trash (list_trash).';
  }
  if (name === 'tasks') {
    const tasks = await openTasks(env), ix = index(tasks);
    let arr = tasks.filter(t => Number(t.level) >= 2); const TLIM = Math.min(300, Math.max(1, Number(a.limit) || 40));
    if (a.person && a.person !== 'all') { const p = a.person === 'me' ? me : personOf(list, a.person); if (!p) return 'Unknown person.'; const em = p.emails || [p.email, ...(p.alt || [])]; arr = arr.filter(t => (t.assigneeEmails || []).some(e => em.includes(e))); }
    if (a.status) { const want = String(a.status).toLowerCase(), bk = t => (t.parked && bucket(t.status) === 'todo') ? 'paused' : bucket(t.status); arr = arr.filter(t => bk(t) === want); }
    if (a.under) { const rf = orgFind(ix, tasks, a.under), root = rf.t; if (!root) return rf.no; const ids = new Set([root.id, root.notionId].filter(Boolean));
      let grew = true; while (grew) { grew = false; tasks.forEach(t => { if (ids.has(t.parentId) && !ids.has(t.id)) { ids.add(t.id); if (t.notionId) ids.add(t.notionId); grew = true; } }); }
      arr = arr.filter(t => ids.has(t.parentId)); }
    arr.sort((x, y) => String(x.deadline).localeCompare(String(y.deadline)));
    return arr.length ? arr.slice(0, TLIM).map(t => line(ix, list, t, { who: true, par: 1, ix0: ix })).join('\n') + (arr.length > TLIM ? `\n…${arr.length - TLIM} more (limit=300 shows all)` : '') : 'None.';
  }
  if (name === 'add_task') {
    const tasks = await openTasks(env, true), ix = index(tasks), said = String(a.parent_id || '').trim(), pf = said ? orgFind(ix, tasks, said) : {}; let parent = pf.t, auto = '';
    let nm = capName(a.name).slice(0, 200); if (!nm) return 'Name is required.';
    if (said && !parent) return pf.no + ' Leave parent_id out and the right place is found for you. Nothing was made.';
    if (!parent || a.place_ok !== true) { const g = await orgGate(env, ix, tasks, nm, a.context, parent); if (g && g.to) { parent = g.to; auto = ` Placed by itself: ${g.why}.`; } else if (g) return g; }
    if (stripObj(nm).split(/\s+/).length > 5) return `Name too long ("${nm}"). Use 1-4 words and put the task under a more specific parent instead (map with depth 3-4).`;
    const plevel = Number(parent.level) || 0, level = plevel + 1;
    if (level === 1 && !/^\s*OBJ\s*[:\-]/i.test(nm)) nm = 'OBJ: ' + nm;
    const pid = parent.id;
    const dup = tasks.find(t => (t.parentId === pid || (parent.notionId && t.parentId === parent.notionId)) && String(t.name).trim().toLowerCase() === nm.toLowerCase());
    if (dup) return 'Already exists: ' + line(ix, list, dup);
    const tokz = x => new Set(stripObj(String(x || '')).toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/).filter(w => w.length > 2)), nt0 = tokz(nm);
    const near = [...(ix.kids.get(parent.id) || []), ...(parent.notionId ? ix.kids.get(parent.notionId) || [] : [])].filter(k => { const kt = tokz(k.name); if (!kt.size || !nt0.size) return false; let both = 0; nt0.forEach(w => { if (kt.has(w)) both++; }); return both / Math.min(nt0.size, kt.size) >= 0.6 || String(k.name).toLowerCase().includes(nm.toLowerCase()) || nm.toLowerCase().includes(String(k.name).toLowerCase()); }).slice(0, 3);
    const nearW = near.length ? '\nCHECK: this looks close to ' + near.map(k => `"${k.name}" (${LABEL[bucket(k.status)] || k.status}, id:${k.id})`).join(', ') + ' under the same parent. If it is the same work, trash the new one and use that.' : '';
    const owner = a.owner ? personOf(list, a.owner) : null; if (a.owner && !owner) return 'Unknown owner.';
    const ownerEmail = owner ? owner.email : me.email;
    const helpers = (a.helpers || []).map(h => personOf(list, h)).filter(Boolean).map(p => p.email).filter(e => e !== ownerEmail);
    const emails = [ownerEmail, ...helpers];
    // the parent was an Active task with no subtasks: it now becomes a parent (status from subtasks), so its own clock is booked
    // and, unless another status was asked for, the new subtask takes over Active (and the timer) so the work stays Active
    const becomesParent = Number(parent.level) >= 2 && !hasKids(ix, parent), parentWasActive = becomesParent && bucket(parent.status) === 'active';
    const status = parentWasActive && (!a.status || a.status === 'todo') ? 'ACTIVE' : ({ todo: 'TODO', active: 'ACTIVE', backlog: 'Backlog' }[a.status || 'todo'] || 'TODO');
    const deadline = /^\d{4}-\d{2}-\d{2}$/.test(String(a.deadline || '')) ? a.deadline : defaultDue(riyadhDay());
    const id = 'local_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
    const f = { name: nm, status, open: true, parentId: pid, parentName: parent.name,
      pillarName: plevel === 0 ? parent.name : (parent.pillarName || ''), objectiveId: plevel === 1 ? pid : (parent.objectiveId || ''), level,
      assigneeEmails: emails, assigneeNames: emails.map(e => { const p = personOf(list, e); return p ? p.name : e; }),
      deadline, priority: a.priority || '', ...(a.estimate_hours ? { estimate: Math.round(Number(a.estimate_hours) * 100) / 100 } : {}), source: 'mcp', createdBy: me.email, updatedBy: me.email, dirty: true,
      dirtyFields: ['name', 'status', 'deadline', ...(a.priority ? ['priority'] : []), ...(emails.length > 1 || ownerEmail !== me.email ? ['assignee'] : [])], notionId: null, closedDay: '' };
    await commit(env, [{ update: { name: `projects/${env.PROJECT || PROJECT_DEFAULT}/databases/(default)/documents/tasks/${id}`, fields: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, toV(v)])) },
      currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }, { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }]);
    if (a.context) await writeContext(env, id, a.context, 'replace', me.email);
    if (becomesParent && parent.actAt) await commit(env, [updateWrite(env, parent.id, closeAct(parent), [], me.email)]);
    const tn = status === 'ACTIVE' && ownerEmail === me.email ? await startTimer(env, me.email, { id, name: nm }) : '';
    const pn = becomesParent ? `\n"${parent.name}" is now a parent: its status follows its subtasks and its own clock time is kept.${parentWasActive && status === 'ACTIVE' ? ' This subtask took over Active' + (tn ? ' and the timer' : '') + '.' : ''}` : '';
    return (tn ? tn + '\n' : '') + `Created: ${nm} [${LABEL[bucket(status)]} · due ${deadline.slice(5)}] under ${path(ix, { parentId: pid })} · owner ${nameOfEmail(list, ownerEmail)} · id:${id}. Live now; Notion catches up in about a minute.${auto}` + pn + nearW + orgHint(ix, tasks, nm);
  }

  if (name === 'login' || name === 'time_off' || name === 'back') {
    const q = { name: me.name, notes: '', ts: String(Date.now()), submission_id: 'mcp_' + name + '_' + Date.now().toString(36), for_day: riyadhDay(), as_email: me.email };
    if (name === 'login') {
      const en = Number(a.energy), df = Number(a.difficulty), goal = String(a.goal || '').trim();
      if (!goal || !(en >= 1 && en <= 5) || !(df >= 1 && df <= 5)) return 'Ask the founder for today\'s goal (short text), morning energy 1-5 and expected difficulty 1-5, then call login again.';
      Object.assign(q, { mode: 'in', goal: goal.slice(0, 500), blocker_has: 'no', blocker_what: '', blocker_unblocker: '', energy_in: String(en), expected_diff: String(df) });
    } else if (name === 'back') {
      q.mode = 'back';
    } else {
      const REASONS = ['Medical / Doctor visit', 'Family commitment', 'School / Childcare', 'Coffee break', 'Bathroom', 'Religious observance', 'Work Meeting', 'Government appointment', 'Home emergency', 'Other'];
      const rs = (a.reasons || []).map(r => REASONS.find(x => x.toLowerCase() === String(r).toLowerCase()) || REASONS.find(x => x.toLowerCase().includes(String(r).toLowerCase())) || null);
      if (!rs.length || rs.includes(null)) return 'Pick reasons from: ' + REASONS.join(', ') + '.';
      if (rs.includes('Other') && !String(a.other_reason || '').trim()) return 'Give other_reason for "Other".';
      const days = (a.days && a.days.length ? a.days : [riyadhDay()]).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)); if (!days.length) return 'Days must be YYYY-MM-DD.';
      const hm = v => /^\d{1,2}:\d{2}$/.test(String(v || '')) ? String(v).padStart(5, '0') : '';
      const from = hm(a.from), to = hm(a.to); if ((a.from || a.to) && (!from || !to || from >= to)) return 'from and to must be HH:MM with from before to (or leave both out for the whole day).';
      const lab = d => ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(d + 'T12:00:00Z').getUTCDay()];
      Object.assign(q, { mode: 'off', for_day: days[0], off_days: days.join(','), off_day_labels: days.map(lab).join(','), off_from: from, off_to: to, off_full_day: from ? 'no' : 'yes', reasons: rs.join(' | '), other_reason: String(a.other_reason || '') });
    }
    if (a.dry_run === true) q.dry_run = '1';
    /* SPEED: time off answers at once. Today's window goes straight onto the live layer (the site shows it in a second),
       and the log server (team Telegram + log sheet) is called in the background */
    if (name === 'time_off' && a.dry_run !== true && CUR_CTX && CUR_CTX.waitUntil) {
      const today = riyadhDay(), em = me.email.toLowerCase();
      if (String(q.off_days).split(',').includes(today)) { try {
        const mt = await getDoc(env, 'meta/today');
        if (mt && mt.day === today) { const pe = (mt.people && mt.people[em]) || {}, off = (pe.off || []).concat([q.off_full_day === 'yes' ? { full: true, reason: q.reasons } : { from: q.off_from, to: q.off_to, reason: q.reasons }]);
          await commit(env, [{ update: { name: docName(env, 'meta/today'), fields: { people: { mapValue: { fields: { [em]: { mapValue: { fields: { off: toV(off) } } } } } } } }, updateMask: { fieldPaths: ['people.`' + em.replace(/`/g, '') + '`.off'] } }]); }
      } catch (e) { console.log('fast off', e.message); } }
      const bg = (async () => { q.id_token = await serviceIdToken(env); const r = await fetch(WRITE_LOG_URL + '?' + new URLSearchParams(q).toString(), { redirect: 'follow' }); try { await r.json(); } catch (e) {} })().catch(e => console.log('off bg', e.message));
      CUR_CTX.waitUntil(bg);
      return `Time off logged${q.off_full_day === 'yes' ? ' for the whole day' : ' ' + clock(toMin(q.off_from)) + ' to ' + clock(toMin(q.off_to))} (${q.reasons}). It shows on the site now; the team Telegram and the log sheet follow in a few seconds.`;
    }
    q.id_token = await serviceIdToken(env);
    const r = await fetch(WRITE_LOG_URL + '?' + new URLSearchParams(q).toString(), { redirect: 'follow' });
    let j = {}; try { j = await r.json(); } catch (e) { return 'The log server did not answer properly (' + r.status + '). Nothing was posted.'; }
    if (j.status === 'duplicate_ignored') return 'Already sent.';
    if (name === 'back') return j.status === 'ok' ? `Back: your time off ended at ${j.back_at || 'now'}${j.was_until ? ' (it was until ' + j.was_until + ')' : ''}. The team got it on Telegram; the site updates within a minute.` : 'Not ended: ' + (j.message || j.status || 'unknown error');
    if (j.status !== 'ok') return (name === 'login' ? 'Log In' : 'Time off') + ' not sent: ' + (j.message || j.status || 'unknown error');
    return (a.dry_run === true ? 'Checked (nothing posted). ' : 'Sent to the team Telegram and the log sheet. ') + (name === 'login' ? `Goal: ${q.goal} · energy ${q.energy_in}/5 · difficulty ${q.expected_diff}/5` : `Off ${q.off_days}${q.off_full_day === 'yes' ? ' (whole day)' : ' ' + q.off_from + '-' + q.off_to} · ${q.reasons}`);
  }
  if (name === 'today') {
    const who = a.person && a.person !== 'me' ? personOf(list, a.person) : null; if (a.person && a.person !== 'me' && !who) return 'Unknown person.';
    const em = who ? who.email : me.email, day = riyadhDay(), d = await getDoc(env, 'days/' + em);
    let ids = d && d.day === day ? (d.ids || []).slice() : [];
    const nm = async id => { const t = await getDoc(env, 'tasks/' + id); return t ? t : null; };
    const lab = t => LABEL[(t.parked && bucket(t.status) === 'todo') ? 'paused' : bucket(t.status)];
    if (a.action === 'list') { const rows = [], seen = new Set(); for (const id of ids) { const t = await nm(id); if (t && !t.deleted && t.name && t.status !== 'Archived' && !seen.has(t.id)) { seen.add(t.id); rows.push(`- ${t.name} [${lab(t)}] id:${t.id}`); } }
      const mine = who ? [who.email, ...(who.alt || [])] : (me.emails || [me.email]);
      const ot = await openTasks(env), oix = index(ot);
      ot.forEach(t => { const b = bucket(t.status); if (seen.has(t.id) || t.archived || !mine.includes((t.assigneeEmails || [])[0]) || !(b === 'active' || b === 'blocked' || (t.parked && b === 'todo'))) return;
        if (hasKids(oix, t)) return; seen.add(t.id); rows.push(`- ${t.name} [${lab(t)}] id:${t.id}`); });
      return `${who ? who.name : me.name}'s today:\n` + (rows.join('\n') || '(empty)'); }
    const t = await nm(String(a.id || '')); if (!t) return 'Task not found.';
    let note = '';
    if (a.action === 'add') {
      if (!['todo', 'active', 'blocked', 'backlog'].includes(bucket(t.status))) return 'Only To do, Active, Blocked or Backlog tasks can go into today.';
      if (!ids.includes(t.id)) ids.push(t.id);
      if (['todo', 'backlog'].includes(bucket(t.status))) note = '\n' + await callTool(env, who ? { email: who.email, emails: [who.email, ...(who.alt || [])], name: who.name } : me, 'update_task', { id: t.id, status: 'active' });
    } else { ids = ids.filter(x => x !== t.id);
      if (bucket(t.status) === 'active' || t.parked) note = '\n' + await callTool(env, who ? { email: who.email, emails: [who.email, ...(who.alt || [])], name: who.name } : me, 'update_task', { id: t.id, status: 'todo' }); }
    await commit(env, [setWrite(env, 'days/' + em, { day, ids: ids.slice(0, 40), by: who && who.email !== me.email ? me.email : 'AI' }, ['updatedAt'])]);
    return `${a.action === 'add' ? 'Added' : 'Removed'} "${t.name}" ${a.action === 'add' ? 'to' : 'from'} ${who ? who.name + "'s" : 'your'} today.` + note;
  }
  if (name === 'comment') {
    const t = await getDoc(env, 'tasks/' + a.id); if (!t) return 'Task not found.';
    const text = String(a.text || '').trim(); if (!text) return 'Empty comment.';
    const cid = 'mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await commit(env, [setWrite(env, 'comments/' + cid, { ...cmTo(t, me, text, list), taskId: t.id, text: text.slice(0, 4000), kind: 'comment', by: me.email, byName: String(me.name || '').split(' ')[0], dirty: true, source: 'mcp' }, ['at'])]);
    return `Comment added on "${t.name}" · cid:${cid}`;
  }
  if (name === 'now') {
    const pass = a.founder ? { founder: a.founder } : {};
    const [b, tm, fm] = await Promise.all([callTool(env, me, 'brief', { ...pass }), callTool(env, me, 'team', { ...pass }), callTool(env, me, 'for_me', { ...pass, days: 2, new_only: true, mark_seen: true })].map(x => x.catch(e => '(could not read: ' + e.message + ')')));
    return ['== YOU ==', b, '', '== TEAM TODAY ==', tm, '', '== WAITING FOR YOU ==', fm].join('\n');
  }
  if (name === 'vote') {
    const act = a.action;
    if (act === 'show') { const t = await getDoc(env, 'tasks/' + a.id); if (!t) return 'Task not found.'; const ps = await queryEq(env, 'taskId', t.id, 'polls'); return ps.length ? `Votes on "${t.name}":\n` + ps.map(p => pollText(p, list)).join('\n') : `No votes on "${t.name}".`; }
    if (act === 'create') {
      const t = await getDoc(env, 'tasks/' + a.id); if (!t) return 'Task not found.';
      const q = String(a.question || '').trim(), opts = (a.options || []).map(o => String(o).trim()).filter(Boolean).slice(0, 6);
      if (!q || opts.length < 2) return 'A vote needs a question and 2 to 6 options.';
      const pid = 'mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), cid = 'mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + 'v';
      const text = '🗳️ ' + q + '\n' + opts.map(o => '- ' + o).join('\n');
      await commit(env, [setWrite(env, 'polls/' + pid, { taskId: t.id, q: q.slice(0, 200), opts, votes: {}, closed: false, decided: null, by: me.email, byName: String(me.name || '') }, ['at', 'updatedAt']),
        setWrite(env, 'comments/' + cid, { ...cmTo(t, me, text, list), taskId: t.id, text, kind: 'comment', pollId: pid, by: me.email, byName: String(me.name || '').split(' ')[0], dirty: true, source: 'mcp' }, ['at'])]);
      return `Vote added on "${t.name}" (pid:${pid}). It shows in the comments with the options to click.`;
    }
    const p = await getDoc(env, 'polls/' + a.pid); if (!p) return 'Vote not found (pid from vote show or get_task).';
    if (act === 'delete') {   // only whoever made the vote; its comment card goes with it
      if (!(me.emails || [me.email]).includes(p.by)) return 'Only the person who made this vote can delete it.';
      const cms = await queryEq(env, 'pollId', p.id, 'comments');
      await commit(env, [{ delete: docName(env, 'polls/' + p.id) }, ...cms.map(c => ({ delete: docName(env, 'comments/' + c.id) }))]);
      return `Vote "${p.q}" deleted, with its comment.`;
    }
    if (act === 'vote') {
      if (p.closed) return 'That vote is closed.'; const i = pickOpt(p, a.choice); if (i < 0) return 'No such option. Options: ' + (p.opts || []).map((o, k) => `${k + 1}. ${o}`).join(', ');
      const votes = Object.assign({}, p.votes || {}), k = voteKey(me.email), removed = votes[k] === i; if (removed) delete votes[k]; else votes[k] = i;
      await commit(env, [{ update: { name: docName(env, 'polls/' + p.id), fields: { votes: toV(votes) } }, updateMask: { fieldPaths: ['votes'] }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }]);
      return (removed ? 'Vote removed.' : `Voted "${p.opts[i]}".`) + '\n' + pollText({ ...p, votes }, list);
    }
    if (act === 'decide' || act === 'close') {
      const i = act === 'decide' ? pickOpt(p, a.choice) : -1; if (act === 'decide' && i < 0) return 'No such option. Options: ' + (p.opts || []).map((o, k) => `${k + 1}. ${o}`).join(', ');
      const f = { closed: toV(true), ...(i >= 0 ? { decided: toV(i), decidedBy: toV(me.email) } : {}) };
      const writes = [{ update: { name: docName(env, 'polls/' + p.id), fields: f }, updateMask: { fieldPaths: Object.keys(f) }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }, ...(i >= 0 ? [{ fieldPath: 'decidedAt', setToServerValue: 'REQUEST_TIME' }] : [])] }];
      await commit(env, writes);
      return i >= 0 ? `Decided: "${p.opts[i]}". The vote card shows the decision (no extra comment).` : 'Vote closed without a decision.';
    }
    return 'Unknown action.';
  }
  if (name === 'tick' && !a.cid && a.id) {   // a checkbox on the task's page: flips that block only, nothing else on the page changes
    const d = await getDoc(env, 'docs/' + a.id); const ord = d && d.b ? (d.order || Object.keys(d.b)).filter(k => d.b[k] && d.b[k].k === 'to_do') : [];
    if (!ord.length) return 'That task page has no checkboxes.';
    const want = (Array.isArray(a.items) && a.items.length ? a.items : [a.item]).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
    if (!want.length) return 'Say which item: its number (1 = first page checkbox) or part of its text, or items=[...] for several.';
    const hit = [], miss = [];
    want.forEach(it => { const k = /^\d+$/.test(it) ? ord[+it - 1] : ord.find(x => htmlText(d.b[x].t).toLowerCase().includes(it.toLowerCase())); if (k && !hit.includes(k)) hit.push(k); else if (!k) miss.push(it); });
    if (!hit.length) return 'No such page item. Items: ' + ord.map((k, i) => `${i + 1}. ${htmlText(d.b[k].t)}${d.b[k].x ? ' (ticked)' : ''}`).join(' | ');
    const f = {}, paths = [];
    hit.forEach(k => { const on = typeof a.done === 'boolean' ? a.done : !d.b[k].x; f[k] = on; paths.push('b.' + k + '.x'); });
    const w = { update: { name: docName(env, 'docs/' + a.id), fields: { b: { mapValue: { fields: Object.fromEntries(hit.map(k => [k, { mapValue: { fields: { x: toV(f[k]) } } }])) } }, notionSig: toV('mcp'), updatedBy: toV(me.email) } },
      updateMask: { fieldPaths: [...paths, 'notionSig', 'updatedBy'] }, currentDocument: { exists: true }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] };
    await commit(env, [w]);
    const open = ord.filter(k => !(k in f ? f[k] : d.b[k].x)).length;
    return hit.map(k => `${f[k] ? 'Ticked' : 'Unticked'}: ${htmlText(d.b[k].t)}`).join('\n') + `\nPage checklist: ${ord.length - open}/${ord.length} done.` + (miss.length ? '\nNot found: ' + miss.join(', ') : '');
  }
  if (name === 'tick') {
    if (!a.cid) return 'Give cid (a comment checklist) or id (the task page checklist).';
    const c = await getDoc(env, 'comments/' + a.cid);
    if (!c && await getDoc(env, 'docs/' + a.cid)) return await callTool0(env, me, 'tick', { ...a, id: a.cid, cid: '' });   // a task id given as cid: tick that task's page
    if (!c || c.deleted) return 'Comment not found. For a checkbox on the task page, pass the task id as id (not cid).';
    const lines = cmEff(c).split('\n'), boxes = lines.map((l, i) => /^\s*[-*•]\s+\[( |x|X)\]/.test(l) ? i : -1).filter(i => i >= 0);
    if (!boxes.length) return 'That comment has no checklist.';
    const it = String(a.item || '').trim(); let n = /^\d+$/.test(it) ? boxes[+it - 1] : boxes.find(i => lines[i].toLowerCase().includes(it.toLowerCase()));
    if (n == null) return 'No such item. Items: ' + boxes.map((i, k) => `${k + 1}. ${lines[i].replace(/^\s*[-*•]\s+\[.\]\s*/, '')}`).join(' | ');
    const on = typeof a.done === 'boolean' ? a.done : /\[ \]/.test(lines[n]), ticks = Object.assign({}, (c.ticks && typeof c.ticks === 'object') ? c.ticks : {}, { [n]: on });
    await commit(env, [{ update: { name: docName(env, 'comments/' + c.id), fields: { ticks: toV(ticks) } }, updateMask: { fieldPaths: ['ticks'] }, updateTransforms: [{ fieldPath: 'ticksAt', setToServerValue: 'REQUEST_TIME' }] }]);
    const after = cmEff({ ...c, ticks }), left = (after.match(/^\s*[-*•]\s+\[ \]/gm) || []).length;
    return `${on ? 'Ticked' : 'Unticked'}: ${lines[n].replace(/^\s*[-*•]\s+\[.\]\s*/, '')}. ${left ? left + ' left open.' : 'The whole checklist is done.'}`;
  }
  if (name === 'for_me') {
    const days = Math.min(30, Math.max(1, Number(a.days) || 7)), since = Date.now() - days * 864e5, mine = new Set((me.emails || [me.email]).map(e => String(e).toLowerCase()));
    const seen = new Map();
    for (const e of mine) { const rows = await fs(env, ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'comments' }], where: { fieldFilter: { field: { fieldPath: 'to' }, op: 'ARRAY_CONTAINS', value: toV(e) } } } }) });
      rows.filter(r => r.document).map(r => docObj(r.document)).forEach(c => seen.set(c.id, c)); }
    let items = [...seen.values()].filter(c => !c.deleted && !mine.has(String(c.by || '').toLowerCase()) && Date.parse(c.at || 0) >= since).sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 30);
    // seen: what this founder's AI already showed them (fm/<email>.seenAt); new_only hides those, mark_seen moves the mark to now
    const fm = (a.new_only || a.mark_seen) ? await getDoc(env, 'fm/' + me.email) : null, seenAt = Number(fm && fm.seenAt) || 0, nAll = items.length;
    if (a.new_only) items = items.filter(c => Date.parse(c.at || 0) > seenAt);
    if (a.mark_seen && nAll) await commit(env, [setWrite(env, 'fm/' + me.email, { seenAt: Date.now() })]);
    if (!items.length) return a.new_only ? `Nothing new for you${nAll ? ` (${nAll} older item${nAll === 1 ? '' : 's'} already seen; for_me lists them)` : ''}.` : `Nothing for you in the last ${days} days.`;
    const all = await openTasks(env), names = new Map(all.map(t => [t.id, t.name]));
    const lineUp = new Set(blkLine(all, [...mine]).slice(BLK_MAX).map(t => t.id)); if (lineUp.size) items = items.filter(c => !(c.kind === 'block' && lineUp.has(c.taskId)));   // blockers still in line stay quiet until it is their turn
    if (!items.length) return 'Nothing new for you.';
    for (const id of [...new Set(items.map(c => c.taskId))].filter(id => id && !names.has(id)).slice(0, 15)) { const t = await getDoc(env, 'tasks/' + id).catch(() => null); names.set(id, t && !t.deleted ? t.name : '(deleted task)'); }   // closed tasks are not in the open list
    const nameOf = id => names.get(id) || id;
    return `For you (last ${days} days, newest first):\n` + items.map(c => `- ${nameOf(c.taskId)} · ${c.byName || nameOfEmail(list, c.by)} · ${ago(c.at)}${c.kind === 'block' ? ' · BLOCKER' : c.kind === 'unblock' ? ' · SOLVED' : ''}${/@/.test(c.text || '') ? '' : ''}: ${cmEff(c).replace(/\s+/g, ' ').slice(0, 160)} (task id:${c.taskId} cid:${c.id})`).join('\n');
  }
  if (name === 'edit_comment' || name === 'delete_comment') {
    const c = await getDoc(env, 'comments/' + a.cid); if (!c || c.deleted) return 'Comment not found.';
    if (!me.emails.includes(c.by)) return 'You can only change your own comments.';
    if (name === 'edit_comment') { const v = String(a.text || '').trim(); if (!v) return 'Empty text; use delete_comment to remove it.';
      await commit(env, [{ update: { name: docName(env, 'comments/' + c.id), fields: { text: toV(v.slice(0, 4000)), edited: toV(true) } }, updateMask: { fieldPaths: ['text', 'edited'] }, updateTransforms: [{ fieldPath: 'editedAt', setToServerValue: 'REQUEST_TIME' }] }]);
      return 'Comment edited.'; }
    await commit(env, [{ update: { name: docName(env, 'comments/' + c.id), fields: { text: toV(''), deleted: toV(true), deletedBy: toV(me.email) } }, updateMask: { fieldPaths: ['text', 'deleted', 'deletedBy'] }, updateTransforms: [{ fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' }] }]);
    return 'Comment deleted from the site.' + (c.notionCommentId ? ' Its copy in Notion is still there (Notion does not allow deleting it from here); remove it in Notion if it holds anything private.' : ' It never reached Notion.');
  }
  if (name === 'team') {
    const td = await getDoc(env, 'meta/today'), day = riyadhDay(), tasks = await openTasks(env), ix = index(tasks);
    const ppl = td && td.day === day ? td.people || {} : {}, out = [];
    for (const p of list) {
      const x = ppl[p.email] || {}, em = [p.email, ...(p.alt || [])], first = String(p.name).split(' ')[0];
      const act = tasks.filter(t => (t.assigneeEmails || [])[0] && em.includes(t.assigneeEmails[0]) && !hasKids(ix, t) && Number(t.level) >= 2);
      const A = act.filter(t => bucket(t.status) === 'active').map(t => t.name), B = act.filter(t => bucket(t.status) === 'blocked').map(t => t.name + (t.block && t.block.by ? ' (waiting on ' + nameOfEmail(list, t.block.by) + ')' : ' (BROKEN: no person or reason)'));
      const off = (x.off || []).map(w => w.full ? 'off all day' : `off ${w.from}-${w.to}`).join(', ');
      out.push(`${first}: ${x.loginAt ? 'in ' + x.loginAt : 'not logged in'}${x.loggedOut ? ', out ' + x.logoutAt : ''}${off ? ' · ' + off + (x.offNow ? ' (' + x.offNow + ')' : '') : ''}${x.goal ? '\n  goal: ' + x.goal : ''}\n  active: ${A.join('; ') || '-'}${B.length ? '\n  blocked: ' + B.join('; ') : ''}`);
    }
    return `Team · ${day}\n` + out.join('\n');
  }
  if (name === 'show') {
    { const m = String(a.cid || a.id || '').match(/^\s*search(?:\s*:\s*([\s\S]*))?$/i); if (m && a.search == null) a = { ...a, id: '', cid: '', search: (m[1] || '').trim() }; }   /* chats that started before search existed: id or cid = "search:<words>" */
    if (a.close_search || /^\s*close(\s+the)?\s+search\s*$/i.test(String(a.cid || a.id || a.search || ''))) {   // close the site's search
      await commit(env, [{ update: { name: docName(env, 'days/' + me.email), fields: { focus: toV({ closeSearch: true, at: Date.now(), by: 'AI' }) } }, updateMask: { fieldPaths: ['focus'] } }]);
      return 'Search is closed on the site.'; }
    if (a.search != null && !a.id) {   // open the site's search with these words typed in
      await commit(env, [{ update: { name: docName(env, 'days/' + me.email), fields: { focus: toV({ search: String(a.search).slice(0, 120), at: Date.now(), by: 'AI' }) } }, updateMask: { fieldPaths: ['focus'] } }]);
      return a.search ? `Search is open on the site with "${a.search}" typed in.` : 'Search is open on the site.'; }
    if (!a.id) return 'show needs id (a task) or search (words to search for).';
    const tP = getDoc(env, 'tasks/' + a.id);
    if (a.highlight || /^(text|line|section|link|kind|table|emoji|image|code|callout|checkbox|toggle|quote|heading|divider|mention|file|page)\b/i.test(String(a.cid || ''))) getDoc(env, 'docs/' + a.id).catch(() => {});   // the page, read at the same time
    else if (!a.cid) {   // plain show: open it on the site and read its name at the same time (one round trip, not two)
      const [t0] = await Promise.all([tP, commit(env, [{ update: { name: docName(env, 'days/' + me.email), fields: { focus: toV({ id: a.id, at: Date.now(), by: 'AI' }) } }, updateMask: { fieldPaths: ['focus'] } }])]);
      return t0 && !t0.deleted ? `Showing "${t0.name}" on the site now.` : 'Task not found.'; }
    const t = await tP; if (!t || t.deleted) return 'Task not found.';
    let hl = null, miss = '', what = '';
    // older chats only know id + cid: "text:…", "line:…", "section:…" or "page" in cid mean a highlight too
    { const m = String(a.cid || '').match(/^(text|line|section|link|kind|table|emoji|image|code|callout|checkbox|toggle|quote|heading|divider|mention|file|page)(?::\s*([\s\S]*))?$/i); if (m && !a.highlight) { const f = m[1].toLowerCase(), v = m[2] || ''; a = { ...a, cid: '', highlight: ['text', 'line', 'section', 'page'].includes(f) ? { [f]: f === 'page' ? true : v } : f === 'kind' ? { kind: v.split(/\s*:\s*/)[0], match: v.split(/\s*:\s*/).slice(1).join(':') } : { kind: f, match: v } }; } }
    const h = a.highlight && typeof a.highlight === 'object' ? a.highlight : null;
    if (h && !a.cid) {   // work out which page blocks to point at; the site only opens, scrolls and highlights them
      const d = await getDoc(env, 'docs/' + t.id), order = d && d.b ? (d.order || Object.keys(d.b)).filter(k => d.b[k]) : [];
      const txt = k => { const b = d.b[k]; if (b.k === 'table') { let rows = []; try { rows = b.rows || JSON.parse(b.rj || '[]'); } catch (e) {} return rows.map(r => r.map(htmlText).join(' ')).join(' '); } return htmlText(b.t); };
      const lines = order.filter(k => txt(k).trim() || !['paragraph'].includes(d.b[k].k));
      const has = (k, q) => txt(k).toLowerCase().includes(String(q).toLowerCase().trim());
      const lvl = b => /^heading_(\d)/.test(b.k) ? +b.k.slice(8) : b.k === 'toggle' && b.lv ? b.lv : 0;
      const raw = k => String(d.b[k].t || '') + ' ' + String(d.b[k].rj || '') + ' ' + String(d.b[k].url || '');   /* links: the address lives in the HTML, not the shown text */
      const isLink = k => /<a\s|data-tk=|https?:\/\//i.test(raw(k)) || ['bookmark', 'embed', 'file', 'link_to_page'].includes(d.b[k].k);
      if (h.page) { hl = { page: true }; what = 'the whole page'; }
      else if ((h.kind || h.link != null) && h.link !== false) {   /* any element by its type: table, link, emoji, image, code, callout, checkbox, toggle, quote, heading, divider, mention, file; plus words or a number */
        const KA = { link: 'link', links: 'link', url: 'link', table: 'table', tables: 'table', emoji: 'emoji', emojis: 'emoji', image: 'image', picture: 'image', photo: 'image', img: 'image', code: 'code', callout: 'callout', note: 'callout', checkbox: 'to_do', check: 'to_do', todo: 'to_do', 'to-do': 'to_do', to_do: 'to_do', checklist: 'to_do', toggle: 'toggle', quote: 'quote', heading: 'heading', title: 'heading', header: 'heading', divider: 'divider', line: 'divider', mention: 'mention', tag: 'mention', file: 'file', attachment: 'file', bullet: 'bulleted_list_item', list: 'list', number: 'numbered_list_item', numbered: 'numbered_list_item', task: 'tlink', button: 'tlink', 'page break': 'pagebreak', break: 'pagebreak' };
        const kq = String(h.kind || 'link').trim().toLowerCase(), kind = KA[kq] || KA[kq.replace(/s$/, '')] || kq;
        const EMO = /\p{Extended_Pictographic}/u;
        const isK = k => { const b = d.b[k], r = raw(k);
          if (kind === 'link') return isLink(k); if (kind === 'emoji') return EMO.test(htmlText(b.t)) || (b.k === 'callout' && !!b.em);
          if (kind === 'heading') return /^heading_/.test(b.k) || (b.k === 'toggle' && !!b.lv); if (kind === 'list') return /_list_item$/.test(b.k);
          if (kind === 'mention') return /class="mention"/.test(r); if (kind === 'tlink') return /data-tk=/.test(r);
          if (kind === 'file') return b.k === 'file' || b.k === 'pdf'; if (kind === 'image') return b.k === 'image';
          return b.k === kind; };
        const pool = order.filter(isK), q = String(h.link === true || h.link == null ? (h.match || '') : h.link).trim().toLowerCase();
        const k = !q ? pool[0] : /^\d+$/.test(q) ? pool[+q - 1] : pool.find(x => has(x, q) || raw(x).toLowerCase().includes(q));
        if (k) { hl = { bids: [k] }; what = (pool.length > 1 ? (pool.indexOf(k) + 1) + ' of ' + pool.length + ' ' : 'the ') + kq + ' "' + (txt(k) || d.b[k].k).slice(0, 60) + '"'; }
        else miss = pool.length ? 'a ' + kq + ' matching "' + q + '" (the page has ' + pool.length + ')' : 'any ' + kq; }
      else if (h.text) { const k = lines.find(x => has(x, h.text)) || lines.find(x => raw(x).toLowerCase().includes(String(h.text).toLowerCase().trim())); if (k) { hl = { bids: [k], phrase: String(h.text).trim() }; what = '"' + String(h.text).trim() + '"'; } else miss = 'the text "' + h.text + '"'; }
      else if (h.line != null && h.line !== '') { const q = String(h.line).trim(), k = /^\d+$/.test(q) ? lines[+q - 1] : lines.find(x => has(x, q)); if (k) { hl = { bids: [k] }; what = 'line ' + (lines.indexOf(k) + 1) + ': "' + txt(k).slice(0, 60) + '"'; } else miss = 'line ' + q + (/^\d+$/.test(q) ? ' (the page has ' + lines.length + ' lines)' : ''); }
      else if (h.section) { const hk = lines.find(x => lvl(d.b[x]) && has(x, h.section)) || lines.find(x => d.b[x].k === 'toggle' && has(x, h.section));
        if (hk) { const hb = d.b[hk], L = lvl(hb) || 9, hd = hb.d || 0, i0 = order.indexOf(hk), out = [hk];
          for (let i = i0 + 1; i < order.length; i++) { const b = d.b[order[i]], bl = lvl(b), bd = b.d || 0;
            if (hb.k === 'toggle') { if (bd <= hd) break; } else if (bd < hd || (bl && bl <= L && bd <= hd)) break;   // a toggle holds its indented lines; a heading runs to the next heading of the same or higher level
            out.push(order[i]); }
          hl = { bids: out, section: true }; what = 'the section "' + txt(hk).slice(0, 60) + '" (' + out.length + ' line' + (out.length === 1 ? '' : 's') + ')'; }
        else miss = 'a section called "' + h.section + '"'; }
      else miss = 'nothing to highlight (give text, line, section or page)';
    }
    await commit(env, [{ update: { name: docName(env, 'days/' + me.email), fields: { focus: toV({ id: t.id, at: Date.now(), by: 'AI', ...(a.cid ? { cm: String(a.cid) } : {}), ...(hl ? { hl } : {}) }) } }, updateMask: { fieldPaths: ['focus'] } }]);
    if (a.cid) return `Showing that message on "${t.name}" on the site now: comments opened, message highlighted.`;
    if (miss) { let pl = ''; try { const d = await getDoc(env, 'docs/' + t.id), od = d && d.b ? (d.order || Object.keys(d.b)).filter(k => d.b[k] && (htmlText(d.b[k].t) || d.b[k].k !== 'paragraph')) : []; pl = od.slice(0, 40).map((k, n) => (n + 1) + '. [' + d.b[k].k.replace(/_list_item|_/g, ' ').trim() + '] ' + htmlText(d.b[k].t).slice(0, 70)).join('\n'); } catch (e) {}
      return `NOT FOUND: ${miss} is not on the page of "${t.name}". The task is open on the site.` + (pl ? `\nThe page's lines (retry right away with highlight.line=<number>, no other call needed):\n${pl}` : ' The page is empty.'); }
    return hl ? `Showing ${what} on "${t.name}" on the site now (highlighted).` : `Showing "${t.name}" on the site now.`;
  }
  if (name === 'solve_blocker') {
    const t = await getDoc(env, 'tasks/' + a.id); if (!t) return 'Task not found.';
    if (bucket(t.status) !== 'blocked') return `"${t.name}" is not blocked.`;
    if (!(t.block && t.block.by)) return await callTool(env, me, 'update_task', { id: t.id, status: a.status || 'todo' }) + ' (It had no blocker set; status fixed.)';
    // the blocker solving their own ask hands it back: To do with the owner, marked Ready for review
    const rv = String(t.block.by).toLowerCase() === String(me.email).toLowerCase() && String((t.assigneeEmails || [])[0] || '').toLowerCase() !== String(me.email).toLowerCase();
    const back = rv ? 'todo' : (a.status || ({ TODO: 'todo', ACTIVE: 'active', DONE: 'done', Backlog: 'backlog' }[t.block.prev] || 'active'));
    const out = await callTool(env, me, 'update_task', { id: t.id, status: back, solved_how: a.how, _review: rv });
    return rv ? out + ' It is now Ready for review with ' + nameOfEmail(list, t.assigneeEmails[0]) + '.' : out;
  }
  if (name === 'get_task') { let CM_GT = null;
    const t = await getDoc(env, 'tasks/' + a.id); if (!t || t.deleted) return 'Task not found.';
    const tasks = await openTasks(env), ix = index(tasks.some(x => x.id === t.id) ? tasks : [...tasks, t]);
    const kids = [...(ix.kids.get(t.id) || []), ...(t.notionId ? ix.kids.get(t.notionId) || [] : [])];
    const who = (t.assigneeEmails || []).map(e => nameOfEmail(list, e)), ctx = await readContext(env, t.id);
    const tm = await liveTimer(env, me.email);
    return [`${t.name}  (id:${t.id})`, `Where: ${path(ix, t) || t.pillarName || '-'}`,
      ...(t.type && t.type !== 'work' ? [`Type: ${t.type === 'milestone' ? 'Milestone' + (t.start ? ' (range ' + t.start + ' to ' + (t.deadline || '?') + ')' : ' (one day: ' + (t.deadline || 'no date') + ')') : 'Routine, ' + repTxtW(t) + (routineDue(t, workDay()) ? ' · today: ' + ((t.occ || {})[workDay()] || 'not ticked yet') : ' · not today')}`] : []),
      `Status: ${(t.review && bucket(t.status) === 'todo') ? 'Ready for review (from ' + nameOfEmail(list, t.review.by) + ')' : (t.parked && bucket(t.status) === 'todo') ? 'Paused' : bucket(t.status) === 'blocked' ? (hasKids(ix, t) ? 'Blocked (a subtask under it is waiting)' : 'Blocked (' + blockLabelOf(t) + ')') : t.status === 'Archived' ? 'In the trash' : (LABEL[bucket(t.status)] || t.status)} · Priority: ${t.priority || '-'} · Deadline: ${t.deadline || '-'}`,
      `Owner: ${who[0] || '-'}${who.length > 1 ? ' · Helpers: ' + who.slice(1).join(', ') : ''}`,
      `Hours booked (day sheets / Log Out, from the timer and log_hours): ${Number(t.hours) || 0}h${t.estimate ? ' of ' + t.estimate + 'h estimated' : ''}${tm && tm.task === t.id ? ' · your timer is ' + (tm.paused ? 'paused' : 'running') + ' on it' : ''}`,
      (() => { const pp = tmPeopleW(t, kids.length > 0); return pp.length ? 'Time in status (the clock the site shows, working hours only: Sunday to Thursday, 9 to 5 without the 1 to 2 break): ' + fmtMs(actTotalW(t, kids.length > 0)) + ' · ' + pp.map(p => `${nameOfEmail(list, p.email)}${p.act ? ' ' + fmtMs(p.act) : ''}${p.blk ? ' (blocking ' + fmtMs(p.blk) + ')' : ''}`).join(', ') : 'Time worked: none yet (starts when it goes Active)'; })(),
      t.block && t.block.by ? (bucket(t.status) === 'blocked' ? `Blocked by ${nameOfEmail(list, t.block.by)}${t.block.day ? ' since ' + t.block.day : ''}: ${t.block.why}` : `Blocker on record (not active now, the task left Blocked without solving): ${nameOfEmail(list, t.block.by)}: ${t.block.why}`) : '',
      `Created ${String(t.createdAt || '').slice(0, 10) || '?'} by ${nameOfEmail(list, t.createdBy) || '?'}${(g => g && !(list.find(p => p.email === ownerOf(t)) || { alt: [] }).alt?.includes(g) && g !== ownerOf(t) ? ' · Given by ' + nameOfEmail(list, g) + ' to ' + nameOfEmail(list, ownerOf(t)) : '')(t.assignedBy || t.createdBy)} · Last change ${String(t.updatedAt || '').slice(0, 16).replace('T', ' ')} UTC by ${nameOfEmail(list, t.updatedBy) || '?'}${t.closedDay ? ' · Closed ' + t.closedDay : ''}`,
      kids.length ? 'Subtasks:\n' + kids.map(k => line(ix, list, k, { path: false, who: true })).join('\n') : '',
      'Context:\n' + (ctx || '(empty)'),
      ...(await (async () => { const cm = (await (CM_GT || (CM_GT = queryEq(env, 'taskId', t.id, 'comments')))).filter(c => !c.deleted).sort((x, y) => String(x.at).localeCompare(String(y.at)));
        const items = []; String(ctx || '').split('\n').forEach(l => { const m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/); if (m) items.push({ d: m[1] !== ' ', tx: m[2], w: 'page', pn: items.filter(x => x.w === 'page').length + 1 }); });
        cm.forEach(c => { let n = 0; cmEff(c).split('\n').forEach(l => { const m = l.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/); if (m) items.push({ d: m[1] !== ' ', tx: m[2], w: 'comment', cid: c.id, n: n++ }); }); });
        if (!items.length) return [];
        const d = items.filter(x => x.d).length;
        return [`Checklist: ${d}/${items.length} done (${Math.round(d / items.length * 100)}%), page first then comments:\n` + items.map(x => `- [${x.d ? 'x' : ' '}] ${x.tx} (${x.d ? 'ticked' : 'open'} · ${x.w === 'page' ? 'page item ' + x.pn + ': tick with id + item' : 'comment cid:' + x.cid + ' item ' + (x.n + 1) + ': tick with cid + item'})`).join('\n')]; })()),
      ...(await (async () => { const sm = sinceMs(a.since), cAll = (await (CM_GT || (CM_GT = queryEq(env, 'taskId', t.id, 'comments')))).filter(c => !c.deleted && (!sm || Date.parse(c.at || 0) > sm)).sort((x, y) => String(x.at).localeCompare(String(y.at)));
        const cm = a.comments === 'all' ? cAll : cAll.slice(-15), more = cAll.length - cm.length;
        return cm.length ? [`Comments${sm ? ' since ' + new Date(sm).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''} (${cm.length}${more ? ' newest; ' + more + ' older: comments=all' : ''}, newest last):\n` + cm.map(c => `- ${c.byName || nameOfEmail(list, c.by)} (${String(c.at || '').slice(0, 16).replace('T', ' ')}${c.edited ? ', edited' : ''}${c.kind === 'unblock' ? ', SOLVED' : c.kind === 'block' ? ', BLOCKED' : ''}${c.pollId ? ', VOTE pid:' + c.pollId : ''}): ${cmEff(c).slice(0, 3000)} cid:${c.id}`).join('\n')] : (sm ? ['No comments since then.'] : []); })()),
      ...(await (async () => { const ps = await queryEq(env, 'taskId', t.id, 'polls'); return ps.length ? ['Votes:\n' + ps.map(p => pollText(p, list)).join('\n')] : []; })())].filter(Boolean).join('\n');
  }
  if (name === 'timer') {
    const act = a.action, tm = await liveTimer(env, me.email);
    if (act === 'status') return tm ? `${tm.paused ? 'Paused' : 'Running'} on "${tm.name}" · ${fmtMin((tm.acc || 0) + (tm.paused ? 0 : minsBetween(tm.start, Date.now())))} so far.` : 'No timer running.';
    if (act === 'pause') { if (!tm || tm.paused) return tm ? 'Already paused.' : 'No timer running.'; await commit(env, [setWrite(env, 'timers/' + me.email, { ...tm, paused: true, pausedAt: Date.now(), acc: (tm.acc || 0) + minsBetween(tm.start, Date.now()) })]); return `Paused "${tm.name}".`; }
    if (act === 'resume') { if (!tm || !tm.paused) return tm ? 'It is running.' : 'No timer to resume.'; await commit(env, [setWrite(env, 'timers/' + me.email, { ...tm, paused: false, start: Date.now(), pausedAt: 0 })]); return `Resumed "${tm.name}".`; }
    if (act === 'stop') return (await stopTimer(env, me.email)) || 'No timer running.';
    if (act === 'start') { return await callTool(env, me, 'update_task', { id: a.id, status: 'active' }); }
    return 'Unknown action.';
  }
  if (name === 'day') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(a.day || '')) ? a.day : riyadhDay();
    const sh = await getDoc(env, 'hours/' + day + '_' + me.email), tm = await liveTimer(env, me.email);
    const tasks = await openTasks(env), ixd = index(tasks), active = tasks.filter(t => mine(t, me) && bucket(t.status) === 'active' && !hasKids(ixd, t) && Number(t.level) >= 2);
    const closed = (await queryEq(env, 'closedDay', day)).filter(t => mine(t, me) && t.status !== 'Archived');
    const items = (sh && sh.items) || [];
    return [`${me.name} · day sheet ${day}`, items.length ? items.map(i => `- ${i.name}: ${fmtMin(i.min)} id:${i.id}`).join('\n') + `\nTotal: ${fmtMin(sh.total || 0)}` : 'Nothing booked yet.',
      tm ? `Timer: ${tm.paused ? 'paused' : 'running'} on "${tm.name}" (${fmtMin((tm.acc || 0) + (tm.paused ? 0 : minsBetween(tm.start, Date.now())))} not yet booked)` : 'Timer: none',
      'Active now:\n' + (active.map(t => `- ${t.name} id:${t.id}`).join('\n') || '-'), 'Closed that day:\n' + (closed.map(t => `- ${t.name} [${LABEL[bucket(t.status)] || t.status}] id:${t.id}`).join('\n') || '-')].join('\n\n');
  }
  if (name === 'delete_task') return 'Not deleted: tasks are never deleted in OFF BOX Ops (studio rule). It stays in the trash, restorable with restore_task.';
  if (name === 'trash_task' || name === 'restore_task' || name === 'delete_task') {
    const t = await getDoc(env, 'tasks/' + a.id);
    // a deleted task leaves a tiny marker (no name, no content) so every cached copy of the task list drops it too
    const tomb = id => setWrite(env, 'tasks/' + id, { open: false, archived: true, deleted: true, status: 'Deleted' }, ['updatedAt']);
    if (!t && name === 'delete_task' && a.confirm === true && /^[A-Za-z0-9_-]{6,64}$/.test(String(a.id || ''))) { await commit(env, [tomb(a.id)]); return 'Already deleted; cleared from every list.'; }
    if (!t || t.deleted) return 'Task not found.';
    if (name === 'trash_task') {
      if (t.status === 'Archived') return 'Already in the trash.';
      if (bucket(t.status) === 'blocked' && t.block && t.block.by && String(t.block.by).toLowerCase() === String(me.email).toLowerCase() && String((t.assigneeEmails || [])[0] || '').toLowerCase() !== String(me.email).toLowerCase()) return `You are the blocker on "${t.name}", so you cannot trash it. Use solve_blocker (Ready for review).`;
      const tasks = await openTasks(env, true); if (hasKids(index(tasks), t)) return `"${t.name}" has subtasks. Move or trash those first.`;
      const tm = await getTimer(env, me.email), note = tm && tm.task === t.id ? await stopTimer(env, me.email) : '';
      const clk = {}; if (bucket(t.status) === 'active' && t.actAt) { const m = { act: { ...((t.tm && t.tm.act) || {}) }, blk: { ...((t.tm && t.tm.blk) || {}) } }, w = workMs(Number(t.actAt), Date.now());   // close its Active stretch so trash time is never counted
        (Array.isArray(t.actBy) && t.actBy.length ? t.actBy : (t.assigneeEmails || []).slice(0, 4)).forEach(e => { const k = tKey(e); m.act[k] = (Number(m.act[k]) || 0) + w; }); Object.assign(clk, { tm: m, actAt: 0 }); }
      await commit(env, [updateWrite(env, t.id, { status: 'Archived', open: false, closedDay: '', trashPrev: t.status || 'TODO', trashedBy: me.email, trashedAt: Date.now(), ...clk }, ['status'], me.email)]);
      return (note ? note + ' ' : '') + `Moved "${t.name}" to the trash. restore_task brings it back.`;
    }
    if (t.status !== 'Archived') return `"${t.name}" is not in the trash.`;
    if (name === 'restore_task') {
      const back = t.trashPrev && t.trashPrev !== 'Archived' ? t.trashPrev : 'TODO', closed = CLOSED.includes(back);
      await commit(env, [updateWrite(env, t.id, { status: bucket(back) === 'active' ? 'TODO' : back, open: !closed, closedDay: closed ? riyadhDay() : '', trashPrev: '' }, ['status'], me.email)]);
      if (bucket(back) === 'active') return `Restored "${t.name}".\n` + await callTool(env, me, 'update_task', { id: t.id, status: 'active' });   // through update_task: one Active rule and its timer
      return `Restored "${t.name}" as ${(t.parked && bucket(back) === 'todo') ? 'Paused' : LABEL[bucket(back)]}.`;   /* Paused = To do + the parked flag: the reply must say what the site shows */
    }
    if (a.confirm !== true) return 'Not deleted. Ask the founder, then call again with confirm=true.';
    await commit(env, [tomb(t.id), { delete: docName(env, 'docs/' + t.id) }]);
    return `Deleted "${t.name}" for good from the live system.${t.notionId ? ' Its Notion copy stays there as Archived (backup).' : ''}`;
  }
  if (name === 'list_trash') {
    const arr = (await queryEq(env, 'status', 'Archived')).sort((x, y) => (y.trashedAt || 0) - (x.trashedAt || 0)).slice(0, 30);
    return arr.length ? arr.map(t => `- ${t.name} (was ${t.trashPrev ? ((t.parked && bucket(t.trashPrev) === 'todo') ? 'Paused' : (LABEL[bucket(t.trashPrev)] || t.trashPrev)) : '?'}${t.trashedBy ? ', by ' + nameOfEmail(list, t.trashedBy) : ''}) id:${t.id}`).join('\n') : 'The trash is empty.';
  }
  if (name === 'update_task' || name === 'log_hours') {
    const tasks = await openTasks(env, true), ix = index(tasks);
    let t = ix.by.get(String(a.id || ''));
    if (!t) { const d = await getDoc(env, 'tasks/' + a.id); if (!d) return 'Task not found.'; t = d; }
    if (name === 'log_hours') {
      const h = Number(a.hours); if (!(h > 0 && h <= 16)) return 'Hours must be between 0 and 16.';
      const hours = Math.round(((Number(t.hours) || 0) + h) * 100) / 100;
      const day = riyadhDay(), hd = await dayHours(env, day, me.email), items = (hd.items || []).map(i => ({ ...i })), it = items.find(i => i.id === t.id);
      if (it) it.min += Math.round(h * 60); else items.push({ id: t.id, name: String(t.name || '').slice(0, 200), min: Math.round(h * 60) });
      await commit(env, [updateWrite(env, t.id, { hours }, ['hours'], me.email), setWrite(env, `hours/${day}_${me.email}`, hoursDoc(day, me.email, items))]);   // also counts toward today's Log Out
      return `Logged ${h}h on "${t.name}" (total ${hours}h).`;
    }
    const f = {}, dirty = [], pendingComments = [];
    // rule: the person named as a task's blocker cannot mark that task Done (they solve the blocker; the owner finishes the task)
    // the blocker's only move on someone else's blocked task: hand it back (solve_blocker = Ready for review). Same as the site's one-button status menu
    { const isBlk = bucket(t.status) === 'blocked' && t.block && t.block.by && String(t.block.by).toLowerCase() === String(me.email).toLowerCase() && String((t.assigneeEmails || [])[0] || '').toLowerCase() !== String(me.email).toLowerCase();
      const onlyCtx = Object.keys(a).filter(k => !['id', 'context', 'context_mode', 'find', 'founder'].includes(k)).length === 0;
      if (isBlk && !onlyCtx && !a._review) return `You are the blocker on "${t.name}". Your only step is Ready for review: call solve_blocker with id ${t.id} and a short note on what you did. It goes back to ${nameOfEmail(list, (t.assigneeEmails || [])[0])} to approve.`; }
    if (String(a.status || '').toLowerCase() === 'done' && t.block && t.block.by && String(t.block.by).toLowerCase() === String(me.email).toLowerCase() && String((t.assigneeEmails || [])[0] || '').toLowerCase() !== String(me.email).toLowerCase())
      return bucket(t.status) === 'blocked' ? `You are the blocker on "${t.name}", so you cannot mark it Done. Use solve_blocker with a note on what you did: it goes back to the owner as Ready for review.` : `Only the owner can mark "${t.name}" Done. It is with them for review.`;
    if (a.name) { f.name = capName(a.name).slice(0, 200); if (stripObj(f.name).split(/\s+/).length > 5) return 'Name too long. Use 1-4 words; the parent carries the rest.'; dirty.push('name'); }
    if (a.deadline !== undefined) { if (a.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(a.deadline)) return 'Deadline must be YYYY-MM-DD.'; f.deadline = a.deadline || ''; dirty.push('deadline'); }
    if (a.priority !== undefined) { f.priority = a.priority || ''; dirty.push('priority'); }
    if (a.owner) { const p = personOf(list, a.owner); if (!p) return 'Unknown owner.'; const rest = (t.assigneeEmails || []).filter(e => e !== p.email);
      if (p.email !== ownerOf(t)) { f.assignedBy = me.email; f.assignedAt = Date.now(); }   // who gave it, shown on the site
      f.assigneeEmails = [p.email, ...rest]; f.assigneeNames = f.assigneeEmails.map(e => { const q = personOf(list, e); return q ? q.name : e; }); dirty.push('assignee'); }
    if ((a.add_helpers && a.add_helpers.length) || (a.remove_helpers && a.remove_helpers.length)) {
      let em = (f.assigneeEmails || t.assigneeEmails || []).slice();
      for (const h of a.add_helpers || []) { const p = personOf(list, h); if (!p) return 'Unknown helper: ' + h; if (!em.includes(p.email)) em.push(p.email); }
      for (const h of a.remove_helpers || []) { const p = personOf(list, h); if (!p) return 'Unknown helper: ' + h; if (em[0] === p.email) return 'That is the owner; change owner instead.'; em = em.filter(e => e !== p.email); }
      f.assigneeEmails = em; f.assigneeNames = em.map(e => { const q = personOf(list, e); return q ? q.name : e; }); dirty.push('assignee');
    }
    // undo an approval: an approved review put back to To do goes back to Ready for review (with the same person)
    if (String(a.status || '').toLowerCase() === 'todo' && bucket(t.status) === 'done' && t.solved && t.solved.approved && t.solved.by) { f.review = { by: t.solved.by, day: workDay(), at: Date.now() }; f.solved = null; a = { ...a, _undoApprove: true }; }
    if (a._review) f.review = { by: me.email, day: workDay(), at: Date.now() };
    else if (a.status && t.review && String(a.status).toLowerCase() !== 'todo') { f.review = null;   // the owner moved it on: review over
      if (String(a.status).toLowerCase() === 'done' && t.review.by) f.solved = { text: 'Approved by ' + String(me.name || '').split(/\s+/)[0], by: t.review.by, day: workDay(), kind: 'Review', on: me.name || '', approved: true }; }   // approved: the blocker gets it as solved
    if (a.estimate_hours !== undefined) { const e = Number(a.estimate_hours); if (!(e >= 0 && e <= 500)) return 'estimate_hours must be 0-500.'; f.estimate = Math.round(e * 100) / 100; }
    // types
    const ty0 = t.type || 'work';
    if (a.type !== undefined) { const ty = String(a.type || 'work').toLowerCase(); if (!['work', 'milestone', 'routine'].includes(ty)) return 'type must be work, milestone or routine.'; f.type = ty;
      if (ty !== 'work' && ['ACTIVE'].includes(t.status) && !a.status) f.status = 'TODO';
      if (ty === 'routine' && (!t.start || t.start > workDay())) f.start = workDay();
      if (ty === 'routine' && !t.rep && !a.repeat) f.rep = { n: 1, u: 'w', days: [new Date(dnumW(workDay()) * 864e5).getUTCDay()], end: 'never', until: '', count: 10, time: '' }; }
    if (a.start !== undefined) { if (a.start && !/^\d{4}-\d{2}-\d{2}$/.test(a.start)) return 'start must be YYYY-MM-DD.'; f.start = a.start || ''; }
    if (a.repeat) { const r = a.repeat, cur = repOfW(t), u = /^d/i.test(r.unit || '') ? 'd' : /^w/i.test(r.unit || '') ? 'w' : /^m/i.test(r.unit || '') ? 'm' : cur.u;
      const days = Array.isArray(r.days) && r.days.length ? r.days.map(x => typeof x === 'number' ? x : DAYN.indexOf(String(x).toLowerCase().slice(0, 3))).filter(x => x >= 0 && x <= 6) : cur.days;
      if (r.time && !/^\d{2}:\d{2}$/.test(r.time)) return 'repeat.time must be HH:MM (24h).';
      if (r.ends_on && !/^\d{4}-\d{2}-\d{2}$/.test(r.ends_on)) return 'repeat.ends_on must be YYYY-MM-DD.';
      f.rep = { md: Math.min(31, Math.max(1, Number(r.day_of_month) || cur.md)), n: Math.min(52, Math.max(1, Number(r.every) || cur.n)), u, days: days.length ? days : cur.days, end: r.ends_on ? 'date' : r.times ? 'count' : r.never ? 'never' : cur.end, until: r.ends_on || cur.until || '', count: Number(r.times) || cur.count, time: r.time === '' ? '' : (r.time || cur.time) };
      if (!a.type && ty0 !== 'routine') { f.type = 'routine'; if (!t.start || t.start > workDay()) f.start = workDay(); } }
    const tyNow = f.type || ty0;
    if ((tyNow === 'milestone' ? ['active', 'paused'] : tyNow === 'routine' ? ['paused'] : []).includes(String(a.status || '').toLowerCase())) return tyNow === 'milestone' ? 'A milestone has no timer: it is Upcoming, Now or Done.' : 'A routine is To do, Active or Done today (no Paused).';
    if (tyNow === 'routine' && ['active', 'todo'].includes(String(a.status || '').toLowerCase()) && t.occ && t.occ[workDay()]) { const oc = { ...t.occ }; delete oc[workDay()]; f.occ = oc; }
    // a routine's "done" ticks today's time (it keeps repeating); end_routine=true ends it for good
    if (tyNow === 'routine' && (a.skip || (String(a.status || '').toLowerCase() === 'done' && !a.end_routine))) {
      const day = workDay(); if (!routineDue({ ...t, ...f }, day)) return `"${t.name}" does not come up today (${repTxtW({ ...t, ...f })}). Nothing ticked.`;
      const occ = { ...(t.occ || {}) }; occ[day] = a.skip ? 'skip' : 'done'; f.occ = occ;
      if (String(t.status || '').toUpperCase() === 'ACTIVE') f.status = 'TODO'; else delete f.status;   // done stops an Active routine; it stays open for next time
      await commit(env, [updateWrite(env, t.id, f, [], me.email)]);
      return `${a.skip ? 'Skipped' : 'Done'} today's "${t.name}" (routine, ${repTxtW({ ...t, ...f })}).`;
    }
    let moved = null;
    if (a.parent_id && a.parent_id !== t.parentId) {
      const nf = orgFind(ix, tasks, a.parent_id), np = nf.t; if (!np) return nf.no + ' Nothing changed.'; if (np.id === t.parentId) return `"${t.name}" is already there. Nothing changed.`;
      for (let p = np, n = 0; p && n < 8; p = ix.by.get(p.parentId), n++) if (p.id === t.id) return 'Cannot move a task under its own subtask.';
      const pl = Number(np.level) || 0;
      f.parentId = np.id; f.parentName = np.name; f.level = pl + 1; f.pillarName = pl === 0 ? np.name : (np.pillarName || ''); f.objectiveId = pl === 1 ? np.id : (pl === 0 ? '' : (np.objectiveId || ''));
      if (f.level === 1 && !/^\s*OBJ\s*[:\-]/i.test(f.name || t.name)) { f.name = 'OBJ: ' + stripObj(f.name || t.name); dirty.push('name'); }
      dirty.push('parent'); moved = np;
    }
    if (a.remove_blocker && !a.status) { const t0 = t.block && t.block.prev; a = { ...a, status: ({ TODO: 'todo', ACTIVE: 'active', DONE: 'done', Backlog: 'backlog' }[t0] || 'active') }; }
    if (a.status) {
      const s = a.status;
      const wasBlocked = bucket(t.status) === 'blocked' && t.block && t.block.by; let keepBlock = false;
      if (hasKids(ix, t) && s === 'blocked') return `"${t.name}" is a parent task; it can't be blocked itself. Block the subtask that is waiting instead.`;
      if (hasKids(ix, t) && s === 'done' && !wasBlocked) {   // Done on a parent closes everything under it (same as the site)
        const kids = [], seen = new Set(), walk = id => (ix.kids.get(id) || []).forEach(k => { if (k.archived || seen.has(k.id)) return; seen.add(k.id); walk(k.id); if (k.notionId && k.notionId !== k.id) walk(k.notionId); if (!['done', 'cancelled'].includes(bucket(k.status))) kids.push(k); });
        walk(t.id); if (t.notionId && t.notionId !== t.id) walk(t.notionId);
        let n = 0; const ws = [];
        for (const k of kids) {
          if (hasKids(ix, k)) { ws.push(updateWrite(env, k.id, { status: 'DONE', open: false, closedDay: riyadhDay(), parked: false, ...(k.block ? { block: null } : {}) }, ['status'], me.email)); n++; continue; }
          const r = String(await callTool0(env, me, 'update_task', { id: k.id, status: 'done', ...(bucket(k.status) === 'blocked' ? { solved_how: 'Closed with its parent "' + t.name + '".' } : {}) })); if (!/^(Error|Not |Unknown)/.test(r)) n++;
        }
        ws.push(updateWrite(env, t.id, { status: 'DONE', open: false, closedDay: riyadhDay(), parked: false, ...(t.block ? { block: null } : {}) }, ['status'], me.email));
        await commit(env, ws);
        return `Done: "${t.name}"` + (n ? ` and ${n} subtask${n > 1 ? 's' : ''} under it` : '') + '.';
      }
      if (hasKids(ix, t) && !wasBlocked) return `"${t.name}" is a parent task; its status follows its subtasks. Change a subtask instead.`;   // a parent that still carries an old blocker can always have it solved
      if (s === 'blocked') {
        // a blocker always names a team member who can unblock it (never the blocked person themself) and how to unblock it, same as the site's Block form
        const by = personOf(list, a.blocked_by), why = String(a.why || '').trim(), blockedWho = ownerOf(t) || me.email;
        if (!by) return 'Not blocked. A blocker needs blocked_by: the team member who can unblock it (' + list.map(p => String(p.name).split(' ')[0]).join(', ') + '). Ask the founder who that is; never guess.';
        if (by.email === blockedWho) return `Not blocked. ${by.name} owns "${t.name}", so they can't be the one it waits on: nobody can block themself; a blocker must name someone else on the team who can unblock it. If it is waiting on another of their own tasks, that is a dependency on that task, not a blocker: keep it To do or Active and note which task comes first.`;
        if (why.length < 5) return 'Not blocked. A blocker needs why: how to unblock it, in a few words (e.g. "Rakan sends the Q1 numbers").';
        // a blocker is for work that was going and got stuck. A task nobody started is not stuck: it is simply the other person's task
        { const m = t.tm || {}, ran = Object.values(m.act || {}).reduce((x, y) => x + (Number(y) || 0), 0) + (Number(t.actMs) || 0) + (bucket(t.status) === 'active' && t.actAt ? Math.max(0, Date.now() - Number(t.actAt)) : 0), had = !!(wasBlocked || t.review || t.solved || (t.block && t.block.by));
          const born = Date.parse(t.createdAt || '') || 0, fresh = !born || Date.now() - born < 864e5;
          if (!had && ran < 12e4 && (fresh || a.founder_said !== true)) { const o = String(by.name).split(' ')[0]; return `Not blocked. "${t.name}" was never worked on, so nothing is stuck: it is ${o}'s task. Give it to them: update_task id=${t.id} owner=${o}, with what is needed in context. One task, one owner, no blocker. A blocker is only for work that was going and got stuck.${fresh ? '' : ' If the founder said in their own words that this older task is blocked, send it again with founder_said=true.'}`; } }
        const kd = BLOCK_KINDS.find(x => x.k === String(a.kind || 'waiting').toLowerCase()) || BLOCK_KINDS[4];
        const prev = bucket(t.status) !== 'blocked' ? t.status : ((t.block && t.block.prev) || 'ACTIVE');
        f.status = kd.status; f.block = { by: by.email, why: why.slice(0, 1500), owner: ownerOf(t) || me.email, from: me.email, day: riyadhDay(), at: (t.block && t.block.by === by.email && t.block.at) || Date.now(), added: !(t.assigneeEmails || []).includes(by.email), kind: kd.k, prev }; f.solved = null;
        if (!(t.assigneeEmails || []).includes(by.email)) { f.assigneeEmails = [...(t.assigneeEmails || []), by.email]; f.assigneeNames = f.assigneeEmails.map(e => { const q = personOf(list, e); return q ? q.name : e; }); dirty.push('assignee'); }
        pendingComments.push({ text: f.block.why, kind: 'block', blocker: kd.k === 'waiting' ? 'WAITING' : 'NEEDS ' + kd.label.toUpperCase(), on: String(by.name || '').split(' ')[0] });
      } else {
        if (wasBlocked) {   // the site's rule: a blocker is only solved with a written note on how it was solved
          // like the app: the owner can switch status freely. solved_how = it was solved (SOLVED note, blocker cleared);
          // remove_blocker + reason = set by mistake (REMOVED note, blocker cleared); neither = just a status change, the blocker is kept
          const how = String(a.solved_how || '').trim(), kl = blockLabelOf(t), on = nameOfEmail(list, t.block.by);
          if (a.remove_blocker) { const rs = String(a.reason || '').trim(); if (rs.length < 3) return 'remove_blocker needs a short reason (why it was set by mistake).';
            pendingComments.push({ text: 'Blocker removed: ' + rs.slice(0, 600), kind: 'comment' }); }
          else if (how.length >= 5) { f.solved = { text: how.slice(0, 600), why: t.block.why || '', by: me.email, day: riyadhDay(), kind: kl, on };
            pendingComments.push({ text: how.slice(0, 1500), kind: 'unblock', blocker: kl, on }); }
          else keepBlock = true;
        }
        f.status = { todo: 'TODO', paused: 'TODO', active: 'ACTIVE', done: 'DONE', backlog: 'Backlog', cancelled: 'Cancelled' }[s];
        f.parked = s === 'paused';   // Paused = To do in Notion, flagged here
        if (t.block && t.block.by && !keepBlock) { f.block = null; if (t.block.added && (f.assigneeEmails || t.assigneeEmails || [])[0] !== t.block.by) { f.assigneeEmails = (f.assigneeEmails || t.assigneeEmails || []).filter(e => e !== t.block.by); f.assigneeNames = f.assigneeEmails.map(e => { const q = personOf(list, e); return q ? q.name : e; }); dirty.push('assignee'); } }
      }
      const closed = CLOSED.includes(f.status); f.open = !closed; f.closedDay = closed ? riyadhDay() : ''; dirty.push('status');
      const wasAct = bucket(t.status) === 'active', nowAct = f.status === 'ACTIVE';
      if (wasAct && !nowAct) Object.assign(f, closeAct(t));   // leaving Active: book the stretch now
      else if (!wasAct && nowAct) Object.assign(f, { ...(t.actAt ? { actAt: 0 } : {}), actAt: Date.now(), actBy: (f.assigneeEmails || t.assigneeEmails || []).slice(0, 4) });   // a fresh stretch (a stale start is never counted)
    }
    // any field set above is saved (a repeat rule, type or start change alone used to be dropped: only "dirty" fields were written)
    const fk = Object.keys(f).length;
    if (!dirty.length && !fk && !a.context) return 'Nothing to change.';
    const writes = [];
    if (dirty.length || fk) writes.push(updateWrite(env, t.id, f, [...new Set(dirty)], me.email));
    if (moved) {   // subtasks follow: level, pillar and objective
      const walk = (p, lvl, pillar, obj) => (ix.kids.get(p.id) || []).concat(p.notionId ? ix.kids.get(p.notionId) || [] : []).forEach(k => {
        const kf = { level: lvl + 1, pillarName: pillar, objectiveId: lvl + 1 === 2 ? (lvl === 1 ? p.id : obj) : obj };
        writes.push(updateWrite(env, k.id, kf, [], me.email)); walk(k, lvl + 1, pillar, kf.objectiveId); });
      walk(t, f.level, f.pillarName, f.level === 1 ? t.id : f.objectiveId);
    }
    let paused = [];
    if (f.status === 'ACTIVE') { const own = (f.assigneeEmails || t.assigneeEmails || [])[0] || '';
      const others = tasks.filter(x => x.id !== t.id && bucket(x.status) === 'active' && (x.assigneeEmails || [])[0] === own && !hasKids(ix, x) && Number(x.level) >= 2)
        .sort((x, y) => (Number(y.actAt) || Date.parse(y.updatedAt || '') || 0) - (Number(x.actAt) || Date.parse(x.updatedAt || '') || 0));
      paused = others.slice(ACT_MAX - 1);   // up to ACT_MAX Active per person: past that, the oldest are paused
      paused.forEach(x => writes.push(updateWrite(env, x.id, { status: 'TODO', parked: true, open: true, closedDay: '', ...closeAct(x) }, ['status'], me.email))); }
    let statusP = Promise.resolve();
    { const cw = pendingComments.length ? pendingComments.map(c => setWrite(env, 'comments/mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), { ...((c.kind === 'block' || c.kind === 'unblock') ? cmPair(t, f, me, list) : cmTo({ ...t, ...f, block: f.block || t.block }, me, c.text, list)), taskId: t.id, text: c.text, kind: c.kind, blocker: c.blocker, on: c.on, by: me.email, byName: String(me.name || '').split(' ')[0], dirty: true, source: 'mcp' }, ['at'])) : []; const all = [...writes, ...cw]; if (all.length) statusP = commit(env, all); }   /* one round trip for the task and its notes */
    /* the timer runs side by side with the status write (it touches other documents), instead of after it */
    const timerP = (async () => { if (!f.status) return '';
      const own = (f.assigneeEmails || t.assigneeEmails || [])[0] || '';
      if (f.status === 'ACTIVE' && me.emails.includes(own)) return await startTimer(env, me.email, { ...t, ...f });
      const tm = await getTimer(env, me.email); return tm && tm.task === t.id ? await stopTimer(env, me.email, '', null) : ''; })();
    timerP.catch(() => {});
    if (a.context && a.context_mode === 'patch') { const r = await patchContext(env, t.id, a.find, a.context, me.email); if (r) { await statusP; await timerP.catch(() => {}); return r; } }
    else if (a.context) await writeContext(env, t.id, a.context, a.context_mode, me.email);
    await statusP;
    let tnote = await timerP;
    const after = { ...t, ...f };
    const turnN = f.block ? blkTurn([...tasks.filter(x => x.id !== t.id), after], after) : 0, turnS = turnN ? `\n${nameOfEmail(list, f.block.by)} already has ${BLK_MAX} blockers, the most a person has at once. This one is saved as a paused blocker, number ${turnN}; it comes up for them when one is solved.` : '';
    return 'Updated: ' + line(index([...tasks.filter(x => x.id !== t.id), after]), list, after) + turnS + (a.context ? ' · context written' : '') + (paused.length ? '\nPaused (max ' + ACT_MAX + ' Active at a time): ' + paused.map(x => x.name).join(', ') : '') + (tnote ? '\n' + tnote : '');
  }
  if (name === 'logout') return doLogout(env, me, list, a);
  throw new Error('Unknown tool ' + name);
}


// ---------- daily log (hours per day + Log Out, same as the site's Log Out form) ----------
const WRITE_LOG_URL = 'https://script.google.com/macros/s/AKfycbw7AWbyge2cDE_QSZpkU36A-2xzBGIYVz8bNlre_LnNleKDfVyhVwyMZpa8psdwxzcg/exec';
const docName = (env, p) => `projects/${env.PROJECT || PROJECT_DEFAULT}/databases/(default)/documents/${p}`;
function setWrite(env, p, obj, stamp) { return { update: { name: docName(env, p), fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toV(v)])) }, ...(stamp ? { updateTransforms: stamp.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' })) } : {}) }; }
const fmtMin = m => m < 60 ? Math.round(m) + 'm' : (m / 60).toFixed(1) + 'h';
const toMin = s => { const m = String(s || '').match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i); if (!m) return null; let h = Number(m[1]) % 24; if (m[3]) { h = h % 12; if (/pm/i.test(m[3])) h += 12; } return h * 60 + Number(m[2]); };
const clock = m => { let h = Math.floor(m / 60) % 24; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + String(m % 60).padStart(2, '0') + ' ' + ap; };
// the day's hours per task live in hours/<day>_<email> (the site's Log Out bar writes the same doc)
async function dayHours(env, day, email) { const d = await getDoc(env, `hours/${day}_${email}`); return d || { day, email, total: 0, other: 0, items: [] }; }
function hoursDoc(day, email, items) { items = items.filter(i => i.min > 0); return { day, email, total: items.reduce((s, i) => s + i.min, 0), other: 0, items }; }
// a Google ID token for the service account, so the log script knows the request comes from this connector
let IDT = { v: '', exp: 0 };
async function serviceIdToken(env) {
  if (IDT.v && Date.now() < IDT.exp - 120000) return IDT.v;
  const sa = await saKey(env), now = Math.floor(Date.now() / 1000);
  const head = b64uStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64uStr(JSON.stringify({ iss: sa.client_email, sub: sa.client_email, aud: 'https://oauth2.googleapis.com/token', target_audience: 'offbox-ops-mcp', iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await importPk(sa.private_key), enc.encode(head + '.' + body));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + head + '.' + body + '.' + b64u(sig) });
  const j = await r.json(); if (!j.id_token) throw new Error('Could not sign the log request: ' + (j.error_description || j.error || r.status));
  IDT = { v: j.id_token, exp: Date.now() + 3300 * 1000 }; return IDT.v;
}
async function doLogout(env, me, list, a) {
  const yesterday = !!a.yesterday, d0 = new Date(Date.now() - (yesterday ? 86400e3 : 0)), day = riyadhDay(d0);
  const diff = Number(a.difficulty), energy = Number(a.energy);
  if (!(diff >= 1 && diff <= 5) || !(energy >= 1 && energy <= 5)) return 'Ask the founder for two numbers first, 1 to 5: how difficult today was, and their energy leaving the day. Then call logout again.';
  const tasks = await openTasks(env, true), ix = index(tasks);
  const getT = async id => ix.by.get(id) || await getDoc(env, 'tasks/' + id);
  // the day's list: Today's goals (days/<email>), anything with hours today, and whatever the founder names
  const dayDoc = await getDoc(env, 'days/' + me.email), hd = await dayHours(env, day, me.email);
  const given = Array.isArray(a.tasks) ? a.tasks : [];
  const ids = [...new Set([...(dayDoc && dayDoc.day === day ? dayDoc.ids || [] : []), ...(hd.items || []).map(i => i.id), ...given.map(g => String(g.id || ''))].filter(Boolean))];
  if (!ids.length) return 'No tasks for today yet: nothing in Today\'s goals and no hours logged. Tell me what you worked on (find the tasks), then call logout with them.';
  const rows = [];
  for (const id of ids) {
    const t = await getT(id); if (!t) continue;
    const g = given.find(x => String(x.id) === id) || {};
    const st0 = bucket(t.status), want = g.status || st0;
    const logged = ((hd.items || []).find(i => i.id === id) || {}).min || 0;
    const min = g.hours !== undefined && g.hours !== null && g.hours !== '' ? Math.max(0, Math.round(Number(g.hours) * 60)) : logged;
    rows.push({ t, id, want, why: String(g.why || (t.block && st0 === 'blocked' ? t.block.why : '') || '').trim(), min, logged });
  }
  const missing = rows.filter(r => r.want !== 'done' && !r.why);
  if (missing.length) return 'Goal Check needs a short reason for every task that is not Done:\n' + missing.map(r => `- ${r.t.name} (${LABEL[r.want] || r.want}) id:${r.id}`).join('\n') + '\nAsk the founder, then call logout again with why for each.';
  if (a.dry_run !== true) {
    // statuses first (same rules as update_task), then hours: the day's doc becomes the final numbers, task totals move by the difference
    for (const r of rows) if (r.want !== bucket(r.t.status) && ['done', 'active', 'todo'].includes(r.want)) await callTool(env, me, 'update_task', { id: r.id, status: r.want });
    const writes = []; let items = (hd.items || []).filter(i => !rows.some(r => r.id === i.id));
    rows.forEach(r => { items.push({ id: r.id, name: String(r.t.name || '').slice(0, 200), min: r.min });
      const delta = r.min - r.logged; if (delta) writes.push(updateWrite(env, r.id, { hours: Math.max(0, Math.round(((Number(r.t.hours) || 0) + delta / 60) * 100) / 100) }, ['hours'], me.email)); });
    writes.push(setWrite(env, `hours/${day}_${me.email}`, hoursDoc(day, me.email, items)));
    await commit(env, writes);
  }
  // exactly what the site's Log Out sends: one line per task, highest hours first, plus today's time off
  rows.sort((x, y) => y.min - x.min);
  const lab = r => r.want === 'done' ? 'Done' : r.want === 'blocked' ? 'Blocked (' + blockLabelOf(r.t) + ')' : r.want === 'active' ? 'Still active' : r.want === 'todo' ? 'Still to do' : LABEL[r.want] || r.want;
  const lines = rows.map(r => `${r.t.name}: ${lab(r)}${r.why && r.want !== 'done' ? ' - ' + r.why : ''}${r.min ? ' [' + fmtMin(r.min) + ']' : ''}`);
  const today = await getDoc(env, 'meta/today'), mine = today && today.day === day && today.people ? Object.entries(today.people).find(([e]) => me.emails.includes(e)) : null;
  ((mine && mine[1].off) || []).forEach(w => { const f = w.full ? null : toMin(w.from), to = w.full ? null : toMin(w.to);
    lines.push(`Time off: ${w.full ? 'whole day' : clock(f) + ' - ' + clock(to)}${w.reason ? ' (' + w.reason + ')' : ''}${f != null && to != null ? ' [' + fmtMin(to - f) + ']' : ''}`); });
  const nDone = rows.filter(r => r.want === 'done').length, ratio = nDone / rows.length;
  const completion = ratio === 1 ? 3 : ratio >= 0.5 ? 2 : ratio > 0 ? 1 : 0, total = rows.reduce((s, r) => s + r.min, 0);
  const reason = lines.join('\n').slice(0, 1500);
  const q = { mode: 'out', name: me.name, notes: String(a.notes || ''), ts: String(Date.now()), submission_id: 'mcp_' + day + '_' + Date.now().toString(36),
    for_day: day, id_token: await serviceIdToken(env), as_email: me.email, completion: String(completion), completion_reason: reason,
    tasks_list: lines.map((l, i) => (i + 1) + '. ' + l).join('\n'), project_a_hours: '0', project_b_hours: '0', studio_hours: '0',
    total_hours: String(Math.round(total / 60 * 100) / 100), actual_diff: String(diff), energy_out: String(energy) };
  if (a.dry_run === true) q.dry_run = '1';
  const r = await fetch(WRITE_LOG_URL + '?' + new URLSearchParams(q).toString(), { redirect: 'follow' });
  let j = {}; try { j = await r.json(); } catch (e) { return 'The log server did not answer properly (' + r.status + '). Nothing was posted; try again.'; }
  if (j.status === 'duplicate_ignored') return 'That Log Out was already sent.';
  if (j.status !== 'ok') return 'Log Out not sent: ' + (j.message || j.status || 'unknown error');
  return (a.dry_run === true ? 'Checked (nothing posted). This is what would go out:\n' : `Logged out for ${day}. Posted to the team Telegram and the log sheet:\n`) + q.tasks_list + `\nTotal ${fmtMin(total)} · difficulty ${diff}/5 · energy ${energy}/5` + (q.notes ? '\nNotes: ' + q.notes : '');
}


// ---------- Google sign-in (OAuth for Claude custom connectors) ----------
// Stateless: client ids, codes and tokens are HMAC-signed blobs. Signing key comes from SA_KEY,
// so replacing the service key signs everyone out. Same Google client as the ops panel.
const GOOGLE_CLIENT_ID = '44965388843-j9r8qiq2mema1d1012unqa0rtucs2m0s.apps.googleusercontent.com';
const AT_DAYS = 30, RT_DAYS = 365;
async function hmacKey(env) {
  const sa = await saKey(env);
  return crypto.subtle.importKey('raw', enc.encode('oauth|' + sa.private_key_id + '|' + sa.private_key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function seal(env, obj) { const body = b64uStr(JSON.stringify(obj)); return body + '.' + b64u(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body))); }
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function unseal(env, tok, typ) {
  const [body, sig] = String(tok || '').split('.'); if (!body || !sig) return null;
  try { if (!await crypto.subtle.verify('HMAC', await hmacKey(env), unb64u(sig), enc.encode(body))) return null;
    const o = JSON.parse(new TextDecoder().decode(unb64u(body))); if (typ && o.typ !== typ) return null; if (o.exp && o.exp < Date.now() / 1000) return null; return o; } catch (e) { return null; }
}
let JWKS = { at: 0, keys: [] };
async function verifyGoogle(idt) {
  const [h, p, sg] = String(idt || '').split('.'); if (!sg) throw new Error('No Google token');
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), pay = JSON.parse(new TextDecoder().decode(unb64u(p)));
  if (!JWKS.keys.length || Date.now() - JWKS.at > 3600e3) { JWKS = { at: Date.now(), keys: (await (await fetch('https://www.googleapis.com/oauth2/v3/certs')).json()).keys }; }
  const jwk = JWKS.keys.find(k => k.kid === head.kid); if (!jwk) throw new Error('Unknown Google key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(sg), enc.encode(h + '.' + p))) throw new Error('Bad Google signature');
  if (pay.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(pay.iss) || pay.exp < Date.now() / 1000 || !pay.email_verified) throw new Error('Google token not valid');
  return String(pay.email).toLowerCase();
}
// The team site posts Log In / Log Out / notes here with its Firebase sign-in (renewed silently by Firebase),
// so nobody is asked to sign in with Google again every hour. The log script gets this worker's own signed token
// plus the founder's email, the same way the Claude connector logs in and out.
let FBJWKS = { at: 0, keys: [] };
async function verifyFirebase(env, idt) {
  const [h, p, sg] = String(idt || '').split('.'); if (!sg) throw new Error('No sign-in token');
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), pay = JSON.parse(new TextDecoder().decode(unb64u(p)));
  if (!FBJWKS.keys.length || Date.now() - FBJWKS.at > 3600e3) FBJWKS = { at: Date.now(), keys: (await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')).json()).keys };
  const jwk = FBJWKS.keys.find(k => k.kid === head.kid); if (!jwk) throw new Error('Unknown sign-in key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(sg), enc.encode(h + '.' + p))) throw new Error('Bad sign-in signature');
  const pid = env.PROJECT || PROJECT_DEFAULT, now = Date.now() / 1000;
  if (pay.aud !== pid || pay.iss !== 'https://securetoken.google.com/' + pid || pay.exp < now || !pay.email || !pay.email_verified) throw new Error('Sign-in not valid');
  return String(pay.email).toLowerCase();
}
async function siteLog(req, env) {
  const cors = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
  const out = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: cors });
  let f; try { f = await req.formData(); } catch (e) { return out({ status: 'error', message: 'Bad request' }, 400); }
  let email; try { email = await verifyFirebase(env, f.get('fb_token')); } catch (e) { return out({ status: 'unauthorized', message: 'Sign-in needed: ' + e.message }, 401); }
  let me; try { me = await personByEmail(env, email); } catch (e) { return out({ status: 'error', message: 'Could not read the team list (' + String(e && e.message || e).slice(0, 120) + ').' }, 502); }
  if (!me) return out({ status: 'unauthorized', message: 'Not on the team list.' }, 403);
  const q = {}; for (const [k, v] of f.entries()) if (typeof v === 'string' && k !== 'fb_token' && k !== 'id_token' && k !== 'as_email') q[k] = v;
  // any failure on the way to the Sheet comes back as a readable answer (with CORS), never a bare crash the page can only call "could not reach"
  for (let n = 0; n < 2; n++) {
    try {
      q.id_token = await serviceIdToken(env); q.as_email = me.email;
      const r = await fetch(WRITE_LOG_URL, { method: 'POST', body: new URLSearchParams(q), redirect: 'follow' });
      const t = await r.text(); try { return out(JSON.parse(t)); } catch (e) { if (n) return out({ status: 'error', message: 'The log server did not answer properly (' + r.status + ').' }, 502); }
    } catch (e) { if (n) return out({ status: 'error', message: 'The log server is busy (' + String(e && e.message || e).slice(0, 80) + ').' }, 502); }
    await new Promise(r => setTimeout(r, 1500));   // one quiet retry: the Sheet's script is often slow on the first call of the morning (a duplicate is ignored there)
  }
  return out({ status: 'error', message: 'The log server did not answer.' }, 502);
}
async function personByEmail(env, email) {
  const list = await people(env), p = list.find(x => x.email === email || (x.alt || []).includes(email));
  return p ? { email: p.email, emails: [p.email, ...(p.alt || [])], name: p.name } : null;
}
const H = (html, s = 200) => new Response(html, { status: s, headers: { 'content-type': 'text/html; charset=utf-8' } });
const okRedirect = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.hostname === 'localhost' || x.hostname === '127.0.0.1'; } catch (e) { return false; } };
function signInPage(origin, q, err) {
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OFF BOX Ops: sign in</title>
<link rel="icon" href="/icon.png"><script src="https://accounts.google.com/gsi/client" async defer></script>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141414;color:#eee;font:15px/1.5 system-ui,sans-serif}
.c{background:#1e1e1e;border:1px solid #333;border-radius:16px;padding:32px 36px;text-align:center;max-width:360px}
img{width:88px;height:88px}h1{font-size:20px;margin:12px 0 4px}p{color:#aaa;margin:0 0 20px}.e{color:#ff6b6b;margin-top:14px}#b{display:flex;justify-content:center}</style></head>
<body><div class="c"><img src="/icon.png" alt=""><h1>OFF BOX Ops</h1><p>Sign in with your OFF BOX Google account to connect your AI to the team task system.</p>
<div id="b"></div><div class="e" id="e">${err ? esc(err) : ''}</div></div>
<script>const Q=${JSON.stringify(q)};
async function done(r){document.getElementById('e').textContent='Connecting…';
 const x=await fetch('/authorize/finish',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...Q,id_token:r.credential})});
 const j=await x.json(); if(j.redirect) location.href=j.redirect; else document.getElementById('e').textContent=j.error||'Sign-in failed';}
window.onload=()=>{google.accounts.id.initialize({client_id:${JSON.stringify(GOOGLE_CLIENT_ID)},callback:done,auto_select:false});
 google.accounts.id.renderButton(document.getElementById('b'),{theme:'filled_black',size:'large',shape:'pill',text:'signin_with'});};</script></body></html>`;
}
async function oauth(req, env, url, parts) {
  const origin = url.origin, J2 = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
  const p0 = parts.join('/');
  if (p0.startsWith('.well-known/oauth-protected-resource')) return J2({ resource: origin + '/mcp', authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'OFF BOX Ops' });
  if (p0.startsWith('.well-known/oauth-authorization-server') || p0.startsWith('.well-known/openid-configuration'))
    return J2({ issuer: origin, authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token', registration_endpoint: origin + '/register',
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'], scopes_supported: ['ops'] });
  if (p0 === 'register' && req.method === 'POST') {
    const b = await req.json().catch(() => ({})), uris = (b.redirect_uris || []).filter(okRedirect);
    if (!uris.length) return J2({ error: 'invalid_redirect_uri' }, 400);
    const client_id = await seal(env, { typ: 'client', r: uris });
    return J2({ client_id, client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: b.client_name || 'AI' }, 201);
  }
  if (p0 === 'authorize' && req.method === 'GET') {
    const q = Object.fromEntries(url.searchParams), cl = await unseal(env, q.client_id, 'client');
    if (!cl || !cl.r.includes(q.redirect_uri)) return H('<p style="font-family:sans-serif">This sign-in link is not valid. Remove and add the connector again in your AI app.</p>', 400);
    if (q.response_type !== 'code' || !q.code_challenge || (q.code_challenge_method || 'S256') !== 'S256') return H('<p style="font-family:sans-serif">Unsupported sign-in request.</p>', 400);
    return H(signInPage(origin, { client_id: q.client_id, redirect_uri: q.redirect_uri, state: q.state || '', code_challenge: q.code_challenge }));
  }
  if (p0 === 'authorize/finish' && req.method === 'POST') {
    const b = await req.json().catch(() => ({})), cl = await unseal(env, b.client_id, 'client');
    if (!cl || !cl.r.includes(b.redirect_uri)) return J2({ error: 'This sign-in link is not valid.' }, 400);
    let email; try { email = await verifyGoogle(b.id_token); } catch (e) { return J2({ error: e.message }, 401); }
    const me = await personByEmail(env, email); if (!me) return J2({ error: email + ' is not an OFF BOX founder account. Use your OFF BOX email.' }, 403);
    const code = await seal(env, { typ: 'code', e: me.email, c: b.client_id, r: b.redirect_uri, cc: b.code_challenge, exp: Math.floor(Date.now() / 1000) + 300 });
    const u = new URL(b.redirect_uri); u.searchParams.set('code', code); if (b.state) u.searchParams.set('state', b.state);
    return J2({ redirect: u.toString() });
  }
  if (p0 === 'token' && req.method === 'POST') {
    const ct = req.headers.get('content-type') || '', b = ct.includes('json') ? await req.json().catch(() => ({})) : Object.fromEntries(new URLSearchParams(await req.text()));
    let email;
    if (b.grant_type === 'authorization_code') {
      const c = await unseal(env, b.code, 'code'); if (!c) return J2({ error: 'invalid_grant' }, 400);
      if (b.redirect_uri && b.redirect_uri !== c.r) return J2({ error: 'invalid_grant' }, 400);
      const ch = b64u(await crypto.subtle.digest('SHA-256', enc.encode(String(b.code_verifier || ''))));
      if (ch !== c.cc) return J2({ error: 'invalid_grant', error_description: 'PKCE check failed' }, 400);
      email = c.e;
    } else if (b.grant_type === 'refresh_token') {
      const r = await unseal(env, b.refresh_token, 'rt'); if (!r) return J2({ error: 'invalid_grant' }, 400); email = r.e;
    } else return J2({ error: 'unsupported_grant_type' }, 400);
    if (!await personByEmail(env, email)) return J2({ error: 'invalid_grant', error_description: 'No longer a founder account' }, 400);
    const now = Math.floor(Date.now() / 1000);
    return J2({ access_token: await seal(env, { typ: 'at', e: email, exp: now + AT_DAYS * 86400 }), token_type: 'Bearer', expires_in: AT_DAYS * 86400,
      refresh_token: await seal(env, { typ: 'rt', e: email, exp: now + RT_DAYS * 86400 }), scope: 'ops' });
  }
  return null;
}

// ---------- MCP over HTTP (stateless, JSON responses) ----------
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
async function whoFor(env, token) {
  if (!token || token.length < 20) return null;
  const list = await people(env);
  for (const p of list) if (await founderToken(env, p.email) === token) return { email: p.email, emails: [p.email, ...(p.alt || [])], name: p.name };
  return null;
}
// one-click prompts: the data is already inside, so the AI answers at once instead of looking for it
const PROMPTS = [
  { name: 'company_numbers', title: 'All company numbers', description: 'Every number of the company, all pillars together, newest first, with what is old or missing.', tool: 'dashboard', args: { what: 'numbers' }, ask: 'Give me all our company numbers together, short and pillar by pillar. Say first what is red or old, then the numbers, then what is still empty and who fills it in.' },
  { name: 'full_dashboard', title: 'Full dashboard', description: 'Numbers, targets, OKRs, risks, money and team load in one go.', tool: 'dashboard', args: { what: 'all' }, ask: 'Go through our whole dashboard and tell me, in plain words, the few things that matter most right now across all pillars, with the numbers behind them.' }
];
async function rpc(env, me, m, origin) {
  const id = m.id, ok = result => ({ jsonrpc: '2.0', id, result }), err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: (m.params && m.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      serverInfo: { name: 'offbox-ops', title: 'OFF BOX Ops', version: '1.0.0', icons: [{ src: origin + '/icon.png', mimeType: 'image/png', sizes: ['96x96'] }] }, instructions: INSTRUCTIONS + `\nThis Claude account signed in as ${me.name} (${me.email}). That is the default founder unless the person says they are someone else.` });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      try { TRC = []; const _t0 = Date.now(), _tr = TRC, _a = m.params.arguments || {}; const text = await callTool(env, me, m.params.name, _a);
        /* usage record: one log line per call in Cloudflare's own logs (no database reads or writes), so the most used operations can be counted */
        try { console.log(JSON.stringify({ obxUse: 1, tool: m.params.name, action: _a.action || _a.status || '', who: String(me.name || '').split(' ')[0], ms: Date.now() - _t0, trips: _tr.join(' '), colo: COLO, ok: !/^(Error|Not |Unknown|Task not found)/.test(String(text)) })); } catch (e) {}
        return ok({ content: [{ type: 'text', text: String(text == null || text === '' ? '(no result: the call finished but returned nothing; try again)' : text) }, ...((text && text.more) || [])] }); }
      catch (e) { return ok({ content: [{ type: 'text', text: 'Error in ' + ((m.params && m.params.name) || 'tool') + ': ' + ((e && (e.message || e.name)) || String(e) || 'unknown error') + '. Try the call again; if it repeats, report it.' }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: PROMPTS.map(({ name, title, description }) => ({ name, title, description })) });
    case 'prompts/get': {
      const q = PROMPTS.find(x => x.name === (m.params && m.params.name)); if (!q) return err(-32602, 'No prompt with that name.');
      try { const t = String(await callTool(env, me, q.tool, q.args)); return ok({ description: q.description, messages: [{ role: 'user', content: { type: 'text', text: q.ask + '\n\nLIVE FROM OFF BOX OPS, just read:\n' + t } }] }); } catch (e) { return err(-32603, 'Could not read it right now: ' + String((e && e.message) || e).slice(0, 160)); }
    }
    default: return id === undefined ? null : err(-32601, 'Method not found');
  }
}

// a comment's text with everyone's checklist ticks applied (the site keeps ticks beside the text: ticks {line: true/false})
function cmEff(c) {
  const t = String((c && c.text) || ''), k = c && c.ticks; if (!k || typeof k !== 'object' || !Object.keys(k).length) return t;
  return t.split('\n').map((l, i) => (String(i) in k) && /\[( |x|X)\]/.test(l) ? l.replace(/\[( |x|X)\]/, k[i] ? '[x]' : '[ ]') : l).join('\n');
}
const ago = at => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at || 0)) / 60000)); return m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
const voteKey = e => String(e || '').toLowerCase().replace(/\./g, ',');
function pollText(p, list) {
  const opts = p.opts || [], votes = p.votes || {}, count = opts.map(() => []);
  Object.entries(votes).forEach(([k, i]) => { if (count[i]) count[i].push(String(nameOfEmail(list, k.replace(/,/g, '.')) || k).split(' ')[0]); });
  const state = p.closed ? (p.decided != null && opts[p.decided] != null ? `DECIDED: ${opts[p.decided]}` : 'closed, no decision') : 'open';
  return `"${p.q}" (${state}) pid:${p.id}\n` + opts.map((o, i) => `  ${i + 1}. ${o}: ${count[i].length}${count[i].length ? ' (' + count[i].join(', ') + ')' : ''}`).join('\n');
}
function pickOpt(p, choice) { const opts = p.opts || [], c = String(choice == null ? '' : choice).trim(); if (/^\d+$/.test(c) && opts[+c - 1] != null) return +c - 1; const i = opts.findIndex(o => o.toLowerCase() === c.toLowerCase()); return i >= 0 ? i : opts.findIndex(o => o.toLowerCase().includes(c.toLowerCase())); }
// Who gets a comment notification: the task's people (owner, helpers), the blocker people, and anyone @mentioned. Never the writer.
function cmTo(t, me, text, list, extra) {
  const set = new Set([...(t.assigneeEmails || []), ...(t.block ? [t.block.by, t.block.owner, t.block.from] : []), ...(extra || [])].filter(Boolean).map(e => { const p = personOf(list, e); return p ? p.email : String(e).toLowerCase(); }));
  if (/@(all|team|everyone)\b/i.test(text || '')) list.forEach(p => set.add(p.email));
  (String(text || '').match(/@([A-Za-z\u0600-\u06FF]+)/g) || []).forEach(m => { const n = m.slice(1).toLowerCase(), p = list.find(q => String(q.name || '').split(' ')[0].toLowerCase() === n); if (p) set.add(p.email); });
  (me.emails || [me.email]).forEach(e => set.delete(e));
  const to = [...set].filter(e => e.includes('@')).slice(0, 10), day = riyadhDay();
  return { to, toDay: to.map(e => e + '|' + day) };
}
// a blocker message goes only to its two people: the task's owner and the person it waits on
function cmPair(t, f, me, list) {
  const b = f.block || t.block || {}, set = new Set([((f.assigneeEmails || t.assigneeEmails || [])[0]), b.by, b.owner].filter(Boolean).map(e => { const p = personOf(list, e); return p ? p.email : String(e).toLowerCase(); }));
  (me.emails || [me.email]).forEach(e => set.delete(e));
  const to = [...set].filter(e => e.includes('@')), day = riyadhDay();
  return { to, toDay: to.map(e => e + '|' + day) };
}
// Cloudflare usage: requests are counted in memory and added to meta/cfusage in batches (one write per ~20 requests)
const CFC = { n: 0, at: Date.now() };
// daily database reads, counted by the site tabs and by this Worker, kept in meta/readcount (the free limit's day ends at midnight Pacific)
const RDC = { n: 0, at: Date.now() };
function pacificDay() { return 'd' + new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, ''); }
function readsAdd(env, ctx, n) {
  n = Math.max(0, Math.min(20000, Math.round(Number(n) || 0))); if (!n) return Promise.resolve();
  const p = fs(env, ':commit', { method: 'POST', body: JSON.stringify({ writes: [{ transform: { document: docName(env, 'meta/readcount'), fieldTransforms: [{ fieldPath: pacificDay(), increment: { integerValue: String(n) } }] } }] }) }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p); return p;
}
function rdcFlush(env, ctx) { if (RDC.n < 200 && Date.now() - RDC.at < 300000) return; const k = RDC.n; RDC.n = 0; RDC.at = Date.now(); readsAdd(env, ctx, k); }
function cfCount(env, ctx) {
  CFC.n++;
  if (CFC.n < 20 && Date.now() - CFC.at < 120000) return;
  const k = CFC.n, day = 'd' + new Date().toISOString().slice(0, 10).replace(/-/g, ''); CFC.n = 0; CFC.at = Date.now();
  const p = fs(env, ':commit', { method: 'POST', body: JSON.stringify({ writes: [{ transform: { document: docName(env, 'meta/cfusage'), fieldTransforms: [{ fieldPath: day, increment: { integerValue: String(k) } }] } }] }) }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), parts = url.pathname.split('/').filter(Boolean);
    COLO = (req.cf && req.cf.colo) || ''; CUR_CTX = ctx; ORIGIN = url.origin; ENVG = env; MEMO = new Map(); OT_PRE = null; if (parts[0] === 'mcp' && req.method === 'POST' && env.SA_KEY) { accessToken(env).catch(() => {}); people(env).catch(() => {}); }   // fetched while the sign-in is checked
    try { if (env.SA_KEY) { cfCount(env, ctx); rdcFlush(env, ctx); } } catch (e) {}
    if (req.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'www-authenticate' } });
    if (parts[0] === 'icon.png' || parts[0] === 'favicon.ico') return new Response(Uint8Array.from(atob(ICON_B64), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
    if (!env.SA_KEY) return J({ ok: false, error: 'SA_KEY secret is not set yet' }, 500);
    // setup page: lists every founder's personal link. Opened with the service key's Key ID (only visible inside Google Cloud).
    if (parts[0] === 'setup') {
      if (!parts[1] || parts[1] !== (await saKey(env)).private_key_id) return new Response('Not found', { status: 404 });
      const list = await people(env), origin = url.origin;
      const rows = await Promise.all(list.map(async p => `${p.name}: ${origin}/mcp/${await founderToken(env, p.email)}`));
      return new Response(rows.join('\n') + '\n', { headers: { 'content-type': 'text/plain' } });
    }
    if (parts[0] === 'site' && parts[1] === 'board' && req.method === 'POST') {   // a page says it drew this picture (kept 5 minutes; at most 60 a server copy, so it can never eat the free limit)
      let at = 0; try { at = Number((await req.json()).at) || 0; } catch (e) {}
      if (Math.abs(Date.now() - at) < 60000 && (BOARD_N = BOARD_N + 1) <= 60 && env.OPS_KV) await env.OPS_KV.put('bseen-' + at, '1', { expirationTtl: 300 }).catch(() => {});
      return new Response('ok', { headers: { 'access-control-allow-origin': '*' } });
    }
    if (parts[0] === 'site' && parts[1] === 'reads' && req.method === 'POST') {   // a site tab reports how many database reads it made (for the read alert)
      let n = 0; try { n = (await req.json()).n; } catch (e) {}
      await readsAdd(env, ctx, Math.min(5000, Number(n) || 0));
      return new Response('ok', { headers: { 'access-control-allow-origin': '*' } });
    }
    if (parts[0] === 'site' && parts[1] === 'log' && req.method === 'POST') return siteLog(req, env);
    if (parts[0] === 'file') return pdfServe(env, parts);
    const o = await oauth(req, env, url, parts); if (o) return o;
    if (parts[0] !== 'mcp') return new Response('OFF BOX Ops connector. Add ' + url.origin + '/mcp in your AI app as a custom connector and sign in with your OFF BOX Google account.', { status: 200 });
    if (req.method === 'GET' && !req.headers.get('authorization') && /text\/html/.test(req.headers.get('accept') || '')) {   // opened in a browser: show how to connect instead of raw JSON
      const u = url.origin + '/mcp';
      return H(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OFF BOX Ops connector</title><link rel="icon" href="/icon.png"><style>body{margin:0;background:#0F0F0F;color:#E6E6E6;font:15px/1.6 'IBM Plex Sans',system-ui,sans-serif}main{max-width:640px;margin:48px auto;padding:0 20px}h1{font:700 14px 'IBM Plex Mono',monospace;letter-spacing:2px;color:#43D9FF;margin:0 0 6px}h2{font:700 12px 'IBM Plex Mono',monospace;letter-spacing:1.5px;color:#FFB800;margin:28px 0 8px}p{margin:6px 0;color:#BDBDBD}code,pre{font:13px 'IBM Plex Mono',monospace;background:#1A1A1A;border:1px solid #2A2A2A;color:#F2F2F2}code{padding:2px 6px}pre{padding:10px 12px;white-space:pre-wrap;word-break:break-all;margin:6px 0}ol{padding-left:20px;margin:6px 0}li{margin:4px 0}.n{color:#7A7A7A;font-size:13px;margin-top:28px}</style></head><body><main>
<h1>OFF BOX OPS · AI CONNECTOR</h1><p>This address is for your AI app, not for the browser. Add it in your AI app, then sign in with your OFF BOX Google account (the one you use on the Ops site).</p>
<h2>CONNECTOR ADDRESS</h2><pre>${u}</pre>
<h2>CLAUDE</h2><ol><li>Settings &rsaquo; Connectors &rsaquo; Add custom connector.</li><li>Name it <code>OFF BOX Ops</code>, paste the address above, then Connect.</li><li>Sign in with your OFF BOX Google account.</li></ol>
<h2>CODEX (terminal, on your own computer)</h2><pre>codex mcp add offbox-ops --url ${u}
codex mcp login offbox-ops</pre><p>A browser opens: sign in with your OFF BOX Google account. Restart Codex, then type <code>/mcp</code> to check it is listed.</p>
<p class="n">Use your own Google account only. A shared AI account set up with one person's sign-in makes everyone on it act as that person.</p></main></body></html>`);
    }
    let me = null;
    const auth = req.headers.get('authorization') || '';
    if (/^Bearer\s+/i.test(auth)) { const t = await unseal(env, auth.replace(/^Bearer\s+/i, ''), 'at'); if (t) me = await personByEmail(env, t.e); }
    else if (parts[1]) me = await whoFor(env, parts[1]);   // older personal links still work
    if (!me) return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sign in required' } }), { status: 401,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'www-authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource"` } });
    if (req.method === 'GET') return new Response('Method not allowed', { status: 405 });
    if (req.method === 'DELETE') return new Response(null, { status: 204 });
    let body; try { body = await req.json(); } catch (e) { return J({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    if (Array.isArray(body)) { const out = (await Promise.all(body.map(m => rpc(env, me, m, url.origin)))).filter(Boolean); return out.length ? J(out) : new Response(null, { status: 202 }); }
    const r = await rpc(env, me, body, url.origin);
    return r ? J(r) : new Response(null, { status: 202 });
  }
};
