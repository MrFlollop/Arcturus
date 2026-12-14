// The copy tool's other half (stage 2). The copy page (/copy.html) reads everyone's posts from the Apps Script Hub with
// the admin's own Hub sign-in (Hub action adminExport, Code.gs v8.4.0) and hands them over here, one person at a time.
// Each person is matched by their Sunday Treat email. Their posts, growth and Bin on Cloudflare are replaced with the
// Sheet's, so running the copy again simply refreshes it. Nothing is ever written back to Google.
import { nowIso, randomId, urlKey } from './db.js';
import { PlainError, allowedDomain, superAdmins } from './people.js';
import { DEFAULT_PILLARS, DEFAULT_PLATFORMS, PLATFORM_IDS, STATUS_IDS, TEXT_LIMITS } from './consts.js';

const plain = m => new PlainError(m);
const isBlank = v => v === '' || v === null || v === undefined;
const text = (v, max) => (isBlank(v) ? '' : String(v)).slice(0, max || 49000);
const bool = v => (v === true || v === 1 || /^(true|1|yes)$/i.test(String(v)) ? 1 : 0);
const num = v => { if (isBlank(v)) return null; const n = Number(v); return isNaN(n) ? null : Math.round(n); };
const envName = env => String(env.ENV || 'live').toLowerCase();
// Dates the way the Worker itself saves them (an ISO time), so an imported post and a newly saved one look alike.
// The Sheet hands plain dates as 2026-12-20 and times as ISO already. Anything unreadable is kept as it was.
const date = v => { if (isBlank(v) || !String(v).trim()) return ''; const t = new Date(v); return isNaN(t.getTime()) ? text(v, 40) : t.toISOString(); };

async function meta(env, key) {
  const r = await env.DB.prepare(`SELECT value FROM meta WHERE key = ?1`).bind(key).first();
  return r ? r.value : '';
}
const setMeta = (env, key, value) =>
  env.DB.prepare(`INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2`).bind(key, String(value));

// One post as it sat in a Posts tab, made into a database row. Unknown statuses and platforms are kept as they were
// typed, so nothing is silently changed; the counts check afterwards is about rows, not tidying.
export function postRow(personId, r) {
  const status = String(r.status || '').trim().toLowerCase();
  const platform = String(r.platform || '').trim().toLowerCase();
  const postUrl = text(r.post_url, TEXT_LIMITS.post_url);
  return {
    person: personId, id: text(r.id, 200), title: text(r.title, TEXT_LIMITS.title), pillar: text(r.pillar, 20),
    status: STATUS_IDS.includes(status) ? status : (status || 'draft'), platform: PLATFORM_IDS.includes(platform) ? platform : platform,
    body: text(r.body, TEXT_LIMITS.body), photo_brief: text(r.photo_brief, TEXT_LIMITS.photo_brief), post_url: postUrl,
    url_key: urlKey(postUrl), embargoed: bool(r.embargoed), suggested_date: date(r.suggested_date),
    published_at: date(r.published_at), views: num(r.views), likes: num(r.likes), comments: num(r.comments),
    shares: num(r.shares), verdict: text(r.verdict, 20), created_at: date(r.created_at), updated_at: date(r.updated_at),
    notes: text(r.notes, 49000)
  };
}
const POST_COLS = ['person', 'id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url', 'url_key', 'embargoed',
  'suggested_date', 'published_at', 'views', 'likes', 'comments', 'shares', 'verdict', 'created_at', 'updated_at', 'notes'];

export function growthRow(personId, r) {
  return {
    person: personId, id: text(r.id, 200), recorded_at: date(r.recorded_at),
    platform: String(r.platform || '').trim().toLowerCase(), connections: num(r.connections), followers: num(r.followers)
  };
}
const GROWTH_COLS = ['person', 'id', 'recorded_at', 'platform', 'connections', 'followers'];

