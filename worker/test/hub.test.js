// 10.1.0: the ST Hub check. No network and no real database: a fake fetch and a tiny fake D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hubAllows, hubOn, _resetHubMemo } from '../src/hub.js';

const fakeDb = () => {
  const meta = new Map();
  return { meta, prepare: sql => ({ bind: (...a) => ({
    run: async () => { meta.set(a[0], a[1]); },
    first: async () => meta.has(a[0]) ? { value: meta.get(a[0]) } : null
  }) }) };
};
const answer = (allowed, status = 200) => async () => ({ ok: status === 200, status, json: async () => ({ ok: true, allowed, reason: allowed ? '' : 'switched off', recheck_s: 300 }) });
const down = async () => { throw new Error('offline'); };

test('does nothing without HUB_URL and HUB_KEY', async () => {
  _resetHubMemo();
  assert.equal(hubOn({}), false);
  assert.deepEqual(await hubAllows({ DB: fakeDb() }, 'a@sundaytreat.com', { fetchImpl: down }), { ok: true, from: 'off' });
});
test('follows the Hub, remembers for five minutes, and saves the answer', async () => {
  _resetHubMemo();
  const env = { HUB_URL: 'https://hub.example', HUB_KEY: 'k', DB: fakeDb() };
  assert.equal((await hubAllows(env, 'B@sundaytreat.com', { fetchImpl: answer(false), now: 0 })).ok, false);
  assert.equal((await hubAllows(env, 'b@sundaytreat.com', { fetchImpl: answer(true), now: 60e3 })).from, 'memo');
  assert.equal((await hubAllows(env, 'b@sundaytreat.com', { fetchImpl: answer(true), now: 301e3 })).ok, true);
  assert.ok(env.DB.meta.has('hub:b@sundaytreat.com'));
});
test('Hub down: last saved answer stands, otherwise let in', async () => {
  _resetHubMemo();
  const env = { HUB_URL: 'https://hub.example', HUB_KEY: 'k', DB: fakeDb() };
  await hubAllows(env, 'c@sundaytreat.com', { fetchImpl: answer(false), now: 0 });
  _resetHubMemo();
  const r = await hubAllows(env, 'c@sundaytreat.com', { fetchImpl: down, force: true, now: 1 });
  assert.deepEqual([r.ok, r.from], [false, 'saved']);
  const n = await hubAllows(env, 'new@sundaytreat.com', { fetchImpl: down, force: true, now: 1 });
  assert.deepEqual([n.ok, n.from], [true, 'fallback']);
});
