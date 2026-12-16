// The database. One table per kind of thing, and every post, growth row and bin entry carries its owner (person).
// That one change from the Sheet (one shared posts table instead of a tab each) is what makes collab posts findable later.
import { SCHEMA_VERSION } from './consts.js';

const TABLES = [
  `CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL DEFAULT '',
    pillars_json TEXT NOT NULL DEFAULT '', platforms TEXT NOT NULL DEFAULT '', feedback_email TEXT NOT NULL DEFAULT '',
    track_key TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1, role TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '', last_sign_in TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person TEXT NOT NULL, expires INTEGER NOT NULL, made TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS sessions_person ON sessions (person)`,
  `CREATE TABLE IF NOT EXISTS posts (
    person TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', pillar TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft', platform TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
    photo_brief TEXT NOT NULL DEFAULT '', post_url TEXT NOT NULL DEFAULT '', url_key TEXT NOT NULL DEFAULT '',
    embargoed INTEGER NOT NULL DEFAULT 0, suggested_date TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL DEFAULT '',
    views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, verdict TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (person, id))`,
  // Room for collab-post detection later: the same post link across two people is one lookup on url_key.
  `CREATE INDEX IF NOT EXISTS posts_url_key ON posts (url_key)`,
  `CREATE TABLE IF NOT EXISTS collaborators (
    post_person TEXT NOT NULL, post_id TEXT NOT NULL, person TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
    added_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (post_person, post_id, person))`,
  `CREATE TABLE IF NOT EXISTS growth (
    person TEXT NOT NULL, id TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '',
    connections INTEGER, followers INTEGER, PRIMARY KEY (person, id))`,
  `CREATE TABLE IF NOT EXISTS bin (
    deleted_at TEXT NOT NULL, person TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', row_json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY, person TEXT NOT NULL, at TEXT NOT NULL, message TEXT NOT NULL, view TEXT NOT NULL DEFAULT '',
    width TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`
];

let ready = 0;   // the schema version this copy of the Worker has already checked
export async function ensureSchema(env) {
  if (ready === SCHEMA_VERSION) return;
  const r = await env.DB.prepare(`SELECT value FROM meta WHERE key = 'schema'`).first().catch(() => null);
  if (!r || Number(r.value) < SCHEMA_VERSION) {
    await env.DB.batch(TABLES.map(sql => env.DB.prepare(sql)));
    await env.DB.prepare(`INSERT INTO meta (key, value) VALUES ('schema', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(String(SCHEMA_VERSION)).run();
  }
  ready = SCHEMA_VERSION;
}

export const nowIso = () => new Date().toISOString();

export function randomId(prefix = '', bytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return prefix + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('');
}

// Comparing two secrets without giving away how much of them matched.
export function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// A post link reduced to what identifies the post, so the same post pasted two ways matches (collab posts, later).
export function urlKey(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
    const path = u.pathname.replace(/\/+$/, '');
    return (host + path).toLowerCase();
  } catch (e) { return ''; }
}