const insert = (env, table, cols, row) =>
  env.DB.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c, i) => '?' + (i + 1)).join(', ')})`)
    .bind(...cols.map(c => row[c]));

// How many rows each person has on Cloudflare, for the check against the Sheet.
export async function importStatus(env) {
  const people = (await env.DB.prepare(`SELECT p.id, p.email, p.username, p.display_name,
      (SELECT COUNT(*) FROM posts WHERE person = p.id) AS posts,
      (SELECT COUNT(*) FROM growth WHERE person = p.id) AS growth,
      (SELECT COUNT(*) FROM bin WHERE person = p.id) AS bin
    FROM people p ORDER BY p.display_name COLLATE NOCASE`).all()).results;
  return { ok: true, env: envName(env), copied_at: await meta(env, 'copied_at'), live_at: await meta(env, 'live_at'), people };
}

// Copies one person across. body.person: { email, username, display_name, pillars_json, platforms, feedback_email,
// track_key, active, role, posts: [...], growth: [...], bin: [...] } as the Hub's adminExport gave them.
export async function importPerson(env, p) {
  if (await meta(env, 'live_at')) throw plain('This Arcturus is live, so the copy tool is switched off for good.');
  if (envName(env) === 'playground' && await meta(env, 'demo_at')) throw plain('The Playground holds made-up posts only, so real posts are not copied into it.');
  p = p || {};
  const email = String(p.email || '').trim().toLowerCase();
  const domain = allowedDomain(env);
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.split('@')[1] !== domain) throw plain('Each person needs their @' + domain + ' email address.');
  const posts = Array.isArray(p.posts) ? p.posts : [], growth = Array.isArray(p.growth) ? p.growth : [], bin = Array.isArray(p.bin) ? p.bin : [];

  let pillars = '';
  try { const parsed = JSON.parse(String(p.pillars_json || '')); if (Array.isArray(parsed) && parsed.length) pillars = JSON.stringify(parsed); } catch (e) { /* defaults below */ }
  const platforms = String(p.platforms || '').split(',').map(s => s.trim().toLowerCase()).filter(s => PLATFORM_IDS.includes(s));
  const trackKey = /^ak_[A-Za-z0-9]{16,}$/.test(String(p.track_key || '')) ? String(p.track_key) : '';
  const isAdminRole = String(p.role || '').trim().toLowerCase() === 'admin' || superAdmins(env).includes(email);

  let person = await env.DB.prepare(`SELECT * FROM people WHERE email = ?1`).bind(email).first();
  // The Hub's username is kept when it is free, so people see the same name in Settings.
  let username = String(p.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
  if (username) {
    const clash = await env.DB.prepare(`SELECT id FROM people WHERE username = ?1`).bind(username).first();
    if (clash && (!person || clash.id !== person.id)) username = '';
  }
  // The tracking key moves with its owner, so the tracking task only needs the new address. If another person
  // already has it here (only possible after a hand edit), that person's copy is the one that keeps it.
  let key = trackKey;
  if (key) {
    const clash = await env.DB.prepare(`SELECT id FROM people WHERE track_key = ?1`).bind(key).first();
    if (clash && (!person || clash.id !== person.id)) key = '';
  }

  const steps = [];
  if (!person) {
    person = { id: randomId('u_', 8) };
    steps.push(env.DB.prepare(`INSERT INTO people (id, email, username, display_name, pillars_json, platforms, feedback_email, track_key, active, role, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`).bind(
      person.id, email, username || email.split('@')[0].replace(/[^a-z0-9._-]/g, '').slice(0, 30) + '-' + randomId('', 2),
      text(p.display_name, 40) || email.split('@')[0], pillars || JSON.stringify(DEFAULT_PILLARS),
      (platforms.length ? platforms : DEFAULT_PLATFORMS).join(','), text(p.feedback_email, 200), key || randomId('ak_', 16),
      p.active === false ? 0 : 1, isAdminRole ? 'admin' : '', nowIso()));
  } else {
    steps.push(env.DB.prepare(`UPDATE people SET username = COALESCE(NULLIF(?2, ''), username), display_name = COALESCE(NULLIF(?3, ''), display_name),
      pillars_json = COALESCE(NULLIF(?4, ''), pillars_json), platforms = COALESCE(NULLIF(?5, ''), platforms), feedback_email = ?6,
      track_key = COALESCE(NULLIF(?7, ''), track_key), active = ?8, role = ?9 WHERE id = ?1`).bind(
      person.id, username, text(p.display_name, 40), pillars, platforms.join(','), text(p.feedback_email, 200), key,
      p.active === false ? 0 : 1, isAdminRole ? 'admin' : ''));
  }
  steps.push(env.DB.prepare(`DELETE FROM posts WHERE person = ?1`).bind(person.id));
  steps.push(env.DB.prepare(`DELETE FROM growth WHERE person = ?1`).bind(person.id));
  steps.push(env.DB.prepare(`DELETE FROM bin WHERE person = ?1`).bind(person.id));
  await env.DB.batch(steps);

  // Rows go in batches, so one big person never hits a size limit. A row without an id is skipped and counted.
  const report = { posts: 0, growth: 0, bin: 0, skipped: 0, duplicates: 0 };
  const seen = new Set(), seenG = new Set();
  const rows = [];
  for (const r of posts) {
    const row = postRow(person.id, r || {});
    if (!row.id) { report.skipped++; continue; }
    if (seen.has(row.id)) report.duplicates++; else report.posts++;
    seen.add(row.id);
    rows.push(insert(env, 'posts', POST_COLS, row));
  }
  for (const r of growth) {
    const row = growthRow(person.id, r || {});
    if (!row.id) { report.skipped++; continue; }
    if (!seenG.has(row.id)) report.growth++;
    seenG.add(row.id);
    rows.push(insert(env, 'growth', GROWTH_COLS, row));
  }
  for (const b of bin) {
    if (!b || !b.id) { report.skipped++; continue; }
    report.bin++;
    rows.push(env.DB.prepare(`INSERT INTO bin (deleted_at, person, id, title, row_json) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(text(b.deleted_at, 40) || nowIso(), person.id, text(b.id, 200), text(b.title, 300), text(b.row_json, 60000)));
  }
  for (let i = 0; i < rows.length; i += 40) await env.DB.batch(rows.slice(i, i + 40));
  await setMeta(env, 'copied_at', nowIso()).run();
  return { ok: true, email, report };
}

// On the live Worker only, once the final copy has been checked: the copy tool is switched off for good, so the
// team's work can never be overwritten by a later copy.
export async function goLive(env, confirm) {
  if (envName(env) !== 'live') throw plain('Only the live Arcturus can be made live. This is the ' + envName(env) + '.');
  if (String(confirm || '').trim().toUpperCase() !== 'ARCTURUS IS LIVE') throw plain('Type ARCTURUS IS LIVE to confirm.');
  if (await meta(env, 'live_at')) throw plain('This Arcturus is already live.');
  const at = nowIso();
  await setMeta(env, 'live_at', at).run();
  return { ok: true, live_at: at };
}
