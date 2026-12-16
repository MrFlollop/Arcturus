// Stage 2: the copy tool's import, against a local `npm run dev` with an empty database (rm -rf .wrangler/state first).
// The rows below are shaped exactly as Code.gs v8.4.0's adminExport hands them over (Sheet cells: numbers, '', true/false,
// plain dates as 2026-12-20, times as ISO, ids that are sometimes numbers).
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8799';
async function call(action, more = {}, session = '') {
  const r = await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, session, cv: '10.0.0', ...more }) });
  return r.json();
}
const ok = (d, what) => { assert.equal(d.ok, true, what + ': ' + JSON.stringify(d).slice(0, 300)); return d; };
let n = 0; const pass = t => { n++; console.log('  ok  ' + t); };

const oli = ok(await call('login', { credential: 'dev' }), 'oli login').session;
const amy = ok(await call('login', { credential: 'dev:amy.scott@sundaytreat.com' }), 'amy login').session;

const gullyPosts = [
  { id: 'post_1', title: 'Shoot day', pillar: 'p1', status: 'published', platform: 'linkedin', body: '=not a formula', photo_brief: '', post_url: 'https://www.linkedin.com/posts/gully_abc/', embargoed: false, suggested_date: '2026-11-03', published_at: '2026-11-03T09:12:00.000Z', views: 1200, likes: 40, comments: 6, shares: '', verdict: 'Strong', created_at: '2026-10-30T10:00:00.000Z', updated_at: '2026-11-04T10:00:00.000Z', notes: 'Q: why?' },
  { id: 'post_2', title: 'Draft', pillar: 'p2', status: 'draft', platform: 'instagram', body: 'Hello', photo_brief: 'Wide', post_url: '', embargoed: 'TRUE', suggested_date: '', published_at: '', views: '', likes: '', comments: '', shares: '', verdict: '', created_at: '', updated_at: '', notes: '' },
  { id: 12345, title: 'Numeric id', status: 'ready', platform: 'tiktok' },
  { id: 'post_2', title: 'Twin', status: 'draft' },
  { id: '', title: 'No id' }
];
const gully = {
  email: 'gulliver.moore@sundaytreat.com', username: 'gullivermoore', display_name: 'Gully', active: true, role: '',
  pillars_json: JSON.stringify([{ id: 'p1', label: 'Academy', short: 'Academy', color: '#C25B3F', hidden: false }]),
  platforms: 'linkedin,instagram,tiktok', feedback_email: 'gulliver.moore@sundaytreat.com', track_key: 'ak_0123456789abcdef0123456789abcdef',
  posts: gullyPosts,
  growth: [{ id: 'li_2026-11-01', recorded_at: '2026-11-01T08:00:00.000Z', platform: 'LinkedIn', connections: 5000, followers: '' }, { id: 'ig_2026-11-01', recorded_at: '2026-11-01', platform: 'instagram', connections: '', followers: 900 }],
  bin: [{ deleted_at: '2026-12-01T10:00:00.000Z', username: 'gullivermoore', id: 'post_9', title: 'Gone', row_json: '{"id":"post_9"}' }]
};

console.log('Who can copy');
let r = await call('adminImport', { person: gully }, amy);
assert.equal(r.ok, false); assert.match(r.error, /Only the admin/); pass('someone who is not an admin is turned away');
r = await call('adminImport', { person: { ...gully, email: 'gully@gmail.com' } }, oli);
assert.equal(r.ok, false); assert.match(r.error, /@sundaytreat\.com/); pass('an email outside sundaytreat.com is refused');

console.log('Copying a person');
r = ok(await call('adminImport', { person: gully }, oli), 'import gully');
assert.deepEqual(r.report, { posts: 3, growth: 2, bin: 1, skipped: 1, duplicates: 1 }); pass('counts: 3 posts, 2 growth, 1 binned, 1 twin id, 1 row without an id');
let st = ok(await call('adminImportStatus', {}, oli), 'status');
let g = st.people.find(p => p.email === gully.email);
assert.deepEqual([g.posts, g.growth, g.bin, g.username], [3, 2, 1, 'gullivermoore']); assert.ok(st.copied_at); pass('the status shows the same counts and the Hub username');

