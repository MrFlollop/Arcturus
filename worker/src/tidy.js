// 10.2.0: the Library's Tidy view. What a person has already sorted there: posts they chose to Keep (hidden from Tidy
// for 60 days) and pairs they said are Not duplicates. One small JSON value per person in the meta table.
import { nowIso } from './db.js';
import { PlainError } from './people.js';

export const TIDY_KEEP_DAYS = 60;
const MAX_KEPT = 2000, MAX_PAIRS = 2000, ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const key = personId => 'tidy:' + personId;

// Only well-formed entries survive, and Keeps older than TIDY_KEEP_DAYS are dropped.
export function cleanTidy(t, now = Date.now()) {
  const out = { kept: {}, pairs: [] };
  if (!t || typeof t !== 'object') return out;
  const kept = t.kept && typeof t.kept === 'object' ? t.kept : {};
  Object.keys(kept).slice(0, MAX_KEPT).forEach(id => {
    const at = new Date(kept[id]).getTime();
    if (ID.test(id) && !isNaN(at) && now - at < TIDY_KEEP_DAYS * 86400000) out.kept[id] = new Date(at).toISOString();
  });
  const seen = new Set();
  (Array.isArray(t.pairs) ? t.pairs : []).slice(0, MAX_PAIRS).forEach(p => {
    const ids = String(p).split('|');
    if (ids.length !== 2 || !ids.every(i => ID.test(i)) || ids[0] === ids[1]) return;
    const k = ids.sort().join('|');
    if (!seen.has(k)) { seen.add(k); out.pairs.push(k); }
  });
  return out;
}
export async function readTidy(env, me) {
  const r = await env.DB.prepare(`SELECT value FROM meta WHERE key = ?1`).bind(key(me.id)).first();
  try { return cleanTidy(r ? JSON.parse(r.value) : null); } catch (e) { return cleanTidy(null); }
}
export async function saveTidy(env, me, tidy) {
  if (!tidy || typeof tidy !== 'object') throw new PlainError('Nothing to save.');
  const t = cleanTidy(tidy);
  t.saved_at = nowIso();
  await env.DB.prepare(`INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2`).bind(key(me.id), JSON.stringify(t)).run();
  return { ok: true, tidy: { kept: t.kept, pairs: t.pairs } };
}
