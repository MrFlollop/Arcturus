// People, sign-in and Settings. Google sign-in replaces usernames and passcodes: there is nothing to reset any more.
import { hubAllows, REFUSED as HUB_REFUSED } from './hub.js';
import { verifyGoogleToken } from './google.js';
import { nowIso, randomId, sha256 } from './db.js';
import { DEFAULT_PILLARS, DEFAULT_PLATFORMS, PLATFORM_IDS, SESSION_DAYS, FEEDBACK_PER_HOUR } from './consts.js';

export const allowedDomain = env => String(env.ALLOWED_DOMAIN || 'sundaytreat.com').trim().toLowerCase();
export const superAdmins = env => String(env.SUPER_ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
export const isActive = p => Number(p.active) === 1;
export const isAdmin = (env, p) => p.role === 'admin' || superAdmins(env).includes(String(p.email).toLowerCase());

export class PlainError extends Error {}   // a message meant for the person, shown as it is
const plain = m => new PlainError(m);

/* ------------------------------------------------------------------ sign-in */

// Who a Google credential belongs to. A local test server (DEV_LOGIN_EMAIL in .dev.vars, never set on Cloudflare)
// accepts "dev" or "dev:someone@sundaytreat.com".
async function googleIdentity(env, credential) {
  const cred = String(credential || '');
  if (env.DEV_LOGIN_EMAIL && (cred === 'dev' || cred.indexOf('dev:') === 0)) {
    const email = (cred === 'dev' ? String(env.DEV_LOGIN_EMAIL) : cred.slice(4)).toLowerCase();
    return { email, name: email.split('@')[0].split('.').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') };
  }
  if (!env.GOOGLE_CLIENT_ID) throw plain('Google sign-in is not switched on for this Arcturus yet.');
  if (!cred || cred.length > 4096) throw plain('Google sign-in did not work. Please try again.');
  try {
    return await verifyGoogleToken(cred, { clientId: env.GOOGLE_CLIENT_ID, domain: allowedDomain(env) });
  } catch (e) {
    throw plain(e.message);
  }
}

// A username for someone new: the part of their email before the @, made unique.
async function freeUsername(env, email) {
  const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30) || 'person';
  for (let i = 0; i < 50; i++) {
    const name = i ? base + i : base;
    const hit = await env.DB.prepare(`SELECT 1 FROM people WHERE username = ?1`).bind(name).first();
    if (!hit) return name;
  }
  return base + '-' + randomId('', 3);
}

export async function login(env, body) {
  if (body.passcode !== undefined && !body.credential) throw plain('Arcturus now uses Google sign-in. Reload the page and use the Google button.');
  const g = await googleIdentity(env, body.credential);
  let me = await env.DB.prepare(`SELECT * FROM people WHERE email = ?1`).bind(g.email).first();
  if (!me) {
    // Anyone on the allowed domain gets their own empty, private Arcturus the first time they sign in.
    me = {
      id: randomId('u_', 8), email: g.email, username: await freeUsername(env, g.email), display_name: String(g.name || '').slice(0, 40),
      pillars_json: JSON.stringify(DEFAULT_PILLARS), platforms: DEFAULT_PLATFORMS.join(','), feedback_email: '',
      track_key: newTrackKey(), active: 1, role: superAdmins(env).includes(g.email) ? 'admin' : '', created_at: nowIso(), last_sign_in: ''
    };
    await env.DB.prepare(`INSERT INTO people (id, email, username, display_name, pillars_json, platforms, feedback_email, track_key, active, role, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`)
      .bind(me.id, me.email, me.username, me.display_name, me.pillars_json, me.platforms, me.feedback_email, me.track_key, me.active, me.role, me.created_at).run();
  }
  if (!isActive(me)) throw plain('Your Arcturus is switched off. Ask Oli to switch it back on.');
  // 10.1.0: ST Hub has the final say on who may use Arcturus (only once HUB_URL and HUB_KEY are set).
  if (!(await hubAllows(env, me.email, { force: true })).ok) throw plain(HUB_REFUSED);
  const token = randomId('s_', 32);
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sessions (hash, person, expires, made) VALUES (?1, ?2, ?3, ?4)`).bind(await sha256(token), me.id, Date.now() + SESSION_DAYS * 86400e3, at),
    env.DB.prepare(`UPDATE people SET last_sign_in = ?2 WHERE id = ?1`).bind(me.id, at)
  ]);
  return { ok: true, session: token, profile: profileFor(env, me) };
}

// The person behind a session token, or null.
export async function personFromSession(env, token) {
  token = String(token || '');
  if (token.length < 20) return null;
  const me = await env.DB.prepare(`SELECT p.* FROM sessions s JOIN people p ON p.id = s.person WHERE s.hash = ?1 AND s.expires > ?2`)
    .bind(await sha256(token), Date.now()).first();
  return me && isActive(me) ? me : null;
}

export async function personFromTrackKey(env, key) {
  key = String(key || '');
  if (key.length < 16) return null;
  const me = await env.DB.prepare(`SELECT * FROM people WHERE track_key = ?1`).bind(key).first();
  return me && isActive(me) ? me : null;
}

export async function signOutSession(env, token) {
  await env.DB.prepare(`DELETE FROM sessions WHERE hash = ?1`).bind(await sha256(String(token || ''))).run();
  return { ok: true };
}

// The tracking key: it can only do the three tracking steps, on its owner's own posts. Kept as it is in the
// database (as it was in the Users tab) so its owner can copy it from Settings at any time.
export const newTrackKey = () => randomId('ak_', 16);

/* ------------------------------------------------------------------ profile */

export function platformsFor(p) {
  const list = String(p.platforms || '').split(',').map(s => s.trim().toLowerCase())
    .filter((s, i, a) => PLATFORM_IDS.includes(s) && a.indexOf(s) === i);
  return list.length ? list : DEFAULT_PLATFORMS.slice();
}

export function profileFor(env, p) {
  let pillars = null;
  try { const parsed = JSON.parse(String(p.pillars_json || '')); if (Array.isArray(parsed)) pillars = parsed; } catch (e) { /* app defaults */ }
  return {
    username: p.username,
    email: p.email,
    display_name: String(p.display_name || p.username),
    pillars,
    platforms: platformsFor(p),
    feedback_email: String(p.feedback_email || ''),
    is_admin: isAdmin(env, p),
    // Their own tracking key, for the Claude tracking task. Only ever sent to the person it belongs to.
    track_token: String(p.track_key || ''),
    tab: '', growth_tab: '', sheet_url: ''
  };
}

async function fresh(env, id) { return env.DB.prepare(`SELECT * FROM people WHERE id = ?1`).bind(id).first(); }

export async function saveProfile(env, me, pillars) {
  if (!Array.isArray(pillars) || pillars.length < 1 || pillars.length > 5) throw plain('Pillars must be between 1 and 5.');
  const clean = [], seen = {};
  let shown = 0;
  pillars.forEach(p => {
    const id = String((p && p.id) || '');
    if (!/^p[1-5]$/.test(id) || seen[id]) throw plain('Pillar ids must be p1 to p5.');
    seen[id] = true;
    const label = String(p.label || '').trim().slice(0, 60);
    const short = String(p.short || '').trim().slice(0, 14);
    const color = String(p.color || '');
    const hidden = !!p.hidden;
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw plain('Each pillar needs a valid colour.');
    if (!hidden) { if (!label) throw plain('Every shown pillar needs a name.'); shown++; }
    clean.push({ id, label, short: short || label.split(/\s+/)[0].slice(0, 14), color, hidden });
  });
  if (!shown) throw plain('Keep at least one pillar shown.');
  await env.DB.prepare(`UPDATE people SET pillars_json = ?2 WHERE id = ?1`).bind(me.id, JSON.stringify(clean)).run();
  return { ok: true, profile: profileFor(env, await fresh(env, me.id)) };
}

export async function savePlatforms(env, me, platforms) {
  if (!Array.isArray(platforms)) throw plain('Choose at least one platform.');
  const clean = platforms.map(s => String(s).toLowerCase()).filter((s, i, a) => PLATFORM_IDS.includes(s) && a.indexOf(s) === i);
  if (!clean.length) throw plain('Keep at least one platform switched on.');
  await env.DB.prepare(`UPDATE people SET platforms = ?2 WHERE id = ?1`).bind(me.id, clean.join(',')).run();
  return { ok: true, profile: profileFor(env, await fresh(env, me.id)) };
}

/* ----------------------------------------------------------------- feedback */
// Kept in the database and listed for admins in Settings. Email comes later, once BOARD's mail route exists.
export async function saveFeedback(env, me, body) {
  let message = String(body.message || '').trim();
  if (!message) throw plain('Write a message first.');
  message = message.slice(0, 5000);
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM feedback WHERE person = ?1 AND at > ?2`).bind(me.id, hourAgo).first();
  if (n && n.n >= FEEDBACK_PER_HOUR) throw plain('That is a lot of feedback in an hour. Please try again a bit later.');
  await env.DB.prepare(`INSERT INTO feedback (id, person, at, message, view, width, version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
    .bind(randomId('fb_', 8), me.id, nowIso(), message, String(body.view || '').slice(0, 30), String(body.width || '').slice(0, 10), String(body.version || '').slice(0, 20)).run();
  return { ok: true };
}

/* -------------------------------------------------------------------- admin */

export async function adminList(env, me) {
  const r = await env.DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM posts WHERE person = p.id) AS post_count FROM people p ORDER BY p.display_name COLLATE NOCASE`).all();
  return r.results.map(p => ({
    username: p.username, display_name: String(p.display_name || p.username), email: p.email,
    active: isActive(p), is_admin: isAdmin(env, p), is_self: p.id === me.id,
    last_sign_in: p.last_sign_in, post_count: p.post_count
  }));
}

