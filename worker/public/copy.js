// The copy tool (stage 2). It reads everyone's posts from the Apps Script Hub with the admin's own Hub sign-in
// (Hub action adminExport, Code.gs v8.5.0 or newer; Hub sign-in with the same Google credential, action googleLogin) and hands them to this Worker's database, one person at a time.
// The data goes from Google to Cloudflare through this browser only. Nothing is written back to Google.
'use strict';
const CV = '9.4.3';                 // sent to the Hub, which wants 8.2.0 or newer
const PAGE_CV = '10.0.0';           // sent to this Worker
let SOURCE = '', HERE = 'playground', DOMAIN = 'sundaytreat.com';
let session = '', credential = '', hubSession = '', hubUsers = [], cloud = [];

const $ = id => document.getElementById(id);
const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (id, t, cls) => { $(id).textContent = t; $(id).className = 'status' + (cls ? ' ' + cls : ''); };
const step = (t, cls) => { const li = document.createElement('li'); li.textContent = t; if (cls) li.className = cls; $('steps').appendChild(li); };
const bar = f => { $('barWrap').hidden = false; $('bar').style.width = Math.round(f * 100) + '%'; };

async function post(url, body) {
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error('Could not reach ' + (url === '/api' ? 'Cloudflare' : 'the Hub') + '. Check the connection and try again.'); }
  let d;
  try { d = await r.json(); } catch (e) { throw new Error((url === '/api' ? 'Cloudflare' : 'The Hub') + ' sent back something unexpected (' + r.status + ').'); }
  if (!d.ok) throw new Error(d.error || 'Request failed');
  return d;
}
const api = (action, more) => post('/api', Object.assign({ action, session, cv: PAGE_CV }, more || {}));
const hub = (action, more) => post(SOURCE, Object.assign({ action, session: hubSession, cv: CV }, more || {}));

/* -------------------------------------------------------------- Cloudflare */

async function showNow() {
  try {
    const s = await api('adminImportStatus');
    cloud = s.people || [];
    if (s.live_at) {
      $('now').textContent = 'This is the real Arcturus (live since ' + s.live_at.slice(0, 16).replace('T', ' ') + '). The copy tool is switched off.';
      $('hubCard').hidden = true; $('whoCard').hidden = true; $('liveCard').hidden = true;
      return;
    }
    $('now').innerHTML = cloud.length
      ? '<div class="table-wrap"><table><thead><tr><th>Person</th><th>Posts</th><th>Growth</th><th>Bin</th></tr></thead><tbody>' +
        cloud.map(p => '<tr><td>' + esc(p.display_name || p.username) + '<small>' + esc(p.email) + '</small></td><td class="n">' + p.posts + '</td><td class="n">' + p.growth + '</td><td class="n">' + p.bin + '</td></tr>').join('') +
        '</tbody></table></div><p>Last copied: ' + esc(s.copied_at ? s.copied_at.slice(0, 16).replace('T', ' ') + ' UTC' : 'never') + '.</p>'
      : 'Nobody yet. The database is empty.';
  } catch (e) { $('now').textContent = 'Could not check: ' + e.message; }
}

async function signedIn(cred) {
  credential = cred;
  say('meSay', 'Signing in');
  try {
    const r = await post('/api', { action: 'login', credential, cv: PAGE_CV });
    session = r.session;
    if (!r.profile || !r.profile.is_admin) throw new Error('Only an Arcturus admin can use the copy tool.');
    say('meSay', 'Signed in as ' + (r.profile.display_name || r.profile.email) + '.', 'ok');
    $('nowCard').hidden = false; $('hubCard').hidden = false;
    $('liveCard').hidden = HERE !== 'live';
    await showNow();
  } catch (e) { session = ''; say('meSay', e.message, 'err'); }
}

/* ------------------------------------------------------------------ the Hub */

