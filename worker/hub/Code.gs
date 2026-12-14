/**
 * ARCTURUS HUB (v8.4.0)
 *
 * New in 8.4.0 (for the move to Cloudflare; the app looks and works the same):
 *   - adminExport: the admin can read everyone's posts, growth and Bin, so the Cloudflare copy tool can copy them
 *     across. It only reads. Nobody else can use it, and the tracking key cannot reach it.
 *   - A read-only switch for the switch-over evening (Arcturus menu > Switch to read-only). While it is on, people
 *     can still sign in and look, but every save, delete, settings change and tracking step is refused with
 *     "Arcturus has moved" and the new address. Arcturus menu > Switch read-only off undoes it at once.
 *
 * From 8.3.0 (unchanged):
 *   - Passcodes are hashed with a secret "pepper" kept in Script Properties, not in the sheet, so a copy of the
 *     Users tab is no use for guessing passcodes. Old hashes keep working and are upgraded quietly at each person's
 *     next sign-in, so nobody needs a new passcode.
 *   - Deleting a post moves it to a "Bin" tab for 30 days instead of removing it for good. Arcturus menu >
 *     Restore a deleted post brings one back.
 *   - A nightly backup of the whole Hub is copied into a Drive folder (the last 14 are kept). Arcturus menu >
 *     Set up nightly backup, once.
 *   - A person's tracking key can be changed (Arcturus menu > Change a tracking key) and is changed automatically
 *     whenever their passcode is reset. The tracking task then needs the new key from Settings.
 *   - If two devices change the same title, text or photo brief of a post, the second save is no longer allowed to
 *     silently overwrite the first. The hub refuses it and tells the app, which keeps the newer version and saves
 *     the other as a copy. (Needs Arcturus v9.2.0 or newer; older apps behave as before.)
 *   - People who are not the admin only ever see a plain "something went wrong" message for internal problems.
 *     The real reason is written to the script's execution log.
 *   - Faster requests: the Users tab is remembered for 30 seconds (and forgotten at once whenever the hub changes
 *     it), and each spreadsheet is only opened once per request.
 *   - Feedback emails no longer carry a type. The subject is "[Arcturus feedback] from <name> (<version>)".
 *
 * From 8.2.0 (unchanged):
 *   - The personal tracking key can only do the three tracking steps (due, metrics, growth).
 *   - Saving a post only touches the cells that actually changed, and the app can never write views, likes,
 *     comments, shares or the verdict.
 *   - Everything the app sends is checked, and the text columns are kept as plain text.
 *   - Verdicts (Strong, Average, Weak) are worked out here once, when a post passes 42 days.
 *
 * One Apps Script web app for everyone, and one spreadsheet (the Arcturus Hub) that holds everyone's posts.
 *
 *   1. Checks a username and passcode (login) and hands back a signed session.
 *   2. Finds that person's own tabs in the Hub. Each person has a Posts tab and a Growth tab.
 *      Everyone only ever gets their own tabs back. Nobody can ask for anyone else's.
 *   3. Reads, saves and deletes posts, saves follower snapshots, pillars and platform choices.
 *   4. Emails feedback to Oli (no sheet needed).
 *   5. Lets the admin (role = admin in the Users tab, which is Oli only) add people, reset passcodes,
 *      switch people off and sign people out, from the Settings page in Arcturus.
 *
 * This script lives in the Arcturus Hub spreadsheet (Extensions > Apps Script).
 * Passcodes are never stored in plain text. They are salted, peppered and hashed.
 *
 * Deploy: paste this over Code.gs, Save, run authorise once (Google asks for Drive access for the backup), then
 *   Deploy > Manage deployments > pencil > Version: New version > Deploy. The web app address stays the same.
 * Then reload the Hub sheet and choose Arcturus > Set up nightly backup, once.
 */

var VERSION = '8.4.0';
var MIN_CLIENT_VERSION = '8.2.0';   // the app is asked to reload if it is older than this
var LOCK_DAYS = 42;               // results keep updating for this many days after a post goes out, then lock
var FEEDBACK_TO = 'oliver.clubb@sundaytreat.com';
var FEEDBACK_PER_HOUR = 10;

var USERS_TAB = 'Users';
var USER_HEADERS = ['username', 'display_name', 'sheet_id', 'tab', 'growth_tab', 'pillars_json', 'platforms',
                    'feedback_email', 'new_passcode', 'passcode_hash', 'salt', 'api_key', 'session_version',
                    'active', 'role'];

// Columns Arcturus needs in every Posts tab and Growth tab. Missing ones are added on the first write.
var APP_COLUMNS = ['id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url',
                   'embargoed', 'suggested_date', 'published_at', 'views', 'likes', 'comments', 'shares',
                   'verdict', 'created_at', 'updated_at', 'notes'];
var GROWTH_COLUMNS = ['id', 'recorded_at', 'platform', 'connections', 'followers'];

// Columns of a Posts tab that hold words. They are kept as plain text so Sheets never reads them as a formula or a date.
var TEXT_COLUMNS = ['id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url', 'verdict', 'notes'];
// The longest text the app may save in each field (a Sheets cell holds 50,000 characters at most).
var TEXT_LIMITS = { title: 300, body: 49000, photo_brief: 5000, post_url: 2000 };
var STATUS_IDS = ['draft', 'ready', 'published'];

var PLATFORM_IDS = ['linkedin', 'instagram', 'tiktok'];
var DEFAULT_PLATFORMS = ['linkedin', 'instagram'];
var DEFAULT_PILLARS = [
  { id: 'p1', label: 'Pillar one', short: 'One', color: '#C25B3F', hidden: false },
  { id: 'p2', label: 'Pillar two', short: 'Two', color: '#4A7C6F', hidden: false },
  { id: 'p3', label: 'Pillar three', short: 'Three', color: '#5B5EA6', hidden: false },
  { id: 'p4', label: 'Pillar four', short: 'Four', color: '#B8860B', hidden: true },
  { id: 'p5', label: '', short: '', color: '#7B4F8E', hidden: true }
];

var SESSION_DAYS_REMEMBER = 30;
var SESSION_HOURS_SHORT = 12;
var MAX_FAILS = 5;          // wrong passcodes allowed ...
var LOCK_SECONDS = 600;     // ... before that username is paused for 10 minutes
var MIN_PASSCODE = 8;

// 8.3.0
var HASH_V2 = 'v2$';                 // new passcode hashes start with this; old ones are plain 64-character hex
var BIN_TAB = 'Bin';
var BIN_DAYS = 30;                   // deleted posts are kept this long
var BIN_HEADERS = ['deleted_at', 'username', 'tab', 'id', 'title', 'row_json'];
var BACKUP_FOLDER_NAME = 'Arcturus Hub backups';
var BACKUPS_KEPT = 14;
var USERS_CACHE_KEY = 'users_v1';
var USERS_CACHE_SECONDS = 30;
// The words a person may edit freely. Two devices changing the same one of these is a conflict.
var CONFLICT_FIELDS = ['title', 'body', 'photo_brief'];
// 8.4.0: the read-only switch (Script Properties READ_ONLY and MOVED_TO, set from the Arcturus menu).
var READ_ONLY_KEY = 'READ_ONLY';
var MOVED_TO_KEY = 'MOVED_TO';
var CHANGING_ACTIONS = ['write', 'delete', 'saveProfile', 'savePlatforms', 'feedback',
                        'adminAdd', 'adminReset', 'adminSetActive', 'adminSignOut', 'adminRotateKey'];
var GENERIC_ERROR = 'Something went wrong on our side. Please try again, and tell Oli if it keeps happening.';
// An error that mentions any of these is about the inside of the hub, so only the admin gets to read it.
var INTERNAL_WORDS = /\b(tab|tabs|sheet|sheets|spreadsheet|column|columns|hub|users|script|properties|openbyid|undefined|null|exception|typeerror|referenceerror|rangeerror|syntaxerror|lock|quota|service|cache|drive|folder)\b/i;

// Remembered for the length of one request only
var memo_ = { users: null, spreadsheets: {} };

/* ------------------------------------------------------------------ web app */