async function byUsername(env, username) {
  const p = await env.DB.prepare(`SELECT * FROM people WHERE username = ?1`).bind(String(username || '')).first();
  if (!p) throw plain('That person was not found.');
  return p;
}

export async function adminSetActive(env, me, username, active) {
  const p = await byUsername(env, username);
  if (p.id === me.id && !active) throw plain('You cannot switch off your own Arcturus.');
  const steps = [env.DB.prepare(`UPDATE people SET active = ?2 WHERE id = ?1`).bind(p.id, active ? 1 : 0)];
  if (!active) steps.push(env.DB.prepare(`DELETE FROM sessions WHERE person = ?1`).bind(p.id));
  await env.DB.batch(steps);
}

export async function adminSignOut(env, username) {
  const p = await byUsername(env, username);
  await env.DB.prepare(`DELETE FROM sessions WHERE person = ?1`).bind(p.id).run();
}

export async function adminRotateKey(env, username) {
  const p = await byUsername(env, username);
  await env.DB.prepare(`UPDATE people SET track_key = ?2 WHERE id = ?1`).bind(p.id, newTrackKey()).run();
}

export async function adminFeedback(env) {
  const r = await env.DB.prepare(`SELECT f.*, p.display_name, p.email FROM feedback f LEFT JOIN people p ON p.id = f.person ORDER BY f.at DESC LIMIT 50`).all();
  return r.results.map(f => ({ at: f.at, name: f.display_name || f.email || '', message: f.message, view: f.view, width: f.width, version: f.version }));
}
