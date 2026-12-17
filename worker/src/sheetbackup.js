// v10.0.3: a plain nightly copy for Google. A small Apps Script that Oli owns (worker/backup/Code.gs) asks for
// this every night and writes it into a Google Sheet: one tab of posts per person, plus follower counts.
// It is read-only and only answers to the BACKUP_KEY secret set on the Worker in Cloudflare. No secret, no answer.

const POST_COLS = ['id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url', 'embargoed',
  'suggested_date', 'published_at', 'views', 'likes', 'comments', 'shares', 'verdict', 'created_at', 'updated_at', 'notes'];
const GROWTH_COLS = ['recorded_at', 'platform', 'connections', 'followers'];

function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function sheetBackup(env, request) {
  const want = env.BACKUP_KEY;
  if (!want || String(want).length < 32) return { status: 404, out: { ok: false, error: 'Not found' } };
  if (!sameKey(request.headers.get('X-Backup-Key') || '', String(want))) return { status: 403, out: { ok: false, error: 'Not allowed' } };
  const [people, posts, growth] = await env.DB.batch([
    env.DB.prepare(`SELECT id, email, display_name, username FROM people ORDER BY display_name, email`),
    env.DB.prepare(`SELECT * FROM posts ORDER BY person, created_at`),
    env.DB.prepare(`SELECT * FROM growth ORDER BY person, recorded_at`)
  ]);
  const out = { ok: true, app: 'Arcturus', at: new Date().toISOString(), post_columns: POST_COLS, growth_columns: GROWTH_COLS, people: [] };
  for (const p of people.results) {
    out.people.push({
      name: p.display_name || p.username, email: p.email,
      posts: posts.results.filter(r => r.person === p.id).map(r => POST_COLS.map(c => r[c] == null ? '' : r[c])),
      growth: growth.results.filter(r => r.person === p.id).map(r => GROWTH_COLS.map(c => r[c] == null ? '' : r[c]))
    });
  }
  return { status: 200, out };
}