function doGet(e) {
  var p = (e && e.parameter) || {};
  // The tracking task: ?token=<personal tracking key>. The key can do these three things and nothing else,
  // and it only ever reaches that person's own tabs.
  //   do=due                       the published posts that still need their numbers checked
  //   do=metrics&id=..&views=..    raise a post's numbers (a number can go up, never down)
  //   do=growth&platform=..&value= add today's follower or connection count (once per platform per day)
  if (p.token) {
    var user = null;
    try {
      user = userFromApiKey_(p.token);
      if (!user) return json_({ ok: false, error: 'Invalid token', code: 'auth' });
      var act = String(p['do'] || '');
      if (act && isReadOnly_()) return json_(movedReply_());
      if (act === 'due') return json_(trackDue_(user));
      if (act === 'metrics') return json_(trackMetrics_(user, p));
      if (act === 'growth') return json_(trackGrowth_(user, p.platform, p.value));
      if (act) return json_({ ok: false, error: 'Unknown tracking step.' });
      // The bare address does not hand back every post. Use do=due.
      return json_({ ok: true, app: 'Arcturus tracking', version: VERSION, steps: ['due', 'metrics', 'growth'] });
    } catch (err) {
      return json_({ ok: false, error: publicMsg_(err, user) });
    }
  }
  return json_({ ok: true, app: 'Arcturus hub', version: VERSION });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Bad request' });
  }
  var user = null;
  try {
    var action = body.action;
    if (action === 'login') return json_(login_(body));

    // Only a signed-in session gets past here. The tracking key is for the three tracking steps in doGet only.
    user = body.session ? userFromSession_(body.session) : null;
    if (!user) return json_({ ok: false, error: 'Please sign in again.', code: 'auth' });

    // The app sends its version with every request. An old copy is told to reload instead of being let in.
    if (versionLess_(body.cv, MIN_CLIENT_VERSION)) {
      return json_({ ok: false, error: 'Arcturus has been updated. Please reload the page.', code: 'update', min: MIN_CLIENT_VERSION });
    }

    // 8.4.0: after the move, nothing here changes any more.
    if (CHANGING_ACTIONS.indexOf(action) !== -1 && isReadOnly_()) return json_(movedReply_());

    switch (action) {
      case 'read': {
        var g = readGrowth_(user);
        var warnings = g.warning ? [g.warning] : [];
        return json_({ ok: true, posts: readPostsWithVerdicts_(user), growth: g.rows, warnings: warnings, profile: profileFor_(user), server: VERSION });
      }
      case 'write':
        return json_(savePost_(openPostsSheet_(user), body.post, !!body.create, body.base));
      case 'delete':
        deletePost_(openPostsSheet_(user), body.id, user);
        return json_({ ok: true });
      case 'saveProfile':
        return json_({ ok: true, profile: saveProfile_(user, body.pillars) });
      case 'savePlatforms':
        return json_({ ok: true, profile: savePlatforms_(user, body.platforms) });
      case 'feedback':
        sendFeedback_(user, body);
        return json_({ ok: true });
      default:
        break;
    }

    // Everything below is for the admin only
    if (isAdmin_(user)) {
      switch (action) {
        case 'adminList':
          return json_({ ok: true, users: adminList_(user) });
        case 'adminAdd':
          return json_({ ok: true, result: adminAdd_(body), users: adminList_(user) });
        case 'adminReset':
          return json_({ ok: true, result: adminReset_(body.username), users: adminList_(user) });
        case 'adminSetActive':
          adminSetActive_(user, body.username, !!body.active);
          return json_({ ok: true, users: adminList_(user) });
        case 'adminSignOut':
          adminSignOut_(body.username);
          return json_({ ok: true, users: adminList_(user) });
        case 'adminRotateKey':
          adminRotateKey_(body.username);
          return json_({ ok: true, users: adminList_(user) });
        case 'adminExport':
          return json_(adminExport_(body.username));
        default:
          break;
      }
    } else if (String(action).indexOf('admin') === 0) {
      return json_({ ok: false, error: 'Only the admin can do that.' });
    }
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return json_({ ok: false, error: publicMsg_(err, user) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function msg_(err) { return String((err && err.message) || err); }

// 8.3.0: what a person is told when something goes wrong. The admin always sees the real reason. Everyone else sees
// it only when it is a plain, deliberate message (like "Unknown status."); anything about the inside of the hub
// becomes one generic sentence, and the real reason goes to the execution log.
function publicMsg_(err, user) {
  var m = msg_(err);
  if (user && isAdmin_(user)) return m;
  if (INTERNAL_WORDS.test(m) || m.length > 200) {
    try { console.error('Arcturus hub: ' + m); } catch (e) { /* logging must never break a reply */ }
    return GENERIC_ERROR;
  }
  return m;
}

function versionParts_(v) {
  return String(v || '0').replace(/^v/i, '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
}
function versionLess_(a, b) {
  var x = versionParts_(a), y = versionParts_(b);
  var len = Math.max(x.length, y.length);
  for (var i = 0; i < len; i++) {
    var d = (x[i] || 0) - (y[i] || 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

/* -------------------------------------------------------------------- login */

function login_(body) {
  var username = String(body.username || '').trim().toLowerCase();
  var passcode = String(body.passcode || '');
  if (!username || !passcode) return { ok: false, error: 'Enter your username and passcode.' };

  var cache = CacheService.getScriptCache();
  var key = 'fail_' + username.slice(0, 40);
  var fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) {
    return { ok: false, error: 'Too many attempts. Please wait 10 minutes and try again.', code: 'locked' };
  }

  var user = findUser_(username);
  var check = { ok: false, upgrade: false };
  if (user && isActive_(user)) check = checkPasscode_(user, passcode);
  if (!check.ok) {
    Utilities.sleep(700);   // slows down guessing
    cache.put(key, String(fails + 1), LOCK_SECONDS);
    return { ok: false, error: 'That username or passcode is not right.' };
  }
  cache.remove(key);

  // 8.3.0: an old-style hash is replaced with the new peppered one now that the right passcode is in hand.
  // A hiccup here never stops the sign-in. The old hash simply stays and is upgraded next time.
  if (check.upgrade) {
    try {
      var salt = Utilities.getUuid();
      updateUserRow_(user.username, { salt: salt, passcode_hash: hashPasscode_(salt, passcode) });
    } catch (e) { /* try again at the next sign-in */ }
  }

  var ttl = body.remember ? SESSION_DAYS_REMEMBER * 86400000 : SESSION_HOURS_SHORT * 3600000;
  return { ok: true, session: makeSession_(user, Date.now() + ttl), profile: profileFor_(user) };
}

// The secret that goes into every new passcode hash. It lives in Script Properties, so it is not in the sheet and
// not in any backup of the sheet. Run authorise once after deploying so it exists before anyone signs in.
function pepper_() {
  var props = PropertiesService.getScriptProperties();
  var p = props.getProperty('PASSCODE_PEPPER');
  if (!p) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      p = props.getProperty('PASSCODE_PEPPER');
      if (!p) {
        p = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
        props.setProperty('PASSCODE_PEPPER', p);
      }
    } finally {
      lock.releaseLock();
    }
  }
  return p;
}
// New hashes: HMAC-SHA256 of the salt and passcode, keyed with the pepper.
function hashPasscode_(salt, passcode) {
  return HASH_V2 + hex_(Utilities.computeHmacSha256Signature(salt + ':' + passcode, pepper_()));
}
// The hash used before 8.3.0, kept only so existing passcodes still work until they are upgraded.
function legacyHash_(salt, passcode) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + passcode, Utilities.Charset.UTF_8));
}
function checkPasscode_(user, passcode) {
  var stored = String(user.passcode_hash || ''), salt = String(user.salt || '');
  if (!stored || !salt) return { ok: false, upgrade: false };
  if (stored.indexOf(HASH_V2) === 0) return { ok: safeEq_(hashPasscode_(salt, passcode), stored), upgrade: false };
  var good = safeEq_(legacyHash_(salt, passcode), stored);
  return { ok: good, upgrade: good };
}
function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function safeEq_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function makePasscode_() {
  var chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now(), Utilities.Charset.UTF_8);
  var out = '';
  for (var i = 0; i < 12; i++) out += chars.charAt((bytes[i] & 0xff) % chars.length);
  return out;
}
function newApiKey_() { return 'ak_' + Utilities.getUuid().replace(/-/g, ''); }

/* ----------------------------------------------------------------- sessions */
// A session is  username.version.expiry.signature  (stateless, signed with a secret kept in Script Properties).
// Changing someone's session_version, or choosing "Sign everyone out", ends their sessions straight away.

function secret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('SESSION_SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', s);
  }
  return s;
}
function sign_(msg) {
  return hex_(Utilities.computeHmacSha256Signature(msg, secret_()));
}
function sessionVersion_(user) { return Number(user.session_version) || 1; }

function makeSession_(user, expiryMs) {
  var base = user.username + '|' + sessionVersion_(user) + '|' + expiryMs;
  return [user.username, sessionVersion_(user), expiryMs, sign_(base)].join('.');
}
function userFromSession_(token) {
  var parts = String(token).split('.');
  if (parts.length !== 4) return null;
  var username = parts[0], ver = parts[1], exp = parts[2], sig = parts[3];
  if (!(Number(exp) > Date.now())) return null;
  if (!safeEq_(sign_(username + '|' + ver + '|' + exp), sig)) return null;
  var user = findUser_(username);
  if (!user || !isActive_(user)) return null;
  if (String(sessionVersion_(user)) !== ver) return null;
  return user;
}
function userFromApiKey_(token) {
  token = String(token || '');
  if (token.length < 16) return null;
  var users = loadUsers_().users;
  for (var i = 0; i < users.length; i++) {
    var k = String(users[i].api_key || '');
    if (k && safeEq_(k, token) && isActive_(users[i])) return users[i];
  }
  return null;
}

/* -------------------------------------------------------------------- users */

// The hub spreadsheet this script is attached to. Its id is remembered the first time the menu runs,
// as a fallback in case Google does not hand the script its "active" spreadsheet when serving the web app.
function hubSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (ss) {
    if (props.getProperty('HUB_ID') !== ss.getId()) props.setProperty('HUB_ID', ss.getId());
    return ss;
  }
  var id = props.getProperty('HUB_ID');
  if (!id) throw new Error('The hub is not set up yet. Open the Arcturus Hub sheet and choose Arcturus > Set up hub.');
  return SpreadsheetApp.openById(id);
}
function usersSheet_() {
  var sh = hubSpreadsheet_().getSheetByName(USERS_TAB);
  if (!sh) throw new Error('The Users tab is missing. Run Arcturus menu > Set up hub.');
  return sh;
}

