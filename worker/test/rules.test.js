// Unit tests for the rules that need no database: verdicts, post links, fingerprints and what the page may set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingVerdicts, fingerprint, cleanPatch, median, scoreAgainst } from '../src/posts.js';
import { cleanTidy } from '../src/tidy.js';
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
test('reach counts: a post seen far more widely is Strong even with a lower rate', () => {
  const rows = [post('a', 120, 500, 15), post('b', 110, 520, 15), post('c', 100, 480, 15), post('d', 43, 3900, 87)];
  const v = pendingVerdicts(rows, now);
  assert.equal(v.find(x => x.id === 'd').verdict, 'Strong');   // 7.5x reach, about 0.75x rate
});
test('Weak only when both reach and rate are well under the usual', () => {
  const rows = [post('a', 120, 1000, 30), post('b', 110, 1000, 30), post('c', 100, 1000, 30),
    post('d', 50, 500, 10), post('e', 45, 1000, 10)];
  const v = pendingVerdicts(rows, now);
  assert.equal(v.find(x => x.id === 'd').verdict, 'Weak');      // 0.5x reach, 0.67x rate
  assert.equal(v.find(x => x.id === 'e').verdict, 'Average');   // usual reach, low rate
});
test('re-scoring changes old verdicts only where the new rules differ', () => {
  const rows = [post('a', 120, 500, 15, { verdict: 'Average' }), post('b', 110, 520, 15, { verdict: 'Average' }),
    post('c', 100, 480, 15, { verdict: 'Average' }), post('d', 43, 3900, 87, { verdict: 'Weak' })];
  assert.deepEqual(pendingVerdicts(rows, now), []);
  assert.deepEqual(pendingVerdicts(rows, now, true).filter(x => x.id === 'd'), [{ id: 'd', verdict: 'Strong' }]);
});
test('the median keeps one viral post from skewing the usual', () => {
  assert.equal(median([1, 2, 100]), 2);
  assert.equal(median([1, 2, 3, 100]), 2.5);
  assert.equal(scoreAgainst({ views: 10, er: 0.1 }, [{ views: 1, er: 0.1 }, { views: 2, er: 0.1 }]), null);
});
test('Tidy keeps only well-formed entries and forgets old Keeps', () => {
  const t = cleanTidy({ kept: { a1: new Date(now - 10 * day).toISOString(), old: new Date(now - 90 * day).toISOString(), 'bad id!': new Date(now).toISOString() },
    pairs: ['b|a', 'a|b', 'x', 'c|c'] }, now);
  assert.deepEqual(Object.keys(t.kept), ['a1']);
  assert.deepEqual(t.pairs, ['a|b']);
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
  assert.deepEqual(cleanPatch({ status: 'parked' }), { status: 'parked' });
});
