// 10.1.0 (ST Hub 0.9.0): ST Hub controls who may use Arcturus. Same code as BOARD's board-app/src/hub.js (st-hub repo).
// Arcturus keeps its own Sign in with Google and its own People list. On top of that, once HUB_URL and the secret HUB_KEY
// are set on this Worker, Arcturus asks ST Hub about each person: at every sign-in, and again every few minutes while they
// use Arcturus. If the Hub says no (their Arcturus switch is off in People and access), their Arcturus sessions end straight away.
// Without HUB_KEY nothing here runs, so Arcturus behaves exactly as before.
//
// If the Hub cannot be reached, Arcturus keeps the last answer it had for that person (kept in the meta table),
// and lets them in if it has none, so a Hub outage never locks the team out of Arcturus.

export const hubOn = env => !!(env.HUB_URL && env.HUB_KEY);
const memo = new Map();             // email -> { ok, at, reason }, per Worker instance
const FRESH_MS = 300e3;             // ask again after five minutes (the Hub's own recheck_s overrides it)
const TIMEOUT_MS = 3000;

async function ask(env, email, fetchImpl) {
  const res = await fetchImpl(String(env.HUB_URL).replace(/\/+$/, '') + '/api/access/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.HUB_KEY },
    body: JSON.stringify({ email }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || !j.ok) throw new Error('ST Hub answered ' + res.status + (j && j.error ? ': ' + j.error : ''));
  return j;
}

/** Is this person allowed in by ST Hub? force = ask now (sign-in). Returns { ok, reason, from: 'hub'|'memo'|'saved'|'fallback'|'off' }. */
export async function hubAllows(env, email, { force = false, fetchImpl = fetch, bg = null, now = Date.now() } = {}) {
  if (!hubOn(env)) return { ok: true, from: 'off' };
  const e = String(email || '').trim().toLowerCase();
  if (!e) return { ok: false, reason: 'no email on this Arcturus account', from: 'hub' };
  const m = memo.get(e);
  if (!force && m && now - m.at < m.fresh) return { ...m, from: 'memo' };
  try {
    const j = await ask(env, e, fetchImpl);
    const a = { ok: !!j.allowed, reason: j.reason || '', at: now, fresh: Math.max(30, Number(j.recheck_s) || 300) * 1000 || FRESH_MS };
    memo.set(e, a);
    const save = env.DB.prepare(`INSERT INTO meta ("key", "value") VALUES (?1, ?2) ON CONFLICT("key") DO UPDATE SET "value" = ?2`).bind('hub:' + e, JSON.stringify({ ok: a.ok, at: now, reason: a.reason })).run();
    if (bg) bg(save.catch(err => console.error('hub answer not saved:', err && err.message || err))); else await save;
    return { ...a, from: 'hub' };
  } catch (err) {
    console.error('ST Hub check failed, using the last answer:', err && err.message || err);
    let saved = null;
    try { const r = await env.DB.prepare(`SELECT "value" FROM meta WHERE "key" = ?1`).bind('hub:' + e).first(); saved = r && JSON.parse(r.value); } catch {}
    const a = saved ? { ok: !!saved.ok, reason: saved.reason || '', from: 'saved' } : { ok: true, reason: 'ST Hub could not be reached', from: 'fallback' };
    memo.set(e, { ok: a.ok, reason: a.reason, at: now, fresh: 60e3 });   // try the Hub again in a minute
    return a;
  }
}

export const REFUSED = 'ST Hub has Arcturus switched off for you. If you think that is wrong, speak to Oli.';
// Ends every Arcturus sign-in this person has, so a refusal takes effect at once.
export async function endSessions(env, personId) {
  await env.DB.prepare(`DELETE FROM sessions WHERE person = ?1`).bind(personId).run();
}
export function _resetHubMemo() { memo.clear(); }

