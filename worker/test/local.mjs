// End-to-end check of the Worker's API against a local `wrangler dev` (npm run dev, port 8799).
// The local server accepts the credentials "dev" and "dev:someone@sundaytreat.com" because .dev.vars sets
// DEV_LOGIN_EMAIL. Cloudflare never has that variable, so those credentials do nothing there.
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8799';
let session = '';
async function api(action, more = {}, s = session) {
  const r = await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, session: s, cv: '10.0.0', ...more }) });
  return r.json();
}
const track = async q => (await fetch(BASE + '/api/track?' + new URLSearchParams(q))).json();
const ok = (d, what) => { assert.equal(d.ok, true, what + ': ' + JSON.stringify(d).slice(0, 300)); return d; };
const bad = (d, re, what) => { assert.equal(d.ok, false, what); assert.match(d.error, re, what + ': ' + d.error); };
let n = 0; const pass = t => { n++; console.log('  ok  ' + t); };

console.log('Server');
const ping = await (await fetch(BASE + '/api')).json();
assert.equal(ping.ok, true); assert.equal(ping.env, 'playground'); assert.ok(ping.google_client_id.endsWith('.apps.googleusercontent.com')); pass('ping says playground and gives the Google client');
const page = await (await fetch(BASE + '/')).text();
assert.match(page, /const APP_VERSION = "v10\.0\.0"/); assert.match(page, /const HUB_URL = "\/api"/); pass('the page is served from the same address');

console.log('Sign-in');
bad(await api('login', { username: 'oli', passcode: 'x' }, ''), /Google sign-in/, 'a passcode sign-in is turned away');
bad(await api('login', { credential: 'not-a-google-token' }, ''), /not valid/, 'a made-up credential is refused');
bad(await api('read', {}, 's_made_up_session_token_123456'), /sign in again/, 'a made-up session is refused');
const oli = ok(await api('login', { credential: 'dev' }, ''), 'login'); session = oli.session;
assert.equal(oli.profile.is_admin, true); assert.equal(oli.profile.email, 'oliver.clubb@sundaytreat.com'); assert.ok(oli.profile.track_token.startsWith('ak_')); pass('Oli signs in as admin with a tracking key');
bad(await api('read', { cv: '9.3.1' }), /has been updated/, 'an old page is told to reload'); pass('old page refused');
const again = ok(await api('login', { credential: 'dev' }, ''), 'login again'); assert.equal(again.profile.username, oli.profile.username); pass('signing in twice is the same person');

console.log('Posts');
let r = ok(await api('read'), 'read'); assert.deepEqual(r.posts, []); assert.equal(r.profile.username, oli.profile.username); pass('a new person starts empty');
const id = 'post_1765000000000_abcd';
bad(await api('write', { post: { id, title: 'Hi' } }), /no longer exists/, 'a save without create does not make a post');
let w = ok(await api('write', { create: true, post: { id, title: 'First post', body: '=SUM(A1)', pillar: 'p2', platform: 'linkedin', suggested_date: '2026-12-20' } }), 'create');
assert.equal(w.post.views, ''); assert.ok(w.post.created_at); pass('create a post');
r = ok(await api('read'), 'read 2'); const p = r.posts[0];
assert.equal(p.title, 'First post'); assert.equal(p.body, '=SUM(A1)'); assert.equal(p.status, 'draft'); assert.equal(p.embargoed, false); assert.equal(p.views, ''); assert.equal(p.suggested_date, '2026-12-20T00:00:00.000Z'); pass('reads back in the Sheet shape, text kept exactly');
bad(await api('write', { post: { id, status: 'idea' } }), /Unknown status/, 'bad status refused');
ok(await api('write', { post: { id, views: 999, verdict: 'Strong' } }), 'results in a save are ignored');
r = ok(await api('read'), 'read 3'); assert.equal(r.posts[0].views, ''); pass('the page can never set results');

// clash: another device changed the title after this one last saw it
const fp = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
ok(await api('write', { post: { id, title: 'Changed on the phone' }, base: { title: fp('First post') } }), 'phone edit');
const c = await api('write', { post: { id, title: 'Changed on the laptop' }, base: { title: fp('First post') } });
assert.equal(c.ok, false); assert.equal(c.code, 'conflict'); assert.equal(c.fields.title, 'Changed on the phone'); pass('a clashing edit is refused, not lost');
ok(await api('write', { post: { id, title: 'Changed on the phone' }, base: { title: fp('First post') } }), 'repeat of same save is fine'); pass('repeating the same save is not a clash');

w = ok(await api('write', { post: { id, status: 'published', post_url: 'https://www.linkedin.com/posts/oli_abc/' } }), 'publish');
assert.ok(w.post.published_at); pass('publishing stamps published_at');

