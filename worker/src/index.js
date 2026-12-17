// Arcturus on Cloudflare. The page talks to this exactly as it talked to the Apps Script Hub: it POSTs
// { action, session, cv, ... } to /api and reads { ok, ... }. The answers now come from a database next door.
import { readTidy, saveTidy } from './tidy.js';
import { seedDemo } from './demo.js';
import { SERVER_VERSION, MIN_CLIENT_VERSION, SCHEMA_VERSION, BIN_DAYS, BACKUPS_KEPT, GENERIC_ERROR } from './consts.js';
import { ensureSchema } from './db.js';
import { hubAllows, endSessions, REFUSED as HUB_REFUSED } from './hub.js';
import {
  PlainError, login, personFromSession, personFromTrackKey, signOutSession, profileFor, isAdmin, allowedDomain,
  saveProfile, savePlatforms, saveFeedback, adminList, adminSetActive, adminSignOut, adminRotateKey, adminFeedback
} from './people.js';
import { sheetBackup } from './sheetbackup.js';
import { readAll, savePost, deletePost, trackDue, trackMetrics, trackGrowth, settleVerdicts } from './posts.js';
import { importStatus, importPerson, goLive } from './importer.js';

const envName = env => String(env.ENV || 'live').toLowerCase();
const json = (out, status = 200) => new Response(JSON.stringify(out), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});

function vless(a, b) {
  const x = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const y = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0; }
  return false;
}

// What a person is told when something goes wrong. Deliberate messages are shown as they are; anything else becomes
// one plain sentence for everyone but an admin, and the real reason goes to the Worker's log.
function publicMsg(env, err, me) {
  const m = String((err && err.message) || err);
  if (err instanceof PlainError) return m;
  console.error('Arcturus: ' + m + (err && err.stack ? '\n' + err.stack : ''));
  return me && isAdmin(env, me) ? m : GENERIC_ERROR;
}

async function ping(env) {
  const t = Date.now();
  await env.DB.prepare(`SELECT 1`).first();
  return {
    ok: true, app: 'Arcturus', version: SERVER_VERSION, schema: SCHEMA_VERSION, env: envName(env), db_ms: Date.now() - t,
    google_client_id: String(env.GOOGLE_CLIENT_ID || ''), google_domain: allowedDomain(env), photos: !!env.PHOTOS,
    // Where the copy tool reads from: the Apps Script Hub's web app address (public; every old page has it).
    copy_source: String(env.COPY_SOURCE || ''),
    // Stage 4: the live Worker before Make live is a rehearsal, filled from the Hub, and the page says so.
    rehearsal: envName(env) === 'live' && !(await env.DB.prepare(`SELECT value FROM meta WHERE key = 'live_at'`).first().catch(() => null)),
    // Only on a local test server (DEV_LOGIN_EMAIL in .dev.vars, never set on Cloudflare).
    dev_login: !!env.DEV_LOGIN_EMAIL
  };
}

async function api(env, body) {
  const action = String(body.action || '');
  if (action === 'login') {
    try { return await login(env, body); } catch (err) { return { ok: false, error: publicMsg(env, err, null) }; }
  }

  const me = await personFromSession(env, body.session);
  if (!me) return { ok: false, error: 'Please sign in again.', code: 'auth' };
  // 10.1.0: ask ST Hub again every few minutes; switched off there = signed out of Arcturus everywhere.
  if (!(await hubAllows(env, me.email)).ok) { await endSessions(env, me.id); return { ok: false, error: HUB_REFUSED, code: 'auth' }; }
  // An old copy of the page is told to reload instead of being let in.
  if (vless(body.cv, MIN_CLIENT_VERSION)) return { ok: false, error: 'Arcturus has been updated. Please reload the page.', code: 'update', min: MIN_CLIENT_VERSION };

  try {
    switch (action) {
      case 'read': {
        const data = await readAll(env, me);
        const t = await env.DB.prepare(`SELECT value FROM meta WHERE key = ?1`).bind('tracked:' + me.id).first();
        // tracked_at: when the person's tracking task last checked in, so the page can tell "never set up" from "stopped"
        return { ok: true, posts: data.posts, growth: data.growth, warnings: [], profile: profileFor(env, me), server: SERVER_VERSION, tracked_at: t ? t.value : '', tidy: await readTidy(env, me) };
      }
      case 'write': return await savePost(env, me, body.post, !!body.create, body.base);
      case 'delete': return await deletePost(env, me, body.id);
      case 'saveProfile': return await saveProfile(env, me, body.pillars);
      case 'savePlatforms': return await savePlatforms(env, me, body.platforms);
      case 'feedback': return await saveFeedback(env, me, body);
      case 'saveTidy': return await saveTidy(env, me, body.tidy);
      case 'signOut': return await signOutSession(env, body.session);
      default: break;
    }
    if (action.indexOf('admin') === 0) {
      if (!isAdmin(env, me)) return { ok: false, error: 'Only the admin can do that.' };
      switch (action) {
        case 'adminList': return { ok: true, users: await adminList(env, me) };
        case 'adminSetActive': await adminSetActive(env, me, body.username, !!body.active); return { ok: true, users: await adminList(env, me) };
        case 'adminSignOut': await adminSignOut(env, body.username); return { ok: true, users: await adminList(env, me) };
        case 'adminRotateKey': await adminRotateKey(env, body.username); return { ok: true, users: await adminList(env, me) };
        case 'adminFeedback': return { ok: true, feedback: await adminFeedback(env) };
        // The copy tool (stage 2): see importer.js and public/copy.html.
        case 'adminImportStatus': return await importStatus(env);
        case 'adminImport': return await importPerson(env, body.person);
        case 'adminGoLive': return await goLive(env, body.confirm);
        case 'adminSeedDemo': return await seedDemo(env);
        case 'adminAdd': case 'adminReset':
          return { ok: false, error: 'Nobody needs adding or a passcode any more: anyone at ' + allowedDomain(env) + ' signs in with Google.' };
        default: break;
      }
    }
    return { ok: false, error: 'Unknown action' };
  } catch (err) {
    return { ok: false, error: publicMsg(env, err, me) };
  }
}

