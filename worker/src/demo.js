// Playground only: replaces everyone's posts, follower counts and Bin with made-up ones, so the Playground never
// holds real work. Once it has run, the copy tool is switched off on the Playground (meta demo_at), so real posts
// can't be copied back in by mistake. People, pillars and platforms are kept, so sign-in and Settings still work.
import { nowIso } from './db.js';
import { PlainError } from './people.js';
import { DEFAULT_PILLARS } from './consts.js';

const envName = env => String(env.ENV || 'live').toLowerCase();
const DAY = 86400000;

const TITLES = [
  'Test post: a morning on a shoot', 'Test post: what a good brief looks like', 'Test post: three things from this week',
  'Test post: a photo from the weekend', 'Test post: why we said no to a job', 'Test post: the kit that never leaves the bag',
  'Test post: hiring our first junior', 'Test post: a client call that went sideways', 'Test post: notes from a festival',
  'Test post: one lighting trick', 'Test post: the meeting we cancelled', 'Test post: a film camera roll',
  'Test post: how we plan a week', 'Test post: a small win worth sharing', 'Test post: something I got wrong',
  'Test post: a view from the edit suite', 'Test post: the best feedback this year', 'Test post: a walk round the studio',
  'Test post: what makes a good runner', 'Test post: a trip abroad', 'Test post: the tool we stopped using',
  'Test post: an idea for next year', 'Test post: a team lunch', 'Test post: one question for you'
];
const BODY = 'This is made-up text for the Playground. Nothing here is real, so edit, publish or delete it as much as you like.\n\n' +
  'A second paragraph, so longer posts can be tried out too.';

// A small fixed random sequence per person, so a re-run gives the same Playground.
function rng(seed) {
  let s = 0; for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function demoRows(person, now = Date.now()) {
  const rand = rng(person.id);
  let pillars = [];
  try { pillars = JSON.parse(person.pillars_json || ''); } catch (e) { /* defaults */ }
  if (!Array.isArray(pillars) || !pillars.length) pillars = DEFAULT_PILLARS;
  const pillarIds = pillars.filter(p => p && p.id && !p.hidden).map(p => p.id);
  const ids = pillarIds.length ? pillarIds : pillars.map(p => p.id);
  const platforms = String(person.platforms || 'linkedin,instagram').split(',').map(s => s.trim()).filter(Boolean);
  const pick = a => a[Math.floor(rand() * a.length)];
  const iso = t => new Date(t).toISOString();
  const day = t => iso(Math.floor(t / DAY) * DAY);

  const posts = [];
  const n = 24;
  for (let i = 0; i < n; i++) {
    const id = 'demo_' + String(i + 1).padStart(2, '0');
    const platform = pick(platforms);
    let status, published_at = '', suggested_date = '', views = null, likes = null, comments = null, shares = null, post_url = '';
    if (i < 14) {
      status = 'published';
      const t = now - (i * 9 + 3 + Math.floor(rand() * 5)) * DAY;
      published_at = iso(t); suggested_date = day(t);
      views = 300 + Math.floor(rand() * 4000); likes = Math.floor(views * (0.01 + rand() * 0.04));
      comments = Math.floor(likes * rand() * 0.3); shares = Math.floor(likes * rand() * 0.15);
      post_url = 'https://example.com/' + platform + '/' + id;
    } else if (i < 19) {
      status = 'ready'; suggested_date = day(now + (i - 13) * 4 * DAY);
    } else {
      status = 'draft'; if (rand() < 0.5) suggested_date = day(now + (i - 15) * 6 * DAY);
    }
    const made = iso(now - (i * 9 + 20) * DAY);
    posts.push({
      person: person.id, id, title: TITLES[i % TITLES.length], pillar: ids[i % ids.length], status, platform, body: BODY,
      photo_brief: i % 4 === 0 ? 'Made-up photo brief: one wide, one close-up.' : '', post_url, url_key: '', embargoed: i === 17 ? 1 : 0,
      suggested_date, published_at, views, likes, comments, shares, verdict: '', created_at: made, updated_at: made, notes: ''
    });
  }

  const growth = [];
  let conn = 500 + Math.floor(rand() * 300), fol = 200 + Math.floor(rand() * 200);
  for (let w = 20; w >= 0; w--) {
    const t = day(now - w * 7 * DAY);
    conn += Math.floor(rand() * 15); fol += Math.floor(rand() * 8);
    if (platforms.includes('linkedin')) growth.push({ person: person.id, id: 'demo_g_li_' + w, recorded_at: t, platform: 'linkedin', connections: conn, followers: null });
    if (platforms.includes('instagram')) growth.push({ person: person.id, id: 'demo_g_ig_' + w, recorded_at: t, platform: 'instagram', connections: null, followers: fol });
    if (platforms.includes('tiktok')) growth.push({ person: person.id, id: 'demo_g_tt_' + w, recorded_at: t, platform: 'tiktok', connections: null, followers: Math.round(fol * 1.5) });
  }
  return { posts, growth };
}

const POST_COLS = ['person', 'id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url', 'url_key', 'embargoed',
  'suggested_date', 'published_at', 'views', 'likes', 'comments', 'shares', 'verdict', 'created_at', 'updated_at', 'notes'];
const GROWTH_COLS = ['person', 'id', 'recorded_at', 'platform', 'connections', 'followers'];
const ins = (env, table, cols, row) =>
  env.DB.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c, i) => '?' + (i + 1)).join(', ')})`)
    .bind(...cols.map(c => row[c]));

export async function seedDemo(env) {
  if (envName(env) === 'live') throw new PlainError('Made-up posts are for the Playground only.');
  const people = (await env.DB.prepare(`SELECT id, pillars_json, platforms FROM people`).all()).results;
  const report = { people: people.length, posts: 0, growth: 0 };
  for (const p of people) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM posts WHERE person = ?1`).bind(p.id),
      env.DB.prepare(`DELETE FROM growth WHERE person = ?1`).bind(p.id),
      env.DB.prepare(`DELETE FROM bin WHERE person = ?1`).bind(p.id),
      env.DB.prepare(`DELETE FROM collaborators WHERE post_person = ?1`).bind(p.id)
    ]);
    const { posts, growth } = demoRows(p);
    const rows = posts.map(r => ins(env, 'posts', POST_COLS, r)).concat(growth.map(r => ins(env, 'growth', GROWTH_COLS, r)));
    for (let i = 0; i < rows.length; i += 40) await env.DB.batch(rows.slice(i, i + 40));
    report.posts += posts.length; report.growth += growth.length;
  }
  await env.DB.prepare(`INSERT INTO meta (key, value) VALUES ('demo_at', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(nowIso()).run();
  return { ok: true, report };
}
