// How Hub v8.5.0 was made: these exact edits were applied to the live Hub v8.4.0 (Google sign-in) in the Apps Script
// editor on 14 Dec 2026. The live editor holds the only full copy of the Hub code; this file records what 8.5.0 added.

function patchHub(v) {
  const rep = (a, b) => { const n = v.split(a).length - 1; if (n !== 1) throw new Error('anchor count ' + n + ': ' + a.slice(0, 50)); v = v.replace(a, () => b); };
  rep(" * ARCTURUS HUB (v8.4.0)\n *\n", ` * ARCTURUS HUB (v8.5.0)
 *
 * New in 8.5.0 (for the move to Cloudflare; the app looks and works the same):
 *   - adminExport: the admin can read everyone's posts, growth and Bin, so the Cloudflare copy tool can copy them
 *     across. It only reads. Nobody else can use it, and the tracking key cannot reach it.
 *   - A read-only switch for the switch-over evening (Arcturus menu > Switch to read-only). While it is on, people
 *     can still sign in and look, but every save, delete, settings change and tracking step is refused with
 *     "Arcturus has moved" and the new address. Arcturus menu > Switch read-only off undoes it at once.
 *
 * From 8.4.0 (unchanged):
`);
  rep("var VERSION = '8.4.0';", "var VERSION = '8.5.0';");
  rep("var CONFLICT_FIELDS = ['title', 'body', 'photo_brief'];", `var CONFLICT_FIELDS = ['title', 'body', 'photo_brief'];
// 8.5.0: the read-only switch (Script Properties READ_ONLY and MOVED_TO, set from the Arcturus menu).
var READ_ONLY_KEY = 'READ_ONLY';
var MOVED_TO_KEY = 'MOVED_TO';
var CHANGING_ACTIONS = ['write', 'delete', 'saveProfile', 'savePlatforms', 'feedback',
                        'adminAdd', 'adminReset', 'adminSetActive', 'adminSignOut', 'adminSetEmail', 'adminRotateKey'];`);
  rep("      var act = String(p['do'] || '');", "      var act = String(p['do'] || '');\n      if (act && isReadOnly_()) return json_(movedReply_());");
  rep("    switch (action) {\n      case 'read': {", "    // 8.5.0: after the move, nothing here changes any more.\n    if (CHANGING_ACTIONS.indexOf(action) !== -1 && isReadOnly_()) return json_(movedReply_());\n\n    switch (action) {\n      case 'read': {");
  rep("        case 'adminRotateKey':\n          adminRotateKey_(body.username);\n          return json_({ ok: true, users: adminList_(user) });\n        default:",
      "        case 'adminRotateKey':\n          adminRotateKey_(body.username);\n          return json_({ ok: true, users: adminList_(user) });\n        case 'adminExport':\n          return json_(adminExport_(body.username));\n        default:");
  rep("function adminRotateKey_(username) {", `/* ------------------------------------------------- 8.5.0: the move to Cloudflare */

function isReadOnly_() {
  return String(PropertiesService.getScriptProperties().getProperty(READ_ONLY_KEY) || '') === 'true';
}
function movedReply_() {
  var to = String(PropertiesService.getScriptProperties().getProperty(MOVED_TO_KEY) || '');
  return { ok: false, code: 'moved', url: to,
           error: 'Arcturus has moved' + (to ? ' to ' + to : '') + '. Nothing can be saved here any more. Please open the new address.' };
}

// For the Cloudflare copy tool, admin only, read only. Without a username: everyone in the Users tab with their
// email, settings, tracking key and how many posts, growth rows and binned posts they have. With a username: that
// person's posts, growth rows and Bin entries, exactly as they sit in the sheet.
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
      username: u.username, display_name: String(u.display_name || u.username), email: String(u.email || '').trim().toLowerCase(),
      feedback_email: String(u.feedback_email || ''), pillars_json: String(u.pillars_json || ''), platforms: String(u.platforms || ''),
      api_key: String(u.api_key || ''), active: isActive_(u), role: String(u.role || ''), counts: counts
    };
  }) };
}

function switchToReadOnly() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Switch to read-only', 'Arcturus\\'s new address (people are sent there), for example https://arcturus.sundaytreat.com', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var to = String(r.getResponseText() || '').trim();
  if (to && !/^https:\\/\\//i.test(to)) { ui.alert('The address must start with https://. Nothing was changed.'); return; }
  var props = PropertiesService.getScriptProperties();
  props.setProperty(MOVED_TO_KEY, to);
  props.setProperty(READ_ONLY_KEY, 'true');
  ui.alert('Arcturus here is now read-only. People can sign in and look, but nothing can be saved. Arcturus > Switch read-only off undoes this.');
}

function switchReadOnlyOff() {
  PropertiesService.getScriptProperties().setProperty(READ_ONLY_KEY, 'false');
  SpreadsheetApp.getUi().alert('Read-only is off. Arcturus here saves as normal again.');
}

function adminRotateKey_(username) {`);
  rep("    .addItem('Change a tracking key', 'changeTrackingKey')\n    .addToUi();", "    .addItem('Change a tracking key', 'changeTrackingKey')\n    .addSeparator()\n    .addItem('Switch to read-only (Arcturus has moved)', 'switchToReadOnly')\n    .addItem('Switch read-only off', 'switchReadOnlyOff')\n    .addToUi();");
  return v;
}
if (typeof module !== 'undefined') module.exports = patchHub;
