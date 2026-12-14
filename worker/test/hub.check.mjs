// Runs Code.gs v8.4.0 in Node with a tiny fake of Apps Script, to check adminExport and the read-only switch.
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const code = fs.readFileSync(process.argv[2] || new URL("../hub/Code.gs", import.meta.url), 'utf8');
function sheet(name, rows) {
  return { name, rows, getName: () => name, getLastRow: () => rows.length, getLastColumn: () => (rows[0] || []).length,
    getParent: () => ss, getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
    getRange: (r, c, nr, nc) => ({ getValues: () => rows.slice(r - 1, r - 1 + (nr || 1)).map(x => x.slice(c - 1, c - 1 + (nc || 1))) }) };
}
const users = sheet('Users', [['username','display_name','sheet_id','tab','growth_tab','pillars_json','platforms','feedback_email','new_passcode','passcode_hash','salt','api_key','session_version','active','role'],
  ['oli','Oli','HUB','Oli Posts','','[]','linkedin,instagram,tiktok','oliver.clubb@sundaytreat.com','','h','s','ak_oli0000000000000000','1','TRUE','admin'],
  ['gullivermoore','Gully','HUB','Gully Posts','','','linkedin','','','h','s','ak_gully00000000000000','1','','']]);
const d = new Date(2026, 10, 3);  // a plain date cell
const tabs = {
  'Users': users,
  'Oli Posts': sheet('Oli Posts', [['id','title','status','views','suggested_date'], ['p1','One','published',100,d], ['p2','Two','draft','',''], ['','blank row','','','']]),
  'Oli Growth': sheet('Oli Growth', [['id','recorded_at','platform','connections','followers'], ['li_1', new Date('2026-11-01T08:00:00Z'), 'linkedin', 5000, '']]),
  'Gully Posts': sheet('Gully Posts', [['id','title'], ['g1','G']]),
  'Bin': sheet('Bin', [['deleted_at','username','tab','id','title','row_json'], ['2026-12-01T10:00:00.000Z','oli','Oli Posts','p9','Gone','{}'], ['2026-12-02T10:00:00.000Z','gullivermoore','Gully Posts','g9','G gone','{}']])
};
const ss = { getId: () => 'HUB', getSheetByName: n => tabs[n] || null, getSheets: () => [tabs['Oli Posts']], getSpreadsheetTimeZone: () => 'Europe/London' };
const props = {};
const ctx = {
  console, Date, JSON, Math, Object, Array, String, Number, RegExp, Error,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
  SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, flush: () => {} },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
  Utilities: { formatDate: (v, tz, f) => (f === 'HH:mm:ss' ? (v.getHours() + v.getMinutes() + v.getSeconds() === 0 ? '00:00:00' : 'x') : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`), getUuid: () => 'u', sleep: () => {} },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ text: t }) }) }
};
vm.createContext(ctx); vm.runInContext(code, ctx);
let who = 'oli';
vm.runInContext('userFromSession_ = function (t) { return findUser_(t); }', ctx);   // skip the signed-session check
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ session: who, cv: '9.4.3' }, body)) } }).text);
const get = (p) => JSON.parse(ctx.doGet({ parameter: p }).text);
let n = 0; const pass = t => { n++; console.log('  ok  ' + t); };

let r = post({ action: 'adminExport' });
assert.equal(r.ok, true); assert.equal(r.version, '8.4.0'); assert.equal(r.users.length, 2);
const o = r.users.find(u => u.username === 'oli');
assert.deepEqual(o.counts, { posts: 2, growth: 1, bin: 1 }); assert.equal(o.api_key, 'ak_oli0000000000000000'); assert.equal(o.role, 'admin'); assert.equal(o.active, true);
assert.equal(r.users.find(u => u.username === 'gullivermoore').counts.bin, 1); pass('the list: everyone, with settings, tracking key and counts (blank rows not counted)');
r = post({ action: 'adminExport', username: 'oli' });
assert.equal(r.posts.length, 2); assert.equal(r.posts[0].suggested_date, '2026-11-03'); assert.equal(r.posts[0].views, 100);
assert.equal(r.growth[0].recorded_at, '2026-11-01T08:00:00.000Z'); assert.deepEqual(r.bin.map(b => b.id), ['p9']); pass('one person: posts, growth and only their own Bin entries');
who = 'gullivermoore';
r = post({ action: 'adminExport' }); assert.equal(r.ok, false); assert.match(r.error, /Only the admin/); pass('nobody but the admin can export');
r = get({ token: 'ak_gully00000000000000', do: 'due' }); assert.equal(r.ok, true); pass('tracking works while read-only is off');

props.READ_ONLY = 'true'; props.MOVED_TO = 'https://arcturus.sundaytreat.com';
r = post({ action: 'write', post: { id: 'g1', title: 'x' } }); assert.equal(r.ok, false); assert.equal(r.code, 'moved'); assert.match(r.error, /arcturus\.sundaytreat\.com/); pass('read-only: saving is refused with the new address');
['delete', 'saveProfile', 'savePlatforms', 'feedback'].forEach(a => assert.equal(post({ action: a }).code, 'moved'));
who = 'oli'; ['adminAdd', 'adminReset', 'adminSetActive', 'adminSignOut', 'adminRotateKey'].forEach(a => assert.equal(post({ action: a, username: 'gullivermoore' }).code, 'moved')); pass('read-only: every other change is refused too');
assert.equal(post({ action: 'adminExport' }).ok, true); assert.equal(post({ action: 'adminExport' }).read_only, true); pass('read-only: the copy tool can still read');
r = get({ token: 'ak_gully00000000000000', do: 'due' }); assert.equal(r.code, 'moved'); pass('read-only: the tracking task is told Arcturus has moved');
props.READ_ONLY = 'false';
assert.equal(get({ token: 'ak_gully00000000000000', do: 'due' }).ok, true); pass('switching read-only off undoes it');
console.log(`\n${n} checks passed.`);