// The tracking task: GET /api/track?token=<personal tracking key>&do=due|metrics|growth
async function track(env, url) {
  const p = Object.fromEntries(url.searchParams);
  let me = null;
  try {
    me = await personFromTrackKey(env, p.token);
    if (!me) return { ok: false, error: 'Invalid token', code: 'auth' };
    if (!(await hubAllows(env, me.email)).ok) return { ok: false, error: HUB_REFUSED, code: 'auth' };
    const act = String(p.do || '');
    if (['due', 'metrics', 'growth'].includes(act)) {
      await env.DB.prepare(`INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2`).bind('tracked:' + me.id, new Date().toISOString()).run();
    }
    if (act === 'due') return await trackDue(env, me);
    if (act === 'metrics') return await trackMetrics(env, me, p);
    if (act === 'growth') return await trackGrowth(env, me, p.platform, p.value);
    if (act) return { ok: false, error: 'Unknown tracking step.' };
    return { ok: true, app: 'Arcturus tracking', version: SERVER_VERSION, steps: ['due', 'metrics', 'growth'] };
  } catch (err) {
    return { ok: false, error: publicMsg(env, err, null) };
  }
}

// Every night: verdicts that have come due, the bin after 30 days, expired sign-ins, and a backup copy of the whole
// database into the photo bucket (sign-ins left out, so a backup signs nobody in). The newest 30 are kept.
export async function nightly(env) {
  await ensureSchema(env);
  const cutoff = new Date(Date.now() - BIN_DAYS * 86400e3).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM bin WHERE deleted_at < ?1`).bind(cutoff),
    env.DB.prepare(`DELETE FROM sessions WHERE expires < ?1`).bind(Date.now())
  ]);
  const people = (await env.DB.prepare(`SELECT id FROM people`).all()).results;
  for (const p of people) {
    const rows = (await env.DB.prepare(`SELECT * FROM posts WHERE person = ?1`).bind(p.id).all()).results;
    await settleVerdicts(env, p.id, rows);
  }
  if (env.PHOTOS) {
    const tables = ['people', 'posts', 'growth', 'bin', 'collaborators', 'feedback'];
    const res = await env.DB.batch(tables.map(t => env.DB.prepare(`SELECT * FROM ${t}`)));
    const out = { app: 'Arcturus', env: envName(env), version: SERVER_VERSION, at: new Date().toISOString(), tables: {} };
    tables.forEach((t, i) => { out.tables[t] = res[i].results; });
    await env.PHOTOS.put('backups/' + out.at.slice(0, 10) + '.json', JSON.stringify(out), { httpMetadata: { contentType: 'application/json' } });
    const list = await env.PHOTOS.list({ prefix: 'backups/' });
    const keys = list.objects.map(o => o.key).sort().reverse();
    for (const k of keys.slice(BACKUPS_KEPT)) await env.PHOTOS.delete(k);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        await ensureSchema(env);
        if (url.pathname === '/api/track' && request.method === 'GET') return json(await track(env, url));
        if (url.pathname === '/api/backup' && request.method === 'GET') { const r = await sheetBackup(env, request); return json(r.out, r.status); }
        if (url.pathname === '/api' && request.method === 'GET') return json(await ping(env));
        if (url.pathname === '/api' && request.method === 'POST') {
          let body;
          try { body = JSON.parse(await request.text()); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
          if (!body || typeof body !== 'object') return json({ ok: false, error: 'Bad request' }, 400);
          return json(await api(env, body));
        }
        return json({ ok: false, error: 'Not found' }, 404);
      } catch (err) {
        return json({ ok: false, error: publicMsg(env, err, null) }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(nightly(env));
  }
};