// 8.3.0: reading the Users tab is the slowest part of every request, so it is remembered for a short while.
// Anything that changes the tab calls usersChanged_() so the next request reads it fresh. A change typed into the
// sheet by hand is picked up within USERS_CACHE_SECONDS (or straight away after Arcturus > Sign everyone out).
// loadUsers_(true) always reads the sheet, and is what every function that writes to the Users tab uses.
function usersChanged_() {
  memo_.users = null;
  try { CacheService.getScriptCache().remove(USERS_CACHE_KEY); } catch (e) { /* the cache is only a speed-up */ }
}
function loadUsers_(fresh) {
  if (!fresh) {
    if (memo_.users) return memo_.users;
    try {
      var hit = CacheService.getScriptCache().get(USERS_CACHE_KEY);
      if (hit) {
        var parsed = JSON.parse(hit);
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.headers)) {
          memo_.users = { sheet: null, headers: parsed.headers, users: parsed.users };
          return memo_.users;
        }
      }
    } catch (e) { /* read the sheet instead */ }
  }
  var sh = usersSheet_();
  var values = sh.getDataRange().getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var users = [];
  for (var r = 1; r < values.length; r++) {
    var o = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) if (headers[c]) o[headers[c]] = values[r][c];
    if (!String(o.username || '').trim()) continue;
    o.username = String(o.username).trim().toLowerCase();
    users.push(o);
  }
  memo_.users = { sheet: sh, headers: headers, users: users };
  try {
    var json = JSON.stringify({ headers: headers, users: users });
    if (json.length < 90000) CacheService.getScriptCache().put(USERS_CACHE_KEY, json, USERS_CACHE_SECONDS);
  } catch (e) { /* the cache is only a speed-up */ }
  return memo_.users;
}
function findUser_(username) {
  return findUserInList_(loadUsers_().users, username);
}
function findUserInList_(users, username) {
  username = String(username || '').trim().toLowerCase();
  for (var i = 0; i < users.length; i++) if (users[i].username === username) return users[i];
  return null;
}
function findUserIn_(users, username) {
  var u = findUserInList_(users, username);
  if (!u) throw new Error('User not found');
  return u;
}
function isActive_(u) {
  var a = String(u.active === undefined ? '' : u.active).trim().toLowerCase();
  return a === '' || a === 'true' || a === 'yes' || a === '1';
}
function isAdmin_(u) {
  return String(u.role || '').trim().toLowerCase() === 'admin';
}

// Adds any Users column this version needs that is missing (at the far right). Returns the headings.
function ensureUsersColumns_() {
  var sh = usersSheet_();
  var lastCol = sh.getLastColumn();
  var headers = lastCol > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  var added = false;
  USER_HEADERS.forEach(function (h) {
    if (headers.indexOf(h) === -1) {
      sh.getRange(1, headers.length + 1).setValue(h).setFontWeight('bold');
      headers.push(h);
      added = true;
    }
  });
  if (added) usersChanged_();
  return headers;
}

// Changes cells on one person's row. Takes the lock itself, so do not call it from inside another locked block.
function updateUserRow_(username, changes) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ensureUsersColumns_();
    var data = loadUsers_(true);
    var u = findUserIn_(data.users, username);
    Object.keys(changes).forEach(function (k) {
      var c = data.headers.indexOf(k);
      if (c < 0) throw new Error('The Users tab has no ' + k + ' column.');
      data.sheet.getRange(u._row, c + 1).setValue(changes[k]);
    });
    SpreadsheetApp.flush();
  } finally {
    usersChanged_();
    lock.releaseLock();
  }
}

function platformsFor_(user) {
  var raw = String(user.platforms === undefined ? '' : user.platforms);
  var list = raw.split(',').map(function (s) { return s.trim().toLowerCase(); })
    .filter(function (s, i, a) { return PLATFORM_IDS.indexOf(s) !== -1 && a.indexOf(s) === i; });
  return list.length ? list : DEFAULT_PLATFORMS.slice();
}

function profileFor_(user) {
  var pillars = null;
  try {
    var parsed = JSON.parse(String(user.pillars_json || ''));
    if (Array.isArray(parsed)) pillars = parsed;
  } catch (e) { /* no pillars saved yet: the app falls back to its defaults */ }
  var admin = isAdmin_(user);
  var sheetId = String(user.sheet_id || '').trim();
  return {
    username: user.username,
    display_name: String(user.display_name || user.username),
    pillars: pillars,
    platforms: platformsFor_(user),
    feedback_email: String(user.feedback_email || ''),
    is_admin: admin,
    // Their own personal tracking key, for the Claude tracking task. Only ever sent to the person it belongs to.
    track_token: String(user.api_key || ''),
    // Only the admin is given the sheet address and tab names. Everyone else never sees where their data lives.
    tab: admin ? String(user.tab || '').trim() : '',
    growth_tab: admin ? growthTabName_(user) : '',
    sheet_url: admin && sheetId ? 'https://docs.google.com/spreadsheets/d/' + sheetId + '/edit' : ''
  };
}

function saveProfile_(user, pillars) {
  if (!Array.isArray(pillars) || pillars.length < 1 || pillars.length > 5) throw new Error('Pillars must be between 1 and 5.');
  var clean = [], seen = {}, shown = 0;
  pillars.forEach(function (p) {
    var id = String((p && p.id) || '');
    if (!/^p[1-5]$/.test(id) || seen[id]) throw new Error('Pillar ids must be p1 to p5.');
    seen[id] = true;
    var label = String(p.label || '').trim().slice(0, 60);
    var short = String(p.short || '').trim().slice(0, 14);
    var color = String(p.color || '');
    var hidden = !!p.hidden;
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Each pillar needs a valid colour.');
    if (!hidden) {
      if (!label) throw new Error('Every shown pillar needs a name.');
      shown++;
    }
    clean.push({ id: id, label: label, short: short || label.split(/\s+/)[0].slice(0, 14), color: color, hidden: hidden });
  });
  if (!shown) throw new Error('Keep at least one pillar shown.');
  updateUserRow_(user.username, { pillars_json: JSON.stringify(clean) });
  var fresh = findUser_(user.username);
  return profileFor_(fresh);
}

function savePlatforms_(user, platforms) {
  if (!Array.isArray(platforms)) throw new Error('Choose at least one platform.');
  var clean = platforms.map(function (s) { return String(s).toLowerCase(); })
    .filter(function (s, i, a) { return PLATFORM_IDS.indexOf(s) !== -1 && a.indexOf(s) === i; });
  if (!clean.length) throw new Error('Keep at least one platform switched on.');
  updateUserRow_(user.username, { platforms: clean.join(',') });
  return profileFor_(findUser_(user.username));
}

/* ------------------------------------------------------------------ feedback */

function sendFeedback_(user, body) {
  var message = String(body.message || '').trim();
  if (!message) throw new Error('Write a message first.');
  if (message.length > 5000) message = message.slice(0, 5000);

  var cache = CacheService.getScriptCache();
  var key = 'fb_' + user.username;
  var n = Number(cache.get(key) || 0);
  if (n >= FEEDBACK_PER_HOUR) throw new Error('That is a lot of feedback in an hour. Please try again a bit later.');
  cache.put(key, String(n + 1), 3600);

  var who = String(user.display_name || user.username);
  var version = String(body.version || '').slice(0, 20);
  var to = String(user.feedback_email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) to = FEEDBACK_TO;

  // 8.3.0: no type any more. The app stopped asking for one in 9.0.0.
  var text = message + '\n\n---\nFrom: ' + who + ' (' + user.username + ')' +
    '\nScreen: ' + String(body.view || '').slice(0, 30) + '\nWindow: ' + String(body.width || '').slice(0, 10) +
    'px wide\nApp: ' + version + '\n';
  MailApp.sendEmail({
    to: to,
    subject: '[Arcturus feedback] from ' + who + (version ? ' (' + version + ')' : ''),
    body: text,
    name: 'Arcturus'
  });
}

/* ------------------------------------------------------- posts and growth tabs */

function openSpreadsheetFor_(user) {
  var id = String(user.sheet_id || '').trim();
  if (!id) throw new Error('No sheet is set up for this login yet. Ask Oli.');
  if (memo_.spreadsheets[id]) return memo_.spreadsheets[id];
  try {
    memo_.spreadsheets[id] = SpreadsheetApp.openById(id);
    return memo_.spreadsheets[id];
  } catch (e) {
    throw new Error('Arcturus could not open your data. Ask Oli to check the hub has access to it.');
  }
}

function openPostsSheet_(user) {
  var ss = openSpreadsheetFor_(user);
  var tab = String(user.tab || '').trim();
  var sh = tab ? ss.getSheetByName(tab) : ss.getSheets()[0];
  if (!sh) throw new Error('The tab "' + tab + '" was not found.');
  return sh;
}

// A person's growth tab: the growth_tab column if it is filled in, otherwise "<tab with Posts swapped for Growth>"
function growthTabName_(user) {
  var g = String(user.growth_tab || '').trim();
  if (g) return g;
  var t = String(user.tab || '').trim();
  if (!t) return '';
  return /Posts$/i.test(t) ? t.replace(/Posts$/i, 'Growth') : t + ' Growth';
}