const gs = ok(await call('login', { credential: 'dev:gulliver.moore@sundaytreat.com' }), 'gully signs in').session;
const read = ok(await call('read', {}, gs), 'gully reads');
assert.equal(read.profile.username, 'gullivermoore'); assert.equal(read.profile.track_token, gully.track_key); assert.equal(read.profile.pillars[0].label, 'Academy');
assert.deepEqual(read.profile.platforms, ['linkedin', 'instagram', 'tiktok']); pass('Gully signs in with Google and lands on his own posts, pillars, platforms and tracking key');
const p1 = read.posts.find(p => p.id === 'post_1');
assert.equal(p1.body, '=not a formula'); assert.equal(p1.views, 1200); assert.equal(p1.shares, ''); assert.equal(p1.verdict, 'Strong');
assert.equal(p1.suggested_date, '2026-11-03T00:00:00.000Z'); assert.equal(p1.embargoed, false); pass('a published post keeps its numbers, verdict and text exactly');
assert.equal(read.posts.find(p => p.id === 'post_2').title, 'Twin'); assert.equal(read.posts.find(p => p.id === 'post_2').embargoed, false);
assert.equal(read.posts.find(p => p.id === '12345').platform, 'tiktok'); pass('a twin id keeps the last row, and a numeric id becomes text');
assert.equal(read.growth.length, 2); assert.equal(read.growth.find(x => x.id === 'li_2026-11-01').platform, 'linkedin'); pass('growth rows come across');

const due = await (await fetch(BASE + '/api/track?token=' + gully.track_key + '&do=due')).json();
assert.equal(due.ok, true); pass('the tracking task works at the new address with the same key');

console.log('Running it again');
ok(await call('write', { create: true, post: { id: 'post_test', title: 'A test edit on Cloudflare' } }, gs), 'test edit');
r = ok(await call('adminImport', { person: { ...gully, posts: gullyPosts.slice(0, 1) } }, oli), 'import again');
assert.equal(r.report.posts, 1);
const read2 = ok(await call('read', {}, gs), 'read again');
assert.deepEqual(read2.posts.map(p => p.id), ['post_1']); pass('a second copy replaces the posts, test edits included');
st = ok(await call('adminImportStatus', {}, oli), 'status 2');
assert.equal(st.people.filter(p => p.email === gully.email).length, 1); pass('the same person is not made twice');

console.log('Matching an existing sign-in');
r = ok(await call('adminImport', { person: { email: 'amy.scott@sundaytreat.com', username: 'amy', display_name: 'Amy', posts: [{ id: 'a1', title: 'Amy post' }], growth: [], bin: [], track_key: 'ak_amyamyamyamyamyamy1', active: true, role: '' } }, oli), 'import amy');
const amyRead = ok(await call('read', {}, amy), 'amy reads');
assert.equal(amyRead.posts.length, 1); assert.equal(amyRead.profile.username, 'amy'); pass('someone who already signed in keeps their sign-in and gets their posts');
r = ok(await call('adminImport', { person: { ...gully, email: 'kurt.cavadias@sundaytreat.com', username: 'kurt', posts: [], growth: [], bin: [] } }, oli), 'kurt with gully key');
const kurt = ok(await call('login', { credential: 'dev:kurt.cavadias@sundaytreat.com' }), 'kurt').profile;
assert.notEqual(kurt.track_token, gully.track_key); pass('a tracking key already in use is not handed to a second person');

console.log('Going live');
r = await call('adminGoLive', { confirm: 'ARCTURUS IS LIVE' }, oli);
assert.equal(r.ok, false); assert.match(r.error, /Only the live/); pass('the Playground can never be made live');

console.log(`\n${n} checks passed.`);
