// Posts, growth, the bin and the tracking task. The rules are Code.gs v8.3.0's, moved from Sheet rows to database rows.
import { nowIso, urlKey } from './db.js';
import { PlainError } from './people.js';
import { LOCK_DAYS, STATUS_IDS, PLATFORM_IDS, TEXT_LIMITS, CONFLICT_FIELDS, METRICS, POST_FIELDS, GROWTH_FIELDS } from './consts.js';

const plain = m => new PlainError(m);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isBlank = v => v === '' || v === null || v === undefined;

/* ------------------------------------------------------------- how rows go out */
// The page was written against the Sheet, where an empty cell is '' and embargoed is true/false. Keep that shape.
export function postOut(r) {
  const o = {};
  POST_FIELDS.forEach(k => { o[k] = isBlank(r[k]) ? '' : r[k]; });
  o.embargoed = Number(r.embargoed) === 1;
  return o;
}
export function growthOut(r) {
  const o = {};
  GROWTH_FIELDS.forEach(k => { o[k] = isBlank(r[k]) ? '' : r[k]; });
  return o;
}
function serverFields(r) {
  const out = {};
  ['views', 'likes', 'comments', 'shares', 'verdict', 'published_at', 'created_at', 'updated_at'].forEach(k => { out[k] = isBlank(r[k]) ? '' : r[k]; });
  return out;
}

/* ------------------------------------------------------------------ verdicts */
// Strong, Average or Weak, worked out once when a post passes LOCK_DAYS. Each platform is judged against its own
// recent posts only (the five scored posts before it, if there are at least three). A verdict is never changed.
export function ageDays(value, now = Date.now()) {
  if (isBlank(value)) return null;
  const t = new Date(value).getTime();
  if (isNaN(t)) return null;
  return Math.floor((now - t) / 86400000);
}
function metricsOf(r) {
  const views = Number(r.views);
  if (isBlank(r.views) || isNaN(views) || views <= 0) return null;
  return { er: ((Number(r.likes) || 0) + (Number(r.comments) || 0) + (Number(r.shares) || 0)) / views };
}
function verdictLabel(er, baseline) {
  if (baseline !== null && baseline > 0) {
    const ratio = er / baseline;
    if (ratio >= 1.3) return 'Strong';
    if (ratio <= 0.7) return 'Weak';
    return 'Average';
  }
  if (er >= 0.04) return 'Strong';
  if (er >= 0.02) return 'Average';
  return 'Weak';
}
const platformOf = r => String(r.platform || '').trim().toLowerCase() || 'instagram';
// Fills in verdict on every row that has earned one, and returns [{id, verdict}] for the ones it filled in.
export function pendingVerdicts(rows, now = Date.now()) {
  const out = [];
  PLATFORM_IDS.forEach(pid => {
    const list = rows.filter(r => r.status === 'published' && platformOf(r) === pid && ageDays(r.published_at, now) !== null)
      .sort((a, b) => new Date(a.published_at).getTime() - new Date(b.published_at).getTime());
    list.forEach((post, idx) => {
      if (String(post.verdict || '').trim()) return;
      if (ageDays(post.published_at, now) < LOCK_DAYS) return;
      const m = metricsOf(post);
      if (!m) return;
      const prior = [];
      for (let i = 0; i < idx; i++) { const pm = metricsOf(list[i]); if (pm) prior.push(pm.er); }
      const last5 = prior.slice(-5);
      const baseline = last5.length >= 3 ? last5.reduce((s, x) => s + x, 0) / last5.length : null;
      post.verdict = verdictLabel(m.er, baseline);
      out.push({ id: post.id, verdict: post.verdict });
    });
  });
  return out;
}
// Writes any verdicts that are due for one person. Returns that person's rows, verdicts included.
export async function settleVerdicts(env, personId, rows) {
  const todo = pendingVerdicts(rows);
  if (todo.length) {
    await env.DB.batch(todo.map(t => env.DB.prepare(`UPDATE posts SET verdict = ?3 WHERE person = ?1 AND id = ?2 AND verdict = ''`).bind(personId, t.id, t.verdict)));
  }
  return rows;
}