// Who each Hub login most likely is on Cloudflare: someone already here with the same username, else their
// feedback email when it is a Sunday Treat one that nobody else in the Hub shares (feedback often goes to the
// admin, so a shared one says nothing about who the person is). Anything else is left for the admin to fill in.
function guessEmail(u) {
  const own = String(u.email || '').trim().toLowerCase();
  if (own.endsWith('@' + DOMAIN)) return own;
  const same = cloud.find(p => p.username === u.username);
  if (same) return same.email;
  const fb = String(u.feedback_email || '').trim().toLowerCase();
  const shared = hubUsers.filter(o => String(o.feedback_email || '').trim().toLowerCase() === fb).length > 1;
  if (fb.endsWith('@' + DOMAIN) && !shared) return fb;
  return '';
}

async function readHub() {
  $('hubBtn').disabled = true;
  say('hubSay', 'Signing in to the Hub');
  try {
    const login = await post(SOURCE, { action: 'googleLogin', credential, remember: false, cv: CV });
    hubSession = login.session;
    say('hubSay', 'Reading who is in the Hub (this takes a few seconds)');
    const ex = await hub('adminExport');
    hubUsers = ex.users || [];
    say('hubSay', 'Hub v' + ex.version + ': ' + hubUsers.length + ' logins found.' + (ex.read_only ? ' The Hub is read-only (Arcturus has moved).' : ''), 'ok');
    $('who').innerHTML = hubUsers.map((u, i) => {
      const c = u.counts || {}, email = guessEmail(u), n = v => (v === null || v === undefined ? '?' : v);
      return '<tr><td><input type="checkbox" data-i="' + i + '"' + (email && u.active ? ' checked' : '') + ' aria-label="Copy ' + esc(u.display_name) + '"></td>' +
        '<td>' + esc(u.display_name) + '<small>' + esc(u.username) + (u.active ? '' : ' (switched off)') + (u.role === 'admin' ? ' (admin)' : '') + '</small></td>' +
        '<td class="n">' + n(c.posts) + '</td><td class="n">' + n(c.growth) + '</td><td class="n">' + n(c.bin) + '</td>' +
        '<td><input class="inp" type="email" data-email="' + i + '" value="' + esc(email) + '" placeholder="name@' + esc(DOMAIN) + '" autocomplete="off" spellcheck="false"></td></tr>';
    }).join('');
    $('whoCard').hidden = false;
  } catch (e) {
    say('hubSay', /Unknown action/.test(e.message) ? 'The Hub needs Code.gs v8.5.0 or newer for this. Paste it in and deploy a new version first.' : e.message, 'err');
  }
  $('hubBtn').disabled = false;
}

/* ---------------------------------------------------------------- the copy */