function openGrowthSheet_(user, create) {
  var name = growthTabName_(user);
  if (!name) return null;
  var ss = openSpreadsheetFor_(user);
  var sh = ss.getSheetByName(name);
  if (!sh && create) sh = createGrowthTab_(ss, name);
  return sh;
}

function createPostsTab_(ss, name) {
  var sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, APP_COLUMNS.length).setValues([APP_COLUMNS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}
function createGrowthTab_(ss, name) {
  var sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, GROWTH_COLUMNS.length).setValues([GROWTH_COLUMNS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

function headersOf_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
}

// Adds any column Arcturus needs that the tab does not have yet (at the far right).
function ensureColumnsFor_(sheet, columns) {
  var headers = headersOf_(sheet);
  if (!headers.length) {
    sheet.getRange(1, 1, 1, columns.length).setValues([columns]);
    return columns.slice();
  }
  columns.forEach(function (name) {
    if (headers.indexOf(name) === -1) {
      sheet.getRange(1, headers.length + 1).setValue(name);
      headers.push(name);
    }
  });
  return headers;
}

// The first column each heading appears in (a heading that appears twice is written to its first column).
function firstIndex_(headers) {
  var map = {};
  headers.forEach(function (h, c) { if (h && map[h] === undefined) map[h] = c; });
  return map;
}

// withRow adds _row (the sheet row number) to each object. It is for use inside the hub only and is never sent out.
function readRows_(sheet, withRow) {
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var tz = sheet.getParent().getSpreadsheetTimeZone();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var idCol = headers.indexOf('id');
  if (idCol < 0) throw new Error('The tab "' + sheet.getName() + '" has no "id" column in row 1.');
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row[idCol] === '' || row[idCol] === null) continue;
    var o = {};
    for (var c = 0; c < headers.length; c++) {
      var h = headers[c];
      if (!h) continue;
      var v = cellOut_(row[c], tz);
      // If a heading appears twice, keep the first one that has a value
      if (o[h] === undefined || o[h] === '') o[h] = v;
    }
    if (withRow) o._row = r + 1;
    out.push(o);
  }
  return out;
}

// A date with no time of day (the scheduled date) stays a plain date, so it cannot slip a day.
function cellOut_(v, tz) {
  if (v instanceof Date) {
    return (Utilities.formatDate(v, tz, 'HH:mm:ss') === '00:00:00')
      ? Utilities.formatDate(v, tz, 'yyyy-MM-dd')
      : v.toISOString();
  }
  return v;
}

// Never lets a problem with the growth tab stop the posts from loading, but always says so.
function readGrowth_(user) {
  try {
    var sh = openGrowthSheet_(user, false);
    if (!sh) return { rows: [], warning: 'No growth tab found, so growth charts are empty.' };
    return { rows: readRows_(sh), warning: '' };
  } catch (e) {
    return { rows: [], warning: 'Growth data could not be read: ' + publicMsg_(e, user) };
  }
}

// Adds or updates one follower snapshot. One row per platform per day, so running it twice never doubles up.
function addGrowth_(user, entry) {
  entry = entry || {};
  var platform = String(entry.platform || '').toLowerCase();
  if (PLATFORM_IDS.indexOf(platform) === -1) throw new Error('Unknown platform.');
  var sh = openGrowthSheet_(user, true);
  if (!sh) throw new Error('No growth tab is set up for this login.');
  var at = entry.recorded_at ? new Date(entry.recorded_at) : new Date();
  if (isNaN(at.getTime())) throw new Error('That date is not valid.');
  var iso = at.toISOString();
  var prefix = platform === 'linkedin' ? 'growth_' : (platform === 'instagram' ? 'ig_growth_' : 'tt_growth_');
  var key = platform === 'linkedin' ? 'connections' : 'followers';
  var n = Number(entry[key]);
  if (entry[key] === '' || entry[key] === null || entry[key] === undefined || isNaN(n)) throw new Error('Needs a number for ' + key + '.');
  var row = { id: prefix + iso.slice(0, 10), recorded_at: iso, platform: platform };
  row[key] = n;
  upsertRow_(sh, GROWTH_COLUMNS, row);
}

/* ------------------------------------------------------------------ verdicts */
// Strong, Average or Weak, worked out once when a post passes LOCK_DAYS. Each platform is judged against its own
// recent posts only (the five scored posts before it, if there are at least three), never against another platform.
// A verdict that is already there is never changed.

function metricsOf_(r) {
  var views = Number(r.views);
  if (r.views === '' || r.views === null || r.views === undefined || isNaN(views) || views <= 0) return null;
  var l = Number(r.likes) || 0, c = Number(r.comments) || 0, s = Number(r.shares) || 0;
  return { er: (l + c + s) / views };
}
function verdictLabel_(er, baseline) {
  if (baseline !== null && baseline > 0) {
    var ratio = er / baseline;
    if (ratio >= 1.3) return 'Strong';
    if (ratio <= 0.7) return 'Weak';
    return 'Average';
  }
  if (er >= 0.04) return 'Strong';
  if (er >= 0.02) return 'Average';
  return 'Weak';
}
// Same rule the app uses for very old rows that have no platform of their own.
function platformOf_(r) {
  var p = String(r.platform || '').trim().toLowerCase();
  if (p) return p;
  return String(r.platforms || '').toLowerCase().indexOf('linkedin') !== -1 ? 'linkedin' : 'instagram';
}
// Fills in r.verdict on every row that has earned one, and returns [{row, verdict}] for the ones it filled in.
function pendingVerdicts_(rows) {
  var out = [];
  PLATFORM_IDS.forEach(function (pid) {
    var list = rows.filter(function (r) {
      return String(r.status) === 'published' && platformOf_(r) === pid && ageDays_(r.published_at) !== null;
    }).sort(function (a, b) { return new Date(a.published_at).getTime() - new Date(b.published_at).getTime(); });
    list.forEach(function (post, idx) {
      if (String(post.verdict === undefined || post.verdict === null ? '' : post.verdict).trim()) return;   // already has one
      if (ageDays_(post.published_at) < LOCK_DAYS) return;                                                  // still tracking
      var m = metricsOf_(post);
      if (!m) return;                                                                                         // no views yet
      var prior = [];
      for (var i = 0; i < idx; i++) { var pm = metricsOf_(list[i]); if (pm) prior.push(pm.er); }
      var last5 = prior.slice(-5);
      var baseline = null;
      if (last5.length >= 3) baseline = last5.reduce(function (sum, x) { return sum + x; }, 0) / last5.length;
      post.verdict = verdictLabel_(m.er, baseline);
      out.push({ row: post._row, verdict: post.verdict });
    });
  });
  return out;
}
function copyRows_(rows) {
  return rows.map(function (r) { var o = {}; Object.keys(r).forEach(function (k) { o[k] = r[k]; }); return o; });
}
function stripRowNumbers_(rows) {
  rows.forEach(function (r) { delete r._row; });
  return rows;
}
// A person's posts, with any verdict that has just been earned written into the sheet first.
// A problem while saving a verdict never stops the posts from loading.
function readPostsWithVerdicts_(user) {
  var sheet = openPostsSheet_(user);
  var rows = readRows_(sheet, true);
  if (!pendingVerdicts_(copyRows_(rows)).length) return stripRowNumbers_(rows);
  try {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var headers = ensureColumnsFor_(sheet, APP_COLUMNS);
      var c = firstIndex_(headers).verdict;
      var fresh = readRows_(sheet, true);      // read again inside the lock, so the row numbers are right
      var todo = pendingVerdicts_(fresh);
      todo.forEach(function (t) {
        var cell = sheet.getRange(t.row, c + 1);
        cell.setNumberFormat('@');
        cell.setValue(t.verdict);
      });
      SpreadsheetApp.flush();
      rows = fresh;
    } finally {
      lock.releaseLock();
    }
  } catch (e) { /* leave the rows as they were read */ }
  return stripRowNumbers_(rows);
}

/* -------------------------------------------------------------- tracking task */
// The Claude tracking task has no access to the Hub sheet. It uses a personal tracking key, and the three steps
// below are the only things that key can do. Each one touches only that person's own tabs, only the result
// numbers, and never lowers a number or changes anything else.

function numOrNull_(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  var n = Number(String(v).replace(/,/g, ''));
  if (isNaN(n) || n < 0 || n > 1e10) throw new Error('"' + v + '" is not a valid number.');
  return Math.round(n);
}