/* --------------------------------------------------------------------- read */
export async function readAll(env, me) {
  const [p, g] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM posts WHERE person = ?1`).bind(me.id),
    env.DB.prepare(`SELECT * FROM growth WHERE person = ?1 ORDER BY recorded_at`).bind(me.id)
  ]);
  const rows = await settleVerdicts(env, me.id, p.results);
  return { posts: rows.map(postOut), growth: g.results.map(growthOut) };
}

/* ---------------------------------------------------------------- saving a post */
function textIn(v, max, name) {
  const s = isBlank(v) ? '' : String(v);
  if (s.length > max) throw plain('The ' + name + ' is too long to save (' + max + ' characters at most).');
  return s;
}
function dateIn(v) {
  if (isBlank(v) || String(v).trim() === '') return '';
  const t = new Date(v);
  if (isNaN(t.getTime())) throw plain('That date is not valid.');
  return t.toISOString();
}
const boolIn = v => v === true || v === 1 || /^(true|1|yes)$/i.test(String(v));

// Picks out the fields the app is allowed to set, and checks each one. Anything else is ignored, so the app can
// never set results or the verdict.
export function cleanPatch(post) {
  const out = {};
  if (has(post, 'title')) out.title = textIn(post.title, TEXT_LIMITS.title, 'title');
  if (has(post, 'body')) out.body = textIn(post.body, TEXT_LIMITS.body, 'post text');
  if (has(post, 'photo_brief')) out.photo_brief = textIn(post.photo_brief, TEXT_LIMITS.photo_brief, 'photo brief');
  if (has(post, 'post_url')) out.post_url = textIn(post.post_url, TEXT_LIMITS.post_url, 'post link').trim();
  if (has(post, 'pillar')) { out.pillar = String(post.pillar); if (!/^p[1-5]$/.test(out.pillar)) throw plain('Unknown pillar.'); }
  if (has(post, 'status')) { out.status = String(post.status); if (!STATUS_IDS.includes(out.status)) throw plain('Unknown status.'); }
  if (has(post, 'platform')) { out.platform = String(post.platform).toLowerCase(); if (!PLATFORM_IDS.includes(out.platform)) throw plain('Unknown platform.'); }
  if (has(post, 'embargoed')) out.embargoed = boolIn(post.embargoed) ? 1 : 0;
  if (has(post, 'suggested_date')) out.suggested_date = dateIn(post.suggested_date);
  if (has(post, 'published_at')) out.published_at = dateIn(post.published_at);
  return out;
}

// A short fingerprint of some text (FNV-1a), the same one the page makes of the text it last saw.
export function fingerprint(s) {
  s = isBlank(s) ? '' : String(s);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
// Which words in this save were changed somewhere else after the sender last saw them?
function findConflicts(row, patch, base) {
  const clash = {};
  if (!base || typeof base !== 'object') return clash;
  CONFLICT_FIELDS.forEach(k => {
    if (!has(patch, k) || !has(base, k)) return;
    const cur = row[k];
    if (isBlank(cur)) return;
    if (String(cur) === String(patch[k])) return;
    if (fingerprint(cur) === String(base[k])) return;
    clash[k] = cur;
  });
  return clash;
}
const same = (cur, v) => String(isBlank(cur) ? '' : cur) === String(isBlank(v) ? '' : v);

export async function savePost(env, me, post, create, base) {
  if (!post || typeof post !== 'object') throw plain('Nothing to save.');
  const id = String(isBlank(post.id) ? '' : post.id).trim();
  if (!id || id.length > 100) throw plain('Post has no id.');
  const patch = cleanPatch(post);
  const now = nowIso();
  const row = await env.DB.prepare(`SELECT * FROM posts WHERE person = ?1 AND id = ?2`).bind(me.id, id).first();

  if (!row) {
    // A new post. The app says so with create:true, so a late save for a post deleted elsewhere cannot bring it back.
    if (!create) return { ok: false, code: 'missing', error: 'That post no longer exists.' };
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id) || /^(growth_|ig_growth_|tt_growth_)/.test(id)) throw plain('That post id is not valid.');
    const r = Object.assign({ title: '', pillar: '', status: 'draft', platform: '', body: '', photo_brief: '', post_url: '', embargoed: 0, suggested_date: '', published_at: '' }, patch);
    r.created_at = dateIn(post.created_at) || now;
    r.updated_at = now;
    if (r.status === 'published' && !r.published_at) r.published_at = now;
    await env.DB.prepare(`INSERT INTO posts (person, id, title, pillar, status, platform, body, photo_brief, post_url, url_key, embargoed, suggested_date, published_at, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`)
      .bind(me.id, id, r.title, r.pillar, r.status, r.platform, r.body, r.photo_brief, r.post_url, urlKey(r.post_url), r.embargoed, r.suggested_date, r.published_at, r.created_at, r.updated_at).run();
    return { ok: true, post: serverFields(Object.assign({ views: null, likes: null, comments: null, shares: null, verdict: '' }, r)) };
  }

  // Nothing is written if someone else changed the same words since this person last saw them.
  const clash = findConflicts(row, patch, base);
  if (Object.keys(clash).length) return { ok: false, code: 'conflict', error: 'This post was changed somewhere else.', fields: clash, post: serverFields(row) };

  const statusAfter = has(patch, 'status') ? patch.status : row.status;
  const publishedAfter = has(patch, 'published_at') ? patch.published_at : row.published_at;
  if (statusAfter === 'published' && isBlank(publishedAfter)) patch.published_at = now;
  const changed = Object.keys(patch).filter(k => !same(row[k], patch[k]));
  if (changed.length) {
    if (changed.includes('post_url')) { patch.url_key = urlKey(patch.post_url); changed.push('url_key'); }
    patch.updated_at = now; changed.push('updated_at');
    const sets = changed.map((k, i) => `"${k}" = ?${i + 3}`).join(', ');
    await env.DB.prepare(`UPDATE posts SET ${sets} WHERE person = ?1 AND id = ?2`).bind(me.id, id, ...changed.map(k => patch[k])).run();
    changed.forEach(k => { row[k] = patch[k]; });
  }
  return { ok: true, post: serverFields(row) };
}

/* ------------------------------------------------------------------ the bin */
// A deleted post goes to the bin for 30 days, whole, so it can be put back exactly as it was.
export async function deletePost(env, me, id) {
  id = String(id || '');
  if (!id) throw plain('No id given');
  const row = await env.DB.prepare(`SELECT * FROM posts WHERE person = ?1 AND id = ?2`).bind(me.id, id).first();
  if (!row) return { ok: true };
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO bin (deleted_at, person, id, title, row_json) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(nowIso(), me.id, id, String(row.title || '').slice(0, 300), JSON.stringify(row)),
    env.DB.prepare(`DELETE FROM posts WHERE person = ?1 AND id = ?2`).bind(me.id, id),
    env.DB.prepare(`DELETE FROM collaborators WHERE post_person = ?1 AND post_id = ?2`).bind(me.id, id)
  ]);
  return { ok: true };
}

/* -------------------------------------------------------------- tracking task */
// The Claude tracking task uses a personal tracking key. These three steps are all that key can do, on its owner's
// own posts only, and a number only ever goes up.
function numOrNull(v) {
  if (isBlank(v) || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (isNaN(n) || n < 0 || n > 1e10) throw plain('"' + v + '" is not a valid number.');
  return Math.round(n);
}

export async function trackDue(env, me) {
  const { posts } = await readAll(env, me);
  const due = [], attention = [];
  let locked = 0;
  posts.forEach(r => {
    if (r.status !== 'published') return;
    const platform = String(r.platform || '').toLowerCase();
    const url = String(r.post_url || '').trim();
    const age = ageDays(r.published_at);
    if (age !== null && age >= LOCK_DAYS) { locked++; return; }
    if (!PLATFORM_IDS.includes(platform) || !/^https?:\/\//i.test(url)) {
      attention.push({ id: r.id, title: r.title, platform, why: 'Needs a platform and a post link before it can be tracked.' });
      return;
    }
    if (age === null) { attention.push({ id: r.id, title: r.title, platform, why: 'Has no published date.' }); return; }
    due.push({ id: r.id, title: r.title, platform, post_url: url, published_at: r.published_at, days_old: age, views: r.views, likes: r.likes, comments: r.comments, shares: r.shares });
  });
  return { ok: true, today: nowIso(), lock_after_days: LOCK_DAYS, due, locked_count: locked, needs_attention: attention };
}

export async function trackMetrics(env, me, p) {
  const id = String(p.id || '').trim();
  if (!id) throw plain('No post id given.');
  const want = {};
  METRICS.forEach(k => { want[k] = numOrNull(p[k]); });
  const row = await env.DB.prepare(`SELECT * FROM posts WHERE person = ?1 AND id = ?2`).bind(me.id, id).first();
  if (!row) throw plain('That post was not found.');
  if (row.status !== 'published') throw plain('Only published posts can take results.');
  const age = ageDays(row.published_at);
  if (age !== null && age >= LOCK_DAYS) return { ok: true, locked: true, changed: false };
  const stored = {}, kept = [], sets = {};
  METRICS.forEach(k => {
    const blank = row[k] === null || row[k] === undefined;
    const cur = Number(row[k]) || 0;
    const given = want[k];
    if (given === null) { stored[k] = blank ? null : cur; return; }
    if (given > cur || (blank && given === 0)) { sets[k] = given; stored[k] = given; }
    else { stored[k] = cur; if (given < cur) kept.push(k); }
  });
  const keys = Object.keys(sets);
  if (keys.length) {
    // "last edited" is not touched: it only moves when a person edits the post
    await env.DB.prepare(`UPDATE posts SET ${keys.map((k, i) => `"${k}" = ?${i + 3}`).join(', ')} WHERE person = ?1 AND id = ?2`).bind(me.id, id, ...keys.map(k => sets[k])).run();
  }
  return { ok: true, changed: keys.length > 0, stored, kept_higher_than_reading: kept };
}

export async function trackGrowth(env, me, platform, value) {
  platform = String(platform || '').toLowerCase();
  if (!PLATFORM_IDS.includes(platform)) throw plain('Unknown platform.');
  const n = numOrNull(value);
  if (n === null) throw plain('Needs a number.');
  const key = platform === 'linkedin' ? 'connections' : 'followers';
  const at = nowIso();
  const today = at.slice(0, 10);
  const prefix = platform === 'linkedin' ? 'growth_' : (platform === 'instagram' ? 'ig_growth_' : 'tt_growth_');
  const hit = await env.DB.prepare(`SELECT * FROM growth WHERE person = ?1 AND platform = ?2 AND substr(recorded_at, 1, 10) = ?3`).bind(me.id, platform, today).first();
  if (hit) return { ok: true, skipped: true, reason: 'A number for today is already saved.', stored: hit[key] === null ? null : Number(hit[key]) };
  await env.DB.prepare(`INSERT INTO growth (person, id, recorded_at, platform, ${key}) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (person, id) DO UPDATE SET recorded_at = ?3, platform = ?4, ${key} = ?5`).bind(me.id, prefix + today, at, platform, n).run();
  return { ok: true, skipped: false, stored: n };
}