let running = false;
async function run() {
  if (running) return;
  const picked = [];
  document.querySelectorAll('#who input[type=checkbox]').forEach(cb => {
    if (!cb.checked) return;
    const i = Number(cb.dataset.i);
    picked.push({ u: hubUsers[i], email: document.querySelector('[data-email="' + i + '"]').value.trim().toLowerCase() });
  });
  if (!picked.length) { say('status', 'Tick at least one person.', 'err'); return; }
  const bad = picked.filter(p => !p.email.endsWith('@' + DOMAIN));
  if (bad.length) { say('status', 'Each ticked person needs an @' + DOMAIN + ' email: ' + bad.map(p => p.u.display_name).join(', ') + '.', 'err'); return; }
  const emails = picked.map(p => p.email);
  if (emails.some((e, i) => emails.indexOf(e) !== i)) { say('status', 'Two people have the same email. Each email can only be used once.', 'err'); return; }

  running = true; $('goBtn').disabled = true;
  $('steps').innerHTML = ''; $('open').hidden = true; bar(0);
  let problems = 0;
  for (let i = 0; i < picked.length; i++) {
    const { u, email } = picked[i];
    say('status', 'Copying ' + u.display_name + ' (' + (i + 1) + ' of ' + picked.length + ')');
    try {
      const ex = await hub('adminExport', { username: u.username });
      (ex.warnings || []).forEach(w => { step(u.display_name + ': the Hub says ' + w, 'bad'); problems++; });
      const r = await api('adminImport', { person: {
        email, username: u.username, display_name: u.display_name, pillars_json: u.pillars_json, platforms: u.platforms,
        feedback_email: u.feedback_email, track_key: u.api_key, active: u.active, role: u.role,
        posts: ex.posts || [], growth: ex.growth || [], bin: ex.bin || []
      } });
      const rep = r.report, c = u.counts || {};
      const match = rep.posts === (ex.posts || []).length - rep.duplicates - countBlankIds(ex.posts) &&
        rep.growth === uniqueIds(ex.growth) && rep.bin === (ex.bin || []).length;
      step(u.display_name + ' → ' + email + ': ' + plural(rep.posts, 'post') + ', ' + plural(rep.growth, 'growth row') + ', ' + rep.bin + ' in the Bin.' +
        (c.posts !== null && c.posts !== undefined && c.posts !== rep.posts + rep.duplicates ? ' The Hub counted ' + c.posts + ' posts.' : '') +
        (rep.duplicates ? ' ' + rep.duplicates + ' posts shared an id with another, so only the last of each was kept.' : '') +
        (rep.skipped ? ' ' + rep.skipped + ' rows had no id and were skipped.' : ''), match && !rep.duplicates && !rep.skipped ? 'good' : 'bad');
      if (!match || rep.duplicates || rep.skipped) problems++;
    } catch (e) { step(u.display_name + ': ' + e.message, 'bad'); problems++; }
    bar((i + 1) / picked.length);
  }
  say('status', problems ? 'Finished, with the problems listed below.' : 'Finished. Every count matches the Hub.', problems ? 'err' : 'ok');
  $('open').hidden = false;
  running = false; $('goBtn').disabled = false;
  showNow();
}
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const countBlankIds = rows => (rows || []).filter(r => !r || r.id === '' || r.id === null || r.id === undefined).length;
const uniqueIds = rows => new Set((rows || []).filter(r => r && r.id !== '' && r.id !== null && r.id !== undefined).map(r => String(r.id))).size;

async function makeLive() {
  try {
    const r = await api('adminGoLive', { confirm: $('liveWord').value.trim() });
    say('liveSay', 'Done. This is the real Arcturus from ' + r.live_at + '. The copy tool is now switched off.', 'ok');
    showNow();
  } catch (e) { say('liveSay', e.message, 'err'); }
}

/* ------------------------------------------------------------------- start */

(async () => {
  $('hubBtn').addEventListener('click', readHub);
  $('goBtn').addEventListener('click', run);
  $('liveBtn').addEventListener('click', makeLive);
  try {
    const ping = await (await fetch('/api')).json();
    SOURCE = ping.copy_source || ''; HERE = String(ping.env || 'live').toLowerCase(); DOMAIN = ping.google_domain || DOMAIN;
    document.querySelectorAll('[data-env]').forEach(el => { el.textContent = HERE === 'live' ? 'Arcturus · live' : 'Arcturus · ' + HERE; });
    if (!SOURCE) { say('meSay', 'This Arcturus has not been told where to copy from (COPY_SOURCE is empty).', 'err'); return; }
    if (!ping.google_client_id) { say('meSay', 'Google sign-in is not set up here yet (GOOGLE_CLIENT_ID is empty).', 'err'); return; }
    if (ping.dev_login) {   // a local test server: no Google button needed
      const b = document.createElement('button'); b.className = 'btn'; b.type = 'button'; b.textContent = 'Sign in (local test)';
      b.onclick = () => signedIn('dev'); $('gbtn').appendChild(b); return;
    }
    await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = ok; s.onerror = () => no(new Error('Google sign-in could not load.')); document.head.appendChild(s); });
    google.accounts.id.initialize({ client_id: ping.google_client_id, callback: r => { if (r && r.credential) signedIn(r.credential); }, hd: ping.google_domain, ux_mode: 'popup', auto_select: false });
    google.accounts.id.renderButton($('gbtn'), { type: 'standard', theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill' });
  } catch (e) { say('meSay', e.message, 'err'); }
})();