function ageDays_(value) {
  if (value === '' || value === null || value === undefined) return null;
  var t = (value instanceof Date) ? value.getTime() : new Date(value).getTime();
  if (isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

// The published posts whose numbers are still moving: they have a platform and a link, and went out under 42 days ago.
function trackDue_(user) {
  var rows = readPostsWithVerdicts_(user);
  var due = [], locked = 0, attention = [];
  rows.forEach(function (r) {
    if (String(r.status) !== 'published') return;
    var platform = String(r.platform || '').toLowerCase();
    var url = String(r.post_url || '').trim();
    var age = ageDays_(r.published_at);
    if (age !== null && age >= LOCK_DAYS) { locked++; return; }
    if (PLATFORM_IDS.indexOf(platform) === -1 || !/^https?:\/\//i.test(url)) {
      attention.push({ id: r.id, title: r.title, platform: platform, why: 'Needs a platform and a post link before it can be tracked.' });
      return;
    }
    if (age === null) {
      attention.push({ id: r.id, title: r.title, platform: platform, why: 'Has no published date.' });
      return;
    }
    due.push({
      id: r.id, title: r.title, platform: platform, post_url: url, published_at: r.published_at, days_old: age,
      views: r.views, likes: r.likes, comments: r.comments, shares: r.shares
    });
  });
  return { ok: true, today: new Date().toISOString(), lock_after_days: LOCK_DAYS, due: due, locked_count: locked, needs_attention: attention };
}

// Raises views, likes, comments and shares on one published post. A number only ever goes up. Nothing else is touched
// (not even the "last edited" time, which only moves when a person edits the post).
function trackMetrics_(user, p) {
  var id = String(p.id || '').trim();
  if (!id) throw new Error('No post id given.');
  var want = { views: numOrNull_(p.views), likes: numOrNull_(p.likes), comments: numOrNull_(p.comments), shares: numOrNull_(p.shares) };
  var sheet = openPostsSheet_(user);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var headers = ensureColumnsFor_(sheet, APP_COLUMNS);
    var col = firstIndex_(headers);
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error('That post was not found.');
    var all = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    var rowNum = -1, row = null;
    for (var i = 0; i < all.length; i++) {
      if (String(all[i][col.id]) === id) { rowNum = i + 2; row = all[i]; break; }
    }
    if (rowNum < 0) throw new Error('That post was not found.');
    if (String(row[col.status]) !== 'published') throw new Error('Only published posts can take results.');
    var age = ageDays_(row[col.published_at]);
    if (age !== null && age >= LOCK_DAYS) return { ok: true, locked: true, changed: false };

    var stored = {}, kept = [], changed = false;
    ['views', 'likes', 'comments', 'shares'].forEach(function (k) {
      var raw = row[col[k]];
      var blank = (raw === '' || raw === null || raw === undefined);
      var cur = Number(raw) || 0;
      var given = want[k];
      if (given === null) { stored[k] = blank ? null : cur; return; }
      if (given > cur || (blank && given === 0)) {
        sheet.getRange(rowNum, col[k] + 1).setValue(given);
        stored[k] = given;
        changed = true;
      } else {
        stored[k] = cur;
        if (given < cur) kept.push(k);
      }
    });
    SpreadsheetApp.flush();
    return { ok: true, changed: changed, stored: stored, kept_higher_than_reading: kept };
  } finally {
    lock.releaseLock();
  }
}

// Adds today's count for one platform. If a number for that platform is already saved today (for example from an
// earlier run of the tracking task), it is left alone.
function trackGrowth_(user, platform, value) {
  platform = String(platform || '').toLowerCase();
  if (PLATFORM_IDS.indexOf(platform) === -1) throw new Error('Unknown platform.');
  var n = numOrNull_(value);
  if (n === null) throw new Error('Needs a number.');
  var sh = openGrowthSheet_(user, true);
  if (!sh) throw new Error('No growth tab is set up for this login.');
  var key = platform === 'linkedin' ? 'connections' : 'followers';
  var today = new Date().toISOString().slice(0, 10);
  var rows = readRows_(sh);
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.platform || '').toLowerCase() === platform && String(r.recorded_at || '').slice(0, 10) === today) {
      return { ok: true, skipped: true, reason: 'A number for today is already saved.', stored: r[key] === '' ? null : Number(r[key]) };
    }
  }
  var entry = { platform: platform };
  entry[key] = n;
  addGrowth_(user, entry);
  return { ok: true, skipped: false, stored: n };
}

/* ---------------------------------------------------------------- saving a post */
// The app sends a post's id plus only the fields the person changed. Everything is checked here, only the cells
// that really changed are written, and the result numbers and the verdict can never be set from the app.

function has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function boolIn_(v) { return v === true || v === 1 || /^(true|1|yes)$/i.test(String(v)); }
function textIn_(v, max, name) {
  var s = (v === null || v === undefined) ? '' : String(v);
  if (s.length > max) throw new Error('The ' + name + ' is too long to save (' + max + ' characters at most).');
  return s;
}
function dateIn_(v) {
  if (v === null || v === undefined || String(v).trim() === '') return '';
  var t = new Date(v);
  if (isNaN(t.getTime())) throw new Error('That date is not valid.');
  return t.toISOString();
}

// Picks out the fields the app is allowed to set, and checks each one. Anything else in the request is ignored.
function cleanPatch_(post) {
  var out = {};
  if (has_(post, 'title')) out.title = textIn_(post.title, TEXT_LIMITS.title, 'title');
  if (has_(post, 'body')) out.body = textIn_(post.body, TEXT_LIMITS.body, 'post text');
  if (has_(post, 'photo_brief')) out.photo_brief = textIn_(post.photo_brief, TEXT_LIMITS.photo_brief, 'photo brief');
  if (has_(post, 'post_url')) out.post_url = textIn_(post.post_url, TEXT_LIMITS.post_url, 'post link').trim();
  if (has_(post, 'pillar')) {
    out.pillar = String(post.pillar);
    if (!/^p[1-5]$/.test(out.pillar)) throw new Error('Unknown pillar.');
  }
  if (has_(post, 'status')) {
    out.status = String(post.status);
    if (STATUS_IDS.indexOf(out.status) === -1) throw new Error('Unknown status.');
  }
  if (has_(post, 'platform')) {
    out.platform = String(post.platform).toLowerCase();
    if (PLATFORM_IDS.indexOf(out.platform) === -1) throw new Error('Unknown platform.');
  }
  if (has_(post, 'embargoed')) out.embargoed = boolIn_(post.embargoed);
  if (has_(post, 'suggested_date')) out.suggested_date = dateIn_(post.suggested_date);
  if (has_(post, 'published_at')) out.published_at = dateIn_(post.published_at);
  return out;
}

function isBlank_(v) { return v === '' || v === null || v === undefined; }
// Is what is in the cell already the same as what the app sent?
function sameValue_(cell, v) {
  if (typeof v === 'boolean') return boolIn_(cell) === v;
  if (cell instanceof Date) {
    if (isBlank_(v)) return false;
    var t = new Date(v).getTime();
    return !isNaN(t) && t === cell.getTime();
  }
  return String(isBlank_(cell) ? '' : cell) === String(isBlank_(v) ? '' : v);
}