console.log('Tracking task');
const key = oli.profile.track_token;
bad(await track({ token: 'ak_wrong_key_123456789', do: 'due' }), /Invalid token/, 'a wrong key is refused');
const due = ok(await track({ token: key, do: 'due' }), 'due'); assert.equal(due.due.length, 1); assert.equal(due.due[0].id, id); pass('due lists the published post');
let m = ok(await track({ token: key, do: 'metrics', id, views: '1,200', likes: '30', comments: '4', shares: '2' }), 'metrics'); assert.equal(m.changed, true); assert.equal(m.stored.views, 1200);
m = ok(await track({ token: key, do: 'metrics', id, views: '1000' }), 'lower'); assert.equal(m.changed, false); assert.deepEqual(m.kept_higher_than_reading, ['views']); pass('numbers only go up');
let g = ok(await track({ token: key, do: 'growth', platform: 'linkedin', value: '2500' }), 'growth'); assert.equal(g.skipped, false);
g = ok(await track({ token: key, do: 'growth', platform: 'linkedin', value: '2600' }), 'growth again'); assert.equal(g.skipped, true); pass('one growth number per platform per day');
r = ok(await api('read'), 'read 4'); assert.equal(r.posts[0].views, 1200); assert.equal(r.growth.length, 1); assert.equal(r.growth[0].connections, 2500); assert.match(r.growth[0].id, /^growth_\d{4}-\d{2}-\d{2}$/); pass('results and growth show in the app');

console.log('Profile');
ok(await api('savePlatforms', { platforms: ['linkedin', 'tiktok', 'myspace'] }), 'platforms');
w = ok(await api('saveProfile', { pillars: [{ id: 'p1', label: 'Agency', color: '#C25B3F' }, { id: 'p2', label: '', color: '#4A7C6F', hidden: true }] }), 'pillars');
assert.deepEqual(w.profile.platforms, ['linkedin', 'tiktok']); assert.equal(w.profile.pillars[0].short, 'Agency'); pass('pillars and platforms save');
bad(await api('saveProfile', { pillars: [{ id: 'p1', label: '', color: '#C25B3F' }] }), /needs a name/, 'a shown pillar needs a name');

console.log('Someone new, and privacy');
const amy = ok(await api('login', { credential: 'dev:amy.scott@sundaytreat.com' }, ''), 'amy');
assert.equal(amy.profile.is_admin, false); assert.equal(amy.profile.username, 'amy.scott'); assert.equal(amy.profile.display_name, 'Amy Scott'); pass('a new person gets their own Arcturus');
r = ok(await api('read', {}, amy.session), 'amy read'); assert.deepEqual(r.posts, []); pass('they cannot see anyone else\'s posts');
bad(await api('write', { post: { id, title: 'Not mine' } }, amy.session), /no longer exists/, 'they cannot edit someone else\'s post');
ok(await api('write', { create: true, post: { id, title: 'Amy has the same id' } }, amy.session), 'same id, different person'); pass('ids only need to be unique per person');
bad(await api('adminList', {}, amy.session), /Only the admin/, 'admin actions are refused');
bad(await track({ token: amy.profile.track_token, do: 'metrics', id: 'nope', views: 1 }), /not found/, 'a key reaches only its own posts');
ok(await api('feedback', { message: 'Love it', version: 'v10.0.0', view: 'overview', width: 1440 }, amy.session), 'feedback'); pass('feedback is saved');

console.log('Admin');
const list = ok(await api('adminList'), 'list'); assert.equal(list.users.length, 2); assert.equal(list.users.find(u => u.username === 'amy.scott').post_count, 1); pass('admin sees everyone');
const fb = ok(await api('adminFeedback'), 'feedback list'); assert.equal(fb.feedback[0].message, 'Love it'); assert.equal(fb.feedback[0].name, 'Amy Scott'); pass('admin reads feedback');
ok(await api('adminRotateKey', { username: 'amy.scott' }), 'rotate');
bad(await track({ token: amy.profile.track_token, do: 'due' }), /Invalid token/, 'the old key stops working'); pass('tracking key changed');
ok(await api('adminSetActive', { username: 'amy.scott', active: false }), 'switch off');
bad(await api('read', {}, amy.session), /sign in again/, 'switched off means signed out');
bad(await api('login', { credential: 'dev:amy.scott@sundaytreat.com' }, ''), /switched off/, 'and cannot sign back in'); pass('switching someone off works');
bad(await api('adminSetActive', { username: oli.profile.username, active: false }), /own Arcturus/, 'Oli cannot switch himself off');
ok(await api('adminSetActive', { username: 'amy.scott', active: true }), 'switch on');
bad(await api('adminAdd', { display_name: 'X', username: 'x' }), /signs in with Google/, 'no adding people by hand'); pass('admin actions behave');

console.log('Delete and sign out');
ok(await api('delete', { id }), 'delete');
r = ok(await api('read'), 'read 5'); assert.equal(r.posts.length, 0); pass('a deleted post is gone from the app (kept in the bin)');
ok(await api('signOut'), 'sign out');
bad(await api('read'), /sign in again/, 'signed out'); pass('signing out ends the session on the server');

console.log(`\n${n} checks passed`);
