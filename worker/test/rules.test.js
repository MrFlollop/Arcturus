// Unit tests for the rules that need no database: verdicts, post links, fingerprints and what the page may set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingVerdicts, fingerprint, cleanPatch } from '../src/posts.js';
import { urlKey } from '../src/db.js';

const day = 86400000, now = Date.UTC(2026, 11, 9);
const post = (id, daysAgo, views, likes, more = {}) => Object.assign({ id, status: 'published', platform: 'linkedin', published_at: new Date(now - daysAgo * day).toISOString(), views, likes, comments: 0, shares: 0, verdict: '' }, more);

test('no verdict before 42 days', () => {
  assert.deepEqual(pendingVerdicts([post('a', 41, 1000, 100)], now), []);
});
test('fixed thresholds when there are fewer than three earlier posts', () => {
  const v = pendingVerdicts([post('a', 50, 1000, 50), post('b', 45, 1000, 25), post('c', 43, 1000, 10)], now);
  assert.deepEqual(v.map(x => x.verdict), ['Strong', 'Average', 'Weak']);
});
test('judged against the last five earlier posts once there are three', () => {
  const rows = [post('a', 90, 1000, 20), post('b', 80, 1000, 20), post('c', 70, 1000, 20), post('d', 43, 1000, 30)];
  const v = pendingVerdicts(rows, now);
  assert.equal(v.find(x => x.id === 'd').verdict, 'Strong');   // 3% against a 2% baseline
});
test('platforms are never mixed, and an existing verdict is kept', () => {
  const rows = [post('a', 50, 1000, 50, { verdict: 'Weak' }), post('b', 50, 1000, 50, { platform: 'instagram' })];
  assert.deepEqual(pendingVerdicts(rows, now), [{ id: 'b', verdict: 'Strong' }]);
});
test('post links match however they were pasted', () => {
  assert.equal(urlKey('https://www.linkedin.com/posts/oli_abc/?utm=x'), 'linkedin.com/posts/oli_abc');
  assert.equal(urlKey('https://linkedin.com/posts/oli_abc'), 'linkedin.com/posts/oli_abc');
  assert.equal(urlKey('not a link'), '');
});
test('fingerprint matches the page (FNV-1a)', () => {
  assert.equal(fingerprint(''), '811c9dc5');
  assert.equal(fingerprint('a'), 'e40c292c');
});
test('the page cannot set results or the verdict', () => {
  const p = cleanPatch({ title: 'x', views: 9, verdict: 'Strong', embargoed: 'true' });
  assert.deepEqual(p, { title: 'x', embargoed: 1 });
  assert.throws(() => cleanPatch({ pillar: 'p9' }), /Unknown pillar/);
});