// 8.3.0: a short fingerprint of some text. The app makes the same one (FNV-1a over the characters) of the text it
// last saw, and sends it with a save. If the sheet no longer holds that text, someone else changed it meanwhile.
function fingerprint_(s) {
  s = String(s === null || s === undefined ? '' : s);
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
// Which of the words in this save were changed somewhere else after the sender last saw them?
// A field only counts when the sheet holds neither what the sender is saving (that would be a repeat of the same
// save) nor what the sender started from. A blank cell never counts, because old rows can show text the app took from
// another column.
function findConflicts_(row, col, tz, patch, base) {
  var clash = {};
  if (!base || typeof base !== 'object') return clash;
  CONFLICT_FIELDS.forEach(function (k) {
    if (!has_(patch, k) || !has_(base, k) || col[k] === undefined) return;
    var cell = row[col[k]];
    if (isBlank_(cell) || cell instanceof Date) return;
    if (sameValue_(cell, patch[k])) return;
    if (fingerprint_(cell) === String(base[k])) return;
    clash[k] = cellOut_(cell, tz);
  });
  return clash;
}

function colLetter_(index) {   // 0 is A
  var s = '', n = index + 1;
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
// Makes every text cell of one row plain text, so what is written next is kept exactly as typed.
function plainTextRow_(sheet, rowNum, headers) {
  if (rowNum > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), rowNum - sheet.getMaxRows() + 20);
  var col = firstIndex_(headers), cells = [];
  TEXT_COLUMNS.forEach(function (name) { if (col[name] !== undefined) cells.push(colLetter_(col[name]) + rowNum); });
  if (cells.length) sheet.getRangeList(cells).setNumberFormat('@');
}
// Belt and braces: if Sheets has still read a text cell as a formula, put it back as the words that were typed.
// If even that does not hold, the cell is emptied and the save is refused, so a formula is never left in a post.
function forceText_(sheet, rowNum, headers) {
  var col = firstIndex_(headers);
  var formulas = sheet.getRange(rowNum, 1, 1, headers.length).getFormulas()[0];
  TEXT_COLUMNS.forEach(function (name) {
    var c = col[name];
    if (c === undefined || !formulas[c]) return;
    var cell = sheet.getRange(rowNum, c + 1);
    cell.setNumberFormat('@');
    cell.setValue("'" + formulas[c]);
    if (cell.getFormula()) {
      cell.setValue('');
      throw new Error('That text could not be saved safely because it starts with an equals sign. Put a word in front of it and try again.');
    }
  });
}
function serverFields_(row, col, tz) {
  var out = {};
  ['views', 'likes', 'comments', 'shares', 'verdict', 'published_at', 'created_at', 'updated_at'].forEach(function (k) {
    if (col[k] === undefined) return;
    var v = cellOut_(row[col[k]], tz);
    out[k] = isBlank_(v) ? '' : v;
  });
  return out;
}

function savePost_(sheet, post, create, base) {
  if (!post || typeof post !== 'object') throw new Error('Nothing to save.');
  var id = String(post.id === undefined || post.id === null ? '' : post.id).trim();
  if (!id || id.length > 100) throw new Error('Post has no id.');
  var patch = cleanPatch_(post);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var headers = ensureColumnsFor_(sheet, APP_COLUMNS);
    var col = firstIndex_(headers);
    var tz = sheet.getParent().getSpreadsheetTimeZone();
    var lastRow = sheet.getLastRow();
    var rowNum = -1, row = null;
    if (lastRow >= 2) {
      var all = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      for (var i = 0; i < all.length; i++) {
        if (String(all[i][col.id]) === id) { rowNum = i + 2; row = all[i]; break; }
      }
    }
    var now = new Date().toISOString();

    if (rowNum < 0) {
      // A new post. The app says so with create:true, so a late save for a post deleted elsewhere cannot bring it back.
      if (!create) return { ok: false, code: 'missing', error: 'That post no longer exists.' };
      if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id) || /^(growth_|ig_growth_|tt_growth_)/.test(id)) throw new Error('That post id is not valid.');
      row = headers.map(function () { return ''; });
      row[col.id] = id;
      row[col.status] = 'draft';
      row[col.embargoed] = false;
      Object.keys(patch).forEach(function (k) { row[col[k]] = patch[k]; });
      var made = dateIn_(post.created_at);
      row[col.created_at] = made || now;
      row[col.updated_at] = now;
      if (row[col.status] === 'published' && isBlank_(row[col.published_at])) row[col.published_at] = now;
      rowNum = Math.max(lastRow, 1) + 1;
      plainTextRow_(sheet, rowNum, headers);
      sheet.getRange(rowNum, 1, 1, headers.length).setValues([row]);
      forceText_(sheet, rowNum, headers);
    } else {
      // 8.3.0: nothing is written if someone else changed the same words since this person last saw them.
      var clash = findConflicts_(row, col, tz, patch, base);
      if (Object.keys(clash).length) {
        return { ok: false, code: 'conflict', error: 'This post was changed somewhere else.', fields: clash, post: serverFields_(row, col, tz) };
      }
      // An existing post. Only the cells that are really different are written.
      var changed = [];
      Object.keys(patch).forEach(function (k) {
        if (!sameValue_(row[col[k]], patch[k])) changed.push(k);
      });
      var statusAfter = has_(patch, 'status') ? patch.status : String(row[col.status]);
      var publishedAfter = has_(patch, 'published_at') ? patch.published_at : row[col.published_at];
      if (statusAfter === 'published' && isBlank_(publishedAfter)) {
        patch.published_at = now;
        if (changed.indexOf('published_at') === -1) changed.push('published_at');
      }
      if (changed.length) {
        plainTextRow_(sheet, rowNum, headers);
        changed.forEach(function (k) {
          sheet.getRange(rowNum, col[k] + 1).setValue(patch[k]);
          row[col[k]] = patch[k];
        });
        sheet.getRange(rowNum, col.updated_at + 1).setValue(now);
        row[col.updated_at] = now;
        forceText_(sheet, rowNum, headers);
      }
    }
    SpreadsheetApp.flush();
    return { ok: true, post: serverFields_(row, col, tz) };
  } finally {
    lock.releaseLock();
  }
}

// Adds a row, or updates the row with the same id. Fields not mentioned are left exactly as they were.
// Only the Growth tab uses this. Posts go through savePost_.
function upsertRow_(sheet, columns, obj) {
  if (!obj || !obj.id) throw new Error('Row has no id');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var headers = ensureColumnsFor_(sheet, columns);
    var lastRow = sheet.getLastRow();
    var idCol = headers.indexOf('id');
    var rowNum = -1;
    var existing = null;
    if (lastRow >= 2) {
      var all = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      for (var i = 0; i < all.length; i++) {
        if (String(all[i][idCol]) === String(obj.id)) { rowNum = i + 2; existing = all[i]; break; }
      }
    }
    var row = existing ? existing.slice() : headers.map(function () { return ''; });
    var firstIndex = firstIndex_(headers);
    Object.keys(obj).forEach(function (k) {
      if (firstIndex[k] === undefined) return;        // unknown keys are ignored
      var v = obj[k];
      row[firstIndex[k]] = (v === null || v === undefined) ? '' : v;
    });
    row[idCol] = obj.id;
    if (rowNum < 0) rowNum = Math.max(lastRow, 1) + 1;
    sheet.getRange(rowNum, 1, 1, headers.length).setValues([row]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/* ----------------------------------------------------------------- the bin */
// 8.3.0: a deleted post is moved to the Bin tab and kept for BIN_DAYS days. It holds the whole row as JSON, so a
// post can be restored exactly as it was (Arcturus menu > Restore a deleted post).

function binSheet_() {
  var ss = hubSpreadsheet_();
  var sh = ss.getSheetByName(BIN_TAB);
  if (!sh) {
    sh = ss.insertSheet(BIN_TAB);
    sh.getRange(1, 1, 1, BIN_HEADERS.length).setValues([BIN_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Fits a row into one Bin cell (a cell holds 50,000 characters). Only a post near the size limit is ever trimmed.
function binJson_(obj) {
  var json = JSON.stringify(obj);
  if (json.length <= 49000) return json;
  var body = String(obj.body || '');
  var room = Math.max(0, body.length - (json.length - 49000) - 200);
  var copy = {};
  Object.keys(obj).forEach(function (k) { copy[k] = obj[k]; });
  copy.body = body.slice(0, room);
  copy._body_trimmed = true;
  return JSON.stringify(copy);
}

function deletePost_(sheet, id, user) {
  if (!id) throw new Error('No id given');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var headers = headersOf_(sheet);
    var idCol = headers.indexOf('id');
    var lastRow = sheet.getLastRow();
    if (idCol < 0 || lastRow < 2) return;
    var ids = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) === String(id)) {
        var rowNum = i + 2;
        var tz = sheet.getParent().getSpreadsheetTimeZone();
        var vals = sheet.getRange(rowNum, 1, 1, headers.length).getValues()[0];
        var obj = {};
        headers.forEach(function (h, c) { if (h && obj[h] === undefined) obj[h] = cellOut_(vals[c], tz); });
        // Into the Bin first. Only if that worked is the row taken out of the person's tab.
        var bin = binSheet_();
        var at = Math.max(bin.getLastRow(), 1) + 1;
        bin.getRange(at, 1, 1, BIN_HEADERS.length).setNumberFormat('@').setValues([[
          new Date().toISOString(), user ? user.username : '', sheet.getName(), String(id),
          String(obj.title || '').slice(0, 300), binJson_(obj)
        ]]);
        sheet.deleteRow(rowNum);
        break;
      }
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  try { purgeBin_(); } catch (e) { /* a tidy-up problem never undoes a delete */ }
}

// Removes Bin rows older than BIN_DAYS days. Returns how many it removed.
function purgeBin_() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var removed = 0;
  try {
    var sh = hubSpreadsheet_().getSheetByName(BIN_TAB);
    if (!sh || sh.getLastRow() < 2) return 0;
    var cutoff = Date.now() - BIN_DAYS * 86400000;
    var stamps = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (var i = stamps.length - 1; i >= 0; i--) {
      var t = (stamps[i][0] instanceof Date) ? stamps[i][0].getTime() : new Date(String(stamps[i][0])).getTime();
      if (!isNaN(t) && t < cutoff) { sh.deleteRow(i + 2); removed++; }
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return removed;
}

// Puts one deleted post back on its owner's Posts tab. Returns a sentence saying what happened.
function restoreFromBin_(postId) {
  postId = String(postId || '').trim();
  if (!postId) throw new Error('Enter the id of the post to restore (the id column in the Bin tab).');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var bin = hubSpreadsheet_().getSheetByName(BIN_TAB);
    if (!bin || bin.getLastRow() < 2) throw new Error('The Bin is empty.');
    var rows = bin.getRange(2, 1, bin.getLastRow() - 1, BIN_HEADERS.length).getValues();
    var at = -1;
    for (var i = rows.length - 1; i >= 0; i--) { if (String(rows[i][3]) === postId) { at = i; break; } }
    if (at < 0) throw new Error('No post with the id "' + postId + '" is in the Bin.');
    var owner = findUserIn_(loadUsers_(true).users, rows[at][1]);
    var sheet = openPostsSheet_(owner);
    var obj = JSON.parse(String(rows[at][5]));
    var headers = ensureColumnsFor_(sheet, APP_COLUMNS);
    var col = firstIndex_(headers);
    var lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      var ids = sheet.getRange(2, col.id + 1, lastRow - 1, 1).getValues();
      for (var j = 0; j < ids.length; j++) if (String(ids[j][0]) === postId) throw new Error('A post with that id is already on the tab.');
    }
    var row = headers.map(function (h) { return (h && obj[h] !== undefined && obj[h] !== null) ? obj[h] : ''; });
    var rowNum = Math.max(lastRow, 1) + 1;
    plainTextRow_(sheet, rowNum, headers);
    sheet.getRange(rowNum, 1, 1, headers.length).setValues([row]);
    forceText_(sheet, rowNum, headers);
    bin.deleteRow(at + 2);
    SpreadsheetApp.flush();
    return 'Restored "' + String(obj.title || postId) + '" to ' + owner.username + "'s Posts tab.";
  } finally {
    lock.releaseLock();
  }
}

// Makes the text columns of one Posts tab plain text, top to bottom, and turns any formula already sitting in one
// of them back into the words that were typed. Numbers and dates that are already there are left alone.
// Returns how many formulas it turned back into text. Takes the lock itself.
function protectSheet_(sheet) {
  var fixed = 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var headers = ensureColumnsFor_(sheet, APP_COLUMNS);
    var col = firstIndex_(headers);
    var maxRows = sheet.getMaxRows();
    var lastRow = sheet.getLastRow();
    if (maxRows < 2) return 0;
    TEXT_COLUMNS.forEach(function (name) {
      var c = col[name];
      if (c === undefined) return;
      sheet.getRange(2, c + 1, maxRows - 1, 1).setNumberFormat('@');
      if (lastRow < 2) return;
      var data = sheet.getRange(2, c + 1, lastRow - 1, 1);
      var formulas = data.getFormulas();
      for (var i = 0; i < formulas.length; i++) {
        if (!formulas[i][0]) continue;
        var cell = sheet.getRange(i + 2, c + 1);
        cell.setValue("'" + formulas[i][0]);
        if (cell.getFormula()) cell.setValue('');
        fixed++;
      }
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return fixed;
}

/* --------------------------------------------------------- admin (from Settings) */

function adminList_(admin) {
  return loadUsers_().users.map(function (u) {
    return {
      username: u.username,
      display_name: String(u.display_name || u.username),
      tab: String(u.tab || ''),
      active: isActive_(u),
      is_admin: isAdmin_(u),
      is_self: u.username === admin.username,
      has_passcode: !!(u.passcode_hash && u.salt)
    };
  });
}

// Adds a person: their own Posts and Growth tabs, a login, and a one-time passcode that is returned once.
function adminAdd_(body) {
  var display = String(body.display_name || '').trim().slice(0, 40);
  var username = String(body.username || '').trim().toLowerCase();
  if (!display) throw new Error('Enter their name.');
  if (!/^[a-z0-9_-]{2,30}$/.test(username)) throw new Error('Usernames use lowercase letters, numbers, - or _ only (2 to 30 characters).');
  var base = display.replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20) || username;
  var postsTab = base + ' Posts', growthTab = base + ' Growth';
  var passcode = makePasscode_();
  var salt = Utilities.getUuid();
  var hub = hubSpreadsheet_();
  var newPosts = null;

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ensureUsersColumns_();
    var data = loadUsers_(true);
    if (findUserInList_(data.users, username)) throw new Error('That username is already taken.');
    if (hub.getSheetByName(postsTab) || hub.getSheetByName(growthTab)) {
      throw new Error('A tab called "' + postsTab + '" or "' + growthTab + '" already exists. Use a different name.');
    }
    newPosts = createPostsTab_(hub, postsTab);
    createGrowthTab_(hub, growthTab);
    var vals = {
      username: username, display_name: display, sheet_id: hub.getId(), tab: postsTab, growth_tab: growthTab,
      pillars_json: JSON.stringify(DEFAULT_PILLARS), platforms: DEFAULT_PLATFORMS.join(','), feedback_email: FEEDBACK_TO,
      new_passcode: '', passcode_hash: hashPasscode_(salt, passcode), salt: salt,
      api_key: newApiKey_(), session_version: 1, active: true, role: ''
    };
    var row = data.headers.map(function (h) { return vals.hasOwnProperty(h) ? vals[h] : ''; });
    data.sheet.getRange(data.sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
  } finally {
    usersChanged_();
    lock.releaseLock();
  }
  // Outside the lock above, because protectSheet_ takes the lock itself. A hiccup here never undoes the new login.
  try { if (newPosts) protectSheet_(newPosts); } catch (e) { /* each save makes its own row plain text anyway */ }
  return { username: username, display_name: display, passcode: passcode };
}

// Sets a fresh passcode, signs that person out everywhere, and changes their tracking key so the old one stops
// working. The new passcode is returned once. The new key is in their Settings page (and the Users tab).
function adminReset_(username) {
  var u = findUser_(username);
  if (!u) throw new Error('User not found');
  var passcode = makePasscode_();
  var salt = Utilities.getUuid();
  updateUserRow_(u.username, { salt: salt, passcode_hash: hashPasscode_(salt, passcode), session_version: sessionVersion_(u) + 1, api_key: newApiKey_() });
  return { username: u.username, display_name: String(u.display_name || u.username), passcode: passcode, tracking_key_changed: true };
}

// Changes one person's tracking key. The old key stops working at once, so their tracking task needs the new one.
/* ------------------------------------------------- 8.4.0: the move to Cloudflare */

function isReadOnly_() {
  return String(PropertiesService.getScriptProperties().getProperty(READ_ONLY_KEY) || '') === 'true';
}
function movedReply_() {
  var to = String(PropertiesService.getScriptProperties().getProperty(MOVED_TO_KEY) || '');
  return { ok: false, code: 'moved', url: to,
           error: 'Arcturus has moved' + (to ? ' to ' + to : '') + '. Nothing can be saved here any more. Please open the new address.' };
}

// For the Cloudflare copy tool, admin only, read only. Without a username: everyone in the Users tab with their
// settings, tracking key and how many posts, growth rows and binned posts they have. With a username: that person's
// posts, growth rows and Bin entries, exactly as they sit in the sheet.
function adminExport_(username) {
  var bin = [];
  var binSh = hubSpreadsheet_().getSheetByName(BIN_TAB);
  if (binSh && binSh.getLastRow() > 1) {
    var tz = binSh.getParent().getSpreadsheetTimeZone();
    binSh.getRange(2, 1, binSh.getLastRow() - 1, BIN_HEADERS.length).getValues().forEach(function (r) {
      if (!String(r[3] || '')) return;
      bin.push({ deleted_at: cellOut_(r[0], tz), username: String(r[1] || '').trim().toLowerCase(), tab: String(r[2] || ''),
                 id: String(r[3]), title: String(r[4] || ''), row_json: String(r[5] || '') });
    });
  }
  var users = loadUsers_(true).users;
  if (username) {
    var u = findUserIn_(users, username);
    var posts = [], growth = [], warnings = [];
    try { posts = readRows_(openPostsSheet_(u)); } catch (e) { warnings.push('Posts: ' + msg_(e)); }
    try { var g = openGrowthSheet_(u, false); growth = g ? readRows_(g) : []; } catch (e) { warnings.push('Growth: ' + msg_(e)); }
    return { ok: true, username: u.username, posts: posts, growth: growth,
             bin: bin.filter(function (b) { return b.username === u.username; }), warnings: warnings };
  }
  return { ok: true, version: VERSION, read_only: isReadOnly_(), users: users.map(function (u) {
    var counts = { posts: null, growth: null, bin: 0 };
    try { var sh = openPostsSheet_(u); counts.posts = readRows_(sh).length; } catch (e) { /* shown as unknown */ }
    try { var g = openGrowthSheet_(u, false); counts.growth = g ? readRows_(g).length : 0; } catch (e) { /* unknown */ }
    counts.bin = bin.filter(function (b) { return b.username === u.username; }).length;
    return {
      username: u.username, display_name: String(u.display_name || u.username), feedback_email: String(u.feedback_email || ''),
      pillars_json: String(u.pillars_json || ''), platforms: String(u.platforms || ''), api_key: String(u.api_key || ''),
      active: isActive_(u), role: String(u.role || ''), counts: counts
    };
  }) };
}

function switchToReadOnly() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Switch to read-only', 'Arcturus\'s new address (people are sent there), for example https://arcturus.sundaytreat.com', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var to = String(r.getResponseText() || '').trim();
  if (to && !/^https:\/\//i.test(to)) { ui.alert('The address must start with https://. Nothing was changed.'); return; }
  var props = PropertiesService.getScriptProperties();
  props.setProperty(MOVED_TO_KEY, to);
  props.setProperty(READ_ONLY_KEY, 'true');
  ui.alert('Arcturus here is now read-only. People can sign in and look, but nothing can be saved. Arcturus > Switch read-only off undoes this.');
}

function switchReadOnlyOff() {
  PropertiesService.getScriptProperties().setProperty(READ_ONLY_KEY, 'false');
  SpreadsheetApp.getUi().alert('Read-only is off. Arcturus here saves as normal again.');
}

function adminRotateKey_(username) {
  var u = findUser_(username);
  if (!u) throw new Error('User not found');
  updateUserRow_(u.username, { api_key: newApiKey_() });
}

function adminSetActive_(admin, username, active) {
  var u = findUser_(username);
  if (!u) throw new Error('User not found');
  if (u.username === admin.username && !active) throw new Error('You cannot switch off your own login.');
  var changes = { active: active };
  if (!active) changes.session_version = sessionVersion_(u) + 1;
  updateUserRow_(u.username, changes);
}

function adminSignOut_(username) {
  var u = findUser_(username);
  if (!u) throw new Error('User not found');
  updateUserRow_(u.username, { session_version: sessionVersion_(u) + 1 });
}

/* ------------------------------------------------------------- nightly backup */
// 8.3.0: a copy of the whole Hub spreadsheet is made every night into a Drive folder next to it, and the oldest
// copies beyond BACKUPS_KEPT are moved to the Drive bin. Set it up once with Arcturus menu > Set up nightly backup.

function backupFolder_() {
  var file = DriveApp.getFileById(hubSpreadsheet_().getId());
  var parents = file.getParents();
  var parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var found = parent.getFoldersByName(BACKUP_FOLDER_NAME);
  return found.hasNext() ? found.next() : parent.createFolder(BACKUP_FOLDER_NAME);
}

function nightlyBackup() {
  var ss = hubSpreadsheet_();
  var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  var folder = backupFolder_();
  var name = 'BACKUP ' + stamp + ' - Arcturus Hub';
  // One per day, even if the trigger runs twice
  if (!folder.getFilesByName(name).hasNext()) {
    DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  }
  // Keep the newest BACKUPS_KEPT
  var files = [], it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (String(f.getName()).indexOf('BACKUP ') === 0) files.push({ file: f, name: String(f.getName()) });
  }
  files.sort(function (a, b) { return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0); });   // newest date first
  files.slice(BACKUPS_KEPT).forEach(function (x) { x.file.setTrashed(true); });
  try { purgeBin_(); } catch (e) { /* the bin tidy-up can wait for tomorrow */ }
}

function installBackupTrigger_() {
  var existing = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'nightlyBackup'; });
  if (existing.length) return false;
  ScriptApp.newTrigger('nightlyBackup').timeBased().everyDays(1).atHour(3).create();
  return true;
}

/* ------------------------------------------------------- admin (sheet menu) */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Arcturus')
    .addItem('Set up hub (first run)', 'setupHub')
    .addItem('Protect text columns', 'protectTextColumns')
    .addItem('Apply new passcodes', 'applyNewPasscodes')
    .addItem('Check sheet access', 'checkAccess')
    .addItem('Sign everyone out', 'signEveryoneOut')
    .addSeparator()
    .addItem('Set up nightly backup', 'setupNightlyBackup')
    .addItem('Back up now', 'backUpNow')
    .addItem('Restore a deleted post', 'restoreDeletedPost')
    .addItem('Change a tracking key', 'changeTrackingKey')
    .addSeparator()
    .addItem('Switch to read-only (Arcturus has moved)', 'switchToReadOnly')
    .addItem('Switch read-only off', 'switchReadOnlyOff')
    .addToUi();
}

// Run once from the editor after pasting a new version, so Google asks for any new permission (email, Drive).
function authorise() {
  SpreadsheetApp.getActiveSpreadsheet().getName();
  MailApp.getRemainingDailyQuota();
  DriveApp.getRootFolder().getName();
  pepper_();
}

function setupNightlyBackup() {
  var made = installBackupTrigger_();
  nightlyBackup();
  SpreadsheetApp.getUi().alert((made ? 'Nightly backup switched on (around 3am). ' : 'Nightly backup was already on. ') +
    'A first backup has just been made in the folder "' + BACKUP_FOLDER_NAME + '". The last ' + BACKUPS_KEPT + ' are kept.');
}

function backUpNow() {
  nightlyBackup();
  SpreadsheetApp.getUi().alert('Backup made in the folder "' + BACKUP_FOLDER_NAME + '".');
}

function restoreDeletedPost() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Restore a deleted post', 'Paste the post id from the id column of the Bin tab:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try {
    ui.alert(restoreFromBin_(r.getResponseText()));
  } catch (e) {
    ui.alert('Not restored: ' + msg_(e));
  }
}

function changeTrackingKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Change a tracking key', 'Username to give a new tracking key (their old key stops working at once):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try {
    var u = findUser_(r.getResponseText());
    if (!u) throw new Error('User not found');
    adminRotateKey_(u.username);
    ui.alert('New tracking key set for ' + u.username + '. It is in the api_key column of the Users tab and on their Settings page. Their tracking task needs the new key.');
  } catch (e) {
    ui.alert('Not changed: ' + msg_(e));
  }
}

// Creates the Users tab if it is missing, and adds any column this version needs. Safe to run twice: it never overwrites.
function setupHub() {
  var ss = hubSpreadsheet_();
  if (!ss.getSheetByName(USERS_TAB)) {
    var sh = ss.insertSheet(USERS_TAB);
    sh.getRange(1, 1, 1, USER_HEADERS.length).setValues([USER_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    usersChanged_();
    SpreadsheetApp.getUi().alert('Users tab created. Add a person from Arcturus Settings once you are signed in, or fill in a row by hand.');
    return;
  }
  var before = headersOf_(usersSheet_());
  var after = ensureUsersColumns_();
  var added = after.filter(function (h) { return before.indexOf(h) === -1; });
  SpreadsheetApp.getUi().alert(added.length ? 'Added these columns to the Users tab: ' + added.join(', ') : 'The Users tab already has every column, so nothing was changed.');
}

// Makes the text columns of every person's Posts tab plain text. Safe to run again.
function protectTextColumns() {
  var users = loadUsers_(true).users;
  var seen = {}, lines = [];
  users.forEach(function (u) {
    try {
      var sh = openPostsSheet_(u);
      var key = sh.getParent().getId() + '/' + sh.getName();
      if (seen[key]) return;
      seen[key] = true;
      var n = protectSheet_(sh);
      lines.push(u.username + ': "' + sh.getName() + '" is protected' + (n ? ' (' + n + ' formula' + (n === 1 ? '' : 's') + ' turned back into text)' : ''));
    } catch (e) {
      lines.push(u.username + ': PROBLEM, ' + msg_(e));
    }
  });
  SpreadsheetApp.getUi().alert(lines.join('\n') || 'No users found.');
}

// Hashes any passcode typed into new_passcode, clears the plain text, fills in a personal api_key, signs that person out.
function applyNewPasscodes() {
  ensureUsersColumns_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var done = [], skipped = [];
  try {
    var data = loadUsers_(true);
    var col = {};
    USER_HEADERS.forEach(function (h) { col[h] = data.headers.indexOf(h) + 1; });

    data.users.forEach(function (u) {
      var plain = String(u.new_passcode || '');
      var rowNum = u._row;
      if (!/^[a-z0-9_-]{2,30}$/.test(u.username)) {
        skipped.push(u.username + ' (usernames use lowercase letters, numbers, - or _ only)');
        return;
      }
      if (plain) {
        if (plain.length < MIN_PASSCODE) { skipped.push(u.username + ' (passcode needs ' + MIN_PASSCODE + '+ characters)'); return; }
        var salt = Utilities.getUuid();
        data.sheet.getRange(rowNum, col.salt).setValue(salt);
        data.sheet.getRange(rowNum, col.passcode_hash).setValue(hashPasscode_(salt, plain));
        data.sheet.getRange(rowNum, col.new_passcode).setValue('');
        data.sheet.getRange(rowNum, col.session_version).setValue(sessionVersion_(u) + 1);
        done.push(u.username);
      }
      if (!String(u.api_key || '')) {
        data.sheet.getRange(rowNum, col.api_key).setValue(newApiKey_());
      }
      if (String(u.active === undefined ? '' : u.active) === '') data.sheet.getRange(rowNum, col.active).setValue(true);
    });
    SpreadsheetApp.flush();
  } finally {
    usersChanged_();
    lock.releaseLock();
  }
  SpreadsheetApp.getUi().alert(
    (done.length ? 'Passcodes set for: ' + done.join(', ') + '.' : 'No new passcodes found.') +
    (skipped.length ? '\n\nSkipped: ' + skipped.join('; ') : ''));
}

// Tries to open every active person's tabs and reports what it found.
function checkAccess() {
  var users = loadUsers_(true).users;
  var lines = users.map(function (u) {
    if (!isActive_(u)) return u.username + ': switched off';
    try {
      var sh = openPostsSheet_(u);
      var headers = headersOf_(sh);
      var missing = APP_COLUMNS.filter(function (c) { return headers.indexOf(c) === -1; });
      var dupes = headers.filter(function (h, i) { return h && headers.indexOf(h) !== i; });
      var g = openGrowthSheet_(u, false);
      return u.username + ': OK, posts tab "' + sh.getName() + '" (' + Math.max(sh.getLastRow() - 1, 0) + ' rows)' +
        ', growth tab ' + (g ? '"' + g.getName() + '" (' + Math.max(g.getLastRow() - 1, 0) + ' rows)' : 'MISSING (it is created on the first growth save)') +
        (missing.length ? '. Columns that will be added on first save: ' + missing.join(', ') : '') +
        (dupes.length ? '. Duplicate headings: ' + dupes.join(', ') : '');
    } catch (e) {
      return u.username + ': PROBLEM, ' + msg_(e);
    }
  });
  SpreadsheetApp.getUi().alert(lines.join('\n\n') || 'No users found.');
}

function signEveryoneOut() {
  ensureUsersColumns_();
  var data = loadUsers_(true);
  var c = data.headers.indexOf('session_version') + 1;
  if (!c) throw new Error('The Users tab has no session_version column.');
  data.users.forEach(function (u) { data.sheet.getRange(u._row, c).setValue(sessionVersion_(u) + 1); });
  SpreadsheetApp.flush();
  usersChanged_();
  SpreadsheetApp.getUi().alert('Everyone has been signed out.');
}
